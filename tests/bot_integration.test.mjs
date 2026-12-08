import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as botGet, onRequestPost as botPost, validateBotOrder, buildBotOrder } from '../functions/api/bot.js';
import { botRequest, CHAT_ROLES } from '../functions/api/bot-chats.js';
import { isApk, nextReleaseState, withdrawState } from '../functions/api/app-release.js';
import { sameSecret } from '../functions/api/_botAuth.js';
import { androidUpdate, newerWebBuild } from '../src/utils/appVersion.js';

const SECRET = 's'.repeat(43);
const env = { BOT_SECRET: SECRET, BOT_PANEL_URL: 'https://panel.test' };

// Minimal PostgREST stand-in for helados_sync.
function database(initial = []) {
  const rows = new Map(initial.map(row => [row.key, structuredClone(row)]));
  return {
    rows,
    from() {
      let mode = 'read', record, conds = [], limit = Infinity;
      const q = {
        select() { return q; },
        like(key, pattern) { const re = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`); conds.push(r => re.test(r[key])); return q; },
        gte(key, value) { conds.push(r => String(r[key]) >= value); return q; },
        eq(key, value) { conds.push(r => r[key] === value); return q; },
        order() { return q; },
        limit(n) { limit = n; return q; },
        insert(value) { mode = 'insert'; record = value; return q; },
        async maybeSingle() { const r = await q.run(); return { data: r.data?.[0] || null, error: r.error }; },
        then(resolve) { return q.run().then(resolve); },
        async run() {
          if (mode === 'insert') {
            if (rows.has(record.key)) return { error: { code: '23505' } };
            rows.set(record.key, structuredClone(record));
            return { data: [structuredClone(record)] };
          }
          return { data: [...rows.values()].filter(r => conds.every(c => c(r))).slice(0, limit).map(r => structuredClone(r)) };
        },
      };
      return q;
    },
  };
}

const botOrder = (over = {}) => ({
  id: 'PED-WA-AB12-7', botId: 7, waId: '51987654321',
  items: [{ id: 'LITRO', name: 'Litro (Lúcuma, Fresa)', price: 22, quantity: 1 }],
  total: 22, deliveryFee: 4, grandTotal: 26, date: '2026-12-05T20:00:00Z',
  customer: { name: 'Ana', phone: '987654321', orderType: 'Delivery', address: 'Jr. Lima 100', paymentMethod: 'Por definir', paymentTiming: 'Al llegar' },
  ...over,
});
const auth = (secret = SECRET) => ({ Authorization: `Bearer ${secret}` });

test('secret comparison is exact', async () => {
  assert.equal(await sameSecret(SECRET, SECRET), true);
  assert.equal(await sameSecret(SECRET, `${SECRET}x`), false);
});

test('WhatsApp orders are validated and enter as Por Corroborar, including GPS-only delivery pins', () => {
  assert.equal(validateBotOrder(botOrder()), null);
  assert.match(validateBotOrder(botOrder({ grandTotal: 99 })), /total/);
  assert.match(validateBotOrder(botOrder({ id: 'PED-123' })), /inválido/);
  const order = buildBotOrder(botOrder(), '2026-12-05T20:00:01.000Z');
  assert.equal(order.status, 'Por Corroborar');
  assert.equal(order.source, 'whatsapp');
  assert.equal(order.customer.paymentTiming, 'Al llegar');
  assert.equal(order.grandTotal, 26);

  const gpsOnly = botOrder({ customer: { ...botOrder().customer, address: '', gps: { lat: -13.65542, lng: -73.38721 } } });
  assert.equal(validateBotOrder(gpsOnly), null);
  const builtGps = buildBotOrder(gpsOnly);
  assert.deepEqual(builtGps.customer.gps, { lat: -13.65542, lng: -73.38721 });
  assert.equal(builtGps.customer.address, 'Ubicación GPS enviada');
});

test('sin teléfono, el pedido toma el número de WhatsApp desde el que escribió', () => {
  const noPhone = botOrder({ customer: { ...botOrder().customer, phone: '' } });
  assert.equal(validateBotOrder(noPhone), null);
  const order = buildBotOrder(noPhone);
  assert.equal(order.customer.phone, '987654321');
  assert.equal(order.customer.whatsapp, '51987654321');
  assert.equal(order.contactKey, '987654321');

  const other = buildBotOrder(botOrder({ customer: { ...botOrder().customer, phone: '912 345 678' } }));
  assert.equal(other.customer.phone, '912 345 678');
  assert.equal(other.customer.whatsapp, '51987654321');

  const foreign = buildBotOrder(botOrder({ waId: '5491122334455', customer: { ...botOrder().customer, phone: 'no tengo' } }));
  assert.equal(foreign.customer.phone, '+5491122334455');

  assert.match(validateBotOrder(botOrder({ waId: '', customer: { ...botOrder().customer, phone: '' } })), /teléfono/);
});

test('the bot creates orders idempotently and reads changes', async () => {
  const db = database();
  const make = async () => db;
  const create = () => botPost({ request: new Request('https://shop.test/api/bot', { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create', order: botOrder() }) }), env }, make);
  const first = await create();
  assert.equal(first.status, 200);
  const firstPayload = await first.json();
  assert.equal(firstPayload.order.id, 'PED-WA-AB12-7');
  assert.match(firstPayload.order.submissionKey, /^[0-9a-f-]{36}$/i);
  assert.equal(firstPayload.trackingCode, 'PED-WA-AB12-7');
  assert.equal(firstPayload.publicTrackingUrl, 'https://www.pideanda.com/?track=PED-WA-AB12-7');
  assert.equal(firstPayload.trackingUrl, `https://www.pideanda.com/?track=PED-WA-AB12-7&token=${firstPayload.order.submissionKey}`);
  const again = await (await create()).json();
  assert.equal(again.repeated, true);
  assert.equal(again.trackingUrl, firstPayload.trackingUrl);
  assert.equal(db.rows.size, 1);
  const list = await botGet({ request: new Request('https://shop.test/api/bot?action=orders&since=2026-12-01T00:00:00Z', { headers: auth() }), env }, make);
  const payload = await list.json();
  assert.deepEqual(payload.orders.map(o => [o.id, o.status, o.paymentVerified, o.trackingUrl]), [['PED-WA-AB12-7', 'Por Corroborar', false, firstPayload.trackingUrl]]);
});

test('without the right secret the bot API refuses everything', async () => {
  const wrong = await botGet({ request: new Request('https://shop.test/api/bot?action=ping', { headers: auth('x'.repeat(43)) }), env });
  assert.equal(wrong.status, 401);
  const unset = await botGet({ request: new Request('https://shop.test/api/bot?action=ping', { headers: auth() }), env: {} });
  assert.equal(unset.status, 401);
  const ping = await botGet({ request: new Request('https://shop.test/api/bot?action=ping', { headers: auth() }), env });
  assert.equal((await ping.json()).chats, true);
});

test('the chat proxy only maps known operations to chat routes', () => {
  const p = (o) => new URLSearchParams(o);
  assert.deepEqual(botRequest('list', p({ q: 'ana' })), { method: 'GET', path: '/api/chats?buscar=ana' });
  assert.equal(botRequest('send', p({ wa: '51987654321' }), { texto: 'Hola' }).path, '/api/chats/51987654321/enviar');
  assert.equal(botRequest('send', p({ wa: '../ajustes' }), { texto: 'Hola' }), null);
  assert.equal(botRequest('mode', p({ wa: '51987654321' }), { modo: 'root' }), null);
  assert.equal(botRequest('media', p({ id: '../../x' })), null);
  assert.equal(botRequest('settings', p({})), null);
  assert.deepEqual(CHAT_ROLES, ['admin', 'cajero']);
});

test('APK releases keep history and can be withdrawn', () => {
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode('....AndroidManifest.xml....classes.dex')]);
  assert.equal(isApk(zip), true);
  assert.equal(isApk(new TextEncoder().encode('<html>')), false);
  let state = nextReleaseState({ current: null, history: [] }, { versionCode: 3, versionName: '1.2' });
  state = nextReleaseState(state, { versionCode: 4, versionName: '1.3' });
  assert.equal(state.current.versionCode, 4);
  state = withdrawState(state, 4);
  assert.equal(state.current.versionCode, 3);
  assert.equal(androidUpdate({ versionCode: 4, url: 'https://x/app.apk' }, 3).versionCode, 4);
  assert.equal(androidUpdate({ versionCode: 3, url: 'https://x/app.apk' }, 3), null);
});

test('the panel detects a newer web deploy', async () => {
  const fetcher = async () => new Response(JSON.stringify({ id: '0.0.0-new' }));
  assert.equal((await newerWebBuild(fetcher, { id: '0.0.0-old' })).id, '0.0.0-new');
  assert.equal(await newerWebBuild(fetcher, { id: '0.0.0-new' }), null);
  assert.equal(await newerWebBuild(fetcher, { id: 'dev' }), null);
});

test('the bot panel pass is signed with BOT_SECRET and readable by the bot', async () => {
  const { signPass } = await import('../functions/api/bot-panel.js');
  const pass = await signPass(SECRET, { u: 'Ana', r: 'cajero', exp: 123, n: 'x' });
  const [body, signature] = pass.split('.');
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  assert.deepEqual(payload, { u: 'Ana', r: 'cajero', exp: 123, n: 'x' });
  const { createHmac } = await import('node:crypto');
  assert.equal(signature, createHmac('sha256', SECRET).update(body).digest('base64url'));
});

// ── Native «Bot WhatsApp» module ──
import { botAdminTarget } from '../functions/api/bot-admin.js';
import { customerProfile } from '../functions/api/bot.js';
import { settingsChanges, splitPhrases, fieldOptions } from '../src/utils/botAdminFormat.js';

test('bot-admin only lets day-to-day bot routes through, with cashier limits', () => {
  assert.equal(botAdminTarget({ method: 'GET', path: '/api/estado' }, 'cajero').path, '/api/estado');
  assert.equal(botAdminTarget({ method: 'POST', path: '/api/bot/apagar' }, 'admin').method, 'POST');
  assert.equal(botAdminTarget({ method: 'PUT', path: '/api/respuestas/12', body: { nombre: 'x' } }, 'admin').body.nombre, 'x');
  assert.equal(botAdminTarget({ method: 'GET', path: '/api/estadisticas', query: { rango: '7d', otro: 'x' } }, 'admin').path, '/api/estadisticas?rango=7d');
  for (const path of ['/api/sistema', '/api/sistema/actualizar', '/api/integracion/clave', '/api/whatsapp/registrar', '/api/login', '/api/estado/../sistema', 'https://evil.test/api/estado']) {
    assert.ok(botAdminTarget({ method: 'POST', path }, 'admin').error, path);
  }
  assert.ok(botAdminTarget({ method: 'DELETE', path: '/api/estado' }, 'admin').error, 'method must match the route');
  assert.equal(botAdminTarget({ method: 'POST', path: '/api/whatsapp/probar' }, 'cajero').status, 403);
  assert.ok(!botAdminTarget({ method: 'POST', path: '/api/whatsapp/probar' }, 'admin').error);
});

test('the bot learns what the web knows about a customer', () => {
  const order = (id, phone, status, items, extra = {}) => ({ id, status, date: `2026-12-0${id}T15:00:00Z`, grandTotal: 20, items, customer: { phone, name: 'Rosa', orderType: 'Delivery', address: 'Jr. Ayacucho 120' }, ...extra });
  const orders = [
    order(1, '987 654 321', 'Entregado', [{ name: 'Litro de lúcuma', quantity: 1 }]),
    order(2, '+51987654321', 'Entregado', [{ name: 'Litro de lúcuma', quantity: 1 }, { name: 'Cono doble', quantity: 2 }], { source: 'whatsapp' }),
    order(3, '987654321', 'Cancelado', [{ name: 'Paleta', quantity: 9 }]),
    order(4, '911111111', 'Entregado', [{ name: 'Otro cliente', quantity: 1 }]),
  ];
  const p = customerProfile(orders, '987654321');
  assert.equal(p.orders, 2);
  assert.equal(p.webOrders, 1);
  assert.equal(p.name, 'Rosa');
  assert.deepEqual(p.favorites.slice(0, 2), ['Litro de lúcuma', 'Cono doble']);
  assert.deepEqual(p.lastOrder.items, ['1 Litro de lúcuma', '2 Cono doble']);
  assert.equal(p.lastOrder.address, 'Jr. Ayacucho 120');
  assert.deepEqual(customerProfile(orders, '900000000'), { orders: 0 });
});

test('bot settings send back only real changes and never secrets', () => {
  const groups = { bot: { campos: [
    { nombre: 'asistente_nombre', tipo: 'texto', valor: 'Frida' },
    { nombre: 'limite', tipo: 'numero', valor: 5 },
    { nombre: 'wa_token', tipo: 'texto', secreto: true, valor: '••••' },
  ] } };
  assert.deepEqual(settingsChanges(groups, { asistente_nombre: 'Frida', limite: '8', wa_token: 'x' }), { limite: 8 });
  assert.deepEqual(splitPhrases('hola\n¿abren?, horario\n\n'), ['hola', '¿abren?', 'horario']);
  assert.deepEqual(fieldOptions('opcion:tú|usted'), ['tú', 'usted']);
});

import { withPaymentProof } from '../functions/api/bot.js';
import { botAdminTarget as target2, NOTIFY_PATH } from '../functions/api/bot-admin.js';

test('a WhatsApp payment photo turns the order into a digital advance payment to validate', () => {
  const order = { id: 'PED-WA-AB12-7', revision: 2, customer: { paymentMethod: 'Por definir', paymentTiming: 'Al llegar' } };
  const next = withPaymentProof(order, { mediaId: 'M1', kind: 'image' }, '2026-12-06T10:00:00.000Z');
  assert.equal(next.customer.paymentMethod, 'Yape/Plin');
  assert.equal(next.customer.paymentTiming, 'Anticipado');
  assert.deepEqual(next.paymentProof, { mediaId: 'M1', kind: 'image', at: '2026-12-06T10:00:00.000Z' });
  assert.equal(next.revision, 3);
  assert.equal(withPaymentProof({ customer: { paymentMethod: 'Plin' } }, { mediaId: 'M2' }).customer.paymentMethod, 'Plin');
  assert.equal(target2({ method: 'POST', path: NOTIFY_PATH }, 'cajero').path, NOTIFY_PATH);
});

import { normalizeZones, zoneDeliveryFee, findZone } from '../src/utils/deliveryZones.js';
import { validateCustomerPricing } from '../src/utils/orderPricing.js';

test('bot items keep the menu product they came from', () => {
  const order = buildBotOrder({
    id: 'PED-WA-AB12-9', waId: '51987654321', deliveryFee: 0, grandTotal: 30,
    customer: { name: 'Ana', phone: '987654321', orderType: 'Llevar' },
    items: [
      { id: 'PACK_AHORRO', name: 'Pack Ahorro (fresa)', price: 15, quantity: 1, productId: 'pack-ahorro', productType: 'pack', productName: 'Pack Ahorro' },
      { id: 'LITRO', name: 'Litro', price: 15, quantity: 1, productId: 'liter', productType: 'liter' },
      { id: 'X', name: 'Raro', price: 0, quantity: 1, productId: 'x', productType: 'hack' },
    ],
  });
  assert.equal(order.items[0].id, 'pack-ahorro');
  assert.equal(order.items[0].productName, 'Pack Ahorro');
  assert.equal(order.items[1].id, 'LITRO');
  assert.equal(order.items[1].productType, 'liter');
  assert.equal(order.items[2].productId, undefined);
});

test('delivery zones price the same in the shop, the server and the bot', () => {
  const shop = { deliveryZones: [{ name: ' Centro ', fee: '3', aliases: 'plaza, jr ayacucho' }, { name: 'centro', fee: 9 }, { name: 'Talavera', fee: 6 }] };
  assert.deepEqual(normalizeZones(shop.deliveryZones).map(z => [z.name, z.fee]), [['Centro', 3], ['Talavera', 6]]);
  assert.deepEqual(findZone(shop.deliveryZones, 'centro').aliases, ['plaza', 'jr ayacucho']);
  assert.equal(zoneDeliveryFee(shop, 'Talavera', 4), 6);
  assert.ok(Number.isNaN(zoneDeliveryFee(shop, '', 4)));
  assert.equal(zoneDeliveryFee({}, '', 4), 4);
  const config = { delivery_fee: 4, free_delivery_threshold: 0, shop_open: { ...shop, freeDeliveryEnabled: false }, popsicles: [{ id: 'p1', name: 'Paleta', price: 3 }] };
  const order = (zone, fee) => ({ items: [{ type: 'popsicle', id: 'p1', name: 'Paleta', price: 3, quantity: 1 }], deliveryFee: fee, discount: 0, customer: { orderType: 'Delivery', zone } });
  assert.equal(validateCustomerPricing(order('Talavera', 6), config), null);
  assert.match(validateCustomerPricing(order('Talavera', 4), config), /envío cambió/);
  assert.match(validateCustomerPricing(order('', 4), config), /zona/);
});

test('la revisión de respuestas rápidas detecta frases cruzadas', async () => {
  const { phraseConflicts, probeVerdict, normalizePhrase } = await import('../src/utils/botAdminFormat.js');
  assert.equal(normalizePhrase('¿Hacen DELIVERY?'), 'hacen delivery');
  const replies = [
    { nombre: 'Zonas de delivery', activa: true, frases: ['hacen delivery', 'costo de envio', 'llegan a'] },
    { nombre: 'Carta', activa: true, frases: ['carta', 'que tienen', 'precios de delivery'] },
    { nombre: 'Horario', activa: true, frases: ['horario', 'carta'] },
    { nombre: 'Pausada', activa: false, frases: ['delivery'] },
  ];
  const issues = phraseConflicts(replies);
  assert.ok(issues.some(i => i.kind === 'repetida' && i.reply === 'Horario' && i.other === 'Carta'));
  assert.ok(!issues.some(i => i.other === 'Pausada'));
  assert.equal(probeVerdict(replies[0], 'hacen delivery', { encontrada: true, nombre: 'Zonas de delivery' }), null);
  assert.match(probeVerdict(replies[0], 'llegan a', { encontrada: true, nombre: 'Carta' }).text, /responde «Carta» en vez de «Zonas de delivery»/);
  assert.equal(probeVerdict(replies[0], 'x', { encontrada: false }).kind, 'ninguna');
});

test('el panel puede escribir con plantillas a números nuevos y a chats con la ventana cerrada', () => {
  const p = (o) => new URLSearchParams(o);
  assert.equal(botRequest('waTemplates', p({}), null).path, '/api/wa/plantillas');
  assert.equal(botRequest('waTemplates', p({ refresh: '1' }), null).path, '/api/wa/plantillas?actualizar=true');
  const nuevo = botRequest('newChat', p({}), { numero: '987 654 321', plantilla: 'retomar_pedido', parametros: ['Ana', 'litro'], atiende: 'bot' });
  assert.deepEqual(nuevo, { method: 'POST', path: '/api/chats/nuevo', body: { plantilla: 'retomar_pedido', parametros: ['Ana', 'litro'], numero: '987 654 321', atiende: 'bot' }, timeout: 40000 });
  assert.equal(botRequest('newChat', p({}), { numero: '987654321', plantilla: 'Mal Nombre!' }), null);
  assert.equal(botRequest('newChat', p({}), { plantilla: 'retomar_pedido' }), null);
  assert.equal(botRequest('sendTemplate', p({ wa: '51987654321' }), { plantilla: 'retomar_pedido', parametros: [] }).path, '/api/chats/51987654321/plantilla');
  assert.equal(botRequest('sendTemplate', p({ wa: 'x' }), { plantilla: 'retomar_pedido' }), null);
});

test('los errores del bot llegan al panel con su motivo y sin 502', async () => {
  const { botStatus, botDetail } = await import('../functions/api/_botAuth.js');
  assert.equal(botStatus(502), 424);
  assert.equal(botStatus(409), 409);
  assert.equal(botDetail({ detail: 'WhatsApp no aceptó la plantilla (131058)' }, 502), 'WhatsApp no aceptó la plantilla (131058)');
  assert.match(botDetail({ detail: [{ msg: 'Field required' }] }, 422), /Field required/);
  assert.match(botDetail(null, 500), /error 500/);
});

test('clientes sin número visible (BSUID): el pedido usa el celular que dio y el chat se puede abrir', () => {
  const bsuid = 'PE.13491208655302741918';
  const order = buildBotOrder(botOrder({ waId: bsuid, customer: { ...botOrder().customer, phone: '939579127' } }));
  assert.equal(order.waId, bsuid);
  assert.equal(order.customer.phone, '939579127');
  assert.equal(order.customer.whatsapp, undefined);
  assert.match(validateBotOrder(botOrder({ waId: bsuid, customer: { ...botOrder().customer, phone: '' } })), /teléfono/);
  assert.equal(botRequest('chat', new URLSearchParams({ wa: bsuid }), null).path.startsWith(`/api/chats/${bsuid}`), true);
});

test('herramientas del chat: eliminar (solo administrador), bloquear, no leído, nota y vaciar pedido', () => {
  const p = new URLSearchParams({ wa: '51939579127' });
  assert.deepEqual(botRequest('delete', p, {}), { method: 'DELETE', path: '/api/chats/51939579127', adminOnly: true });
  assert.deepEqual(botRequest('block', p, { valor: true }).body, { valor: true });
  assert.deepEqual(botRequest('block', p, { valor: 'sí' }).body, { valor: false });
  assert.equal(botRequest('unread', p, {}).path, '/api/chats/51939579127/no-leido');
  assert.equal(botRequest('note', p, { nota: 'x'.repeat(900) }).body.nota.length, 500);
  assert.equal(botRequest('clearOrder', p, {}).path, '/api/chats/51939579127/vaciar-pedido');
  assert.equal(botRequest('delete', new URLSearchParams({ wa: '../x' }), {}), null);
});

import { bestSellers } from '../functions/api/bot.js';

test('best sellers count every channel and map to menu products', () => {
  const r = bestSellers([
    { status: 'Entregado', items: [{ type: 'pack', id: 'pk1', name: 'Pack Familiar', quantity: 2 }, { type: 'custom', base: { id: 'cono', name: 'Cono' }, scoops: [{ name: 'Lúcuma' }, { name: 'Fresa' }] }] },
    { status: 'Entregado', items: [{ type: 'whatsapp', productType: 'pack', productId: 'pk1', productName: 'Pack Familiar', quantity: 1, flavors: ['lúcuma'] }] },
    { status: 'Cancelado', items: [{ type: 'popsicle', id: 'p9', name: 'Paleta', quantity: 40 }] },
  ]);
  assert.deepEqual(r.products[0], { type: 'pack', id: 'pk1', name: 'Pack Familiar', qty: 3 });
  assert.equal(r.products[1].type, 'base');
  assert.equal(r.flavors[0].qty, 2);
  assert.ok(!r.products.some(p => p.id === 'p9'), 'cancelled orders do not count');
});
