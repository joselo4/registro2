// Use four digits first. A collision must never overwrite or recycle another receipt.
// Expand the number space on retries so a full short series cannot stop checkout.
export const generateOrderId = (existing = [], collision = 0) => {
  if (!globalThis.crypto?.getRandomValues) throw new Error('Actualiza el navegador para generar un código seguro.');
  const used = new Set(existing.map(order => order.id));
  const value = new Uint32Array(1);
  for (let width = Math.min(6, 4 + collision); width <= 6; width++) {
    const range = 10 ** width;
    const limit = Math.floor(2 ** 32 / range) * range;
    for (let attempt = 0; attempt < 16; attempt++) {
      globalThis.crypto.getRandomValues(value);
      if (value[0] >= limit) continue;
      const id = 'PED-' + String(value[0] % range).padStart(width, '0');
      if (!used.has(id)) return id;
    }
  }
  throw new Error('No se pudo generar un código de pedido. Vuelve a intentarlo.');
};

export const trackingCode = id => String(id || '').replace(/^PED-(\d{4,6})$/, '$1');
export const displayOrderCode = id => trackingCode(id).replace(/^(\d{3})(\d{3})$/, '$1 $2');

export const normalizeOrderCode = value => {
  const clean = String(value || '').toUpperCase().replace(/\s+/g, '').replace(/^#/, '');
  const digits = clean.replace(/^PED-?/, '').replace(/-/g, '');
  if (/^\d{4,6}$/.test(digits)) return `PED-${digits}`;
  if (/^(PED|ORD|FIS)-/.test(clean)) return clean;
  const short = clean.replace(/-/g, '');
  if (/^[A-Z]{3}\d{3}$/.test(short)) return `PED-${short.slice(0, 3)}-${short.slice(3)}`;
  return clean.length >= 3 ? `PED-${clean}` : clean;
};

// A transport error may mean the first insert succeeded. Only a confirmed ID
// conflict allows a new code, and the caller persists it before the next POST.
export async function submitWithAvailableCode(order, submit, onRetry, existing = []) {
  let current = order;
  for (let attempt = 1; ; attempt++) {
    try {
      return await submit(current);
    } catch (error) {
      if (error?.status !== 409 || error.step !== 'code_conflict' || attempt > 3) throw error;
      current = { ...current, id: generateOrderId(existing, attempt), submissionKey: globalThis.crypto.randomUUID?.() };
      onRetry?.(current);
    }
  }
}
