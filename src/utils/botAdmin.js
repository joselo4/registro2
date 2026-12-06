import { supabase } from './supabaseClient';
import { apiUrl, currentSession } from './apiClient';

// Native «Bot WhatsApp» module → /api/bot-admin (the bot key never reaches the browser).
export async function botAdmin(method, path, { query, body, timeoutMs = 25000 } = {}) {
  const session = await currentSession(supabase);
  if (!session?.access_token) throw new Error('Tu sesión venció. Inicia sesión nuevamente.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(apiUrl('/api/bot-admin'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, path, query, body }),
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

// A WhatsApp order changed here: the bot tells the customer now instead of at its next check.
let notifyTimer = null;
export function notifyBotOrderChange() {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    botAdmin('POST', '/api/pedidos/sincronizar-web', { timeoutMs: 30000 }).catch(() => {});
  }, 800);
}

// After the shop saves its menu, ask the bot to read it soon instead of waiting for its next check.
let syncTimer = null;
export function syncBotMenuSoon() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    botAdmin('POST', '/api/carta/sincronizar', { timeoutMs: 70000 }).catch(() => {});
  }, 35000);                       // the public menu is cached ~30 s at the edge: read it after that
}

export { soles, fieldOptions, settingsChanges, splitPhrases, normalizePhrase, phraseConflicts, probeVerdict } from './botAdminFormat.js';
