import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import CustomerShop from '../src/components/CustomerShop.jsx';
import Cart from '../src/components/Cart.jsx';
import IceCreamCustomizer from '../src/components/IceCreamCustomizer.jsx';
import LiterCustomizer from '../src/components/LiterCustomizer.jsx';
import OrderTracker from '../src/components/OrderTracker.jsx';

const shop = { onAddToCart() {}, setView() {}, shopConfig: { popupPromotion: { enabled: false } } };
test('storefront renders the public headline, ice cream image and shopping actions', () => {
  const html = renderToStaticMarkup(<CustomerShop {...shop} />);
  assert.ok(html.includes('Qué rico caer en la tentación.'));
  assert.ok(html.includes('src="/hero-friozo-v2.webp"'));
  assert.ok(html.includes('Pedir ahora'));
  assert.ok(html.includes('Arma tu helado'));
  assert.ok(html.includes('hero-price-seal'));
  assert.ok(html.includes('value-strip'));
});
test('home hero uses separate desktop and mobile dimensions without changing the source image', () => {
  const storeHeroImage = 'https://images.example.test/temporada.webp';
  const html = renderToStaticMarkup(<CustomerShop {...shop} storeHeroImage={storeHeroImage}
    shopConfig={{ ...shop.shopConfig, heroImageSize: { desktop: 570, mobile: 240 } }} />);
  assert.match(html, /storefront-cover cover-image-wide cover-image-wide-mobile/);
  assert.match(html, /--cover-image-desktop:570px;--cover-image-mobile:240px/);
  assert.ok(html.includes(`src="${storeHeroImage}"`));
});
test('category tiles use available products, fall back safely and follow catalog order', () => {
  const html = renderToStaticMarkup(<CustomerShop {...shop}
    flavors={[{ id:'1', name:'Fresa', price:2, image:'/agotado.webp', active:false },
      { id:'2', name:'Coco', price:3, image:'https://example.test/coco.webp' }]}
    packs={[{ id:'3', name:'Dúo', price:8 }]}
    literConfig={{active:false}} catalogOrder={['packs','classic','liter','popsicles']} />);
  const tiles = html.match(/<section class="shop-collections".*?<\/section>/s)?.[0];
  assert.match(tiles, /shop-collection-packs.*waffle-bowl.webp.*shop-collection-classic.*coco.webp/s);
  assert.doesNotMatch(tiles, /agotado.webp|shop-collection-liter|shop-collection-popsicles/);
});

test('storefront shows the delivery offer once and hides it for tables', () => {
  const deliveryShop = renderToStaticMarkup(<CustomerShop {...shop} deliveryFee={4} freeDeliveryThreshold={10} freeDeliveryEnabled />);
  assert.equal((deliveryShop.match(/class="delivery-banner"/g) || []).length, 1);
  assert.equal((deliveryShop.replace(/<[^>]+>/g, '').match(/Delivery S\/ 4\.00 · Gratis desde S\/ 10\.00/g) || []).length, 1);
  assert.ok(!deliveryShop.includes('catalog-delivery-note'));
  const tableShop = renderToStaticMarkup(<CustomerShop {...shop} deliveryFee={4} tableNumber="2" />);
  assert.ok(!tableShop.includes('delivery-banner'));
});
test('packs with missing badges and catalog prices stored as text render without crashing', () => {
  const html = renderToStaticMarkup(<CustomerShop {...shop} flavors={[{ id: 'fresa', name: 'Fresa', price: '2.50' }]} packs={[{ id: 'duo', name: 'Dúo', price: '12.50' }]} literConfig={{ price: '15.00' }} />);
  for (const price of ['2.50', '12.50', '15.00']) assert.ok(html.includes(price));
  assert.ok(!html.includes('NaN'));
  assert.ok(!html.includes('undefined'));
});
test('table catalog never injects excluded paletas and explains empty categories', () => {
  const html = renderToStaticMarkup(<CustomerShop {...shop} tableNumber="1" shopConfig={{ ...shop.shopConfig, tableCatalogCategories: ['classic'] }} popsicles={[{ id: 'mango', name: 'Paleta prohibida', price: 3 }]} />);
  assert.ok(!html.includes('Paleta prohibida'));
  assert.ok(html.includes('No hay productos disponibles'));
});
test('empty cart provides a path to products without a checkout form', () => {
  const html = renderToStaticMarkup(<Cart cart={[]} />);
  assert.ok(html.includes('Ver la carta'));
  assert.ok(!html.includes('<form'));
});
test('old custom items tolerate missing optional details and quantities have accessible names', () => {
  const html = renderToStaticMarkup(<Cart cart={[{ type: 'custom', name: 'Helado', price: 3, quantity: 99 }]} />);
  assert.ok(html.includes('Eliminar Helado'));
  assert.match(html, /aria-label="Agregar una unidad de Helado"[^>]*disabled/);
  assert.ok(html.includes('Confirmar pedido · S/ 297.00'));
});

test('IceCreamCustomizer pre-selects seeded flavor and starts at step 1', () => {
  const bases = [{ id: 'cono', name: 'Cono', price: 0, active: true }];
  const flavors = [
    { id: 'fresa', name: 'Fresa', price: 2.5, active: true },
    { id: 'lucuma', name: 'Lúcuma', price: 3.0, active: true },
  ];
  const html = renderToStaticMarkup(
    <IceCreamCustomizer bases={bases} flavors={flavors} seed={{ scoopIds: ['fresa'] }} onAddToCart={() => {}} setView={() => {}} />
  );
  assert.ok(html.includes('1/5 bolas'));
  assert.ok(html.includes('Quitar bola 1 de Fresa'));
  assert.ok(html.includes('Añadir al pedido'));
  assert.ok(html.includes('Añadir y seguir viendo la carta'));
});

test('Customizer shows the recipe price and never adds default extras to a catalog selection', () => {
  const props = {
    bases: [{ id: 'art', name: 'Artesanal', price: 1.5 }, { id: 'classic', name: 'Clásico', price: 0 }],
    flavors: [{ id: 'fresa', name: 'Fresa', price: 1.5 }],
    toppings: [{ id: 'nuts', category: 'solido', name: 'Maní', price: .5 }, { id: 'fudge', category: 'liquido', name: 'Fudge', price: .5 }],
    shopConfig: { defaultCustomizer: { baseId: 'art', flavorId: 'fresa', toppingId: 'nuts', syrupId: 'fudge' } },
  };
  const initial = renderToStaticMarkup(<IceCreamCustomizer {...props} />);
  assert.ok(initial.includes('Empezar de cero'));
  assert.ok(initial.includes('Total por helado <strong>S/ 4.00'));
  const single = renderToStaticMarkup(<IceCreamCustomizer {...props} seed={{ scoopIds: ['fresa'] }} />);
  assert.ok(single.includes('Total por helado <strong>S/ 1.50'));
  assert.ok(!single.includes('Quitar Maní') && !single.includes('Quitar Fudge'));
  const preset = renderToStaticMarkup(<IceCreamCustomizer {...props} seed={{ scoopIds: ['fresa'], syrupId: 'fudge' }} />);
  assert.ok(preset.includes('Quitar Fudge'));
  assert.ok(preset.includes('Total por helado <strong>S/ 2.00'));
});

test('LiterCustomizer renders 1-tap quick combinations and flavor filter', () => {
  const flavors = [
    { id: 'lucuma', name: 'Lúcuma', price: 3, active: true, isPopular: true },
    { id: 'fresa', name: 'Fresa', price: 3, active: true },
    { id: 'chocolate', name: 'Chocolate', price: 3, active: true },
  ];
  const html = renderToStaticMarkup(
    <LiterCustomizer flavors={flavors} literConfig={{ price: 22, maxFlavors: 3 }} onAddToCart={() => {}} setView={() => {}} />
  );
  assert.ok(html.includes('Favoritos de la casa'));
  assert.ok(html.includes('Cremosos clásicos'));
  assert.ok(html.includes('Mix frutal'));
  assert.ok(html.includes('Buscar sabores para el litro'));
});

test('Cart renders delivery reference, cash change pills, and empty-cart favorites without form', () => {
  const cashOnly = { Yape: false, Plin: false, Efectivo: true, Tarjeta: false, Transferencia: false };
  const html = renderToStaticMarkup(
    <Cart
      cart={[{ type: 'pack', id: 'p1', name: 'Pack Dúo', price: 14, quantity: 1 }]}
      shopConfig={{ paymentMethods: cashOnly }}
    />
  );
  assert.ok(html.includes('Referencia o nota para el repartidor (opcional)'));
  assert.ok(html.includes('¿Con cuánto pagarás?'));
  assert.ok(html.includes('Monto exacto'));
  assert.ok(html.includes('S/ 20'));
  assert.ok(html.includes('Recibirás tu código y seguimiento en vivo al instante'));

  const emptyWithFavorites = renderToStaticMarkup(
    <Cart
      cart={[]}
      onAddToCart={() => {}}
      packs={[{ id: 'p1', name: 'Pack Familiar', price: 25, items: '1 Litro + 2 Conos', active: true }]}
    />
  );
  assert.ok(emptyWithFavorites.includes('Ver la carta'));
  assert.ok(emptyWithFavorites.includes('O empieza con uno de los favoritos:'));
  assert.ok(emptyWithFavorites.includes('Pack Familiar'));
  assert.ok(!emptyWithFavorites.includes('<form'));
});

test('OrderTracker displays 4 stages, driver name and phone, liter flavors, and repeat-order action', () => {
  const activeOrder = {
    id: 'PED-TEST-1',
    status: 'En camino',
    date: new Date().toISOString(),
    grandTotal: 22,
    total: 22,
    deliveryFee: 0,
    assignedDriver: { name: 'Carlos Mendoza', phone: '987 654 321' },
    customer: { name: 'Ana', phone: '999888777', orderType: 'Delivery', address: 'Av. Perú 100', paymentMethod: 'Efectivo' },
    items: [{ type: 'liter', name: 'Helado de 1 Litro', quantity: 1, price: 22, scoops: [{ name: 'Lúcuma' }, { name: 'Fresa' }] }],
    statusHistory: [{ status: 'En camino', timestamp: new Date().toISOString() }],
  };
  const html = renderToStaticMarkup(
    <OrderTracker orderId="PED-TEST-1" orders={[activeOrder]} setView={() => {}} onRepeatOrder={() => {}} />
  );
  assert.ok(html.includes('Validando'));
  assert.ok(html.includes('En preparación'));
  assert.ok(html.includes('En camino'));
  assert.ok(html.includes('Entregado'));
  assert.ok(!html.includes('>Confirmado<'));
  assert.ok(!html.includes('>Listo<'));
  assert.ok(html.includes('Carlos Mendoza'));
  assert.ok(html.includes('987 654 321'));
  assert.ok(html.includes('href="tel:987654321"'));
  assert.ok(html.includes('Sabores: Lúcuma, Fresa'));
  assert.ok(html.includes('Volver a pedir esto'));
});
test('hero shows the live open status and the catalog filters fold away until needed', () => {
  const html = renderToStaticMarkup(<CustomerShop {...shop} deliveryFee={2} storeStatus={{ open: true, label: 'Abierto · cierra a las 10:00 p. m.' }} />);
  assert.ok(html.includes('class="hero-status"'));
  assert.ok(html.includes('Abierto · cierra a las 10:00 p. m.'));
  assert.ok(html.includes('· Delivery S/ 2.00'));
  assert.ok(html.includes('Filtrar por precio u orden'));
  assert.ok(html.includes('class="catalog-options"'));
  const closed = renderToStaticMarkup(<CustomerShop {...shop} storeStatus={{ open: false, label: 'Cerrado por ahora' }} />);
  assert.ok(!closed.includes('hero-status'));
});

test('checkout quotes the selected delivery tariff before personal data and skips premature totals', () => {
  const props = { cart: [{ type: 'pack', id: 'pack', name: 'Pack', quantity: 1, price: 9 }], deliveryFee: 4, freeDeliveryThreshold: 10,
    flavors: [{ id: 'fresa', name: 'Fresa', price: 1.5 }] };
  const zoned = renderToStaticMarkup(<Cart {...props} shopConfig={{ deliveryZones: [{ name: 'Centro', fee: 3 }] }} />);
  assert.ok(zoned.indexOf('id="checkout-zone"') < zoned.indexOf('id="checkout-name"'));
  assert.match(zoned, /Elegir zona de entrega/);
  assert.doesNotMatch(zoned, /Confirmar pedido · S|delivery-comparison|payment-drawer-card/);
  const fixed = renderToStaticMarkup(<Cart {...props} shopConfig={{}} />);
  assert.match(fixed, /Total S\/ 13.00/);
  assert.match(fixed, /Ahorras S\/ 2.50/);
  assert.match(fixed, /10.50/);
  assert.doesNotMatch(renderToStaticMarkup(<Cart {...props} deliveryFee={0} shopConfig={{}} />), /delivery-comparison/);
});
