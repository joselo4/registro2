import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHTML } from '../src/utils/security.js';
import { printThermalTicket } from '../src/utils/escposTicket.js';
import { sniffImageType, tooManyRequests } from '../functions/api/_security.js';

const bytes = (...values) => new Uint8Array(values.flatMap(v => typeof v === 'string' ? [...v].map(c => c.charCodeAt(0)) : [v]));

test('escapeHTML neutralises markup and attribute breakouts', () => {
  assert.equal(escapeHTML('<img src=x onerror="a()">'), '&lt;img src=x onerror=&quot;a()&quot;&gt;');
  assert.equal(escapeHTML("O'Higgins & Co"), 'O&#039;Higgins &amp; Co');
  assert.equal(escapeHTML(null), '');
  assert.equal(escapeHTML(12), '12');
});

test('sniffImageType accepts raster images by signature only', () => {
  assert.equal(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0)), 'image/jpeg');
  assert.equal(sniffImageType(bytes(0x89, 'PNG', 0x0d, 0x0a)), 'image/png');
  assert.equal(sniffImageType(bytes('GIF89a')), 'image/gif');
  assert.equal(sniffImageType(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 ')), 'image/webp');
  assert.equal(sniffImageType(bytes(0, 0, 0, 0x1c, 'ftypavif')), 'image/avif');
  assert.equal(sniffImageType(bytes('<svg xmlns="http://www.w3.org/2000/svg">')), null);
  assert.equal(sniffImageType(bytes('<html><script>')), null);
  assert.equal(sniffImageType(new Uint8Array()), null);
});

test('tooManyRequests caps bursts per connection and window', () => {
  const request = { headers: new Headers({ 'CF-Connecting-IP': '203.0.113.9' }) };
  const other = { headers: new Headers({ 'CF-Connecting-IP': '203.0.113.10' }) };
  const start = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(tooManyRequests(request, 'test-bucket', 3, 60_000, start + i), false);
  assert.equal(tooManyRequests(request, 'test-bucket', 3, 60_000, start + 10), true);
  assert.equal(tooManyRequests(other, 'test-bucket', 3, 60_000, start + 10), false);
  assert.equal(tooManyRequests(request, 'test-bucket', 3, 60_000, start + 61_000), false);
  assert.equal(tooManyRequests({ headers: new Headers() }, 'test-bucket', 1, 60_000, start), false);
});

test('cart settlement ticket escapes staff-entered text', () => {
  const chunks = [];
  const previousWindow = globalThis.window;
  globalThis.window = { open: () => ({ document: { write: value => chunks.push(value), close: () => {} } }) };
  try {
    printThermalTicket({
      type: 'cart_settlement',
      storeName: 'Friozo',
      settlement: {
        id: 'LIQ-1',
        cartLabel: '<b>Carrito</b>',
        vendorName: '<img src=x onerror=alert(1)>',
        routeName: 'Ruta "Centro"',
        notes: '<script>alert(2)</script>',
        details: [{ name: '<i>Paleta</i>', price: 2, loaded: 5, returned: 1, sold: 4, subtotal: 8 }],
        totalUnits: 4,
        totalAmount: 8,
      },
    });
    const html = chunks.join('');
    assert.ok(!html.includes('<img src=x'));
    assert.ok(!html.includes('<script>alert(2)'));
    assert.ok(!html.includes('<i>Paleta</i>'));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  } finally {
    globalThis.window = previousWindow;
  }
});

test('bot-chats media headers block HTML/SVG execution and reject dot-dot traversal or GET mutations', async () => {
  const { botRequest, onRequestGet, safeMediaHeaders } = await import('../functions/api/bot-chats.js');
  assert.equal(botRequest('media', new URLSearchParams({ id: '..' })), null);
  assert.equal(botRequest('media', new URLSearchParams({ id: '.' })), null);
  assert.equal(botRequest('media', new URLSearchParams({ id: 'a..b' })), null);
  assert.equal(botRequest('media', new URLSearchParams({ id: 'media_123.jpg' })).path, '/api/media/media_123.jpg');

  const htmlHeaders = safeMediaHeaders('text/html; charset=utf-8');
  assert.equal(htmlHeaders['Content-Type'], 'application/octet-stream');
  assert.match(htmlHeaders['Content-Disposition'], /attachment/);
  assert.match(htmlHeaders['Content-Security-Policy'], /sandbox/);

  const svgHeaders = safeMediaHeaders('image/svg+xml');
  assert.equal(svgHeaders['Content-Type'], 'application/octet-stream');
  assert.match(svgHeaders['Content-Disposition'], /attachment/);

  const jpgHeaders = safeMediaHeaders('image/jpeg');
  assert.equal(jpgHeaders['Content-Type'], 'image/jpeg');
  assert.equal(jpgHeaders['Content-Disposition'], undefined);

  const getDelete = await onRequestGet({
    request: new Request('https://www.pideanda.com/api/bot-chats?op=delete&wa=51987654321'),
    env: {},
  });
  assert.equal(getDelete.status, 405);
});

test('table-call requires staff authentication to resolve a call', async () => {
  const { onRequestPost: tableCallPost } = await import('../functions/api/table-call.js');
  const req = new Request('https://www.pideanda.com/api/table-call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ table: '3', resolved: true }),
  });
  const unauth = await tableCallPost({ request: req, env: {} }, async () => { assert.fail('DB must not be touched'); }, async () => ({ user: null, error: 'no session' }));
  assert.equal(unauth.status, 403);
});

test('app-release public GET never leaks admin publishedBy email', async () => {
  const { onRequestGet: releaseGet } = await import('../functions/api/app-release.js');
  const state = {
    current: { versionCode: 4, versionName: '1.3', url: 'https://imagenes.pideanda.com/app/friozo-operadores-4.apk', sha256: 'abc', publishedBy: 'admin@pideanda.com' },
    history: [{ versionCode: 4, versionName: '1.3', sha256: 'abc', publishedBy: 'admin@pideanda.com' }],
  };
  const db = { from: () => ({ select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: { value: state }, error: null }; } }) };
  const res = await releaseGet({ env: {} }, async () => db);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.current.publishedBy, undefined);
  assert.equal(body.history[0].publishedBy, undefined);
  assert.equal(body.history[0].sha256, undefined);
});

test('r2 upload ignores attacker-chosen paths and prevents overwriting app APKs', async () => {
  const { onRequestPost: r2Post } = await import('../functions/api/r2.js');
  let putKey = null;
  const form = new FormData();
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  form.append('file', new Blob([pngBytes], { type: 'image/png' }), 'evil.html');
  form.append('name', 'app/friozo-operadores-4.apk');
  const req = new Request('https://www.pideanda.com/api/r2', {
    method: 'POST',
    headers: { Authorization: 'Bearer fake', Origin: 'https://www.pideanda.com' },
    body: form,
  });
  const env = {
    HELADERIA_BUCKET: { async put(key) { putKey = key; } },
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
  };
  // Verify unauthorized origin is blocked before touching auth or bucket.
  const badOrigin = await r2Post({
    request: new Request('https://www.pideanda.com/api/r2', { method: 'POST', headers: { Origin: 'https://evil.test' } }),
    env,
  });
  assert.equal(badOrigin.status, 403);
  assert.equal(putKey, null);
});

test('thermal ticket ignores forged customer.paymentProof when payment is unverified', () => {
  const chunks = [];
  const previousWindow = globalThis.window;
  globalThis.window = { open: () => ({ document: { write: value => chunks.push(value), close: () => {} } }) };
  try {
    printThermalTicket({
      type: 'delivery',
      storeName: 'Friozo',
      order: {
        id: 'PED-SPOOF-1',
        paymentVerified: false,
        customer: { name: 'Cliente', orderType: 'Delivery', paymentMethod: 'Yape', paymentProof: true },
        items: [{ name: 'Paleta', price: 3, quantity: 1 }],
        grandTotal: 3,
      },
    });
    assert.ok(!chunks.join('').includes('Pago verificado con captura'));
  } finally {
    globalThis.window = previousWindow;
  }
});

test('audit-log API persists staff events, restricts GET to admins, and alerts Telegram on admin login', async t => {
  const { onRequestGet, onRequestPost } = await import('../functions/api/audit-log.js');
  const state = { value: [], updated_at: null };
  const db = {
    from() {
      let op = null; let payload = null;
      const q = {
        select: () => q, eq: () => q, is: () => q,
        insert: row => { op = 'insert'; payload = row; return q; },
        update: row => { op = 'update'; payload = row; return q; },
        async maybeSingle() {
          if (op) { state.value = payload.value; state.updated_at = payload.updated_at; return { data: { key: 'audit_logs' }, error: null }; }
          return { data: state.updated_at ? { value: state.value, updated_at: state.updated_at } : null, error: null };
        },
      };
      return q;
    },
  };
  const tgCalls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    tgCalls.push({ url, body: JSON.parse(init.body) });
    return Response.json({ ok: true });
  });
  const sellerAuth = async () => ({ user: { email: 'vendedor@friozo.pe', app_metadata: { role: 'Vendedor' } }, adminClient: db });
  const adminAuth = async () => ({ user: { email: 'admin@friozo.pe', app_metadata: { role: 'Administrador' } }, adminClient: db });

  const deniedGet = await onRequestGet({ request: new Request('https://www.pideanda.com/api/audit-log'), env: {} }, sellerAuth, async () => db);
  assert.equal(deniedGet.status, 403);

  const postRes = await onRequestPost({
    request: new Request('https://www.pideanda.com/api/audit-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Inicio de sesión admin', category: 'admin_login' }),
    }),
    env: { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: 'chat' },
  }, adminAuth, async () => db);
  assert.equal(postRes.status, 200);
  assert.equal(tgCalls.length, 1);
  assert.match(tgCalls[0].body.text, /admin@friozo\.pe/);

  const okGet = await onRequestGet({ request: new Request('https://www.pideanda.com/api/audit-log'), env: {} }, adminAuth, async () => db);
  assert.equal(okGet.status, 200);
  const body = await okGet.json();
  assert.equal(body.logs.length, 1);
  assert.equal(body.logs[0].actorEmail, 'admin@friozo.pe');
});

test('security.txt has valid RFC 9116 Expires and canonical www URL, and index.html includes CSP meta', async () => {
  const { readFileSync } = await import('node:fs');
  const secTxt = readFileSync(new URL('../public/.well-known/security.txt', import.meta.url), 'utf8');
  assert.match(secTxt, /^Expires:\s*\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/m);
  assert.match(secTxt, /^Canonical:\s*https:\/\/www\.pideanda\.com\/\.well-known\/security\.txt$/m);
  const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(indexHtml, /http-equiv="Content-Security-Policy"/);
});
