import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { fail, getAuthenticatedUser, isTrustedStaff, json, sameOriginRequest, sniffImageType } from './_security.js';

const cleanPrefix = (value) => {
  const cleaned = String(value || 'productos')
    .trim()
    .replace(/[^a-z0-9/_-]/gi, '')
    .replace(/^\/+|\/+$/g, '') || 'productos';
  return cleaned.toLowerCase().split('/')[0] === 'app' ? 'productos' : cleaned;
};

export async function onRequestPost({ request, env }) {
  try {
    if (!sameOriginRequest(request)) return fail(403, 'origin', 'Origen no permitido.');
    const { user, error } = await getAuthenticatedUser(request, env);
    if (error || !user) return fail(401, 'auth', error || 'Sesion requerida.');
    if (!isTrustedStaff(user)) return fail(403, 'authz', 'No tienes permiso para subir imagenes.');

    // Refuse oversized uploads before buffering them.
    if (Number(request.headers.get('Content-Length')) > 6 * 1024 * 1024) return json({ error: 'La imagen no puede superar 5 MB.' }, 413);
    const formData = await request.formData();
    const file = formData.get('file');
    const prefix = cleanPrefix(formData.get('prefix'));

    if (!file || typeof file.arrayBuffer !== 'function') {
      return json({ error: 'No se recibió un archivo válido.' }, 400);
    }

    if (Number(file.size || 0) > 5 * 1024 * 1024) {
      return json({ error: 'La imagen no puede superar 5 MB.' }, 413);
    }
    const body = new Uint8Array(await file.arrayBuffer());
    const contentType = sniffImageType(body);
    if (!contentType) {
      return json({ error: 'Solo se permiten imágenes JPG, PNG, WebP, GIF o AVIF.' }, 400);
    }

    const cleanName = String(file.name || 'imagen')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '_')
      .substring(0, 20) || 'imagen';
    const extension = contentType === 'image/jpeg' ? 'jpg' : contentType.split('/')[1];
    const key = `${prefix}/${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${cleanName}.${extension}`;

    // Prefer native Cloudflare R2 binding when available (faster and avoids S3 signing overhead).
    if (env.HELADERIA_BUCKET && typeof env.HELADERIA_BUCKET.put === 'function') {
      await env.HELADERIA_BUCKET.put(key, body, { httpMetadata: { contentType } });
      const baseUrl = String(env.R2_PUBLIC_URL || env.CLOUDFLARE_PUBLIC_URL || 'https://imagenes.pideanda.com').replace(/\/+$/, '');
      return json({ ok: true, url: `${baseUrl}/${key}` });
    }

    const accountId = env.R2_ACCOUNT_ID;
    const accessKeyId = env.R2_ACCESS_KEY_ID;
    const secretAccessKey = env.R2_SECRET_ACCESS_KEY;
    const bucketName = env.R2_BUCKET_NAME;
    const publicUrl = env.R2_PUBLIC_URL;

    if (!accountId || !accessKeyId || !secretAccessKey || !bucketName || !publicUrl) {
      return json({ error: 'R2 no está configurado en el servidor.' }, 503);
    }

    const s3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });

    await s3Client.send(
      new PutObjectCommand({
        Bucket: bucketName,
        Key: key,
        Body: body,
        ContentType: contentType,
      })
    );

    const baseUrl = String(publicUrl).replace(/\/+$/, '');
    return json({ ok: true, url: `${baseUrl}/${key}` });
  } catch (err) {
    console.error('r2-upload failed:', err);
    return json({ error: 'No se pudo subir la imagen. Intenta nuevamente.' }, 500);
  }
}
