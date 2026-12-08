import { createAdminClient, fail, getAuthenticatedUser, isTrustedAdmin, json, sameOriginRequest } from './_security.js';

// Updates for the Android operators app, managed from the admin panel:
//   GET                    → public: the version phones should have (and the recent history)
//   POST multipart         → admin: publish a new APK (stored in R2) and offer it to every phone
//   POST {action:'withdraw', versionCode} → admin: stop offering a version; the previous one is current again
// Android never installs a lower versionCode over a higher one, so a bad release is fixed by
// withdrawing it (phones that did not update keep the good one) and publishing a corrected build.

const KEY = 'app_release';
const MAX_APK = 80 * 1024 * 1024;
const publicBase = (env) => String(env.CLOUDFLARE_PUBLIC_URL || 'https://imagenes.pideanda.com').replace(/\/$/, '');

export const isApk = (bytes) => {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (!(b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04)) return false;   // ZIP
  const tail = new TextDecoder('latin1').decode(b.slice(Math.max(0, b.length - 4 * 1024 * 1024)));
  return tail.includes('AndroidManifest.xml') && tail.includes('classes');
};

export function nextReleaseState(state, release) {
  const history = [release, ...(state?.history || []).filter(item => item.versionCode !== release.versionCode)].slice(0, 10);
  return { current: release, history };
}

export function withdrawState(state, versionCode) {
  const history = (state?.history || []).map(item => item.versionCode === versionCode ? { ...item, withdrawn: true } : item);
  const current = history.find(item => !item.withdrawn) || null;
  return { current, history };
}

async function readState(client) {
  const { data, error } = await client.from('helados_sync').select('value').eq('key', KEY).maybeSingle();
  if (error) throw new Error('No se pudo leer la versión publicada.');
  return data?.value || { current: null, history: [] };
}

async function writeState(client, value) {
  const { error } = await client.from('helados_sync').upsert({ key: KEY, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw new Error('No se pudo guardar la versión publicada.');
}

async function sha256(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash].map(x => x.toString(16).padStart(2, '0')).join('');
}

export const publicReleaseView = (item, { includeSha256 = false } = {}) => {
  if (!item || typeof item !== 'object') return null;
  const hidden = new Set(includeSha256 ? ['publishedBy'] : ['publishedBy', 'sha256']);
  return Object.fromEntries(Object.entries(item).filter(([key]) => !hidden.has(key)));
};

export async function onRequestGet({ env }, makeClient = createAdminClient) {
  try {
    const state = await readState(await makeClient(env));
    return json({
      ok: true,
      current: publicReleaseView(state.current, { includeSha256: true }),
      history: (state.history || []).map(item => publicReleaseView(item)),
    });
  } catch (err) {
    return fail(502, 'read', err.message || 'No se pudo leer la versión.');
  }
}

export async function onRequestPost({ request, env }, makeClient = createAdminClient) {
  try {
    if (!sameOriginRequest(request)) return fail(403, 'origin', 'Origen no permitido.');
    const { user, adminClient, error } = await getAuthenticatedUser(request, env);
    if (!user) return fail(401, 'auth', error || 'Inicia sesión.');
    if (!isTrustedAdmin(user)) return fail(403, 'auth', 'Solo un administrador puede publicar la app.');
    const client = adminClient || await makeClient(env);
    const type = request.headers.get('Content-Type') || '';

    if (type.includes('application/json')) {
      const body = await request.json().catch(() => null);
      if (body?.action !== 'withdraw' || !Number.isInteger(body.versionCode)) return fail(400, 'input', 'Solicitud inválida.');
      const next = withdrawState(await readState(client), body.versionCode);
      await writeState(client, next);
      return json({ ok: true, ...next });
    }

    const BUCKET = env.HELADERIA_BUCKET;
    if (!BUCKET) return fail(503, 'config', "Falta vincular el bucket 'HELADERIA_BUCKET' en Cloudflare.");
    const form = await request.formData();
    const file = form.get('file');
    const versionCode = Number(form.get('versionCode'));
    const versionName = String(form.get('versionName') || '').trim().slice(0, 20);
    const notes = String(form.get('notes') || '').trim().slice(0, 600);
    const required = String(form.get('required') || '') === 'true';
    if (!file || typeof file.arrayBuffer !== 'function') return fail(400, 'input', 'Adjunta el archivo APK.');
    if (Number(file.size || 0) > MAX_APK) return fail(413, 'input', 'El APK supera 80 MB.');
    if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2100000000) return fail(400, 'input', 'Código de versión inválido (número entero, el versionCode del APK).');
    if (!/^[0-9][0-9A-Za-z.-]{0,19}$/.test(versionName)) return fail(400, 'input', 'Nombre de versión inválido (ej.: 1.2).');
    const state = await readState(client);
    const highest = Math.max(0, ...(state.history || []).map(item => item.versionCode));
    if (versionCode <= highest) return fail(409, 'version', `El código de versión debe ser mayor que ${highest}: Android no instala versiones con un número menor o igual.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isApk(bytes)) return fail(400, 'input', 'El archivo no es un APK de Android válido.');
    const name = `app/friozo-operadores-${versionCode}.apk`;
    await BUCKET.put(name, bytes, {
      httpMetadata: { contentType: 'application/vnd.android.package-archive', contentDisposition: `attachment; filename="friozo-operadores-${versionName}.apk"` },
    });
    const release = {
      versionCode, versionName, notes, required,
      url: `${publicBase(env)}/${name}`,
      size: bytes.length,
      sha256: await sha256(bytes),
      publishedAt: new Date().toISOString(),
      publishedBy: user.email || '',
    };
    const next = nextReleaseState(state, release);
    await writeState(client, next);
    return json({ ok: true, ...next });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error inesperado.' }, 500);
  }
}
