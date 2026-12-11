import { json, sameOriginRequest, createAdminClient, getAuthenticatedUser, isTrustedAdmin, tooManyRequests, readJsonLimited } from './_security.js';
import { orderStaffRole } from './_orderAccess.js';
import { sendNtfy } from './_pushStore.js';
import { customerGpsInfo } from '../../src/utils/orderLifecycle.js';

const allowedKinds = new Set(['order', 'table_call', 'survey', 'support', 'test', 'daily_report']);
const allowedParseModes = new Set(['Markdown', 'MarkdownV2', 'HTML']);
const telegramTimeoutMs = 8000;

const markdownParseError = (description = '') => {
  const normalized = String(description).toLowerCase();
  return normalized.includes("can't parse entities") || normalized.includes('parse entities');
};

const readTelegramPayload = async (response) => {
  const rawText = await response.text().catch(() => '');
  if (!rawText) return { payload: {}, rawText };

  try {
    return { payload: JSON.parse(rawText), rawText };
  } catch {
    return { payload: {}, rawText };
  }
};

// Plain-text notice for a new order. Orders that wait for payment validation say so first,
// because those are the ones that stall if nobody looks.
export const newOrderTelegramText = (order) => {
  const needsValidation = order?.status === 'Por Corroborar';
  const heading = needsValidation ? `🔔 POR VALIDAR · Nuevo pedido ${order.id}` : `Nuevo pedido ${order?.id}`;
  const gps = customerGpsInfo(order?.customer);
  const gpsLine = gps ? `\nGPS: ${gps.mapsUrl}` : '';
  return `${heading}\nCliente: ${order?.customer?.name || 'Cliente'}\nTipo: ${order?.customer?.orderType || 'Delivery'}\nDirección: ${order?.customer?.address || ''}${gpsLine}\nTeléfono: ${order?.customer?.phone || ''}\nPago: ${order?.customer?.paymentMethod || ''}\nProductos: ${(order?.items || []).map(item => `${item.quantity}x ${item.name}`).join(', ')}\nTotal: S/. ${Number(order?.grandTotal || 0).toFixed(2)}${needsValidation ? '\n\nRevisa el pago y valídalo en el panel.' : ''}`;
};

export const sendTelegramMessage = async ({ token, chatId, text, parseMode }) => {
  const body = { chat_id: chatId, text };
  if (parseMode) body.parse_mode = parseMode;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort('Telegram API timeout'), telegramTimeoutMs);

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    // Keep the timeout active until the response body is read, not just the headers.
    const { payload, rawText } = await readTelegramPayload(response);
    if (controller.signal.aborted) throw new Error('Telegram API timeout');
    return { response, payload, rawText };
  } finally {
    clearTimeout(timeout);
  }
};

export async function onRequestGet({ request, env }, authenticate = getAuthenticatedUser) {
  if (!sameOriginRequest(request)) {
    return json({ error: 'Origen no permitido.' }, 403);
  }

  if (new URL(request.url).searchParams.get('verify') === '1') {
    const { user } = await authenticate(request, env);
    if (!isTrustedAdmin(user)) return json({ error: 'Sesión de administrador requerida.' }, 403);
    const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = String(env.TELEGRAM_CHAT_ID || '').trim();
    if (!token || !chatId) return json({ ok: false, error: 'Telegram no está configurado.' }, 503);
    try {
      // Read-only diagnostics: verify the bot and its configured destination.
      // Never send a test message or expose credentials or chat metadata here.
      const responses = await Promise.all([
        fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(telegramTimeoutMs) }),
        fetch(`https://api.telegram.org/bot${token}/getChat`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId }), signal: AbortSignal.timeout(telegramTimeoutMs),
        }),
      ]);
      const results = await Promise.all(responses.map(response => response.json()));
      const botValid = responses[0].ok && results[0].ok === true;
      const destinationAccessible = responses[1].ok && results[1].ok === true;
      return json({ ok: botValid && destinationAccessible, botValid, destinationAccessible }, botValid && destinationAccessible ? 200 : 502);
    } catch {
      return json({ ok: false, error: 'No se pudo comprobar la conexión con Telegram.' }, 502);
    }
  }
  return json({
    ok: true,
    route: '/api/telegram',
    configured: {
      botToken: Boolean(String(env.TELEGRAM_BOT_TOKEN || '').trim()),
      chatId: Boolean(String(env.TELEGRAM_CHAT_ID || '').trim()),
    },
  });
}

export async function onRequestPost({ request, env }, makeClient = createAdminClient) {
  try {
    if (!sameOriginRequest(request)) {
      return json({ error: 'Origen no permitido.' }, 403);
    }

    const read = await readJsonLimited(request, 8000, {});
    if (read.tooLarge) return json({ error: 'El mensaje es demasiado largo.' }, 413);
    const body = read.body && typeof read.body === 'object' && !Array.isArray(read.body) ? read.body : {};
    const { 
      text, 
      parse_mode = 'Markdown', 
      kind = 'support',
      orderId,
      submissionKey,
      table,
      name,
      message
    } = body;

    if (!allowedKinds.has(kind)) {
      return json({ error: 'Tipo de notificacion no permitido.' }, 400);
    }
    if (kind === 'support' && tooManyRequests(request, 'support', 5, 10 * 60 * 1000)) {
      return json({ error: 'Recibimos varios mensajes seguidos. Espera unos minutos o escríbenos por WhatsApp.' }, 429);
    }
    if (kind === 'table_call' && tooManyRequests(request, 'telegram-table-call', 15, 10 * 60 * 1000)) {
      return json({ error: 'Hay muchos avisos de mesa seguidos. Espera un momento.' }, 429);
    }
    if (kind === 'order' && tooManyRequests(request, 'telegram-order', 15, 10 * 60 * 1000)) {
      return json({ error: 'Demasiados reenvíos de pedido seguidos. Espera un momento.' }, 429);
    }
    if (kind === 'survey' && tooManyRequests(request, 'telegram-survey', 10, 10 * 60 * 1000)) {
      return json({ error: 'Demasiados envíos de encuesta seguidos. Espera un momento.' }, 429);
    }

    // 1. Validaciones de Autorización y Base de Datos por tipo
    if (kind === 'test' || kind === 'daily_report') {
      const { user, error } = await getAuthenticatedUser(request, env);
      if (error || !user) {
        return json({ error: error || 'Sesion requerida para pruebas.' }, 401);
      }
      if (!isTrustedAdmin(user)) {
        return json({ error: 'Solo los administradores pueden enviar pruebas.' }, 403);
      }
    } else if (kind === 'order') {
      const cleanId = String(orderId || '').trim().toUpperCase();
      const ORDER_ID_RE = /^PED-[A-Z0-9-]{4,40}$/;
      if (!cleanId || !ORDER_ID_RE.test(cleanId)) {
        return json({ error: 'Codigo de pedido invalido.' }, 400);
      }
      const adminClient = await makeClient(env);
      const { data, error } = await adminClient
        .from('helados_sync')
        .select('value')
        .eq('key', `order_${cleanId}`)
        .maybeSingle();
      if (error || !data) {
        return json({ error: 'El pedido no existe en el sistema.' }, 404);
      }
      let authorized = Boolean(submissionKey && data.value?.submissionKey === submissionKey);
      if (!authorized && request.headers.get('Authorization')) {
        const { user } = await getAuthenticatedUser(request, env);
        authorized = Boolean(orderStaffRole(user));
      }
      if (!authorized) return json({ error: 'Enlace de pedido o sesión de operador requerido.' }, 403);
      body.verifiedText = newOrderTelegramText(data.value);
    } else if (kind === 'table_call') {
      const cleanTable = String(table ?? '').trim();
      if (!/^[1-9]\d{0,2}$/.test(cleanTable)) {
        return json({ error: 'Falta el numero de mesa o es invalido.' }, 400);
      }
      const adminClient = await makeClient(env);
      const { data, error } = await adminClient
        .from('helados_sync')
        .select('value')
        .eq('key', `order_call_Mesa_${cleanTable}`)
        .maybeSingle();
      if (error || !data) {
        return json({ error: 'El llamado de mesa no existe.' }, 404);
      }
      // Only a fresh, open, not-yet-notified call may notify staff; replays cannot spam the chat.
      const callAge = Date.now() - Date.parse(data.value?.timestamp || '');
      if (data.value?.resolved || !(callAge >= -60000 && callAge <= 5 * 60 * 1000)) {
        return json({ error: 'El llamado de mesa ya fue atendido o expiró.' }, 409);
      }
      if (data.value?.telegramNotified) {
        return json({ ok: true, deduplicated: true });
      }
      body.verifiedText = `Llamado de mesa ${cleanTable}: ${String(data.value?.request || '').slice(0, 1000)}`;
      body._markNotified = async () => {
        try {
          await adminClient.from('helados_sync').update({
            value: { ...data.value, telegramNotified: true },
            updated_at: new Date().toISOString(),
          }).eq('key', `order_call_Mesa_${cleanTable}`);
        } catch {
          // Best-effort deduplication mark.
        }
      };
    } else if (kind === 'survey') {
      const cleanId = String(orderId || '').trim().toUpperCase();
      const ORDER_ID_RE = /^PED-[A-Z0-9-]{4,40}$/;
      if (!cleanId || !ORDER_ID_RE.test(cleanId)) {
        return json({ error: 'Codigo de pedido invalido.' }, 400);
      }
      const adminClient = await makeClient(env);
      const { data, error } = await adminClient
        .from('helados_sync')
        .select('value')
        .eq('key', `order_${cleanId}`)
        .maybeSingle();
      if (error || !data || !data.value?.survey) {
        return json({ error: 'Pedido o encuesta no encontrados.' }, 404);
      }
      if (!submissionKey || data.value.submissionKey !== submissionKey) return json({ error: 'Enlace privado del pedido requerido.' }, 403);
      body.verifiedText = `Encuesta ${cleanId}: ${data.value.survey.rating}/5 · ${String(data.value.survey.comment || '').slice(0, 500)}`;
    }

    // 2. Construcción de mensaje para 'support' o validación de mensaje de texto
    let finalText = body.verifiedText || text;
    if (kind === 'support') {
      const { phone } = body;
      const cleanName = String(name || 'Anónimo').replace(/<[^>]*>/g, '').trim().slice(0, 80);
      const cleanPhone = String(phone || '').replace(/[^0-9+\s-]/g, '').trim().slice(0, 20);
      const cleanMessage = String(message || '').replace(/<[^>]*>/g, '').trim().slice(0, 1000);

      if (cleanPhone.replace(/\D/g, '').length < 7) {
        return json({ error: 'El número de teléfono es obligatorio y debe ser válido.' }, 400);
      }
      if (!cleanMessage) {
        return json({ error: 'El mensaje de soporte no puede estar vacío.' }, 400);
      }

      // Customer text is plain text: underscores, brackets and asterisks must
      // never cause a failed parse and a second round trip to Telegram.
      finalText = `💬 ¡NUEVO MENSAJE DE CLIENTE!\n\n` +
        `Cliente: ${cleanName}\n` +
        `Teléfono: ${cleanPhone}\n` +
        `Mensaje: ${cleanMessage}\n\n` +
        `Enviado desde la web de la tienda.`;
    }

    if (!finalText || typeof finalText !== 'string') {
      return json({ error: 'Falta el texto del mensaje.' }, 400);
    }
    if (finalText.length > 3500) {
      return json({ error: 'El mensaje es demasiado largo.' }, 413);
    }

    const safeParseMode = ['support', 'order', 'table_call', 'survey'].includes(kind) ? null : (allowedParseModes.has(parse_mode) ? parse_mode : 'Markdown');

    const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = String(env.TELEGRAM_CHAT_ID || '').trim();

    if (!token || !chatId) {
      return json({ error: 'Telegram no está configurado en el servidor.' }, 503);
    }

    let { response, payload, rawText } = await sendTelegramMessage({
      token,
      chatId,
      text: finalText,
      parseMode: safeParseMode,
    });

    if (safeParseMode && !response.ok && markdownParseError(payload.description)) {
      ({ response, payload, rawText } = await sendTelegramMessage({
        token,
        chatId,
        text: finalText,
        parseMode: null,
      }));
    }

    if (!response.ok || payload.ok !== true) {
      const telegramError =
        payload.description ||
        rawText ||
        response.statusText ||
        'No se pudo enviar el mensaje a Telegram.';

      return json(
        { error: `Telegram API ${response.status}: ${telegramError}` },
        502
      );
    }

    if (typeof body._markNotified === 'function') await body._markNotified();
    if (kind === 'support') {
      await sendNtfy(env, {
        title: `💬 Soporte web · ${String(name || 'Cliente').slice(0, 40)}`,
        body: finalText.slice(0, 400),
        url: '/#admin',
        requireInteraction: true,
      });
    }

    return json({ ok: true });
  } catch (err) {
    if (err?.name === 'AbortError' || /timeout/i.test(String(err?.message || err))) {
      return json({ error: 'Telegram está tardando en confirmar la entrega. Espera un momento antes de reintentar.' }, 504);
    }
    console.error('telegram failed:', err);
    return json({ error: 'No se pudo enviar el mensaje. Intenta nuevamente.' }, 500);
  }
}
