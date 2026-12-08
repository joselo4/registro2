import { supabase } from './supabaseClient';
import { apiUrl, currentSession } from './apiClient';

// Calls /api/bot-chats with the operator's Supabase session. The bot secret stays on the server.
async function authHeader() {
  const session = await currentSession(supabase);
  if (!session?.access_token) throw new Error('Tu sesión venció. Inicia sesión nuevamente.');
  return { Authorization: `Bearer ${session.access_token}` };
}

export async function botChats(op, { params = {}, body, timeoutMs = 20000 } = {}) {
  const query = new URLSearchParams({ op, ...params });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(apiUrl(`/api/bot-chats?${query}`), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(await authHeader()), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) {
      const error = new Error(payload?.error || `No se pudo hablar con el bot de WhatsApp (error ${response.status}). Intenta de nuevo en un momento.`);
      error.status = response.status;
      throw error;
    }
    return payload.data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('El bot tardó en responder. Revisa tu conexión.', { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const SAFE_INLINE_BLOB_TYPES = new Set([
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
  'application/pdf',
]);

// Images and audio come through the same proxy; <img> cannot send the session, so fetch a blob.
// Never create a same-origin blob URL with an executable type (HTML, SVG, XML).
export async function botMediaInfo(mediaId) {
  const response = await fetch(apiUrl(`/api/bot-chats?${new URLSearchParams({ op: 'media', id: mediaId })}`), { headers: await authHeader(), cache: 'no-store' });
  if (!response.ok) throw new Error('No se pudo abrir el archivo.');
  const rawBlob = await response.blob();
  const mime = String(rawBlob.type || '').split(';')[0].trim().toLowerCase();
  const safeInline = SAFE_INLINE_BLOB_TYPES.has(mime);
  const blob = safeInline ? rawBlob : new Blob([rawBlob], { type: 'application/octet-stream' });
  return { url: URL.createObjectURL(blob), type: blob.type, safeInline };
}

export async function botMediaUrl(mediaId) {
  return (await botMediaInfo(mediaId)).url;
}

export const waitingForReply = chat => chat?.modo === 'humano' && Boolean(chat.motivo) && !/^(Lo tomó|Atendido)/.test(chat.motivo);
export const hasPhone = wa => /^\d{6,20}$/.test(String(wa || ''));
export const phoneLabel = wa => (!hasPhone(wa) ? 'Usuario de WhatsApp (sin número)'
  : String(wa).startsWith('51') && String(wa).length === 11 ? `+51 ${String(wa).slice(2, 5)} ${String(wa).slice(5, 8)} ${String(wa).slice(8)}` : `+${wa}`);
export const newSendId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);
