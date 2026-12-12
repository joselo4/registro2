export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

export const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

const roleLabels = new Map(Object.entries({ administrador: 'Administrador', admin: 'Administrador', operador: 'Operador', vendedor: 'Vendedor', cocina: 'Cocina', repartidor: 'Repartidor', cajero: 'Cajero', mozo: 'Mozo' }));

export const normalizeRole = (value, fallback = 'Vendedor') => roleLabels.get(String(value || '').trim().toLowerCase()) ?? fallback;

export const fail = (status, step, error) => json({ ok: false, step, error }, status);

export const sameOriginRequest = (request) => {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(request.url);
    if (originUrl.origin === requestUrl.origin) return true;
    if (['https://localhost', 'capacitor://localhost'].includes(origin)) return true;

    const isLocalRequest = ['localhost', '127.0.0.1', '::1'].includes(requestUrl.hostname);
    const trustedLocalOrigins = new Set([
      'http://localhost',
      'https://localhost',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]);
    if (isLocalRequest && trustedLocalOrigins.has(originUrl.origin)) return true;

    return originUrl.protocol === 'capacitor:' && originUrl.hostname === 'localhost';
  } catch {
    return false;
  }
};

export const getSupabaseConfig = (env) => {
  const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { supabaseUrl, serviceRoleKey };
};

export const createAdminClient = async (env) => {
  const { supabaseUrl, serviceRoleKey } = getSupabaseConfig(env);
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Supabase admin no esta configurado en el servidor.');
  }
  if (!/^https?:\/\/.+/i.test(supabaseUrl)) {
    throw new Error('SUPABASE_URL debe empezar con http:// o https://.');
  }

  const { createClient } = await import('@supabase/supabase-js');
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
};

export const getBearerToken = (request) => {
  const authHeader = request.headers.get('Authorization') || '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
};

export const getAuthenticatedUser = async (request, env) => {
  const accessToken = getBearerToken(request);
  if (!accessToken) return { user: null, error: 'Falta el token de sesion.' };

  const adminClient = await createAdminClient(env);
  const { data, error } = await adminClient.auth.getUser(accessToken);
  if (error || !data?.user) {
    return { user: null, error: error?.message || 'No se pudo validar la sesion.' };
  }
  if (!await hasActiveStaffRecord(adminClient, data.user)) {
    return { user: null, error: 'La cuenta no tiene un rol activo.' };
  }
  return { user: data.user, adminClient };
};

export const trustedRole = (user) => normalizeRole(user?.app_metadata?.role || '', '');

export const hasActiveStaffRecord = async (client, user) => {
  if (!user || !trustedRole(user) || String(user.app_metadata?.status || '').toLowerCase().includes('suspend')) return false;
  const { data, error } = await client.from('helados_sync').select('value').eq('key', 'staff_users').maybeSingle();
  if (error || !Array.isArray(data?.value)) return false;
  const match = data.value.find(item =>
    (user.id && String(item.id) === String(user.id)) ||
    (user.email && normalizeEmail(item.email) === normalizeEmail(user.email))
  );
  return Boolean(match && String(match.status || 'Activo').trim().toLowerCase() === 'activo' && normalizeRole(match.role, '') === trustedRole(user));
};

export const isTrustedAdmin = (user) =>
  !String(user?.app_metadata?.status || '').toLowerCase().includes('suspend') &&
  trustedRole(user) === 'Administrador';

export const isTrustedStaff = (user) => {
  const role = trustedRole(user).toLowerCase();
  return !String(user?.app_metadata?.status || '').toLowerCase().includes('suspend') &&
    (isTrustedAdmin(user) || role === 'vendedor');
};

// Identifies a raster image from its first bytes; the browser-supplied type is not trusted.
// SVG and anything else is refused because the public bucket would serve it as a page.
export const sniffImageType = (bytes) => {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const ascii = (start, end) => String.fromCharCode(...b.slice(start, end));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (ascii(0, 4) === 'GIF8') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return 'image/avif';
  return null;
};

// Best-effort burst limit per connection for public endpoints that notify staff.
// Counters live in this server instance only, so a Cloudflare rate-limiting rule
// is still the durable defence; this stops a single client from flooding the chat.
const recentHits = new Map();
export const tooManyRequests = (request, bucket, max, windowMs, now = Date.now(), distinctId = null) => {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Real-IP') || '';
  if (!ip) return false;
  const key = `${bucket}:${ip}`;
  const hits = (recentHits.get(key) || []).filter(hit => now - hit.time < windowMs);
  // Reopening the same status page does not count as looking up another order.
  if (distinctId !== null && hits.some(hit => hit.id === distinctId)) return false;
  if (hits.length >= max) {
    recentHits.set(key, hits);
    return true;
  }
  hits.push({ time: now, id: distinctId });
  recentHits.set(key, hits);
  if (recentHits.size > 5000) recentHits.delete(recentHits.keys().next().value);
  return false;
};

// Reads a JSON body without buffering more than `limit` bytes, so a public endpoint
// cannot be made to hold a huge upload in memory. Invalid JSON gives `fallback`.
export async function readJsonLimited(request, limit = 16000, fallback = null) {
  if (Number(request.headers.get('Content-Length')) > limit) return { tooLarge: true };
  const reader = request.body?.getReader?.();
  if (!reader) return { body: fallback };
  const decoder = new TextDecoder();
  let size = 0;
  let raw = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } catch {
    return { body: fallback };
  } finally {
    try { reader.releaseLock(); } catch { /* already released */ }
  }
  try { return { body: JSON.parse(raw) }; } catch { return { body: fallback }; }
}
