import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutStorage as storage } from '../src/utils/checkout.js';
import { checkoutDigest, cleanCheckoutStorage, forgetCustomer, readCustomer, rememberCustomer } from '../src/utils/checkoutPrivacy.js';
import { houseDoubles } from '../src/utils/dessert.js';
import { catalogItemPrice } from '../src/utils/orderPricing.js';

test('checkout removes legacy contact details and keeps only a digest for retries', async () => {
  const fingerprint = JSON.stringify({ name: 'Test Name', phone: '999123123', operationCode: '123' });
  storage.setItem('helados_orders', JSON.stringify([fingerprint]));
  storage.setItem('last_customer_phone', '999123123');
  storage.setItem('pending_order_submission', JSON.stringify({ id: 'PED-TEST', key: 'mock', fingerprint }));
  await cleanCheckoutStorage();
  assert.equal(storage.getItem('helados_orders'), null);
  assert.equal(storage.getItem('last_customer_phone'), null);
  assert.deepEqual(JSON.parse(storage.getItem('pending_order_submission')), {
    id: 'PED-TEST', key: 'mock', fingerprint: await checkoutDigest(fingerprint)
  });
  assert.ok(!storage.getItem('pending_order_submission').includes('Test Name'));
  await cleanCheckoutStorage();
  assert.match(JSON.parse(storage.getItem('pending_order_submission')).fingerprint, /^[a-f0-9]{64}$/);
});

test('remembering details is selective, revocable and expires', () => {
  const details = { name: 'Test', phone: '999123123', address: 'Calle 1', zone: 'Centro' };
  rememberCustomer({ ...details, gps: {}, operationCode: 'private', reference: 'private' });
  assert.deepEqual(readCustomer(), details);
  const saved = JSON.parse(storage.getItem('friozo_saved_delivery'));
  assert.deepEqual(Object.keys(saved).sort(), [...Object.keys(details), 'expires'].sort());
  assert.ok(Math.abs(saved.expires - Date.now() - 30 * 86400000) < 5000);
  forgetCustomer();
  assert.equal(readCustomer(), null);
  storage.setItem('friozo_saved_delivery', JSON.stringify({ ...saved, expires: 1 }));
  assert.equal(readCustomer(), null);
  assert.equal(storage.getItem('friozo_saved_delivery'), null);
});

test('doubles use active flavors and the same prices as the server', () => {
  const bases = [{ id: 'cono', name: 'Cono', price: 1 }];
  const flavors = ['lucuma', 'chocolate', 'fresa', 'vainilla'].map(id => ({ id, name: id, price: 2, active: id !== 'fresa' }));
  const items = houseDoubles(flavors, bases);
  assert.equal(items.length, 1);
  assert.equal(items[0].price, 5);
  assert.equal(items[0].price, catalogItemPrice(items[0], { flavors, bases }));
  assert.deepEqual(houseDoubles(flavors, []), []);
});
