import { Capacitor } from '@capacitor/core';

export function apiUrl(path) {
  const base = Capacitor.isNativePlatform() ? (import.meta.env.VITE_API_BASE_URL || 'https://www.pideanda.com') : '';
  return `${base.replace(/\/$/, '')}${path}`;
}

export function trackingUrl(id, token = '') {
  const base = Capacitor.isNativePlatform()
    ? (import.meta.env.VITE_API_BASE_URL || 'https://www.pideanda.com')
    : (typeof window !== 'undefined' ? window.location.origin : 'https://www.pideanda.com');
  const cleanBase = String(base).replace(/\/+$/, '');
  const baseLink = `${cleanBase}/?track=${encodeURIComponent(id)}`;
  return token ? `${baseLink}&token=${encodeURIComponent(token)}` : baseLink;
}

export async function requestOrder(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(apiUrl(path), { ...options, signal: controller.signal, cache: 'no-store' });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok || !payload.order?.id) {
      const error = new Error(payload?.error || 'No se pudo confirmar el pedido con la tienda. Comprueba tu conexión e inténtalo de nuevo.');
      error.status = response.status;
      error.step = payload?.step;
      throw error;
    }
    return payload.order;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('La tienda tardó en responder. Conservamos tu pedido para reintentar sin duplicarlo.', { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function createOrder(order) {
  const saved = await requestOrder('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: order.id, order }) });
  if (saved.id !== order.id || (order.submissionKey && saved.submissionKey !== order.submissionKey)) {
    throw new Error('La respuesta no corresponde a tu pedido. Conservamos tu carrito para reintentar.');
  }
  return saved;
}
// Cancels an unconfirmed order with its private receipt so it can be fixed and resent.
export const correctOrder = (id, submissionKey) => requestOrder('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'customer_correct', id, submissionKey }) });
export const readOrder = (id, token = '') => requestOrder(`/api/order?id=${encodeURIComponent(id)}`,
  token ? { headers: { Authorization: `Receipt ${token}` } } : {});

// Last resort when the auth client does not answer: the session it saved in
// this browser, used only while its token is still valid.
function storedSession(client) {
  try {
    const key = client?.auth?.storageKey;
    const saved = key ? JSON.parse(globalThis.localStorage?.getItem(key) || 'null') : null;
    const session = saved?.currentSession || saved;
    if (!session?.access_token) return null;
    if (Number(session.expires_at) && Number(session.expires_at) * 1000 < Date.now() + 30000) return null;
    return session;
  } catch {
    return null;
  }
}

// A stuck auth client must never freeze the panel: wait a few seconds, then
// fall back to the session saved in this browser, else report it clearly.
export async function currentSession(client, timeoutMs = 6000) {
  try {
    const result = await Promise.race([
      client.auth.getSession(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('La sesión no respondió. Recarga la página e inténtalo de nuevo.')), timeoutMs)),
    ]);
    return result?.data?.session || null;
  } catch (error) {
    const saved = storedSession(client);
    if (saved) return saved;
    throw error;
  }
}

export async function updateOrder(client, previous, order) {
  const session = await currentSession(client);
  if (!session?.access_token) throw new Error('Tu sesión venció. Inicia sesión nuevamente.');
  return requestOrder('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ action: 'update', previous, order }) });
}

export async function createOperatorOrder(client, order) {
  const session = await currentSession(client);
  if (!session?.access_token) throw new Error('Tu sesión venció. Inicia sesión nuevamente.');
  return requestOrder('/api/order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ action: 'create_operator', order }),
  });
}

export async function fetchOperatorOrders(session) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(apiUrl('/api/order?scope=operations'), { headers: { Authorization: `Bearer ${session.access_token}` }, signal: controller.signal, cache: 'no-store' });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok || !Array.isArray(payload.orders)) throw new Error(payload?.error || `El servidor de pedidos no respondió correctamente (código ${response.status}).`);
    const orders = payload.orders;
    if (Array.isArray(payload.staffUsers)) {
      Object.defineProperty(orders, 'staffUsers', { value: payload.staffUsers, enumerable: false });
    }
    if (payload.staffPermissions && typeof payload.staffPermissions === 'object') {
      Object.defineProperty(orders, 'staffPermissions', { value: payload.staffPermissions, enumerable: false });
    }
    return orders;
  } finally { clearTimeout(timer); }
}

// Asks the server about one coupon code; the full coupon list is not public.
export async function checkCoupon(code) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(apiUrl('/api/coupon'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      signal: controller.signal,
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => null);
    if (response.ok && payload?.ok && payload.coupon) return { coupon: payload.coupon };
    return { error: payload?.error || 'Cupón inválido o expirado.', unreachable: !payload };
  } catch {
    return { error: 'No pudimos comprobar el cupón. Revisa tu conexión e intenta otra vez.', unreachable: true };
  } finally {
    clearTimeout(timer);
  }
}
