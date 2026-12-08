import { fail, getAuthenticatedUser, json, sameOriginRequest, tooManyRequests } from './_security.js';
import { orderStaffRole, readStaffPermissions, staffCanOpen } from './_orderAccess.js';
import { botDetail, botSecret, botStatus } from './_botAuth.js';

// «Bot WhatsApp» module: the admin manages the bot natively through this proxy.
// The browser sends {method, path, query, body}; only the bot's day-to-day routes pass, and the bot checks
// them again (it keeps System, its password, number registration and the link key to itself).
// The operator's role travels as X-Rol so the bot applies the same Cajero limits as here.
const ROUTES = [
  ['GET', /^\/api\/(estado|inicio|estadisticas|clientes|carrito|carta|ajustes|plantillas|respuestas|pedidos|ia\/disponibles|wa\/plantillas)$/],
  ['POST', /^\/api\/(pedidos\/sincronizar-web|bot\/(encender|apagar)|horario\/rapido|carta\/sincronizar|respuestas|respuestas\/probar|plantillas|simulador|simulador\/reiniciar|whatsapp\/probar|avisos\/probar|ia\/probar|integracion\/probar|primeros-pasos\/[\w-]{1,40}\/ocultar)$/],
  ['PUT', /^\/api\/(ajustes|carrito|respuestas\/[\w-]{1,40}|plantillas\/\d{1,9})$/],
  ['DELETE', /^\/api\/(respuestas\/[\w-]{1,40}|plantillas\/\d{1,9})$/],
];
// Cajero runs the shop, not the connection: no WhatsApp/AI/alerts tests, same as in the bot.
const ADMIN_ONLY = /^\/api\/(whatsapp\/|ia\/|avisos\/|integracion\/)/;
const QUERY_KEYS = ['desde', 'hasta', 'rango', 'buscar', 'estado'];
export const NOTIFY_PATH = '/api/pedidos/sincronizar-web';

export function botAdminTarget(input, role) {
  const method = String(input?.method || 'GET').toUpperCase();
  const path = String(input?.path || '');
  if (!ROUTES.some(([m, re]) => m === method && re.test(path))) return { error: 'Esa acción del bot no está disponible desde la web.' };
  if (role !== 'admin' && ADMIN_ONLY.test(path)) return { error: 'Esta parte del bot es solo para el administrador.', status: 403 };
  const query = new URLSearchParams();
  for (const key of QUERY_KEYS) {
    const value = input?.query?.[key];
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value).slice(0, 60));
  }
  const body = method === 'GET' || method === 'DELETE' ? undefined : (input?.body ?? {});
  if (body !== undefined && JSON.stringify(body).length > 60000) return { error: 'Datos demasiado grandes.' };
  const slow = /simulador|ia\/probar|sincronizar/.test(path);
  return { method, path: path + (query.size ? `?${query}` : ''), body, timeout: slow ? 70000 : 25000 };
}

export async function onRequestPost({ request, env }) {
  try {
    if (!sameOriginRequest(request)) return fail(403, 'origin', 'Origen no permitido.');
    const base = String(env.BOT_PANEL_URL || '').trim().replace(/\/+$/, '');
    if (!base || botSecret(env).length < 32) return fail(503, 'config', 'Falta conectar el bot de WhatsApp (BOT_PANEL_URL y BOT_SECRET en Cloudflare).');
    if (tooManyRequests(request, 'bot-admin', 180, 60000)) return fail(429, 'limit', 'Demasiadas consultas seguidas. Espera un momento.');
    const { user, adminClient, error } = await getAuthenticatedUser(request, env);
    if (!user) return fail(401, 'auth', error || 'Inicia sesión.');
    const staffRole = orderStaffRole(user);
    const staffPermissions = await readStaffPermissions(adminClient);
    const input = await request.json().catch(() => null);
    // Anyone on the team who moves a WhatsApp order (kitchen, driver…) may ask the bot to tell the customer now.
    const notifyOnly = String(input?.path || '') === NOTIFY_PATH && String(input?.method || '').toUpperCase() === 'POST';
    const hasBotAccess = staffCanOpen(user, 'botpanel', staffPermissions) || staffCanOpen(user, 'whatsapp', staffPermissions);
    if (!hasBotAccess && !(notifyOnly && staffRole)) return fail(403, 'auth', 'Tu cuenta no tiene acceso habilitado al bot de WhatsApp.');
    const role = staffRole === 'admin' ? 'admin' : 'cajero';
    const target = botAdminTarget(input, role);
    if (target.error) return fail(target.status || 400, 'input', target.error);
    const operator = String(user.user_metadata?.name || user.user_metadata?.full_name || user.email || 'Operador').slice(0, 50);
    let response;
    try {
      response = await fetch(base + target.path, {
        method: target.method,
        headers: {
          Authorization: `Bearer ${botSecret(env)}`,
          'X-Operador': encodeURIComponent(operator),
          'X-Rol': role,
          ...(target.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: target.body !== undefined ? JSON.stringify(target.body) : undefined,
        signal: AbortSignal.timeout(target.timeout),
      });
    } catch {
      return fail(424, 'bot', 'El bot no respondió. Revisa que esté encendido.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      return fail(botStatus(response.status), 'bot', botDetail(data, response.status));
    }
    return json({ ok: true, role, data });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error inesperado.' }, 500);
  }
}
