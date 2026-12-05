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
