import { normalizeEmail, isTrustedAdmin, normalizeRole } from './_security.js';
import { isPaymentOnArrival, orderPaymentTiming, DELIVERY_PAYMENT_METHODS } from '../../src/utils/orderLifecycle.js';
import { canOpenModule } from '../../src/utils/adminModules.js';

export function orderStaffRole(user) {
  if (String(user?.app_metadata?.status || '').toLowerCase().includes('suspend')) return '';
  if (isTrustedAdmin(user)) return 'admin';
  const role = normalizeRole(user?.app_metadata?.role, '').toLowerCase();
  return ['operador', 'vendedor', 'cocina', 'repartidor', 'cajero', 'mozo'].includes(role) ? role : '';
}

export async function readStaffPermissions(client) {
  if (!client) return {};
  const { data, error } = await client.from('helados_sync').select('value').eq('key', 'staff_permissions').maybeSingle();
  if (error) throw new Error('No se pudieron verificar los permisos del personal.', { cause: error });
  return data?.value && typeof data.value === 'object' && !Array.isArray(data.value) ? data.value : {};
}

export function staffCanOpen(user, moduleId, staffPermissions = {}) {
  const role = orderStaffRole(user);
  if (!role) return false;
  if (role === 'admin') return true;
  return canOpenModule({ email: user?.email || '', role }, moduleId, staffPermissions);
}

export function hasFullOrderScope(user, staffPermissions = {}) {
  const role = orderStaffRole(user);
  if (!role) return false;
  if (role === 'admin') return true;
  return ['orders', 'ordertaker', 'operations', 'kds', 'table_orders', 'crm', 'surveys', 'finance', 'stats'].some(mod => staffCanOpen(user, mod, staffPermissions));
}

export function driverOwnsOrder(user, order) {
  return Boolean(order?.assignedDriver && (
    (user.id && String(order.assignedDriver.id) === String(user.id)) ||
    (user.email && normalizeEmail(order.assignedDriver.email) === normalizeEmail(user.email))
  ));
}

export function allowedOrderChange(user, previous, next, staffPermissions = {}) {
  const role = orderStaffRole(user);
  if (!role) return false;
  if (role === 'admin' || ['orders', 'operations', 'table_orders', 'finance'].some(mod => staffCanOpen(user, mod, staffPermissions))) {
    return true;
  }
  if (!previous) return false;

  const canKds = staffCanOpen(user, 'kds', staffPermissions);
  const canDriver = staffCanOpen(user, 'driver_panel', staffPermissions);

  if (canDriver && driverOwnsOrder(user, previous) && ['En camino', 'Entregado'].includes(next.status)) {
    const collecting = previous.status === 'En camino' && next.status === 'Entregado' && isPaymentOnArrival(previous) && !previous.paymentVerified && next.paymentVerified === true;
    const verifiedOk = previous.paymentVerified === next.paymentVerified || collecting;
    let customerOk = JSON.stringify(previous.customer) === JSON.stringify(next.customer);
    if (!customerOk && collecting && DELIVERY_PAYMENT_METHODS.includes(next.customer?.paymentMethod)) {
      const expectedCustomer = { ...previous.customer, paymentMethod: next.customer.paymentMethod };
      if (!['Al llegar', 'Anticipado'].includes(previous.customer?.paymentTiming)) expectedCustomer.paymentTiming = orderPaymentTiming(previous);
      customerOk = JSON.stringify(expectedCustomer) === JSON.stringify(next.customer);
    }
    const allowed = new Set(['status', 'statusHistory', 'updatedAt', 'paymentVerified', 'customer']);
    if (verifiedOk && customerOk && [...new Set([...Object.keys(previous), ...Object.keys(next)])].every(key => allowed.has(key) || JSON.stringify(previous[key]) === JSON.stringify(next[key]))) {
      return true;
    }
  }

  if (canKds && ['Preparando', 'En camino', 'Entregado'].includes(next.status)) {
    if (next.status === 'En camino' && !previous.assignedDriver) return false;
    const allowed = new Set(['status', 'statusHistory', 'updatedAt', 'kitchenReady']);
    return [...new Set([...Object.keys(previous), ...Object.keys(next)])].every(key => allowed.has(key) || JSON.stringify(previous[key]) === JSON.stringify(next[key]));
  }

  return false;
}
