export async function onRequest(context) {
  const url = new URL(context.request.url);
  const path = url.pathname;

  // 0. Canonical domain redirect: ensure www.pideanda.com
  if (url.hostname === 'pideanda.com') {
    url.hostname = 'www.pideanda.com';
    return Response.redirect(url.toString(), 301);
  }

  if (path.includes('.env') || path.includes('.git') || (path.includes('.well-known') && path !== '/.well-known/security.txt')) {
    return new Response('Not Found', { status: 404 });
  }

  if (['TRACE', 'TRACK'].includes(context.request.method)) {
    return new Response('Method Not Allowed', { status: 405 });
  }

  // 1. Block forbidden/arbitrary admin and dashboard paths that are not real pages
  const forbiddenPaths = [
    '/admin',
    '/admin/api',
    '/dashboard/api',
  ];

  if (forbiddenPaths.includes(path) || path.startsWith('/admin/') || path.startsWith('/dashboard/')) {
    return new Response('Not Found', { status: 404 });
  }

  // 2. Validate API routes and handle CORS
  if (path.startsWith('/api/')) {
    const validApiRoutes = [
      '/api/admin-auth-user',
      '/api/order',
      '/api/r2-upload',
      '/api/r2',
      '/api/table-call',
      '/api/telegram',
      '/api/ga4-report',
      '/api/track',
      '/api/store-report',
      '/api/push',
      '/api/catalog',
      '/api/coupon',
      '/api/bot',
      '/api/bot-chats',
      '/api/bot-panel',
      '/api/bot-admin',
      '/api/app-release',
      '/api/audit-log',
      '/api/inventory',
      '/api/supply',
      '/api/agenda',
      '/api/credit',
      '/api/reservas',
      '/api/pos',
      '/api/growth',
      '/api/routes',
      '/api/layout'
    ];

    if (!validApiRoutes.includes(path)) {
      return new Response(JSON.stringify({ error: 'Not Found' }), {
        status: 404,
        headers: { 
          'Content-Type': 'application/json; charset=utf-8' 
        }
      });
    }

    // CORS handling for API routes
    const origin = context.request.headers.get('Origin');
    const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    const allowedOrigins = [
      'https://pideanda.com',
      'https://www.pideanda.com',
      'https://localhost',
      'capacitor://localhost',
      ...(isLocalHost ? ['http://localhost', 'http://localhost:5173', 'http://127.0.0.1:5173'] : []),
    ];

    let isAllowedOrigin = false;
    if (origin) {
      try {
        const originUrl = new URL(origin);
        isAllowedOrigin = allowedOrigins.includes(origin) || originUrl.origin === url.origin;
      } catch {
        isAllowedOrigin = false;
      }
    }

    // Handle CORS preflight (OPTIONS)
    if (context.request.method === 'OPTIONS') {
      if (isAllowedOrigin) {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': origin,
            'Vary': 'Origin',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, PUT, DELETE',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            'Access-Control-Max-Age': '86400',
            'X-XSS-Protection': '0',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
            'Referrer-Policy': 'strict-origin-when-cross-origin',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()'
          }
        });
      } else {
        return new Response(null, { 
          status: 204,
          headers: {
            'Vary': 'Origin',
            'X-XSS-Protection': '0',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
            'Referrer-Policy': 'strict-origin-when-cross-origin',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()'
          }
        });
      }
    }

    // Proceed to actual handler
    const response = await context.next();
    const newResponse = new Response(response.body, response);

    // Inject Security headers to dynamic response
    newResponse.headers.set('X-XSS-Protection', '0');
    newResponse.headers.set('X-Content-Type-Options', 'nosniff');
    newResponse.headers.set('X-Frame-Options', 'DENY');
    newResponse.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    newResponse.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    newResponse.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()');
    if (!newResponse.headers.has('Content-Security-Policy')) {
      newResponse.headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    }
    newResponse.headers.delete('X-Powered-By');

    // Inject CORS header to response if origin is allowed
    if (isAllowedOrigin) {
      newResponse.headers.set('Access-Control-Allow-Origin', origin);
    }
    newResponse.headers.append('Vary', 'Origin');

    return newResponse;
  }

  // Otherwise, proceed to the static assets (standard page loads/refresh)
  const response = await context.next();
  const isHtml = response.headers.get('Content-Type')?.includes('text/html');
  // An SPA fallback must never be served as JavaScript or CSS after a deploy.
  if (isHtml && /\.(?:m?js|css)$/i.test(path)) {
    return new Response('Archivo no encontrado. Recarga la tienda.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  const newResponse = new Response(response.body, response);
  if (isHtml) newResponse.headers.set('Cache-Control', 'no-cache');
  newResponse.headers.set('X-XSS-Protection', '0');
  newResponse.headers.set('X-Content-Type-Options', 'nosniff');
  newResponse.headers.set('X-Frame-Options', 'DENY');
  newResponse.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  newResponse.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  newResponse.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()');
  newResponse.headers.delete('X-Powered-By');
  return newResponse;
}
