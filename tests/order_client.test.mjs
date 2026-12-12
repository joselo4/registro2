import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrder, readOrder } from '../src/utils/apiClient.js';

test('checkout never accepts the receipt for another order or submission', async t => {
  const order = { id: 'PED-12345', submissionKey: 'my-key' };
  for (const receipt of [{ ...order, id: 'PED-OTHER' }, { ...order, submissionKey: 'other-key' }]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, order: receipt }));
    await assert.rejects(createOrder(order), /no corresponde/);
    t.mock.restoreAll();
  }
});

test('checkout rejects HTTP failures, HTML fallback pages and incomplete acknowledgments', async t => {
  for (const response of [new Response('offline', { status: 502 }), new Response('<html>app</html>'), Response.json({ ok: true }), Response.json({ ok: false, order: { id: 'PED-12345' } })]) {
    t.mock.method(globalThis, 'fetch', async () => response);
    await assert.rejects(createOrder({ id: 'PED-12345' }));
    t.mock.restoreAll();
  }
});

test('checkout returns only the server-confirmed receipt and preserves the retry key', async t => {
  const order = { id: 'PED-12345', submissionKey: 'same-retry-key' };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/order');
    assert.deepEqual(JSON.parse(options.body).order, order);
    return Response.json({ ok: true, order: { ...order, status: 'Por Corroborar' } });
  });
  assert.equal((await createOrder(order)).status, 'Por Corroborar');
});

test('tracking keeps not-found distinct from a failed network request', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'No encontrado' }, { status: 404 }));
  await assert.rejects(readOrder('PED-12345'), error => error.status === 404);
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('connection lost'); });
  await assert.rejects(readOrder('PED-12345'), error => error.status !== 404);
});

test('a stuck auth client falls back to the saved session, or reports it', async () => {
  const { currentSession } = await import('../src/utils/apiClient.js');
  const stuck = { auth: { storageKey: 'sb-test-auth-token', getSession: () => new Promise(() => {}) } };
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null };
  try {
    await assert.rejects(currentSession(stuck, 20), /La sesión no respondió/);
    values.set('sb-test-auth-token', JSON.stringify({ access_token: 'saved', expires_at: Math.floor(Date.now() / 1000) + 600 }));
    assert.equal((await currentSession(stuck, 20)).access_token, 'saved');
    values.set('sb-test-auth-token', JSON.stringify({ access_token: 'old', expires_at: Math.floor(Date.now() / 1000) - 10 }));
    await assert.rejects(currentSession(stuck, 20), /La sesión no respondió/);
  } finally {
    delete globalThis.localStorage;
  }
});

test('the browser keeps private receipt keys out of tracking request URLs', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/order?id=PED-12345');
    assert.equal(options.headers.Authorization, 'Receipt private-key');
    return Response.json({ ok: true, order: { id: 'PED-12345' } });
  });
  await readOrder('PED-12345', 'private-key');
});
