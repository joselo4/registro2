// Six digits on the receipt. Keep the database prefix and private token separate.
export const generateOrderId = (existing = []) => {
  if (!globalThis.crypto?.getRandomValues) throw new Error('Actualiza el navegador para generar un código seguro.');
  const used = new Set(existing.map(order => order.id));
  const range = 1_000_000;
  const limit = Math.floor(2 ** 32 / range) * range;
  const value = new Uint32Array(1);
  for (let attempt = 0; attempt < 32; attempt++) {
    globalThis.crypto.getRandomValues(value);
    if (value[0] >= limit) continue;
    const id = 'PED-' + String(value[0] % range).padStart(6, '0');
    if (!used.has(id)) return id;
  }
  throw new Error('No se pudo generar un código de pedido. Vuelve a intentarlo.');
};

export const trackingCode = id => String(id || '').replace(/^PED-(\d{6})$/, '$1');
export const displayOrderCode = id => trackingCode(id).replace(/^(\d{3})(\d{3})$/, '$1 $2');

export const normalizeOrderCode = value => {
  const clean = String(value || '').toUpperCase().replace(/\s+/g, '').replace(/^#/, '');
  const digits = clean.match(/^(?:PED-?)?(\d{3})-?(\d{3})$/);
  if (digits) return `PED-${digits[1]}${digits[2]}`;
  if (/^(PED|ORD|FIS)-/.test(clean)) return clean;
  const short = clean.replace(/-/g, '');
  if (/^[A-Z]{3}\d{3}$/.test(short)) return `PED-${short.slice(0, 3)}-${short.slice(3)}`;
  return clean.length >= 3 ? `PED-${clean}` : clean;
};
