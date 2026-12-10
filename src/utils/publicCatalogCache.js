import { normalizeStoreLayout } from './storeLayout.js';
import { resolvePopsicles } from './popsicleCatalog.js';

const KEY = 'friozo_public_catalog_cache_v1';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const PUBLIC_STORE_KEYS = [
  'store_name', 'store_logo', 'store_title', 'store_favicon', 'store_phone',
  'store_instagram', 'store_facebook', 'whatsapp_contact_message', 'shop_open',
  'catalog_order', 'flavors', 'toppings', 'bases', 'packs', 'popsicles',
  'testimonials', 'delivery_fee', 'free_delivery_threshold',
  'delivery_campaign_text', 'sound_enabled', 'whatsapp_greeting',
  'whatsapp_footer', 'qr_custom_url', 'recommendations', 'cart_recommended_pack',
  'liter_config', 'ticket_custom_message', 'cart_locations',
  'store_hero_image', 'meta_pixel_id', 'google_analytics_id',
  'trends_interval', 'trends_display_time', 'store_layout'
];
export const PUBLIC_PRODUCT_KEYS = new Set(['flavors', 'toppings', 'bases', 'packs', 'popsicles', 'liter_config']);
const PRIVATE_PRODUCT_FIELDS = new Set(['cost', 'stock', 'lowStockThreshold', 'unitCost', 'supplier', 'supplierId']);

function publicProduct(value) {
  if (Array.isArray(value)) return value.map(publicProduct);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !PRIVATE_PRODUCT_FIELDS.has(key))
    .map(([key, field]) => [key, publicProduct(field)]));
}

export function validCartCoordinates(cart) {
  return [[cart?.lat, -90, 90], [cart?.lng, -180, 180]].every(([value, min, max]) =>
    (typeof value === 'number' || (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim()))) && Number(value) >= min && Number(value) <= max
  );
}

export function publicCartLocations(value) {
  const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
  const carts = Array.isArray(value?.carts) ? value.carts : [];
  return { updatedAt: date(value?.updatedAt), carts: carts
    .filter(cart => cart?.active === true && validCartCoordinates(cart))
    .map(cart => ({
      label: typeof cart.label === 'string' && !cart.label.includes('@') ? cart.label.trim().slice(0, 80) || 'Carrito' : 'Carrito',
      active: true,
      lat: Number(cart.lat),
      lng: Number(cart.lng),
      updatedAt: date(cart.updatedAt || cart.lastUpdated),
    })) };
}

export function publicCatalogData(data) {
  return Object.fromEntries(PUBLIC_STORE_KEYS.filter(key => Object.hasOwn(data, key))
    .map(key => [key, key==='store_layout' ? normalizeStoreLayout(data[key])
      : key==='cart_locations' ? publicCartLocations(data[key])
      : PUBLIC_PRODUCT_KEYS.has(key) ? publicProduct(data[key]) : data[key]]));
}

export function storefrontCatalogData(data) {
  return publicCatalogData({ ...data, popsicles: resolvePopsicles(data.popsicles) });
}
const CACHED_STORE_KEYS = [
  'store_name', 'store_logo', 'store_title', 'store_favicon', 'store_phone',
  'shop_open', 'catalog_order', 'flavors', 'toppings', 'bases', 'packs',
  'popsicles', 'delivery_fee', 'free_delivery_threshold',
  'delivery_campaign_text', 'liter_config', 'store_hero_image', 'store_layout'
];

export function savePublicCatalog(data, storage = globalThis.localStorage, now = Date.now()) {
  if (!storage || !data || typeof data !== 'object') return false;
  const publicData = publicCatalogData(Object.fromEntries(CACHED_STORE_KEYS.filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]])));
  if (!Array.isArray(publicData.flavors) || !Array.isArray(publicData.packs)) return false;
  try {
    storage.setItem(KEY, JSON.stringify({ savedAt: now, data: publicData }));
    return true;
  } catch { return false; }
}

export function readPublicCatalog(storage = globalThis.localStorage, now = Date.now()) {
  try {
    const saved = JSON.parse(storage?.getItem(KEY) || 'null');
    if (!saved || !Number.isFinite(saved.savedAt) || saved.savedAt > now || now - saved.savedAt > MAX_AGE_MS) return null;
    const data = saved.data;
    if (!data || !Array.isArray(data.flavors) || !Array.isArray(data.packs)) return null;
    return publicCatalogData(Object.fromEntries(CACHED_STORE_KEYS.filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]])));
  } catch { return null; }
}

export function readEmbeddedCatalog(documentRef = globalThis.document) {
  try {
    const raw = documentRef?.getElementById('friozo-initial-catalog')?.textContent;
    if (!raw) return null;
    const data = JSON.parse(raw);
    return Array.isArray(data?.flavors) && Array.isArray(data?.packs) ? publicCatalogData(data) : null;
  } catch { return null; }
}
