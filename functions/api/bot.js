import { createAdminClient, fail, json } from './_security.js';
import { isBotRequest } from './_botAuth.js';
import { announceNewOrder } from './order.js';
import { money } from '../../src/utils/checkout.js';
import { customerGpsInfo } from '../../src/utils/orderLifecycle.js';

// API for the WhatsApp bot (server to server, authenticated with BOT_SECRET):
//   GET  ?action=ping                  → the bot checks the connection
//   GET  ?action=orders&since=ISO      → WhatsApp orders changed here since that moment
//   GET  ?action=customer&phone=9…     → what the shop knows about that customer (orders, favourites, address)
//   GET  ?action=bestsellers&days=14   → what sells most (products and flavours), for the bot's recommendations
//   POST {action:'create', order}      → an order closed by the bot enters as "Por Corroborar"
//   POST {action:'proof', id, mediaId} → the payment photo the customer sent, attached to that order
// Staff validate and dispatch WhatsApp orders here; the bot tells the customer each change.

export const BOT_ORDER_ID_RE = /^PED-WA-[A-F0-9]{4}-\d{1,9}$/;
export const PUBLIC_SITE_ORIGIN = 'https://www.pideanda.com';
const text = (value, max = 160) => String(value ?? '').trim().slice(0, max);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function botOrderTracking(order, origin = PUBLIC_SITE_ORIGIN) {
  const id = String(order?.id || '').trim();
  if (!id) return { trackingCode: '', trackingUrl: '', publicTrackingUrl: '' };
  const base = String(origin || PUBLIC_SITE_ORIGIN).replace(/\/+$/, '');
  const publicTrackingUrl = `${base}/?track=${encodeURIComponent(id)}`;
  const token = String(order?.submissionKey || '').trim();
  const trackingUrl = token ? `${publicTrackingUrl}&token=${encodeURIComponent(token)}` : publicTrackingUrl;
  return { trackingCode: id, trackingUrl, publicTrackingUrl };
}

// The phone the customer gave; if they gave none (or not a real number), the WhatsApp
// number they wrote from. WhatsApp ids are full numbers with country code (51 9xx xxx xxx).
const BSUID_RE = /^[A-Z]{2}\.[A-Za-z0-9.]{1,140}$/;
const onlyDigits = value => String(value ?? '').replace(/\D/g, '');
export function contactPhone(order) {
  const given = text(order?.customer?.phone, 40);
  if (onlyDigits(given).length >= 7) return given;
  const raw = String(order?.customer?.whatsapp || order?.waId || '').trim();
  if (!/^\+?[\d\s-]+$/.test(raw)) return '';         // a BSUID (PE.1349…) is not a phone
  const wa = onlyDigits(raw);
  if (wa.length < 8 || wa.length > 15) return '';
  return wa.length === 11 && wa.startsWith('519') ? wa.slice(2) : `+${wa}`;
}

export function validateBotOrder(order) {
  if (!isObject(order) || JSON.stringify(order).length > 40000) return 'Pedido inválido.';
  if (!BOT_ORDER_ID_RE.test(String(order.id || ''))) return 'Código de pedido de WhatsApp inválido.';
  if (!Array.isArray(order.items) || !order.items.length || order.items.length > 40) return 'El pedido no tiene productos.';
  for (const item of order.items) {
    const quantity = Number(item?.quantity);
    const price = Number(item?.price);
    if (!isObject(item) || !text(item.name) || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) return 'Producto inválido.';
    if (!Number.isFinite(price) || price < 0 || price > 10000) return 'Precio inválido.';
  }
  if (!isObject(order.customer) || !text(order.customer.name, 80)) return 'Falta el nombre del cliente.';
  if (!contactPhone(order)) return 'Falta un teléfono de contacto del cliente.';
  if (!['Delivery', 'Llevar'].includes(order.customer.orderType)) return 'Tipo de entrega inválido.';
  if (order.customer.orderType === 'Delivery' && text(order.customer.address, 200).length < 3 && !customerGpsInfo(order.customer)) return 'Falta la dirección de entrega.';
  const subtotal = money(order.items.reduce((sum, item) => sum + money(item.price) * Number(item.quantity), 0));
  const deliveryFee = Number(order.deliveryFee ?? 0);
  if (!Number.isFinite(deliveryFee) || deliveryFee < 0 || deliveryFee > 1000) return 'Costo de envío inválido.';
  if (!Number.isFinite(Number(order.grandTotal)) || Math.abs(Number(order.grandTotal) - money(subtotal + deliveryFee)) > 0.011) {
    return 'El total no coincide con los productos y el envío.';
  }
  return null;
}

export function buildBotOrder(order, now = new Date().toISOString()) {
  const c = order.customer;
  const phone = contactPhone(order);
  // WhatsApp id: the phone, or Meta's BSUID when the customer hides the number (used to open the chat).
  const rawWa = String(order.waId || c.whatsapp || '').trim();
  const waId = BSUID_RE.test(rawWa) ? rawWa : onlyDigits(rawWa).slice(0, 20);
  const PRODUCT_TYPES = ['popsicle', 'base', 'liter', 'pack'];
  const items = order.items.map(item => {
    // the bot sends which menu product it was, so reports and pack stats count it like a web sale
    const productType = PRODUCT_TYPES.includes(item.productType) ? item.productType : '';
    const productId = productType ? text(item.productId, 80) : '';
    return {
    id: (productId && ['pack', 'popsicle'].includes(productType) ? productId : text(item.id, 60)) || 'WHATSAPP',
    type: 'whatsapp',
    name: text(item.name, 160),
    ...(productId ? { productId, productType, productName: text(item.productName, 120) || text(item.name, 120) } : {}),
    price: money(item.price),
    quantity: Number(item.quantity),
    ...(Array.isArray(item.flavors) && item.flavors.length ? { flavors: item.flavors.slice(0, 10).map(f => text(f, 40)) } : {}),
    ...(Array.isArray(item.extras) && item.extras.length ? { extras: item.extras.slice(0, 10).map(f => text(f, 40)) } : {}),
    };
  });
  const total = money(items.reduce((sum, item) => sum + item.price * item.quantity, 0));
  const deliveryFee = money(order.deliveryFee || 0);
  const gps = c.orderType === 'Delivery' ? customerGpsInfo(c) : null;
  return {
    id: order.id,
    revision: 1,
    source: 'whatsapp',
    submissionKey: globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : null,
    contactKey: onlyDigits(phone).slice(-9) || null,
    waId,
    botId: Number(order.botId) || null,
    customer: {
      name: text(c.name, 80),
      phone,
      ...(waId && !BSUID_RE.test(waId) ? { whatsapp: waId } : {}),
      orderType: c.orderType,
      address: c.orderType === 'Delivery' ? (text(c.address, 200) || (gps ? 'Ubicación GPS enviada' : '')) : '',
      reference: text(c.reference, 200),
      zone: text(c.zone, 80),
      ...(gps ? { gps: { lat: gps.lat, lng: gps.lng } } : {}),
      paymentMethod: text(c.paymentMethod, 60) || 'Por definir',
      paymentTiming: 'Al llegar',
      notes: text(c.notes, 300),
    },
    items,
    total,
    deliveryFee,
    discount: 0,
    grandTotal: money(total + deliveryFee),
    paymentVerified: false,
    tablePaid: false,
    assignedDriver: null,
    status: 'Por Corroborar',
    statusHistory: [{ status: 'Por Corroborar', timestamp: now, by: 'whatsapp' }],
    date: Number.isNaN(Date.parse(order.date)) ? now : new Date(order.date).toISOString(),
    createdAt: now,
    updatedAt: now,
    outOfHours: order.outOfHours === true,
    urgent: order.urgent === true,
  };
}

// Best sellers across channels: products as (type, id) the bot can map to its menu, plus flavours.
export function bestSellers(orders) {
  const products = new Map();
  const flavors = new Map();
  const add = (map, key, value, qty) => {
    const row = map.get(key) || { ...value, qty: 0 };
    row.qty += qty;
    map.set(key, row);
  };
  for (const order of orders || []) {
    if (!order || order.status === 'Cancelado') continue;
    for (const item of order.items || []) {
      const qty = Math.max(1, Math.min(50, Number(item?.quantity) || 1));
      let ref = null;
      if (item?.productType && item?.productId) ref = { type: String(item.productType), id: String(item.productId) };
      else if (item?.type === 'popsicle' || item?.type === 'pack') ref = { type: item.type, id: String(item.id || '') };
      else if (item?.type === 'liter') ref = { type: 'liter', id: 'liter' };
      else if (item?.type === 'custom' && item?.base?.id) ref = { type: 'base', id: String(item.base.id) };
      if (ref?.id) add(products, `${ref.type}:${ref.id}`, { ...ref, name: text(item.productName || item.base?.name || item.name, 80) }, qty);
      const names = [
        ...(Array.isArray(item?.scoops) ? item.scoops.map(s => s?.name) : []),
        ...(Array.isArray(item?.flavors) ? item.flavors.map(f => (typeof f === 'string' ? f : f?.name)) : []),
      ];
      for (const name of names) {
        const clean = text(name, 40);
        if (clean) add(flavors, clean.toLowerCase(), { name: clean }, qty);
      }
    }
  }
  const top = map => [...map.values()].sort((a, b) => b.qty - a.qty).slice(0, 12);
  return { products: top(products), flavors: top(flavors) };
}

// What the web knows about a WhatsApp customer, so the bot greets them as a regular.
// Only orders that really happened count (not cancelled); the phone must match its last 9 digits.
export function customerProfile(orders, phone) {
  const mine = (orders || []).filter(o => o && o.status !== 'Cancelado' && String(o.customer?.phone || '').replace(/\D/g, '').endsWith(phone))
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  if (!mine.length) return { orders: 0 };
  const last = mine[0];
  const counts = new Map();
  for (const o of mine) for (const item of o.items || []) {
    const name = text(item?.name, 60);
    if (name) counts.set(name, (counts.get(name) || 0) + (Number(item.quantity) || 1));
  }
  const favorites = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);
  const withAddress = mine.find(o => o.customer?.orderType === 'Delivery' && text(o.customer?.address, 200));
  return {
    orders: mine.length,
    webOrders: mine.filter(o => o.source !== 'whatsapp').length,
    name: text(last.customer?.name, 60),
    favorites,
    lastOrder: {
      id: last.id || '',
      date: last.date || '',
      total: money(last.grandTotal || 0),
      items: (last.items || []).slice(0, 8).map(item => `${Number(item.quantity) || 1} ${text(item.name, 60)}`),
      address: withAddress ? text(withAddress.customer.address, 200) : '',
      zone: withAddress ? text(withAddress.customer.zone, 80) : '',
      ...botOrderTracking(last),
    },
  };
}

// The customer sent the payment photo on WhatsApp: it is attached to the order and validated from Pedidos.
// A proof means the customer paid in advance by a digital method.
export function withPaymentProof(order, proof, now = new Date().toISOString()) {
  const customer = { ...(order.customer || {}) };
  if (!/yape|plin|transferencia/i.test(customer.paymentMethod || '')) customer.paymentMethod = 'Yape/Plin';
  customer.paymentTiming = 'Anticipado';
  return { ...order, customer, revision: (Number(order.revision) || 1) + 1, paymentProof: { mediaId: proof.mediaId, kind: proof.kind === 'document' ? 'document' : 'image', at: now }, updatedAt: now };
}

async function attachProof(body, client) {
  const id = String(body?.id || '');
  const mediaId = String(body?.mediaId || '');
  if (!BOT_ORDER_ID_RE.test(id) || !/^[\w.-]{1,200}$/.test(mediaId)) return fail(400, 'input', 'Comprobante inválido.');
  const key = `order_${id}`;
  const { data: row, error } = await client.from('helados_sync').select('value').eq('key', key).maybeSingle();
  if (error) return fail(502, 'read', 'No se pudo leer el pedido.');
  if (!row?.value) return fail(404, 'missing', 'Ese pedido no está en la web.');
  if (row.value.paymentVerified || ['Cancelado', 'Entregado'].includes(row.value.status)) return json({ ok: true, ignored: true });
  const order = withPaymentProof(row.value, { mediaId, kind: body.kind });
  const { error: writeError } = await client.from('helados_sync').update({ value: order, updated_at: order.updatedAt }).eq('key', key);
  if (writeError) return fail(502, 'write', 'No se pudo adjuntar el comprobante.');
  return json({ ok: true });
}

const sinceParam = (value) => {
  const date = Date.parse(value || '');
  const floor = Date.now() - 7 * 86400000;              // never scan more than a week
  return new Date(Number.isNaN(date) ? Date.now() - 86400000 : Math.max(date, floor)).toISOString();
};

export async function onRequestGet({ request, env }, makeClient = createAdminClient) {
  try {
    if (!await isBotRequest(request, env)) return fail(401, 'auth', 'Clave del bot incorrecta o sin configurar (BOT_SECRET).');
    const url = new URL(request.url);
    const action = url.searchParams.get('action');
    if (action === 'ping') return json({ ok: true, version: env.CF_PAGES_COMMIT_SHA ? String(env.CF_PAGES_COMMIT_SHA).slice(0, 7) : '', chats: Boolean(String(env.BOT_PANEL_URL || '').trim()) });
    if (action === 'bestsellers') {
      // What really sells (web + WhatsApp), so the bot recommends with real social proof
      const days = Math.min(60, Math.max(3, Number(url.searchParams.get('days')) || 14));
      const since = new Date(Date.now() - days * 86400000).toISOString();
      const client = await makeClient(env);
      const { data, error } = await client.from('helados_sync')
        .select('value')
        .like('key', 'order_PED-%')
        .gte('value->>createdAt', since)
        .limit(3000);
      if (error) return fail(502, 'read', 'No se pudo leer las ventas.');
      return json({ ok: true, days, ...bestSellers((data || []).map(row => row.value)) });
    }
    if (action === 'customer') {
      const phone = String(url.searchParams.get('phone') || '').replace(/\D/g, '').slice(-9);
      if (phone.length < 6) return fail(400, 'input', 'Teléfono inválido.');
      const client = await makeClient(env);
      // Fast path: orders carry contactKey (last 9 digits), indexed. Older orders without it: text search.
      let { data, error } = await client.from('helados_sync')
        .select('value,updated_at')
        .like('key', 'order_PED-%')
        .eq('value->>contactKey', phone)
        .order('updated_at', { ascending: false })
        .limit(40);
      if (!error && !(data || []).length) {
        ({ data, error } = await client.from('helados_sync')
          .select('value,updated_at')
          .like('key', 'order_PED-%')
          .ilike('value->customer->>phone', `%${phone}%`)
          .order('updated_at', { ascending: false })
          .limit(40));
      }
      if (error) return fail(502, 'read', 'No se pudo leer el cliente.');
      return json({ ok: true, customer: customerProfile((data || []).map(row => row.value), phone) });
    }
    if (action !== 'orders') return fail(400, 'input', 'Acción desconocida.');
    const client = await makeClient(env);
    const { data, error } = await client.from('helados_sync')
      .select('key,value,updated_at')
      .like('key', 'order_PED-WA-%')
      .gte('updated_at', sinceParam(url.searchParams.get('since')))
      .order('updated_at', { ascending: true })
      .limit(200);
    if (error) return fail(502, 'read', 'No se pudieron leer los pedidos.');
    const siteOrigin = String(env.PUBLIC_SITE_URL || PUBLIC_SITE_ORIGIN).trim().replace(/\/+$/, '');
    const orders = (data || []).filter(row => row.value?.id).map(row => ({
      id: row.value.id,
      botId: row.value.botId ?? null,
      status: row.value.status,
      paymentVerified: row.value.paymentVerified === true,
      paymentMethod: row.value.customer?.paymentMethod || '',
      driverName: text(row.value.assignedDriver?.name, 60),
      driverPhone: text(row.value.assignedDriver?.phone, 40),
      updatedAt: row.updated_at,
      ...botOrderTracking(row.value, siteOrigin),
    }));
    return json({ ok: true, orders });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error inesperado.' }, 500);
  }
}

export async function onRequestPost(context, makeClient = createAdminClient) {
  const { request, env } = context;
  const waitUntil = typeof context.waitUntil === 'function' ? context.waitUntil.bind(context) : null;
  try {
    if (!await isBotRequest(request, env)) return fail(401, 'auth', 'Clave del bot incorrecta o sin configurar (BOT_SECRET).');
    let body;
    try { body = await request.json(); } catch { return fail(400, 'input', 'Solicitud inválida.'); }
    if (body?.action === 'proof') return attachProof(body, await makeClient(env));
    if (body?.action !== 'create') return fail(400, 'input', 'Acción desconocida.');
    const problem = validateBotOrder(body.order);
    if (problem) return fail(400, 'input', problem);
    const client = await makeClient(env);
    const key = `order_${body.order.id}`;
    const { data: existing, error: readError } = await client.from('helados_sync').select('value').eq('key', key).maybeSingle();
    if (readError) return fail(502, 'read', 'No se pudo validar el pedido.');
    const siteOrigin = String(env.PUBLIC_SITE_URL || PUBLIC_SITE_ORIGIN).trim().replace(/\/+$/, '');
    if (existing?.value) return json({ ok: true, order: existing.value, repeated: true, ...botOrderTracking(existing.value, siteOrigin) });   // the bot retried
    const order = buildBotOrder(body.order);
    const { data: saved, error } = await client.from('helados_sync')
      .insert({ key, value: order, updated_at: order.updatedAt })
      .select('value')
      .maybeSingle();
    if (error?.code === '23505') {
      const { data: again } = await client.from('helados_sync').select('value').eq('key', key).maybeSingle();
      if (again?.value) return json({ ok: true, order: again.value, repeated: true, ...botOrderTracking(again.value, siteOrigin) });
    }
    if (error || !saved?.value) return fail(502, 'write', 'No se pudo guardar el pedido de WhatsApp.');
    await announceNewOrder(env, saved.value, waitUntil, client);
    return json({ ok: true, order: saved.value, ...botOrderTracking(saved.value, siteOrigin) });
  } catch (err) {
    return json({ ok: false, error: err.message || 'Error inesperado.' }, 500);
  }
}
