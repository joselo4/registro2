import { createAdminClient, tooManyRequests, fail, hasActiveStaffRecord, json, sameOriginRequest } from './_security.js';
import { saveOrderChange, fetchAllSyncRows } from '../../src/utils/orderRepository.js';
import { mergeOrders, normalizeOrderStatus, orderPaymentTiming, trackingExpired } from '../../src/utils/orderLifecycle.js';
import { orderStaffRole, driverOwnsOrder, allowedOrderChange, readStaffPermissions, staffCanOpen, hasFullOrderScope } from './_orderAccess.js';
import { getEnabledPaymentMethods, operationCodeError, operationCodePolicy } from '../../src/utils/paymentMethods.js';
import { money } from '../../src/utils/checkout.js';
import { isShopOpenCurrently } from '../../src/utils/storeHours.js';
import { validateOrderInput } from '../../src/utils/orderValidation.js';
import { validateCustomerPricing } from '../../src/utils/orderPricing.js';
import { isOrderTypeEnabled } from '../../src/utils/orderChannels.js';
import { clientKey, contactKey, orderLimitError, tableLimitKey } from './_orderLimits.js';
import { newOrderTelegramText, sendTelegramMessage } from './telegram.js';
import { notifyStaff } from './_pushStore.js';
import { businessBody } from './_business.js';

// The server announces each new order itself (Telegram and staff phones), so the notice
// no longer depends on the customer's phone staying online after checkout.
// A failed notice never fails the order.
export async function announceNewOrder(env, order, waitUntil, client) {
  if (!order?.id || order.status === 'Entregado') return;
  const tasks = [];
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(env.TELEGRAM_CHAT_ID || '').trim();
  if (token && chatId) {
    tasks.push(sendTelegramMessage({ token, chatId, text: newOrderTelegramText(order) })
      .then(({ response, payload }) => {
        if (!response.ok || payload?.ok !== true) console.error('order notice rejected by Telegram:', payload?.description || response.status);
      })
      .catch(error => console.error('order notice failed:', error)));
  }
  if (client) {
    const toValidate = order.status === 'Por Corroborar';
    tasks.push(notifyStaff(client, env, {
      title: toValidate ? `🔔 Pedido por validar · S/. ${Number(order.grandTotal || 0).toFixed(2)}` : `🍦 Nuevo pedido · S/. ${Number(order.grandTotal || 0).toFixed(2)}`,
      body: `${order.customer?.name || 'Cliente'} · ${order.customer?.orderType || 'Pedido'} · ${order.customer?.paymentMethod || ''}`.trim(),
      tag: `order-${order.id}`,
      url: '/#admin',
      requireInteraction: toValidate,
    }));
  }
  const all = Promise.all(tasks);
  if (typeof waitUntil === 'function') waitUntil(all);
  else await all;
}

async function checkCustomerPricing(client, order) {
  const keys = ['bases', 'flavors', 'toppings', 'packs', 'popsicles', 'liter_config', 'coupons', 'delivery_fee', 'free_delivery_threshold', 'shop_open'];
  const entries = await Promise.all(keys.map(async key => {
    const { data, error } = await client.from('helados_sync').select('value').eq('key', key).maybeSingle();
    if (error) throw new Error('No se pudo verificar el catálogo. Intenta nuevamente.');
    return [key, data?.value];
  }));
  return validateCustomerPricing(order, Object.fromEntries(entries));
}

async function validatePaymentAvailability(client, previous, next, { enforceStoreHours = true, enforceChannel = true, skipPayment = false } = {}) {
  if (previous && previous.customer?.paymentMethod === next.customer?.paymentMethod) return null;
  const { data, error } = await client.from('helados_sync').select('value').eq('key', 'shop_open').maybeSingle();
  if (error) throw new Error('No se pudo consultar los métodos de pago. Intenta nuevamente.');
  if (!previous && enforceChannel && !isOrderTypeEnabled(data?.value, next.customer?.orderType || 'Barra')) return 'Este canal de atención está desactivado. Elige otro antes de confirmar.';
  if (!previous && enforceStoreHours && !isShopOpenCurrently(data?.value ?? { open: true })) return 'La tienda está cerrada en este momento. Conserva tu carrito e intenta en el horario de atención.';
  if (skipPayment) return null;
  if (!previous && enforceChannel) {
    const policy = operationCodePolicy(data?.value, next.customer?.paymentMethod, orderPaymentTiming(next));
    const error = operationCodeError(policy, next.customer?.operationCode);
    if (error) return error;
  }
  return getEnabledPaymentMethods(data?.value).includes(next.customer?.paymentMethod) ? null : 'Este método de pago ya no está disponible. Selecciona otro método activo.';
}

const TRACKING_EXPIRED = 'El seguimiento de este pedido terminó: está disponible hasta 72 horas después de la entrega. Si necesitas ayuda, escríbenos por WhatsApp.';
const ORDER_ID_RE = /^PED-[A-Z0-9-]{4,40}$/;
const RECEIPT_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ownsReceipt = (order, token) => Boolean(RECEIPT_TOKEN_RE.test(String(token || '')) && order?.submissionKey === token);
const withStaffDriverPhone = async (client, order) => {
  if (!order?.assignedDriver || order.assignedDriver.phone) return order;
  try {
    const { data } = await client.from('helados_sync').select('value').eq('key', 'staff_users').maybeSingle();
    const list = Array.isArray(data?.value) ? data.value : [];
    const match = list.find(u =>
      (order.assignedDriver.id && u?.id && String(u.id) === String(order.assignedDriver.id)) ||
      (order.assignedDriver.email && u?.email && String(u.email).toLowerCase() === String(order.assignedDriver.email).toLowerCase())
    );
    if (match?.phone) {
      return { ...order, assignedDriver: { ...order.assignedDriver, phone: trimText(match.phone, 40) } };
    }
  } catch { /* ignore enrichment failure */ }
  return order;
};

const publicTrackingView = (order) => ({
  id: order.id,
  status: order.status,
  date: order.date,
  updatedAt: order.updatedAt,
  statusHistory: (Array.isArray(order.statusHistory) ? order.statusHistory : [])
    .map(entry => ({ status: entry?.status, timestamp: entry?.timestamp })),
  customer: { orderType: order.customer?.orderType },
  limited: true,
});

const trackingResult = async (client, order, token) => json({
  ok: true,
  order: ownsReceipt(order, token) ? await withStaffDriverPhone(client, order) : publicTrackingView(order),
});

const cleanOrderId = (value) => String(value || '').replace(/\s+/g, '').toUpperCase();

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const trimText = (value, max = 160) => String(value || '').trim().slice(0, max);

const sanitizeCustomerForCreate = (customer, paymentTiming) => {
  const orderType = customer.orderType || 'Delivery';
  const clean = {
    name: trimText(customer.name, 80),
    phone: trimText(customer.phone, 40),
    orderType,
    paymentMethod: trimText(customer.paymentMethod, 60),
    paymentTiming,
  };
  if (customer.address) clean.address = trimText(customer.address, 300);
  if (customer.reference) clean.reference = trimText(customer.reference, 200);
  if (customer.zone) clean.zone = trimText(customer.zone, 80);
  if (customer.tableNumber !== undefined && customer.tableNumber !== null && String(customer.tableNumber).trim() !== '') {
    clean.tableNumber = trimText(customer.tableNumber, 10);
  }
  if (customer.operationCode) clean.operationCode = trimText(customer.operationCode, 50);
  if (customer.notes) clean.notes = trimText(customer.notes, 300);
  const lat = Number(customer.gps?.lat);
  const lng = Number(customer.gps?.lng);
  if (customer.gps && typeof customer.gps === 'object' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    clean.gps = { lat, lng };
  }
  return clean;
};

const staffSession = async (request, client) => {
  const token = request.headers.get('Authorization')?.replace(/^Bearer /, '');
  if (!token) return null;
  const { data, error } = await client.auth.getUser(token);
  const user = data?.user;
  const role = !error && orderStaffRole(user);
  if (!role) return null;
  return await hasActiveStaffRecord(client, user) ? user : null;
};

const safeDate = (value) => {
  const date = new Date(value || '');
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
};

const isValidOrderItem = (item) => {
  if (!isPlainObject(item)) return false;
  const quantity = Number(item.quantity);
  const price = Number(item.price);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return false;
  if (!Number.isFinite(price) || price < 0 || price > 10000) return false;
  if (String(item.name || '').length > 160) return false;
  if (!trimText(item.name || item.type || item.id, 160)) return false;
  return true;
};

const validateOrderForCreate = (order) => {
  if (!isPlainObject(order)) return 'Pedido invalido.';
  if (JSON.stringify(order).length > 50000) return 'El pedido es demasiado grande.';
  const id = cleanOrderId(order.id);
  if (!ORDER_ID_RE.test(id)) return 'Codigo de pedido invalido.';
  if (!RECEIPT_TOKEN_RE.test(String(order.submissionKey || ''))) return 'Identificador seguro de pedido inválido.';
  if (!Array.isArray(order.items) || order.items.length === 0 || order.items.length > 40) {
    return 'El pedido debe incluir productos validos.';
  }
  if (!order.items.every(isValidOrderItem)) return 'El pedido contiene productos invalidos.';
  if (!isPlainObject(order.customer)) return 'Datos del cliente invalidos.';
  const input = validateOrderInput({ ...order.customer, cart: order.items, needsTable: ['Mesa', 'Mesa_Llevar'].includes(order.customer.orderType) });
  if (!input.isValid) return Object.values(input.errors)[0];
  if (order.customer.paymentTiming !== undefined && !['Al llegar', 'Anticipado'].includes(order.customer.paymentTiming)) return 'Modalidad de pago inválida.';
  if (!trimText(order.customer.name, 80)) return 'Falta el nombre del cliente.';
  if (!trimText(order.customer.phone, 40)) return 'Falta el telefono del cliente.';
  if (String(order.customer.name).length > 80 || String(order.customer.phone).length > 40 || String(order.customer.address || '').length > 300 || String(order.customer.operationCode || '').length > 50) return 'Los datos del cliente son demasiado largos.';
  if (!Number.isFinite(Number(order.grandTotal)) || Number(order.grandTotal) < 0) {
    return 'Total del pedido invalido.';
  }
  const subtotal = money(order.items.reduce((sum, item) => sum + money(item.price) * Number(item.quantity), 0));
  const deliveryFee = Number(order.deliveryFee ?? 0);
  const discount = Number(order.discount ?? 0);
  if (!Number.isFinite(deliveryFee) || deliveryFee < 0 || !Number.isFinite(discount) || discount < 0 || discount > subtotal) return 'Los importes de envío o descuento no son válidos.';
  if (order.total !== undefined && (!Number.isFinite(Number(order.total)) || Math.abs(Number(order.total) - subtotal) > 0.011)) return 'El subtotal no coincide con los productos. Revisa tu carrito.';
  if (Math.abs(Number(order.grandTotal) - money(subtotal + deliveryFee - discount)) > 0.011) return 'El total no coincide con los productos, envío y descuento. Revisa tu carrito.';
  return null;
};

const validateOperatorOrderForCreate = (order) => {
  if (!isPlainObject(order) || JSON.stringify(order).length > 50000) return 'Pedido inválido.';
  if (!/^(PED|FIS|ORD)-[A-Z0-9-]{3,40}$/.test(cleanOrderId(order.id))) return 'Código de pedido inválido.';
  if (!Array.isArray(order.items) || order.items.length === 0 || order.items.length > 40 || !order.items.every(isValidOrderItem)) return 'El pedido contiene productos inválidos.';
  if (!isPlainObject(order.customer) || !trimText(order.customer.name, 80)) return 'Faltan los datos del cliente.';
  const orderType = order.customer.orderType || 'Barra';
  if (!['Delivery', 'Mesa', 'Mesa_Llevar', 'Barra', 'Llevar'].includes(orderType)) return 'Tipo de atención inválido.';
  if (['Mesa', 'Mesa_Llevar'].includes(orderType) && !/^[1-9]\d{0,2}$/.test(String(order.customer.tableNumber || ''))) return 'Número de mesa inválido.';
  if (orderType === 'Delivery' && trimText(order.customer.address, 200).length < 5) return 'Falta la dirección de entrega.';
  if (!trimText(order.customer.paymentMethod, 60)) return 'Selecciona un método de pago.';
  if (!['Por Corroborar', 'Preparando', 'Pendiente', 'Entregado'].includes(order.status)) return 'El pedido del operador debe iniciar validando, en preparación o como venta terminada.';
  if (order.status === 'Entregado' && order.paymentVerified !== true) return 'Una venta terminada requiere cobro confirmado.';
  const subtotal = money(order.items.reduce((sum, item) => sum + money(item.price) * Number(item.quantity), 0));
  const deliveryFee = Number(order.deliveryFee ?? 0);
  const discount = Number(order.discount ?? 0);
  if (!Number.isFinite(deliveryFee) || deliveryFee < 0 || !Number.isFinite(discount) || discount < 0 || discount > subtotal) return 'Los importes de envío o descuento no son válidos.';
  if (!Number.isFinite(Number(order.grandTotal)) || Math.abs(Number(order.grandTotal) - money(subtotal + deliveryFee - discount)) > 0.011) return 'El total no coincide con los productos.';
  return null;
};

const sanitizeSurvey = (survey) => {
  if (!isPlainObject(survey)) return null;
  const rating = Number(survey.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  return {
    rating,
    comment: trimText(survey.comment, 500),
    date: safeDate(survey.date),
  };
};

export async function onRequestGet({ request, env }, makeClient = createAdminClient) {
  try {
    if (!sameOriginRequest(request)) return fail(403, 'origin', 'Origen no permitido.');

    const url = new URL(request.url);
    if (url.searchParams.get('scope') === 'operations') {
      const client = await makeClient(env);
      const user = await staffSession(request, client);
      if (!user) return fail(403, 'auth', 'Inicia sesión con una cuenta de operador.');
      const { data: staffRows, error: staffError } = await client.from('helados_sync').select('key,value').in('key', ['staff_permissions', 'staff_users']);
      if (staffError) return fail(503, 'read', 'No se pudieron verificar los permisos del personal.');
      const staffPermissions = staffRows.find(row => row.key === 'staff_permissions')?.value || {};
      const rawStaff = staffRows.find(row => row.key === 'staff_users')?.value;
      const staffUsers = Array.isArray(rawStaff)
        ? rawStaff.map(entry => {
            const copy = { ...(entry || {}), phone: entry?.phone || '' };
            delete copy.password;
            return copy;
          })
        : undefined;
      const fullScope = hasFullOrderScope(user, staffPermissions);
      if (!fullScope && !staffCanOpen(user, 'driver_panel', staffPermissions)) {
        return json({ ok: true, orders: [], staffUsers, staffPermissions });
      }
      const [rows, oldOrders] = await Promise.all([
        fetchAllSyncRows(client, 'order\\_%'),
        client.from('helados_sync').select('value').eq('key', 'orders').maybeSingle(),
      ]);
      if (oldOrders.error) return fail(503, 'read', 'No se pudo consultar el historial de pedidos.');
      let orders = mergeOrders(oldOrders.data?.value, rows
        .filter(row => row.key.startsWith('order_') && !row.key.startsWith('order_call_')).map(row => row.value));
      if (!fullScope) orders = orders.filter(order => driverOwnsOrder(user, order));
      return json({ ok: true, orders, staffUsers, staffPermissions });
    }
    const id = cleanOrderId(url.searchParams.get('id'));
    if (!ORDER_ID_RE.test(id)) return fail(400, 'input', 'Codigo de pedido invalido.');
    // Public status refreshes every ten seconds. Bound repeated lookups of short codes.
    if (tooManyRequests(request, 'tracking', 90, 60_000) ||
        tooManyRequests(request, 'tracking-codes', 12, 5 * 60_000, Date.now(), id)) {
      return fail(429, 'rate', 'Demasiadas consultas. Vuelve a intentarlo en unos minutos.');
    }
    // Older apps still send the receipt in the query string.
    const receiptToken = request.headers.get('Authorization')?.match(/^Receipt (.+)$/i)?.[1] || url.searchParams.get('token');

    const adminClient = await makeClient(env);
    const { data, error } = await adminClient
      .from('helados_sync')
      .select('value')
      .eq('key', `order_${id}`)
      .maybeSingle();

    if (error) return fail(502, 'read', 'No se pudo leer el pedido. Intenta nuevamente.');
    if (!data?.value) {
      // Compatibility for confirmed orders saved by older operator versions.
      const { data: legacy, error: legacyError } = await adminClient.from('helados_sync').select('value').eq('key', 'orders').maybeSingle();
      if (legacyError) return fail(502, 'read', 'No se pudo consultar el historial de pedidos.');
      const order = Array.isArray(legacy?.value) && legacy.value.find(item => cleanOrderId(item?.id) === id);
      if (order && trackingExpired(order)) return fail(410, 'expired', TRACKING_EXPIRED);
      if (order) return await trackingResult(adminClient, order, receiptToken);
      return fail(404, 'not_found', 'Pedido no encontrado.');
    }

    if (trackingExpired(data.value)) return fail(410, 'expired', TRACKING_EXPIRED);
    return await trackingResult(adminClient, data.value, receiptToken);
  } catch (err) {
    console.error('order read failed:', err);
    return json({ error: 'No se pudo consultar el pedido. Intenta nuevamente.' }, 500);
  }
}

export async function onRequestPost(context, makeClient = createAdminClient) {
  const { request, env } = context;
  const waitUntil = typeof context.waitUntil === 'function' ? context.waitUntil.bind(context) : null;
  try {
    if (!sameOriginRequest(request)) return fail(403, 'origin', 'Origen no permitido.');

    const body = await businessBody(request, 150000);
    if (body instanceof Response) return body;
    if (body?.action === 'update') {
      const client = await makeClient(env);
      const user = await staffSession(request, client);
      if (!user) return fail(403, 'auth', 'Inicia sesión con una cuenta de operador.');
      if (!isPlainObject(body.order) || !isPlainObject(body.previous) || !/^(PED|FIS|ORD)-[A-Z0-9-]{3,40}$/.test(body.order.id) || JSON.stringify(body).length > 150000) return fail(400, 'input', 'Pedido inválido.');
      if (cleanOrderId(body.previous.id) !== cleanOrderId(body.order.id)) return fail(400, 'input', 'El código del pedido no puede cambiar al actualizar.');
      const staffPermissions = await readStaffPermissions(client);
      if (!allowedOrderChange(user, body.previous, body.order, staffPermissions)) return fail(403, 'auth', 'Tu rol o permisos no permiten este cambio de pedido.');
      const staffRole = orderStaffRole(user);
      if (staffRole !== 'admin' && body.previous.paymentVerified) {
        const lockedFinancial = ['grandTotal', 'total', 'discount', 'deliveryFee', 'items', 'paymentVerified', 'paymentVerifiedBy', 'paymentVerifiedAt'];
        if (lockedFinancial.some(field => JSON.stringify(body.previous[field]) !== JSON.stringify(body.order[field]))) {
          return fail(403, 'auth', 'Solo un administrador puede modificar importes o auditoría de un pago ya verificado.');
        }
      }
      try {
        let proposedOrder = body.order;
        if (!body.previous.paymentVerified && proposedOrder.paymentVerified) {
          proposedOrder = {
            ...proposedOrder,
            paymentVerifiedAt: new Date().toISOString(),
            paymentVerifiedBy: {
              id: user.id || null,
              email: user.email || null,
              role: staffRole,
            },
          };
        }
        const paymentError = await validatePaymentAvailability(client, body.previous, proposedOrder);
        if (paymentError) return fail(400, 'payment', paymentError);
        const order = await saveOrderChange(client, body.previous, proposedOrder);
        return json({ ok: true, order });
      } catch (error) { return fail(409, 'update', error.message || 'No se pudo guardar el pedido.'); }
    }
    if (body?.action === 'customer_correct') {
      // The customer spotted a mistake before the shop confirmed the order:
      // cancel it (with their private receipt) so they can fix the cart and resend.
      const correctId = cleanOrderId(body.id);
      if (!ORDER_ID_RE.test(correctId)) return fail(400, 'input', 'Código de pedido inválido.');
      const client = await makeClient(env);
      const key = `order_${correctId}`;
      const { data: row, error: readError } = await client.from('helados_sync').select('value,updated_at').eq('key', key).maybeSingle();
      if (readError) return fail(502, 'read', 'No se pudo leer el pedido. Intenta nuevamente.');
      if (!row?.value) return fail(404, 'not_found', 'Pedido no encontrado.');
      if (!ownsReceipt(row.value, body.submissionKey)) return fail(403, 'auth', 'Abre el enlace privado de tu pedido para corregirlo.');
      if (row.value.status !== 'Por Corroborar' || row.value.paymentVerified) {
        return fail(409, 'locked', 'La tienda ya confirmó tu pedido y no se puede corregir desde aquí. Escríbenos por WhatsApp y te ayudamos.');
      }
      const now = new Date().toISOString();
      const next = {
        ...row.value,
        status: 'Cancelado',
        cancelledBy: 'cliente',
        cancelReason: 'El cliente lo anuló para corregirlo.',
        statusHistory: [...(Array.isArray(row.value.statusHistory) ? row.value.statusHistory : []), { status: 'Cancelado', timestamp: now, by: 'cliente' }],
        updatedAt: now,
        revision: (Number(row.value.revision) || 0) + 1,
      };
      const { data: saved, error: writeError } = await client.from('helados_sync')
        .update({ key, value: next, updated_at: now })
        .eq('key', key)
        .eq('value', JSON.stringify(row.value))
        .select('value')
        .maybeSingle();
      if (writeError) return fail(502, 'write', 'No se pudo corregir el pedido. Intenta nuevamente.');
      if (!saved?.value) return fail(409, 'conflict', 'La tienda acaba de actualizar tu pedido. Revisa su estado antes de corregirlo.');
      if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
        try {
          await sendTelegramMessage({ token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID, text: `✏️ Pedido ${correctId} anulado por el cliente para corregirlo. No lo prepares: llegará un pedido nuevo con los cambios.` });
        } catch {
          // The order is already cancelled; the admin panel shows it either way.
        }
      }
      return json({ ok: true, order: saved.value });
    }
    if (body?.action === 'create_operator') {
      const client = await makeClient(env);
      const user = await staffSession(request, client);
      const role = orderStaffRole(user);
      const staffPermissions = await readStaffPermissions(client);
      if (!role || (role !== 'admin' && !['ordertaker', 'table_orders', 'orders'].some(mod => staffCanOpen(user, mod, staffPermissions)))) {
        return fail(403, 'auth', 'Tus permisos no permiten registrar pedidos o ventas.');
      }
      const order = body.order;
      const validationError = validateOperatorOrderForCreate(order);
      if (validationError) return fail(400, 'input', validationError);

      const id = cleanOrderId(order.id);
      if (/^PED-\d{4,6}$/.test(id)) {
        const { data: legacy, error } = await client.from('helados_sync').select('value').eq('key', 'orders').maybeSingle();
        if (error) return fail(502, 'read', 'No se pudo verificar el código del pedido.');
        if (Array.isArray(legacy?.value) && legacy.value.some(item => cleanOrderId(item?.id) === id)) {
          return fail(409, 'code_conflict', 'Este código ya pertenece a otro pedido.');
        }
      }
      const normalizedStatus = normalizeOrderStatus(order.status);
      const isCourtesy = Number(order.grandTotal) === 0 && order.customer.paymentMethod === 'Cortesía/Gratis';
      const paymentError = await validatePaymentAvailability(client, null, order, { enforceStoreHours: false, enforceChannel: false, skipPayment: isCourtesy });
      if (paymentError) return fail(400, 'payment', paymentError);

      const now = new Date().toISOString();
      const paymentVerified = order.paymentVerified === true;
      const submissionKey = RECEIPT_TOKEN_RE.test(String(order.submissionKey || ''))
        ? String(order.submissionKey)
        : crypto.randomUUID();
      const nextOrder = {
        id,
        revision: 1,
        submissionKey,
        contactKey: contactKey(order.customer?.phone),      // lets the WhatsApp bot recognise this customer
        customer: sanitizeCustomerForCreate(
          { ...order.customer, orderType: order.customer.orderType || 'Barra' },
          orderPaymentTiming({ ...order, paymentVerified })
        ),
        ...(order.notes ? { notes: trimText(order.notes, 300) } : {}),
        items: order.items,
        total: money(order.items.reduce((sum, item) => sum + money(item.price) * Number(item.quantity), 0)),
        deliveryFee: Number(order.deliveryFee) || 0,
        discount: Number(order.discount) || 0,
        couponCode: trimText(order.couponCode, 80) || null,
        grandTotal: Number(order.grandTotal),
        paymentVerified,
        tablePaid: normalizedStatus === 'Entregado' && order.tablePaid === true && paymentVerified,
        assignedDriver: null,
        status: normalizedStatus,
        statusHistory: [{ status: normalizedStatus, timestamp: now }],
        date: safeDate(order.date),
        updatedAt: now,
        isOperator: true,
        ...(paymentVerified ? {
          paymentVerifiedAt: now,
          paymentVerifiedBy: { id: user.id || null, email: user.email || null, role },
        } : {}),
        ...(normalizedStatus === 'Entregado' ? { deliveredAt: now } : {}),
      };
      const { data: saved, error } = await client
        .from('helados_sync')
        .insert({ key: `order_${id}`, value: nextOrder, updated_at: now })
        .select('value')
        .maybeSingle();
      if (error?.code === '23505') return fail(409, 'code_conflict', 'Este código ya pertenece a otro pedido.');
      if (error || !saved?.value) return fail(502, 'write', 'No se pudo guardar el pedido del operador.');
      await announceNewOrder(env, saved.value, waitUntil, client);
      return json({ ok: true, order: saved.value });
    }
    const order = body?.order || body?.value;
    const id = cleanOrderId(body?.id || order?.id);
    if (!ORDER_ID_RE.test(id)) return fail(400, 'input', 'Codigo de pedido invalido.');

    const adminClient = await makeClient(env);
    const { data: existingRow, error: readError } = await adminClient
      .from('helados_sync')
      .select('value,updated_at')
      .eq('key', `order_${id}`)
      .maybeSingle();

    if (readError) return fail(502, 'read', 'No se pudo validar el pedido. Intenta nuevamente.');

    let nextOrder = null;
    if (existingRow?.value) {
      if (!order?.survey && ownsReceipt(existingRow.value, order?.submissionKey)) {
        return json({ ok: true, order: existingRow.value });
      }
      const survey = sanitizeSurvey(order?.survey);
      if (!survey) return fail(409, 'code_conflict', 'Este código ya pertenece a un pedido registrado.');
      if (!ownsReceipt(existingRow.value, order?.submissionKey)) return fail(403, 'auth', 'El enlace de este pedido es necesario para enviar la encuesta.');
      if (existingRow.value.survey) return fail(409, 'conflict', 'La encuesta de este pedido ya fue registrada.');
      if (existingRow.value.status !== 'Entregado') return fail(400, 'input', 'La encuesta está disponible después de la entrega.');
      nextOrder = {
        ...existingRow.value,
        survey,
      };
    } else {
      const validationError = validateOrderForCreate(order);
      if (validationError) return fail(400, 'input', validationError);
      const paymentError = await validatePaymentAvailability(adminClient, null, order);
      if (paymentError) return fail(400, 'payment', paymentError);
      const pricingError = await checkCustomerPricing(adminClient, order);
      if (pricingError) return fail(pricingError.startsWith('La configuración de envío') ? 503 : 400, 'pricing', pricingError);
      if (cleanOrderId(order.id) !== id) return fail(400, 'input', 'Los códigos del pedido no coinciden.');
      const contact = contactKey(order.customer.phone);
      const clientId = await clientKey(request, env.ORDER_LIMIT_SECRET || env.SUPABASE_SERVICE_ROLE_KEY);
      const isTableOrder = ['Mesa', 'Mesa_Llevar'].includes(order.customer.orderType);
      const limitError = await orderLimitError(adminClient, { contact, clientId, isTableOrder, tableNumber: order.customer.tableNumber });
      if (limitError) return fail(429, 'limit', limitError);
      const tKey = isTableOrder ? tableLimitKey(clientId, order.customer.tableNumber) : null;
      const limitFields = {
        createdAt: new Date().toISOString(),
        contactKey: contact,
        clientKey: clientId,
        ...(isTableOrder ? { tableKey: tKey, tableClientKey: clientId } : {}),
      };
      const { data: legacy, error: legacyError } = await adminClient.from('helados_sync').select('value').eq('key', 'orders').maybeSingle();
      if (legacyError) return fail(502, 'read', 'No se pudo validar el historial.');
      if (Array.isArray(legacy?.value) && legacy.value.some(item => cleanOrderId(item?.id) === id)) return fail(409, 'code_conflict', 'Este código ya pertenece a un pedido registrado.');
      nextOrder = {
        id,
        revision: 1,
        customer: sanitizeCustomerForCreate(order.customer, orderPaymentTiming({ ...order, paymentVerified: false })),
        items: order.items,
        total: money(order.items.reduce((sum, item) => sum + money(item.price) * Number(item.quantity), 0)),
        deliveryFee: Number(order.deliveryFee) || 0,
        discount: Number(order.discount) || 0,
        couponCode: trimText(order.couponCode, 80) || null,
        grandTotal: Number(order.grandTotal),
        submissionKey: trimText(order.submissionKey, 100) || null,
        paymentVerified: false,
        tablePaid: false,
        assignedDriver: null,
        status: 'Por Corroborar',
        statusHistory: [
          { status: 'Por Corroborar', timestamp: new Date().toISOString() },
        ],
        date: safeDate(order.date),
        ...limitFields,
      };
    }

    nextOrder.updatedAt = new Date().toISOString();
    nextOrder.revision = (Number(existingRow?.value?.revision) || 0) + 1;
    const record = { key: `order_${id}`, value: nextOrder, updated_at: nextOrder.updatedAt };
    if (!existingRow && nextOrder.couponCode) {
      const { data: savedCouponOrder, error: couponError } = await adminClient.rpc('insert_customer_order', {
        p_order: nextOrder,
        p_coupon_code: nextOrder.couponCode,
      });
      if (couponError?.code === '23505') {
        const { data: concurrent } = await adminClient.from('helados_sync').select('value').eq('key', record.key).maybeSingle();
        if (order?.submissionKey && concurrent?.value?.submissionKey === order.submissionKey) return json({ ok: true, order: concurrent.value });
        return fail(409, 'code_conflict', 'Este código ya pertenece a otro pedido.');
      }
      if (couponError?.code === '22023') return fail(409, 'coupon', 'El cupón ya no está disponible. Actualiza el carrito.');
      if (couponError || !savedCouponOrder?.id) return fail(502, 'write', 'No se pudo guardar el pedido con cupón. Inténtalo nuevamente.');
      await announceNewOrder(env, savedCouponOrder, waitUntil, adminClient);
      return json({ ok: true, order: savedCouponOrder });
    }
    let write;
    if (existingRow) {
      write = adminClient.from('helados_sync').update(record).eq('key', record.key).eq('value', JSON.stringify(existingRow.value));
    } else {
      write = adminClient.from('helados_sync').insert(record);
    }
    const { data: saved, error: writeError } = await write.select('value').maybeSingle();

    if (writeError?.code === '23505') {
      const { data: concurrent } = await adminClient.from('helados_sync').select('value').eq('key', record.key).maybeSingle();
      if (order?.submissionKey && concurrent?.value?.submissionKey === order.submissionKey) return json({ ok: true, order: concurrent.value });
      return fail(409, 'code_conflict', 'Este código ya pertenece a otro pedido.');
    }
    if (writeError) return fail(502, 'write', 'No se pudo guardar el pedido. Inténtalo nuevamente.');
    if (!saved?.value) return fail(409, 'conflict', 'El pedido cambió mientras guardabas. Inténtalo nuevamente.');
    if (!existingRow) await announceNewOrder(env, saved.value, waitUntil, adminClient);
    return json({ ok: true, order: saved.value });
  } catch (err) {
    console.error('order write failed:', err);
    return json({ error: 'No se pudo procesar el pedido. Intenta nuevamente.' }, 500);
  }
}
