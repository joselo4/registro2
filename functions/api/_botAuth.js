import { getBearerToken } from './_security.js';

// The WhatsApp bot and this site share one secret (BOT_SECRET, created in the bot panel).
// Comparing SHA-256 digests keeps the check constant-time regardless of the token length.
const digest = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text))));

export async function sameSecret(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

export const botSecret = (env) => String(env?.BOT_SECRET || '').trim();

export async function isBotRequest(request, env) {
  const secret = botSecret(env);
  const token = getBearerToken(request);
  if (secret.length < 32 || !token) return false;
  return sameSecret(token, secret);
}

// The bot's errors are sent on as 4xx: Cloudflare may replace a 502/504 body with its own page,
// and then the panel could only say «No se pudo hablar con el bot».
export const botStatus = (status) => (status >= 500 ? 424 : status);
export function botDetail(data, status) {
  const detail = data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail.trim().slice(0, 400);
  if (Array.isArray(detail)) return `El bot no entendió la solicitud: ${detail.map(d => d?.msg).filter(Boolean).join('; ').slice(0, 300)}`;
  return `El bot rechazó la solicitud (error ${status}).`;
}
