import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prerenderStorefront } from '../scripts/prerender-storefront.mjs';
import { readEmbeddedCatalog, readPublicCatalog, savePublicCatalog } from '../src/utils/publicCatalogCache.js';
import { onRequestGet as catalogGet, resetCatalogMemory } from '../functions/api/catalog.js';
import { validateCustomerPricing } from '../src/utils/orderPricing.js';
import { HERO_IMAGE, heroImageSizes, resolveHeroImage } from '../src/utils/storefrontHero.js';

test('public pages contain escaped live products, canonical URLs and a real sitemap', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'friozo-prerender-'));
  try {
    await writeFile(join(folder, 'index.html'), await readFile(new URL('../index.html', import.meta.url), 'utf8'));
    const data = [
      { key: 'flavors', value: [{ id: 'chocolate', name: 'Chocolate <script>alert(1)</script>', description: '</script><img src=x onerror=alert(1)>', price: 2, cost: 1, active: true }] },
      { key: 'packs', value: [{ id: 'oferta', name: 'Pack & oferta', price: 10, active: true }] },
      { key: 'popsicles', value: [{ id: 'fresa', name: 'Fresa', price: 3, active: true }] },
      { key: 'delivery_fee', value: 4 },
      { key: 'free_delivery_threshold', value: 10 },
      { key: 'store_phone', value: '+51 999 123 456' },
      { key: 'catalog_order', value: ['packs','classic','popsicles','liter'] },
    ];
    const paths = await prerenderStorefront(folder, {
      env: { VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'public-key' },
      fetchImpl: async () => ({ ok: true, json: async () => data }),
    });
    assert.ok(paths.includes('/producto/classic-chocolate/'));
    const root = await readFile(join(folder, 'index.html'), 'utf8');
    const product = await readFile(join(folder, 'producto/classic-chocolate/index.html'), 'utf8');
    const sitemap = await readFile(join(folder, 'sitemap.xml'), 'utf8');
    assert.match(root, /id="catalog"/);
    assert.match(root, /Compra por categoría.*shop-collection-packs.*shop-collection-classic.*shop-collection-popsicles.*shop-collection-liter/s);
    assert.doesNotMatch(product, /id="shop-collections-title"/);
    assert.match(root, /Delivery S\/\. 4\.00 · Gratis desde S\/\. 10\.00/);
    assert.match(root, /Chocolate &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(root, /<script>alert\(1\)<\/script>/);
    const embedded = root.match(/<script id="friozo-initial-catalog" type="application\/json">([^<]+)<\/script>/)?.[1];
    assert.ok(embedded);
    assert.equal(JSON.parse(embedded).flavors[0].price, 2);
    assert.equal(Object.hasOwn(JSON.parse(embedded).flavors[0], 'cost'), false);
    assert.match(root, /https:\/\/wa\.me\/51999123456\?text=/);
    assert.match(root, /imagesrcset="\/hero-friozo-256\.webp 256w/);
    assert.equal(readEmbeddedCatalog({ getElementById: () => ({ textContent: embedded }) }).flavors[0].name, 'Chocolate <script>alert(1)</script>');
    assert.match(product, /rel="canonical" href="https:\/\/www\.pideanda\.com\/producto\/classic-chocolate\/"/);
    assert.match(product, /"@type":"Product"/);
    assert.doesNotMatch(product, /<img src=x onerror=alert\(1\)>/);
    assert.match(sitemap, /https:\/\/www\.pideanda\.com\/producto\/classic-chocolate\//);
  } finally {
    if (!folder.startsWith(join(tmpdir(), 'friozo-prerender-'))) throw new Error('Unexpected temporary folder');
    await rm(folder, { recursive: true, force: true });
  }
});

test('public catalog cache excludes private data and expires', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const catalog = { flavors: [], packs: [], store_phone: '51989466466', orders: [{ id: 'private' }], staff_users: [{ email: 'private' }] };
  assert.equal(savePublicCatalog(catalog, storage, 1000), true);
  const cached = readPublicCatalog(storage, 2000);
  assert.deepEqual(cached, { store_phone: '51989466466', flavors: [], packs: [] });
  assert.equal(readPublicCatalog(storage, 1000 + 25 * 60 * 60 * 1000), null);
});

test('cover sizes are bounded and the published cover is consistent before React loads', async t => {
  assert.deepEqual(heroImageSizes({ desktop: '800', mobile: 40 }), { desktop: 600, mobile: 90 });
  assert.deepEqual(heroImageSizes({ desktop: '', mobile: false }, true), { desktop: 510, mobile: 190 });
  assert.equal(resolveHeroImage('javascript:alert(1)'), HERO_IMAGE);

  const folder = await mkdtemp(join(tmpdir(), 'friozo-cover-size-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, 'index.html'), await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  const cover = 'https://images.example.test/temporada.webp';
  await prerenderStorefront(folder, {
    env: { STATIC_CATALOG_URL: 'https://shop.example.test/catalog' },
    fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, data: {
      flavors: [], packs: [], store_hero_image: cover,
      shop_open: { heroImageSize: { desktop: 550, mobile: 220 } },
    } }) }),
  });
  const html = await readFile(join(folder, 'index.html'), 'utf8');
  assert.ok(html.includes(`<link rel="preload" as="image" href="${cover}"`));
  assert.ok(html.includes(`class="hero-graphic-premium"><img src="${cover}"`));
  assert.match(html, /--cover-image-desktop:550px;--cover-image-mobile:220px/);
  assert.match(html, /"heroImageSize":\{"desktop":550,"mobile":220\}/);
});

test('missing cloud list restores the published paletas in the API, static pages and checkout', async t => {
  t.after(resetCatalogMemory);
  const rows = [{ key: 'flavors', value: [] }, { key: 'packs', value: [] }];
  const makeClient = async () => ({ from: () => ({ select: () => ({ in: async () => ({ data: rows }) }) }) });
  const context = { request: new Request('https://shop.test/api/catalog'), env: {} };
  resetCatalogMemory();
  const payload = await (await catalogGet(context, makeClient)).json();
  assert.deepEqual(payload.data.popsicles.map(({ id }) => id), ['paleta_fresa_crema', 'paleta_mango_maracuya', 'paleta_lucuma_chocolate']);
  assert.ok(payload.data.popsicles.every(item => !Object.hasOwn(item, 'cost')));

  const order = { customer: { orderType: 'Barra' }, deliveryFee: 0, discount: 0,
    items: [{ id: 'paleta_fresa_crema', type: 'popsicle', quantity: 1, price: 3 }] };
  const config = { delivery_fee: 4, free_delivery_threshold: 10 };
  assert.equal(validateCustomerPricing(order, config), null);
  assert.match(validateCustomerPricing(order, { ...config, popsicles: [] }), /precio de un producto/);

  const folder = await mkdtemp(join(tmpdir(), 'friozo-paletas-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, 'index.html'), await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  const paths = await prerenderStorefront(folder, {
    env: { VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'public-key' },
    fetchImpl: async () => ({ ok: true, json: async () => rows }),
  });
  assert.ok(paths.includes('/producto/popsicle-paleta-fresa-crema/'));
  const page = await readFile(join(folder, 'paletas', 'index.html'), 'utf8');
  assert.match(page, /Fresa con Crema/);
  assert.match(page, /Mango Maracuyá/);

  for (const value of [[], [{ id: 'oculta', name: 'Oculta', price: 4, active: false }]]) {
    rows.splice(2, 1, { key: 'popsicles', value });
    resetCatalogMemory();
    assert.deepEqual((await (await catalogGet(context, makeClient)).json()).data.popsicles, value);
  }
});
