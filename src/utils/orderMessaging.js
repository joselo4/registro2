import { trackingCode } from './orderId.js';
import { customerGpsInfo, normalizeOrderStatus, orderStatusLabel, paymentDescription } from './orderLifecycle.js';

export const ORDER_STATUSES = [
  'Por Corroborar',
  'Preparando',
  'En camino',
  'Entregado',
  'Cancelado',
];

export const PUBLIC_TRACKING_ORIGIN = 'https://www.pideanda.com';

export const buildOrderTrackingUrl = (order, origin = PUBLIC_TRACKING_ORIGIN) => {
  const id = String(order?.id || '').trim();
  if (!id) return '';
  const base = String(origin || PUBLIC_TRACKING_ORIGIN).replace(/\/+$/, '');
  const token = String(order?.submissionKey || '').trim();
  return `${base}/?track=${encodeURIComponent(id)}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
};

export const formatTrackingShareMessage = ({ order, storeName = 'Friozo', origin = PUBLIC_TRACKING_ORIGIN }) => {
  const id = String(order?.id || '').trim();
  const url = buildOrderTrackingUrl(order, origin);
  const name = order?.customer?.name ? ` ${order.customer.name}` : '';
  return `¡Hola${name}! 🍦 Aquí puedes seguir tu pedido *${trackingCode(id)}* de *${storeName}* en tiempo real:\n${url}`;
};

export const DEFAULT_SMS_TEMPLATES = {
  'Por Corroborar': 'Hola {cliente}, recibimos tu pedido {pedido} y lo estamos validando. Sigue tu pedido aqui: {seguimiento} {tienda}',
  Preparando: 'Hola {cliente}, tu pedido {pedido} ya esta en preparacion (Total: S/. {total}). Siguelo en vivo: {seguimiento} {tienda}',
  'En camino': 'Hola {cliente}, tu pedido {pedido} ya va en camino con {repartidor}{telefono_repartidor} hacia {direccion}. Siguelo aqui: {seguimiento} {tienda}',
  Entregado: 'Hola {cliente}, tu pedido {pedido} fue entregado. Gracias por comprar en {tienda}.',
  Cancelado: 'Hola {cliente}, tu pedido {pedido} fue cancelado. Comunicate con {tienda} si necesitas ayuda.',
};

export const normalizeSmsTemplates = (templates = {}) =>
  ORDER_STATUSES.reduce((acc, status) => {
    acc[status] = templates?.[status] || (status === 'Preparando' ? templates?.Pendiente : undefined) || DEFAULT_SMS_TEMPLATES[status];
    return acc;
  }, {});

export const formatOrderStatusMessage = ({ template, order, status, storeName }) => {
  const customer = order?.customer || {};
  const normalizedStatus = normalizeOrderStatus(status || order?.status || '');
  const driverName = String(order?.assignedDriver?.name || '').trim() || 'nuestro repartidor';
  const driverPhone = String(order?.assignedDriver?.phone || '').trim();
  const values = {
    cliente: customer.name || 'cliente',
    pedido: trackingCode(order?.id),
    estado: orderStatusLabel(normalizedStatus),
    tienda: storeName || 'la tienda',
    total: Number(order?.grandTotal || 0).toFixed(2),
    direccion: customer.address || customer.tableNumber || 'tu direccion',
    telefono: customer.phone || '',
    repartidor: driverName,
    telefono_repartidor: driverPhone ? ` (${driverPhone})` : '',
    seguimiento: buildOrderTrackingUrl(order),
  };

  return String(template || '')
    .replace(/\{cliente\}/g, values.cliente)
    .replace(/\{pedido\}/g, values.pedido)
    .replace(/\{estado\}/g, values.estado)
    .replace(/\{tienda\}/g, values.tienda)
    .replace(/\{total\}/g, values.total)
    .replace(/\{direccion\}/g, values.direccion)
    .replace(/\{telefono\}/g, values.telefono)
    .replace(/\{repartidor\}/g, values.repartidor)
    .replace(/\{telefono_repartidor\}/g, values.telefono_repartidor)
    .replace(/\{seguimiento\}/g, values.seguimiento);
};

export const buildSmsHref = (phone, message) => {
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  if (!cleanPhone) return '';
  return `sms:${cleanPhone}?body=${encodeURIComponent(message || '')}`;
};

export const formatDriverDispatchMessage = ({ order, storeName, driverName }) => {
  const customer = order?.customer || {};
  const address = customer.address || customer.tableNumber || 'No especificada';
  const reference = customer.reference ? ` (Ref: ${customer.reference})` : '';
  const gps = customerGpsInfo(customer);
  const opCodeText = customer.operationCode ? ` · Op: ${customer.operationCode}` : '';
  const paymentText = order?.paymentVerified
    ? `✅ YA PAGADO (${customer.paymentMethod || 'Digital'}${opCodeText})`
    : `💰 COBRAR / VERIFICAR PAGO: S/. ${Number(order?.grandTotal || 0).toFixed(2)} · ${paymentDescription(order)}${opCodeText}. Solicita el pago y confirma el cobro antes de marcar Entregado.`;
  
  const itemsText = (order?.items || [])
    .map(item => `  • ${item.quantity || 1}x ${item.name || 'Producto'}`)
    .join('\n');

  const mapsQuery = encodeURIComponent(`${address}, Andahuaylas, Peru`);
  const mapsUrl = gps ? gps.directionsUrl : `https://www.google.com/maps/dir/?api=1&destination=${mapsQuery}`;
  const wazeLine = gps ? `\n🚗 *Abrir en Waze:* ${gps.wazeUrl}` : '';

  return `🛵 *HOJA DE RUTA / DESPACHO DE REPARTO - ${(storeName || 'FRIOZO').toUpperCase()}*
━━━━━━━━━━━━━━━━━━━
👤 *Repartidor:* ${driverName || 'Asignado'}
📦 *Pedido:* #${order?.id || ''}
👤 *Cliente:* ${customer.name || 'Cliente'}
📞 *Teléfono Cliente:* ${customer.phone || 'No especificado'}
📍 *Dirección:* ${address}${reference}
🗺️ *Ir con Google Maps:* ${mapsUrl}${wazeLine}
💰 *Pago:* ${paymentText}
📋 *Detalle del Pedido:*
${itemsText || '  • Ver comanda completa'}
━━━━━━━━━━━━━━━━━━━
_¡Buen viaje y conduce con cuidado!_ 🍨`;
};

export const buildWhatsAppHref = (phone, message) => {
  let cleanPhone = String(phone || '').replace(/\D/g, '');
  if (!cleanPhone) return '';
  if (cleanPhone.length === 9 && cleanPhone.startsWith('9')) {
    cleanPhone = `51${cleanPhone}`;
  }
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message || '')}`;
};

