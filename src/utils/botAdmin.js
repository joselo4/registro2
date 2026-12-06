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
      const error = new Error(payload?.error || 'No se pudo hablar con el bot de WhatsApp.');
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

// After the shop saves its menu, ask the bot to read it now instead of waiting for its next check.
let syncTimer = null;
export function syncBotMenuSoon() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    botAdmin('POST', '/api/carta/sincronizar', { timeoutMs: 70000 }).catch(() => {});
  }, 4000);
}

export { soles, fieldOptions, settingsChanges, splitPhrases } from './botAdminFormat.js';
