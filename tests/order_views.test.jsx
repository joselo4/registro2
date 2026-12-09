import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import OrderManager from '../src/components/admin/OrderManager.jsx';
import KitchenDisplaySystem from '../src/components/admin/KitchenDisplaySystem.jsx';
import DriverDeliveryPanel from '../src/components/admin/DriverDeliveryPanel.jsx';
import OrderTaker from '../src/components/admin/OrderTaker.jsx';

const order = status => ({ id: `PED-${status === 'Por Corroborar' ? 'VALIDAR' : status.toUpperCase()}`, status, date: new Date().toISOString(), customer: { name: 'Cliente de prueba', phone: '999999999', paymentMethod: 'Efectivo', orderType: 'Delivery', address: 'Dirección de prueba' }, assignedDriver: { id: 'driver', email: 'driver@example.test' }, grandTotal: 10, total: 10, deliveryFee: 0, items: [{ type: 'pack', name: 'Helado', quantity: 1, price: 10 }], statusHistory: [] });
const props = { flavors: [], toppings: [], bases: [], packs: [], shopConfig: {}, currentUser: { name: 'Operador' }, addLog: () => {}, onUpdateOrderStatus: async () => true, onUpdateOrders: async () => true };

test('kitchen only offers preparation for validated orders; validation stays out of its queue', () => {
  const html = renderToStaticMarkup(<KitchenDisplaySystem {...props} orders={[order('Por Corroborar'), order('Preparando')]} />);
  assert.ok(!html.includes('PED-VALIDAR'));
  assert.ok(html.includes('PED-PREPARANDO'));
  assert.ok(html.includes('En preparación'));
  assert.ok(html.includes('Enviar en camino'));
  assert.ok(!html.includes('Servido en Mesa'));
});

test('management uses the 4-stage flow (Validando, En preparación, En camino, Entregado) and shows direct Google Maps/Waze buttons without raw coordinate labels', () => {
  const prepWithGps = order('Preparando');
  prepWithGps.customer = { ...prepWithGps.customer, gps: { lat: -13.65542, lng: -73.38721 } };
  const html = renderToStaticMarkup(<OrderManager {...props} onOpenOrderTaker={() => {}} focus={{ filter: 'all' }} orders={[order('Por Corroborar'), prepWithGps]} />);
  assert.ok(html.includes('Validando (1)'));
  assert.ok(html.includes('En preparación (1)'));
  assert.ok(html.includes('En camino (0)'));
  assert.ok(html.includes('Entregado (0)'));
  assert.ok(html.includes('Pasar a preparación'));
  assert.ok(html.includes('Enviar en camino'));
  assert.ok(html.includes('Tomar pedido'));
  assert.ok(html.includes('Ir con Google Maps'));
  assert.ok(html.includes('destination=-13.65542,-73.38721'));
  assert.ok(!html.includes('-13.65542, -73.38721'));
  assert.ok(!html.includes('Confirmados'));
  assert.ok(!html.includes('Listos ('));
  assert.ok(!html.includes('Cambiar estado manualmente'));
});

test('driver sees assigned orders in preparation or route with 1-tap Google Maps and Waze links and never raw coordinate text', () => {
  const prepDriverOrder = order('Preparando');
  prepDriverOrder.customer = { ...prepDriverOrder.customer, gps: { lat: -13.65542, lng: -73.38721 } };
  const html = renderToStaticMarkup(<DriverDeliveryPanel {...props} currentUser={{ id: 'driver', email: 'driver@example.test' }} orders={[order('Por Corroborar'), prepDriverOrder]} />);
  assert.ok(!html.includes('PED-VALIDAR'));
  assert.ok(html.includes('PED-PREPARANDO'));
  assert.ok(html.includes('Iniciar Reparto'));
  assert.ok(html.includes('Ir con Google Maps'));
  assert.ok(html.includes('Ir con Waze'));
  assert.ok(html.includes('destination=-13.65542,-73.38721'));
  assert.ok(!html.includes('GPS exacto del cliente'));
  assert.ok(!html.includes('-13.65542, -73.38721'));
});

for (const method of ['Yape', 'Plin', 'Efectivo', 'Transferencia', 'Tarjeta']) {
  test(`driver warns about unpaid ${method} on arrival and shows all collection methods`, () => {
    const delivery = order('En camino');
    delivery.customer = { ...delivery.customer, paymentMethod: method, paymentTiming: 'Al llegar' };
    const html = renderToStaticMarkup(<DriverDeliveryPanel {...props} currentUser={{ id: 'driver' }} orders={[delivery]} />);
    assert.ok(html.includes('SOLICITAR PAGO ANTES DE ENTREGAR'));
    assert.ok(html.includes('Confirmar cobro y entrega'));
    assert.ok(html.includes('S/ 10.00'));
    for (const option of ['Yape', 'Plin', 'Efectivo', 'Transferencia', 'Tarjeta']) assert.ok(html.includes(`value="${option}"`));
    assert.ok(!html.includes('PAGO CONFIRMADO'));
    const paidHtml = renderToStaticMarkup(<DriverDeliveryPanel {...props} currentUser={{ id: 'driver' }} orders={[{ ...delivery, paymentVerified: true }]} />);
    assert.ok(paidHtml.includes('No volver a cobrar'));
    assert.ok(!paidHtml.includes('Confirmar cobro y entrega'));
  });
}

test('management accepts payment on arrival without requesting an advance voucher', () => {
  const pending = order('Por Corroborar');
  pending.customer = { ...pending.customer, paymentMethod: 'Yape', paymentTiming: 'Al llegar' };
  const html = renderToStaticMarkup(<OrderManager {...props} orders={[pending]} />);
  assert.ok(html.includes('PAGO AL LLEGAR'));
  assert.ok(html.includes('Informa al repartidor'));
  assert.ok(html.includes('Pasar a preparación'));
  assert.ok(html.includes('Pago al llegar'));
  assert.ok(html.includes('Pendiente de cobro'));
  assert.ok(!html.includes('Validar Abono'));
  assert.ok(!html.includes('para iniciar la preparaci'));
});

test('delivered and cancelled orders no longer expose assignment or dispatch controls', () => {
  const delivered = { ...order('Entregado'), paymentVerified: true };
  const deliveredHtml = renderToStaticMarkup(<OrderManager {...props} orders={[delivered]} />);
  assert.ok(deliveredHtml.includes('Entregado por'));
  assert.ok(!deliveredHtml.includes('aria-label="Asignar repartidor"'));
  assert.ok(!deliveredHtml.includes('title="Enviar hoja de ruta'));

  const cancelled = order('Cancelado');
  const cancelledHtml = renderToStaticMarkup(<OrderManager {...props} orders={[cancelled]} />);
  assert.ok(cancelledHtml.includes('Pedido cancelado · sin despacho'));
  assert.ok(cancelledHtml.includes('Pedido cancelado · sin cobro'));
  assert.ok(!cancelledHtml.includes('aria-label="Asignar repartidor"'));
});

test('legacy unpaid digital delivery remains collectible and visible to driver and operator', () => {
  const legacy = order('En camino');
  legacy.customer = { ...legacy.customer, paymentMethod: 'Yape' };
  delete legacy.customer.paymentTiming;
  legacy.paymentVerified = false;

  const driverHtml = renderToStaticMarkup(<DriverDeliveryPanel {...props} currentUser={{ id: 'driver' }} orders={[legacy]} />);
  assert.ok(driverHtml.includes('El cliente eligió PAGAR AL LLEGAR por Yape'));
  assert.ok(driverHtml.includes('Confirmar cobro y entrega'));
  assert.ok(!driverHtml.includes('Pago anticipado pendiente'));

  const operatorHtml = renderToStaticMarkup(<OrderManager {...props} orders={[legacy]} />);
  assert.ok(operatorHtml.includes('Cobro pendiente en reparto'));
  assert.ok(operatorHtml.includes('Cobro a cargo del repartidor'));
  assert.ok(!operatorHtml.includes('Validar abono'));
});

test('OrderManager renders staff drivers in the assignment select and includes quick register option', () => {
  const staff = [
    { id: 'drv1', name: 'Carlos Motorizado', email: 'carlos@donhelado.com', role: 'Repartidor', phone: '987654321' },
    { id: 'col1', name: 'Maria Staff', email: 'maria@donhelado.com', role: 'Vendedor' }
  ];
  const deliveryOrder = order('Listo');
  deliveryOrder.customer.orderType = 'delivery';
  const html = renderToStaticMarkup(<OrderManager {...props} staffUsers={staff} orders={[deliveryOrder]} />);
  assert.ok(html.includes('Carlos Motorizado'));
  assert.ok(html.includes('Registrar nuevo repartidor'));
  assert.ok(html.includes('Asignar repartidor…'));
});

test('DriverDeliveryPanel in admin mode renders driver filter selector and shows deliveries across drivers', () => {
  const staff = [
    { id: 'drv1', name: 'Carlos Motorizado', email: 'carlos@donhelado.com', role: 'Repartidor' }
  ];
  const orderForDriver = order('Listo');
  orderForDriver.assignedDriver = { id: 'drv1', name: 'Carlos Motorizado', email: 'carlos@donhelado.com' };
  
  const html = renderToStaticMarkup(
    <DriverDeliveryPanel
      {...props}
      currentUser={{ id: 'admin1', email: 'admin@donhelado.com', role: 'Administrador' }}
      staffUsers={staff}
      orders={[orderForDriver]}
    />
  );
  assert.ok(html.includes('🛵 Reparto'));
  assert.ok(html.includes('Filtrar Repartidor:'));
  assert.ok(html.includes('Todos los Repartidores'));
  assert.ok(html.includes('Carlos Motorizado'));
});

test('a digital advance payment is validated with its amount before it can be accepted', () => {
  const pending = order('Por Corroborar');
  pending.customer = { ...pending.customer, paymentMethod: 'Yape', paymentTiming: 'Anticipado' };
  const html = renderToStaticMarkup(<OrderManager {...props} orders={[pending]} />);
  assert.ok(html.includes('Validar Yape · S/ 10.00'));
  assert.ok(html.includes('class="order-more"'));
  assert.ok(html.indexOf('Cancelar pedido') > html.indexOf('Imprimir comanda'), 'cancel stays last, away from the main action');
});

test('OrderManager displays product details across all statuses and separates web SMS from WhatsApp bot', () => {
  const webOrder = {
    ...order('Preparando'),
    notes: 'Sin maní',
    items: [
      { type: 'custom', name: 'Copa Artesanal', quantity: 2, price: 8, base: { name: 'Vaso' }, scoops: [{ name: 'Lúcuma' }, { name: 'Fresa' }], toppings: [{ name: 'Oreo' }] },
      { type: 'pack', name: 'Pack Familiar', quantity: 1, price: 25, items: '1 Litro + 2 Paletas' },
    ],
  };
  const waOrder = {
    ...order('En camino'),
    id: 'PED-WA-123',
    source: 'whatsapp',
    waId: '51987654321',
    items: [{ type: 'liter', name: 'Litro Friozo', quantity: 1, price: 29, flavors: [{ name: 'Mango' }], toppings: [{ name: 'Oreo' }], syrup: { name: 'Fudge' } }],
  };
  const htmlWeb = renderToStaticMarkup(<OrderManager {...props} orders={[webOrder]} />);
  assert.ok(htmlWeb.includes('Copa Artesanal'));
  assert.ok(htmlWeb.includes('Sabores: Lúcuma, Fresa'));
  assert.ok(htmlWeb.includes('Pack Familiar'));
  assert.ok(htmlWeb.includes('Sin maní'));
  assert.ok(htmlWeb.includes('Notificar por SMS'));
  assert.ok(!htmlWeb.includes('Reenviar seguimiento'));

  const htmlWa = renderToStaticMarkup(<OrderManager {...props} orders={[waOrder]} />);
  assert.ok(htmlWa.includes('Litro Friozo'));
  assert.ok(htmlWa.includes('Sabores: Mango'));
  assert.ok(htmlWa.includes('Toppings: Oreo'));
  assert.ok(htmlWa.includes('Salsa: Fudge'));
  assert.ok(htmlWa.includes('Reenviar seguimiento'));
  assert.ok(!htmlWa.includes('Notificar por SMS'));
});

test('OrderTaker supports phone-call Delivery, starts empty ticket at S/ 0.00, prices toppings, and never labels everything Incluido', () => {
  const html = renderToStaticMarkup(
    <OrderTaker
      catalog={{
        bases: [{ id: 'cono', name: 'Cono', price: 2 }],
        flavors: [{ id: 'lucuma', name: 'Lúcuma', price: 4 }],
        toppings: [{ id: 'oreo', name: 'Galleta Oreo', price: 0.5 }],
        packs: [{ id: 'p1', name: 'Pack Dúo', price: 18 }],
        literConfig: { active: true, price: 16, maxFlavors: 4 },
      }}
      shopConfig={{ tableOrdersEnabled: false, barOrdersEnabled: false, deliveryOrdersEnabled: true }}
      orders={[]}
      deliveryFee={4}
    />
  );
  assert.ok(html.includes('Tomador de Pedidos'));
  assert.ok(html.includes('Delivery (Llamada / Domicilio)'));
  assert.ok(html.includes('Para llevar / Recojo en tienda'));
  assert.ok(html.includes('Teléfono / Celular de quien llama'));
  assert.ok(html.includes('Dirección de entrega'));
  assert.ok(html.includes('Armar 1 Litro'));
  assert.ok(html.includes('Litro Favoritos'));
  assert.ok(html.includes('TOTAL A COBRAR:'));
  assert.ok(html.includes('S/ 0.00'));
  assert.ok(!html.includes('>S/ 4.00<'));
  assert.ok(!html.includes('>Incluido<'));
});
