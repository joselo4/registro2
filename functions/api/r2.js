import { fail, getAuthenticatedUser, isTrustedStaff, sameOriginRequest, sniffImageType } from './_security.js';

const ALLOWED_PREFIXES = new Set(['productos', 'sabores', 'toppings', 'bases', 'packs', 'paletas', 'tienda', 'banners', 'carritos']);

const safePrefix = (value) => {
  const first = String(value || 'productos').trim().toLowerCase().replace(/^\/+/, '').split('/')[0].replace(/[^a-z0-9_-]/g, '');
  return ALLOWED_PREFIXES.has(first) ? first : 'productos';
};

export async function onRequestPost(context) {
  try {
    if (!sameOriginRequest(context.request)) return fail(403, 'origin', 'Origen no permitido.');
    const { user, error } = await getAuthenticatedUser(context.request, context.env);
    if (error || !user) return fail(401, 'auth', error || 'Sesion requerida.');
    if (!isTrustedStaff(user)) return fail(403, 'authz', 'No tienes permiso para subir imagenes.');

    // 1. Validar que la vinculación del Bucket exista en el panel de Cloudflare
    // Usaremos "HELADERIA_BUCKET" como el nombre de la variable nativa
    const BUCKET = context.env.HELADERIA_BUCKET;

    if (!BUCKET) {
      return new Response(
        JSON.stringify({ error: "Error: El bucket 'HELADERIA_BUCKET' no está vinculado en el panel de Cloudflare." }), 
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    // 2. Recibir el archivo enviado desde tu formulario (Frontend)
    const formData = await context.request.formData();
    const archivo = formData.get("file"); // El frontend debe enviar el archivo bajo el nombre "file"
    
    if (!archivo) {
      return new Response(
        JSON.stringify({ error: "Error: No se recibió ningún archivo en la petición." }), 
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
    if (Number(archivo.size || 0) > 5 * 1024 * 1024) {
      return new Response(
        JSON.stringify({ error: "Error: La imagen no puede superar 5 MB." }),
        { status: 413, headers: { "Content-Type": "application/json" } }
      );
    }
    // The real format comes from the file's bytes, never from the browser's claim.
    const contenido = new Uint8Array(await archivo.arrayBuffer());
    const tipoReal = sniffImageType(contenido);
    if (!tipoReal) {
      return new Response(
        JSON.stringify({ error: "Error: Solo se permiten imágenes JPG, PNG, WebP, GIF o AVIF." }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    // 3. Generar siempre una ruta única en servidor y extensión derivada del tipo real.
    // Así ningún operador puede sobrescribir APKs (app/*) ni otros archivos del bucket.
    const prefijo = safePrefix(formData.get("prefix") || formData.get("name"));
    const baseLimpia = String(archivo.name || "imagen")
      .toLowerCase()
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-z0-9_-]/g, "_")
      .slice(0, 24) || "imagen";
    const extension = tipoReal === 'image/jpeg' ? 'jpg' : tipoReal.split('/')[1];
    const token = crypto.randomUUID().slice(0, 8);
    const nombreFinal = `${prefijo}/${Date.now()}_${token}_${baseLimpia}.${extension}`;

    // 4. Subir el archivo directamente a tu almacenamiento de Cloudflare R2
    await BUCKET.put(nombreFinal, contenido, {
      httpMetadata: {
        contentType: tipoReal,
      }
    });

    // 5. Construir la URL pública final de la imagen
    // Si configuraste CLOUDFLARE_PUBLIC_URL en el panel, la usará; si no, usa la tuya por defecto
    const urlPublicaBase = context.env.CLOUDFLARE_PUBLIC_URL || "https://imagenes.pideanda.com";
    const urlFinalImagen = `${urlPublicaBase.replace(/\/$/, "")}/${nombreFinal}`;

    // 6. Responder al Frontend con el éxito y la URL de la imagen
    return new Response(
      JSON.stringify({
        exito: true,
        mensaje: "Imagen guardada correctamente en el almacenamiento de heladería",
        nombreArchivo: nombreFinal,
        url: urlFinalImagen
      }),
      { 
        status: 200, 
        headers: { 
          "Content-Type": "application/json"
        } 
      }
    );

  } catch (error) {
    console.error('r2 upload failed:', error);
    return new Response(
      JSON.stringify({ error: "No se pudo guardar la imagen. Intenta nuevamente." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}

