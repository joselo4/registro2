import { sanitizeHTML } from './security.js';

/**
 * Validador integral del ingreso de pedidos (Delivery, Mesa, Barra, Llevar).
 * Asegura que todos los datos requeridos por canal estén presentes y sean válidos.
 */
export const validateOrderInput = ({
  name = '',
  phone = '',
  address = '',
  orderType = 'Delivery',
  needsTable = false,
  tableNumber = null,
  cart = [],
  paymentMethod = '',
  occupiedTables = []
}) => {
  const errors = {};

  // 1. Validación del Carrito
  if (!Array.isArray(cart) || cart.length === 0) {
    errors.cart = 'El carrito no tiene productos.';
    return { isValid: false, errors };
  }
  if (cart.length > 40 || cart.some(item => !item || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1 || Number(item.quantity) > 99 || !Number.isFinite(Number(item.price)) || Number(item.price) < 0 || Number(item.price) > 10000)) {
    errors.cart = 'Revisa los productos y cantidades del carrito (máximo 99 unidades por producto).';
  }
  if (!['Delivery', 'Mesa', 'Mesa_Llevar', 'Barra', 'Llevar'].includes(orderType)) errors.orderType = 'Selecciona un tipo de entrega válido.';

  // 2. Validación según Canal: Mesas / Consumo Local
  if (needsTable) {
    if (!/^[1-9]\d{0,2}$/.test(String(tableNumber || ''))) {
      errors.table = 'Por favor, selecciona o vincula un número de mesa.';
    } else if (occupiedTables.includes(String(tableNumber))) {
      errors.table = `La Mesa ${tableNumber} ya cuenta con un pedido activo. Debe ser liberada antes de pedir.`;
    }
  }

  // 3. Validación de Nombre (Obligatorio en Delivery, Barra y Llevar)
  const cleanName = sanitizeHTML(name);
  if (!needsTable) {
    if (!cleanName || cleanName.length < 2) {
      errors.name = 'Por favor ingresa tu nombre completo (mínimo 2 letras).';
    }
  }

  // 4. Validación de Celular / WhatsApp (al menos 9 dígitos numéricos)
  if (!needsTable) {
    const digitsOnly = String(phone || '').replace(/\D/g, '');
    if (!digitsOnly || digitsOnly.length < 9 || digitsOnly.length > 15) {
      errors.phone = 'Ingresa un número de celular o WhatsApp válido (entre 9 y 15 dígitos).';
    }
  }

  // 5. Validación de Dirección (Obligatoria para Delivery)
  if (orderType === 'Delivery') {
    const cleanAddress = sanitizeHTML(address);
    if (!cleanAddress || cleanAddress.length < 5) {
      errors.address = 'Ingresa una dirección de entrega completa (calle, número y referencia).';
    }
  }

  // 6. Validación de Forma de Pago
  if (!paymentMethod) {
    errors.paymentMethod = 'Selecciona una forma de pago válida.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors
  };
};

/**
 * Devuelve la información de etapa según el estado actual y si es Delivery o Salón/Mesa
 */
export const getOrderStageInfo = (status, isDelivery = true) => {
  const normalized = status === 'Pendiente' || status === 'Listo' ? 'Preparando' : status;
  const stages = isDelivery ? ['Por Corroborar', 'Preparando', 'En camino', 'Entregado'] : ['Por Corroborar', 'Preparando', 'Entregado'];
  const labels = {
    'Por Corroborar': 'Validando',
    Preparando: 'En preparación',
    'En camino': 'En camino',
    Entregado: 'Entregado',
    Cancelado: 'Cancelado',
  };
  const colors = {
    'Por Corroborar': 'var(--warning)',
    Preparando: 'var(--accent-violet)',
    'En camino': 'var(--delivery-ink, #c43c1c)',
    Entregado: 'var(--success)',
    Cancelado: 'var(--danger)',
  };
  const index = stages.indexOf(normalized);
  return {
    text: index >= 0 ? `${index + 1}/${stages.length} ${labels[normalized]}` : labels[normalized] || status,
    color: colors[normalized] || 'var(--text-light)',
    step: index >= 0 ? `Paso ${index + 1}` : '',
  };
};
