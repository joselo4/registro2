import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { onRequestGet, onRequestPost } from '../functions/api/inventory.js';
import { selectCatalogItems } from '../src/utils/catalogSearch.js';
import { csvDocument } from '../src/utils/operations.js';
import { inventoryPdf } from '../src/utils/inventoryExport.js';
import { publicCatalogData } from '../src/utils/publicCatalogCache.js';

test('catalog search combines accents, words, base price and stable ordering', () => {
  const items = [{ name: 'Lúcuma de seda', description: 'Con cacao', price: '2' }, { name: 'Lúcuma', items: [{ name: 'Cacao' }], price: '1.50' }, { name: 'Fresa', price: 1 }];
  const options = { query: 'cacao LÚCUMA', budget: '3', sort: 'price-asc', price: item => Number(item.price) + 1 };
  assert.deepEqual(selectCatalogItems(items, options).map(item => item.name), ['Lúcuma', 'Lúcuma de seda']);
  assert.deepEqual(selectCatalogItems(items, { ...options, budget: '2.50' }).map(item => item.name), ['Lúcuma']);
  assert.equal(items[0].name, 'Lúcuma de seda');
});

test('public catalog projection omits product costs at any depth without changing the source', () => {
  const source = { packs: [{ price: 6, cost: 4, items: [{ name: 'Cono', supplier: 'interno' }] }], coupons: ['private'] };
  assert.deepEqual(publicCatalogData(source), { packs: [{ price: 6, items: [{ name: 'Cono' }] }] });
  assert.equal(source.packs[0].cost, 4);
});

test('downloadable CSV preserves quotes and numbers and forces formula-like input to text', () => {
  assert.equal(csvDocument([['  =1+1', -3, 'Lima, "Perú"', '\t dato', '＝1']]),
    '\uFEFF"\'  =1+1","-3","Lima, ""Perú""","\'\t dato","\'＝1"');
});

test('inventory API stops unauthenticated, non-admin and cross-origin requests before data access', async () => {
  const request = new Request('https://www.pideanda.com/api/inventory');
  assert.equal((await onRequestGet({ request }, async () => ({}))).status, 401);
  assert.equal((await onRequestGet({ request }, async () => ({ user: { id: randomUUID(), app_metadata: { role: 'Cajero' } } }))).status, 403);
  const foreign = new Request(request.url, { method: 'POST', headers: { Origin: 'https://external.example' } });
  const result = await onRequestPost({ request: foreign }, async () => assert.fail('Origin must be checked first'));
  assert.equal(result.status, 403);
});

test('inventory API validates quantities and records the authenticated actor', async () => {
  const actor = randomUUID();
  const data = { action: 'movement', kind: 'entrada', id: randomUUID(), item: randomUUID(), lot: 'l1',
    destination: randomUUID(), expiry: '2026-12-31', quantity: '1.250', reason: ' Conteo ', actor: randomUUID() };
  const create = (body) => new Request('https://www.pideanda.com/api/inventory', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let called = 0;
  const authenticate = async () => ({
    user: { id: actor, app_metadata: { role: 'Administrador' } },
    adminClient: { rpc: async (name, input) => {
      called++;
      assert.equal(name, 'friozo_record_stock_movement');
      assert.equal(input.p_actor, actor);
      assert.equal(input.p_lot, 'L1');
      assert.equal(input.p_reason, 'Conteo');
      assert.equal(input.p_quantity, '1.250');
      return { data: { id: input.p_id } };
    } },
  });
  assert.equal((await onRequestPost({ request: create({ ...data, quantity: '1.2501' }) }, authenticate)).status, 400);
  assert.equal((await onRequestPost({ request: create({ ...data, expiry: '2026-02-31' }) }, authenticate)).status, 400);
  assert.equal(called, 0);
  assert.equal((await onRequestPost({ request: create(data) }, authenticate)).status, 201);
  assert.equal(called, 1);
});

test('PDF export paginates lengthy records and generates a PDF file', async () => {
  const rows = Array.from({ length: 40 }, (_, i) => [i, 'Registro de merma '.repeat(12), 'L-1']);
  const document = await inventoryPdf('Kardex', ['ID', 'Motivo', 'Lote'], rows);
  assert.ok(document.getNumberOfPages() > 1);
  assert.match(document.output(), /^%PDF-/);
});
