import { checkoutStorage as storage } from './checkout.js';

const customerKey = 'friozo_saved_delivery';
const lifetime = 30 * 24 * 60 * 60 * 1000;
const pendingKey = 'pending_order_submission';

export function forgetCustomer() {
  storage.removeItem(customerKey);
}

export function rememberCustomer({ name, phone, address = '', zone = '' }) {
  storage.setItem(customerKey, JSON.stringify({ name, phone, address, zone, expires: Date.now() + lifetime }));
}

export function readCustomer() {
  try {
    const saved = JSON.parse(storage.getItem(customerKey));
    if (!saved) return null;
    const { name, phone, address, zone, expires } = saved;
    if (Number.isFinite(expires) && expires > Date.now() &&
      [name, phone, address, zone].every(value => typeof value === 'string')) {
      return { name, phone, address, zone };
    }
  } catch { /* Discard an unreadable draft. */ }
  forgetCustomer();
  return null;
}

export async function checkoutDigest(serialized) {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Old versions wrote each keystroke and the full retry payload to localStorage.
// Keep the idempotency key for a possible retry, without keeping the payload.
export async function cleanCheckoutStorage() {
  for (const key of ['helados_orders', 'last_customer_name', 'last_customer_phone', 'last_customer_address', 'last_customer_reference', 'friozo_delivery_zone']) {
    storage.removeItem(key);
  }
  readCustomer();
  const raw = storage.getItem(pendingKey);
  if (!raw) return;
  try {
    const { id, key, fingerprint } = JSON.parse(raw);
    if (/^[a-f0-9]{64}$/.test(fingerprint)) return;
    storage.removeItem(pendingKey);
    if (typeof fingerprint !== 'string' || !fingerprint.startsWith('{')) return;
    const digest = await checkoutDigest(fingerprint);
    if (!storage.getItem(pendingKey)) storage.setItem(pendingKey, JSON.stringify({ id, key, fingerprint: digest }));
  } catch {
    if (storage.getItem(pendingKey) === raw) storage.removeItem(pendingKey);
  }
}
