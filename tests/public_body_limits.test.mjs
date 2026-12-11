import test from 'node:test';
import assert from 'node:assert/strict';
import { readJsonLimited } from '../functions/api/_security.js';
import { onRequestPost as telegramPost } from '../functions/api/telegram.js';
import { onRequestPost as tableCallPost } from '../functions/api/table-call.js';

const post = (url, body, headers = {}) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });

test('readJsonLimited parses small bodies and refuses oversized ones without buffering them', async () => {
  assert.deepEqual(await readJsonLimited(post('https://www.pideanda.com/api/x', '{"a":1}'), 100), { body: { a: 1 } });
  assert.deepEqual(await readJsonLimited(post('https://www.pideanda.com/api/x', 'no-json'), 100, {}), { body: {} });
  assert.deepEqual(await readJsonLimited(post('https://www.pideanda.com/api/x', JSON.stringify({ t: 'x'.repeat(500) })), 100), { tooLarge: true });
});

test('public notification endpoints reject oversized bodies before touching the database', async () => {
  const neverClient = async () => { throw new Error('should not be called'); };
  const big = JSON.stringify({ kind: 'support', message: 'x'.repeat(20000) });
  const telegram = await telegramPost({ request: post('https://www.pideanda.com/api/telegram', big), env: {} }, neverClient);
  assert.equal(telegram.status, 413);
  const table = await tableCallPost({ request: post('https://www.pideanda.com/api/table-call', JSON.stringify({ table: '2', request: 'x'.repeat(20000) })), env: {} }, neverClient);
  assert.equal(table.status, 400);
});
