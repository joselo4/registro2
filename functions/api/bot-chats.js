import { fail, getAuthenticatedUser, json, sameOriginRequest, tooManyRequests } from './_security.js';
import { orderStaffRole, readStaffPermissions, staffCanOpen } from './_orderAccess.js';
import { botDetail, botSecret, botStatus } from './_botAuth.js';

// The admin panel reads and answers WhatsApp chats through this proxy.
// Only Administrador and Cajero can use it; the bot secret never reaches the browser.
export const CHAT_ROLES = ['admin', 'cajero'];
// A phone number, or Meta's business-scoped user id (PE.1349…) for customers who hide their number.
const WA_RE = /^(\d{6,20}|[A-Z]{2}\.[A-Za-z0-9.]{1,140})$/;
const MEDIA_RE = /^(?!.*\.\.)(?!\.$)[\w.-]{1,200}$/;
const GET_OPS = new Set(['state', 'list', 'chat', 'templates', 'waTemplates', 'media']);
const SAFE_INLINE_MEDIA_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/webm',
  'video/mp4',
]);

export function safeMediaHeaders(rawContentType) {
  const mime = String(rawContentType || '').split(';')[0].trim().toLowerCase();
  const baseHeaders = {
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  if (SAFE_INLINE_MEDIA_TYPES.has(mime)) {
    return { ...baseHeaders, 'Content-Type': mime };
  }
  return {
    ...baseHeaders,
    'Content-Type': mime === 'application/pdf' ? 'application/pdf' : 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="archivo-cliente"',
  };
}

const TEMPLATE_RE = /^[a-z0-9_]{1,512}$/;
function templateBody(body) {
  const plantilla = String(body?.plantilla || '').trim();
  if (!TEMPLATE_RE.test(plantilla)) return null;
  const parametros = (Array.isArray(body?.parametros) ? body.parametros : []).slice(0, 10).map(p => String(p ?? '').trim().slice(0, 200));
  return { plantilla, parametros };
}

export function botRequest(op, params, body) {
  const wa = String(params.get('wa') || '');
  const needsChat = ['chat', 'send', 'mode', 'attended', 'suggest', 'sendTemplate', 'delete', 'block', 'unread', 'note', 'clearOrder', 'unpause'].includes(op);
  if (needsChat && !WA_RE.test(wa)) return null;
  switch (op) {
    case 'state': return { method: 'GET', path: '/api/estado' };
    case 'list': return { method: 'GET', path: `/api/chats?buscar=${encodeURIComponent(String(params.get('q') || '').slice(0, 60))}` };
    case 'chat': return { method: 'GET', path: `/api/chats/${wa}?ultimos=${Math.min(Math.max(Number(params.get('ultimos')) || 60, 20), 300)}` };
    case 'templates': return { method: 'GET', path: '/api/plantillas' };
    case 'send': {
      const texto = String(body?.texto || '').trim().slice(0, 4000);
      if (!texto) return null;
      return { method: 'POST', path: `/api/chats/${wa}/enviar`, body: { texto, id_envio: String(body?.id_envio || '').slice(0, 64) } };
    }
    // Meta templates: the only way to write to a number that did not write in the last 24 h (or never).
    case 'waTemplates': return { method: 'GET', path: `/api/wa/plantillas${params.get('refresh') === '1' ? '?actualizar=true' : ''}` };
    case 'newChat': {
      const template = templateBody(body);
      const numero = String(body?.numero || '').replace(/[^\d+ ]/g, '').trim().slice(0, 24);
      if (!template || !numero) return null;
      return { method: 'POST', path: '/api/chats/nuevo', body: { ...template, numero, atiende: body?.atiende === 'bot' ? 'bot' : 'humano' }, timeout: 40000 };
    }
    case 'sendTemplate': {
      const template = templateBody(body);
      return template ? { method: 'POST', path: `/api/chats/${wa}/plantilla`, body: template, timeout: 40000 } : null;
    }
    // Chat tools: delete (administrator only), block, unread, internal note, empty the cart, lift the anti-spam pause.
    case 'delete': return { method: 'DELETE', path: `/api/chats/${wa}`, adminOnly: true };
    case 'block': return { method: 'POST', path: `/api/chats/${wa}/bloquear`, body: { valor: body?.valor === true } };
    case 'unread': return { method: 'POST', path: `/api/chats/${wa}/no-leido` };
    case 'note': return { method: 'POST', path: `/api/chats/${wa}/nota`, body: { nota: String(body?.nota || '').slice(0, 500) } };
    case 'clearOrder': return { method: 'POST', path: `/api/chats/${wa}/vaciar-pedido` };
    case 'unpause': return { method: 'POST', path: `/api/chats/${wa}/quitar-pausa` };
    case 'mode': return ['bot', 'humano'].includes(body?.modo) ? { method: 'POST', path: `/api/chats/${wa}/modo`, body: { modo: body.modo } } : null;
    case 'attended': return { method: 'POST', path: `/api/chats/${wa}/atendido` };
    case 'suggest': return { method: 'POST', path: `/api/chats/${wa}/ia?tipo=respuesta`, timeout: 70000 };
    case 'media': {
      const id = String(params.get('id') || '');
      return MEDIA_RE.test(id) ? { method: 'GET', path: `/api/media/${id}`, binary: true } : null;
    }
    default: return null;
  }
}

// /api/estado of the bot has settings details the web does not need.
const stateView = (data) => ({
  atencion: Number(data?.atencion) || 0,
  atencion_motivo: String(data?.atencion_motivo || ''),
  bot_activo: data?.bot_activo !== false,
  abierto: data?.abierto === true,
  version: String(data?.version || ''),
});

async function handle(context, body) {
  const { request, env } = context;
  if (!sameOriginRequest(request)) return fail(403, 'origin', 'Origen no permitido.');
  const base = String(env.BOT_PANEL_URL || '').trim().replace(/\/+$/, '');
  if (!base || botSecret(env).length < 32) return fail(503, 'config', 'Falta conectar el bot de WhatsApp (BOT_PANEL_URL y BOT_SECRET en Cloudflare).');
  if (tooManyRequests(request, 'bot-chats', 240, 60000)) return fail(429, 'limit', 'Demasiadas consultas seguidas. Espera un momento.');
  const { user, adminClient, error } = await getAuthenticatedUser(request, env);
  if (!user) return fail(401, 'auth', error || 'Inicia sesión.');
  const role = orderStaffRole(user);
  const staffPermissions = await readStaffPermissions(adminClient);
  if (!staffCanOpen(user, 'whatsapp', staffPermissions)) return fail(403, 'auth', 'Tu cuenta no tiene acceso habilitado a los chats de WhatsApp.');
  const params = new URL(request.url).searchParams;
  const op = params.get('op');
  const target = botRequest(op, params, body);
  if (!target) return fail(400, 'input', 'Solicitud inválida.');
  if (target.adminOnly && role !== 'admin') return fail(403, 'auth', 'Solo el administrador puede eliminar chats.');
  const operator = String(user.user_metadata?.name || user.user_metadata?.full_name || user.email || 'Operador').slice(0, 50);
  const proxyRole = role === 'admin' ? 'admin' : 'cajero';
  let response;
  try {
    response = await fetch(base + target.path, {
      method: target.method,
      headers: {
        Authorization: `Bearer ${botSecret(env)}`,
        'X-Operador': encodeURIComponent(operator),          // headers are ASCII-only; the bot decodes it
        'X-Rol': proxyRole,
        ...(target.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: target.body ? JSON.stringify(target.body) : undefined,
      signal: AbortSignal.timeout(target.timeout || 25000),
    });
  } catch {
    return fail(424, 'bot', 'El bot no respondió. Revisa que esté encendido.');
  }
  if (target.binary) {
    if (!response.ok) return fail(response.status, 'bot', 'No se pudo obtener el archivo.');
    return new Response(response.body, { headers: safeMediaHeaders(response.headers.get('Content-Type')) });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) return fail(botStatus(response.status), 'bot', botDetail(data, response.status));
  return json({ ok: true, data: op === 'state' ? stateView(data) : data });
}

export async function onRequestGet(context) {
  const op = new URL(context.request.url).searchParams.get('op');
  if (!GET_OPS.has(op)) return fail(405, 'method', 'Esta operación requiere POST.');
  try { return await handle(context, null); } catch (err) { return json({ ok: false, error: err.message || 'Error inesperado.' }, 500); }
}

export async function onRequestPost(context) {
  const body = await context.request.json().catch(() => null);
  try { return await handle(context, body); } catch (err) { return json({ ok: false, error: err.message || 'Error inesperado.' }, 500); }
}
