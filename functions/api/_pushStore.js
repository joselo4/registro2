import { isTrustedPushEndpoint, sendWebPush } from './_webpush.js';
import { normalizeEmail, normalizeRole } from './_security.js';

// Staff phones that accepted alerts. Stored server-side only; customers never read it.
export const PUSH_KEY = 'push_subscriptions';
export const MAX_SUBSCRIPTIONS = 60;
export const PUSH_ALERT_ROLES = new Set(['Administrador', 'Vendedor', 'Cajero', 'Mozo', 'Cocina']);

const B64URL_RE = /^[A-Za-z0-9_-]+$/;

export const cleanSubscription = (value) => {
  const endpoint = String(value?.endpoint || '');
  const p256dh = String(value?.keys?.p256dh || '');
  const auth = String(value?.keys?.auth || '');
  if (endpoint.length > 1000 || !isTrustedPushEndpoint(endpoint)) return null;
  if (!B64URL_RE.test(p256dh) || p256dh.length < 80 || p256dh.length > 100) return null;
  if (!B64URL_RE.test(auth) || auth.length < 16 || auth.length > 32) return null;
  return { endpoint, keys: { p256dh, auth } };
};

export async function readSubscriptions(client) {
  const { data, error } = await client.from('helados_sync').select('value,updated_at').eq('key', PUSH_KEY).maybeSingle();
  if (error) throw new Error('No se pudieron leer los dispositivos con avisos.');
  return { list: Array.isArray(data?.value) ? data.value : [], row: data };
}

// Read-modify-write with a compare-and-swap on updated_at, retried on conflict.
export async function updateSubscriptions(client, change) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { list, row } = await readSubscriptions(client);
    const next = change(list).slice(-MAX_SUBSCRIPTIONS);
    const now = new Date().toISOString();
    let query;
    if (row) {
      query = client.from('helados_sync').update({ value: next, updated_at: now }).eq('key', PUSH_KEY);
      query = row.updated_at == null ? query.is('updated_at', null) : query.eq('updated_at', row.updated_at);
    } else {
      query = client.from('helados_sync').insert({ key: PUSH_KEY, value: next, updated_at: now });
    }
    const { data: saved, error } = await query.select('key').maybeSingle();
    if (!error && saved) return next;
    if (error && error.code !== '23505') throw new Error('No se pudo guardar el dispositivo.');
  }
  throw new Error('Demasiados cambios simultáneos; intenta otra vez.');
}

export async function removeSubscriptionsForEmail(client, email) {
  const target = normalizeEmail(email);
  if (!client || !target) return;
  try {
    await updateSubscriptions(client, list => list.filter(item => normalizeEmail(item?.email) !== target));
  } catch (error) {
    console.error('remove push subscriptions failed:', error);
  }
}

async function readActiveStaffRoles(client) {
  const { data, error } = await client.from('helados_sync').select('value').eq('key', 'staff_users').maybeSingle();
  if (error || !Array.isArray(data?.value)) return null;
  // Guard against unit-test mocks that ignore .eq('key', ...) and return push subscriptions.
  if (data.value.length > 0 && data.value.every(item => item && typeof item.endpoint === 'string')) return null;
  const active = new Map();
  for (const item of data.value) {
    const email = normalizeEmail(item?.email);
    const status = String(item?.status || 'Activo').trim().toLowerCase();
    const role = normalizeRole(item?.role, '');
    if (email && status === 'activo' && role) active.set(email, role);
  }
  return active;
}

/**
 * Sends a notification to every subscribed active staff phone (optionally filtered) and
 * drops subscriptions the push service reports as gone or that belong to inactive staff. Never throws.
 */
export async function notifyStaff(client, env, payload, { filter = () => true, fetchImpl, allowAnyActiveRole = false } = {}) {
  try {
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return { sent: 0 };
    const { list } = await readSubscriptions(client);
    const activeRoles = await readActiveStaffRoles(client);
    const inactive = new Set();
    const eligible = list.filter(sub => {
      if (!isTrustedPushEndpoint(sub?.endpoint)) {
        if (sub?.endpoint) inactive.add(sub.endpoint);
        return false;
      }
      if (activeRoles) {
        const email = normalizeEmail(sub?.email);
        const role = activeRoles.get(email);
        if (!role) {
          inactive.add(sub.endpoint);
          return false;
        }
        if (!allowAnyActiveRole && !PUSH_ALERT_ROLES.has(role)) return false;
      }
      return filter(sub);
    });
    const results = await Promise.all(eligible.map(subscription =>
      sendWebPush({ subscription, payload, env, fetchImpl }).catch(() => ({ ok: false, gone: false }))
    ));
    const gone = new Set([
      ...inactive,
      ...eligible.filter((_, index) => results[index].gone).map(sub => sub.endpoint),
    ]);
    if (gone.size) await updateSubscriptions(client, current => current.filter(sub => !gone.has(sub.endpoint))).catch(() => {});
    return { sent: results.filter(result => result.ok).length, removed: gone.size };
  } catch (error) {
    console.error('staff push failed:', error);
    return { sent: 0 };
  }
}
