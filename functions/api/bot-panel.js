import { fail, getAuthenticatedUser, json, sameOriginRequest, tooManyRequests } from './_security.js';
import { orderStaffRole, readStaffPermissions, staffCanOpen } from './_orderAccess.js';
import { botSecret } from './_botAuth.js';

// The «Bot WhatsApp» module opens the bot's own panel inside the admin. This function signs a
// one-minute, single-use pass (HMAC with BOT_SECRET) so the operator enters without the bot password.
// The bot trusts the role in the pass: Cajero gets the panel without System and connection settings.
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function signPass(secret, payload) {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  return `${body}.${b64url(signature)}`;
}

export async function onRequestPost({ request, env }) {
  try {
    if (!sameOriginRequest(request)) return fail(403, 'origin', 'Origen no permitido.');
    const base = String(env.BOT_PANEL_URL || '').trim().replace(/\/+$/, '');
    if (!/^https:\/\//.test(base) || botSecret(env).length < 32) {
      return fail(503, 'config', 'Falta conectar el bot de WhatsApp: crea BOT_SECRET y BOT_PANEL_URL en Cloudflare.');
    }
    if (tooManyRequests(request, 'bot-panel', 30, 60000)) return fail(429, 'limit', 'Demasiados intentos. Espera un momento.');
    const { user, adminClient, error } = await getAuthenticatedUser(request, env);
    if (!user) return fail(401, 'auth', error || 'Inicia sesión.');
    const staffRole = orderStaffRole(user);
    const staffPermissions = await readStaffPermissions(adminClient);
    if (!staffCanOpen(user, 'botpanel', staffPermissions) && !staffCanOpen(user, 'whatsapp', staffPermissions)) {
      return fail(403, 'auth', 'Tu cuenta no tiene acceso habilitado al bot de WhatsApp.');
    }
    const role = staffRole === 'admin' ? 'admin' : 'cajero';
    const name = String(user.user_metadata?.name || user.user_metadata?.full_name || user.email || 'Equipo').slice(0, 60);
    const pass = await signPass(botSecret(env), {
      u: name,
      r: role,
      exp: Math.floor(Date.now() / 1000) + 60,
      n: crypto.randomUUID(),
    });
    return json({ ok: true, url: `${base}/#sso=${pass}`, origin: new URL(base).origin, role });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error inesperado.' }, 500);
  }
}
