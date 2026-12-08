import {
  createAdminClient,
  fail,
  getAuthenticatedUser,
  isTrustedAdmin,
  json,
  normalizeEmail,
  sameOriginRequest,
  tooManyRequests,
  trustedRole,
} from './_security.js';
import { sendTelegramMessage } from './telegram.js';

export const AUDIT_KEY = 'audit_logs';
export const MAX_AUDIT_LOGS = 500;
const ALLOWED_CATEGORIES = new Set(['general', 'orders', 'cash', 'staff', 'settings', 'admin_login']);

const cleanText = (value, max = 400) =>
  String(value || '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, max);

async function appendAuditEntry(client, entry) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: row, error: readError } = await client
      .from('helados_sync')
      .select('value,updated_at')
      .eq('key', AUDIT_KEY)
      .maybeSingle();
    if (readError) throw new Error('No se pudo leer la bitácora.');
    const current = Array.isArray(row?.value) ? row.value : [];
    const next = [entry, ...current].slice(0, MAX_AUDIT_LOGS);
    const now = new Date().toISOString();
    let query;
    if (row) {
      query = client.from('helados_sync').update({ value: next, updated_at: now }).eq('key', AUDIT_KEY);
      query = row.updated_at == null ? query.is('updated_at', null) : query.eq('updated_at', row.updated_at);
    } else {
      query = client.from('helados_sync').insert({ key: AUDIT_KEY, value: next, updated_at: now });
    }
    const { data: saved, error } = await query.select('key').maybeSingle();
    if (!error && saved) return entry;
    if (error && error.code !== '23505') throw new Error('No se pudo guardar el registro de auditoría.');
  }
  throw new Error('Demasiados cambios simultáneos en auditoría.');
}

export async function onRequestGet({ request, env }, authenticate = getAuthenticatedUser, makeClient = createAdminClient) {
  try {
    if (!sameOriginRequest(request)) return fail(403, 'origin', 'Origen no permitido.');
    const { user, adminClient, error } = await authenticate(request, env);
    if (error || !user) return fail(401, 'auth', error || 'Sesión requerida.');
    if (!isTrustedAdmin(user)) return fail(403, 'authz', 'Solo un administrador puede consultar la auditoría.');
    const client = adminClient || await makeClient(env);
    const { data, error: readError } = await client
      .from('helados_sync')
      .select('value')
      .eq('key', AUDIT_KEY)
      .maybeSingle();
    if (readError) return fail(502, 'read', 'No se pudo leer la auditoría.');
    const logs = Array.isArray(data?.value) ? data.value.slice(0, MAX_AUDIT_LOGS) : [];
    return json({ ok: true, logs });
  } catch (err) {
    console.error('audit-log read failed:', err);
    return fail(500, 'server', 'No se pudo leer la auditoría.');
  }
}

export async function onRequestPost(context, authenticate = getAuthenticatedUser, makeClient = createAdminClient) {
  const { request, env } = context;
  const waitUntil = typeof context.waitUntil === 'function' ? context.waitUntil.bind(context) : null;
  try {
    if (!sameOriginRequest(request)) return fail(403, 'origin', 'Origen no permitido.');
    if (tooManyRequests(request, 'audit-log', 60, 60 * 1000)) return fail(429, 'rate', 'Demasiados eventos de auditoría.');
    const raw = await request.text();
    if (raw.length > 2000) return fail(413, 'input', 'Solicitud demasiado grande.');
    let body;
    try { body = JSON.parse(raw || '{}'); } catch { return fail(400, 'input', 'Solicitud inválida.'); }

    const { user, adminClient, error } = await authenticate(request, env);
    if (error || !user) return fail(401, 'auth', error || 'Sesión requerida.');
    const text = cleanText(body?.text, 400);
    if (!text) return fail(400, 'input', 'Falta el detalle del evento.');
    const category = ALLOWED_CATEGORIES.has(body?.category) ? body.category : 'general';
    const now = new Date();
    const entry = {
      id: crypto.randomUUID(),
      timestamp: now.toISOString(),
      time: now.toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      category,
      actorEmail: normalizeEmail(user.email),
      actorRole: trustedRole(user) || 'Personal',
      text,
    };

    const client = adminClient || await makeClient(env);
    await appendAuditEntry(client, entry);

    if (category === 'admin_login' && isTrustedAdmin(user)) {
      const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
      const chatId = String(env.TELEGRAM_CHAT_ID || '').trim();
      if (token && chatId) {
        const notice = sendTelegramMessage({
          token,
          chatId,
          text: `🔐 Inicio de sesión Administrador\nCuenta: ${entry.actorEmail}\nHora (Lima): ${entry.time}\nSi no fuiste tú, suspende la cuenta o cambia la contraseña en Supabase.`,
        }).catch(() => {});
        if (waitUntil) waitUntil(notice);
        else await notice;
      }
    }

    return json({ ok: true, entry });
  } catch (err) {
    console.error('audit-log write failed:', err);
    return fail(500, 'server', 'No se pudo registrar el evento de auditoría.');
  }
}
