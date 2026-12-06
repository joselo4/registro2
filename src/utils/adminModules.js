// Single source of truth for the admin panel: which modules exist, how they are grouped
// in the menu, which roles can actually work in each one and what each role gets by default.
// The menu (AdminPanel) and the permission editor (UserManager) both read from here.

const normalize = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

export const ROLE_OPTIONS = [
  { value: 'Administrador', label: 'Administrador' },
  { value: 'Cajero', label: 'Cajero' },
  { value: 'Vendedor', label: 'Vendedor' },
  { value: 'Cocina', label: 'Preparación (cocina)' },
  { value: 'Repartidor', label: 'Repartidor' },
  { value: 'Mozo', label: 'Mozo / Salón' },
];

// Role keys used below. They match the roles the server recognises (functions/api/_orderAccess.js).
export function roleKey(user) {
  if (!user) return '';
  const email = normalize(user.email);
  const role = normalize(user.role ?? user);
  if (email === 'admin@donhelado.com' || role.includes('admin')) return 'admin';
  if (role.includes('cajero') || role === 'caja') return 'cajero';
  if (role.includes('vendedor')) return 'vendedor';
  if (role.includes('cocina') || role.includes('prepar')) return 'cocina';
  if (role.includes('repartidor') || role.includes('delivery')) return 'repartidor';
  if (role.includes('mozo') || role.includes('salon') || role.includes('salón')) return 'mozo';
  return '';
}

export const isAdminRole = (user) => roleKey(user) === 'admin';
const ROLE_KEYS = ['admin', 'cajero', 'vendedor', 'cocina', 'repartidor', 'mozo'];

// Menu groups, in the order they appear (also the mobile bottom bar).
export const MODULE_GROUPS = [
  { id: 'operacion', label: 'Operación', icon: 'pulse' },
  { id: 'salon', label: 'Salón', icon: 'table' },
  { id: 'clientes', label: 'Clientes', icon: 'contacts' },
  { id: 'caja', label: 'Caja', icon: 'wallet' },
  { id: 'ajustes', label: 'Ajustes', icon: 'gear' },
];

// Modules in menu order. A `family` shows as one menu entry with tabs inside.
//   roles:    staff roles that can work in the module (the administrator always can).
//             Others are blocked because the server would reject their changes.
//   defaults: roles that receive the module when they have no custom permissions.
//   adminOnly: only the administrator, never assignable.
export const ADMIN_MODULES = [
  // Operación: one module, one tab per responsibility, in the order an order flows.
  { id: 'operations', group: 'operacion', family: 'operacion', icon: 'pulse', label: 'Resumen', hint: 'Pulso del día, metas y existencias', roles: ['cajero', 'vendedor'], defaults: [] },
  { id: 'orders', group: 'operacion', family: 'operacion', icon: 'box', label: 'Corroborar', hint: 'Validar pagos y aceptar pedidos', roles: ['cajero', 'vendedor', 'mozo'], defaults: ['cajero', 'vendedor'] },
  { id: 'kds', group: 'operacion', family: 'operacion', icon: 'chef', label: 'Preparación', hint: 'Preparar y marcar listo', roles: ['cocina', 'cajero', 'vendedor', 'mozo'], defaults: ['cocina'] },
  { id: 'driver_panel', group: 'operacion', family: 'operacion', icon: 'scooter', label: 'Reparto', hint: 'Llevar y entregar pedidos', roles: ['repartidor', 'cajero', 'vendedor', 'mozo'], defaults: ['repartidor'] },

  { id: 'ordertaker', group: 'salon', icon: 'receipt', label: 'Tomar pedido', hint: 'Venta en mostrador o mesa', roles: ['cajero', 'vendedor', 'mozo'], defaults: ['cajero', 'vendedor', 'mozo'], storeService: true },
  { id: 'table_orders', group: 'salon', icon: 'table', label: 'Mesas', hint: 'Cuentas y llamados de mesa', roles: ['cajero', 'vendedor', 'mozo'], defaults: ['vendedor', 'mozo'], storeService: true },

  { id: 'crm', group: 'clientes', family: 'clientes', icon: 'contacts', label: 'Clientes', hint: 'Historial y cupones', roles: ['cajero', 'vendedor', 'mozo'], defaults: ['cajero', 'vendedor'] },
  { id: 'surveys', group: 'clientes', family: 'clientes', icon: 'star', label: 'Encuestas', hint: 'Opiniones de clientes', roles: ['cajero', 'vendedor', 'mozo'], defaults: ['vendedor'] },
  { id: 'whatsapp', group: 'clientes', family: 'whatsapp', icon: 'chat', label: 'Chats', menuLabel: 'WhatsApp', hint: 'Responder a clientes', roles: ['cajero'], defaults: ['cajero'] },
  { id: 'botpanel', group: 'clientes', family: 'whatsapp', icon: 'sparkle', label: 'Bot', menuLabel: 'WhatsApp', hint: 'Configurar el bot', roles: ['cajero'], defaults: ['cajero'] },

  { id: 'finance', group: 'caja', family: 'caja', icon: 'wallet', label: 'Caja', menuLabel: 'Caja y ventas', hint: 'Turnos, gastos y finanzas', roles: ['cajero', 'vendedor'], defaults: ['cajero'] },
  { id: 'stats', group: 'caja', family: 'caja', icon: 'trend', label: 'Metas e ingresos', menuLabel: 'Caja y ventas', hint: 'Avance de ventas', roles: ['cajero', 'vendedor'], defaults: [] },
  { id: 'analytics', group: 'caja', family: 'caja', icon: 'funnel', label: 'Embudo', menuLabel: 'Caja y ventas', hint: 'Conversiones de la web', adminOnly: true },

  { id: 'inventory', group: 'ajustes', icon: 'icecream', label: 'Carta', hint: 'Sabores, envases y precios', roles: ['cajero', 'vendedor'], defaults: ['vendedor'] },
  { id: 'packs', group: 'ajustes', icon: 'gift', label: 'Packs y combos', hint: 'Combos de la carta', roles: ['cajero', 'vendedor'], defaults: [] },
  { id: 'locations', group: 'ajustes', icon: 'pin', label: 'Carritos y ubicación', hint: 'Dónde está cada carrito', roles: ['cajero', 'vendedor', 'repartidor', 'mozo'], defaults: ['vendedor', 'repartidor'] },
  { id: 'users', group: 'ajustes', icon: 'users', label: 'Personal', hint: 'Cuentas y permisos', adminOnly: true },
  { id: 'settings', group: 'ajustes', icon: 'gear', label: 'Todos los ajustes', hint: 'Tienda, pagos y avisos', roles: ['cajero', 'vendedor'], defaults: [] },
];

export const MODULE_IDS = ADMIN_MODULES.map(m => m.id);
const byId = new Map(ADMIN_MODULES.map(m => [m.id, m]));
export const getModule = (id) => byId.get(id);

// Whether a role can work in a module at all (independent of what was granted).
export function roleCanUse(role, moduleId) {
  const mod = byId.get(moduleId);
  if (!mod) return false;
  if (role === 'admin') return true;
  if (mod.adminOnly) return false;
  return (mod.roles || []).includes(role);
}

export function defaultModulesForRole(roleOrUser) {
  const role = ROLE_KEYS.includes(roleOrUser) ? roleOrUser : roleKey(roleOrUser);
  if (role === 'admin') return [...MODULE_IDS];
  return ADMIN_MODULES.filter(m => !m.adminOnly && (m.defaults || []).includes(role)).map(m => m.id);
}

// Custom permissions saved for this user (null when the user follows the role defaults).
export function savedPermissionsFor(user, staffPermissions = {}) {
  if (!user || !staffPermissions) return null;
  const email = normalize(user.email);
  const found = staffPermissions[user.email]
    ?? staffPermissions[email]
    ?? Object.entries(staffPermissions).find(([key]) => normalize(key) === email)?.[1];
  return Array.isArray(found) ? found : null;
}

// Final answer for "may this user open this module?": granted (custom or by role) AND
// compatible with the user's role, so a cook never lands on a screen the server would refuse.
export function canOpenModule(user, moduleId, staffPermissions = {}) {
  const role = roleKey(user);
  if (!role) return false;
  if (!roleCanUse(role, moduleId)) return false;
  if (role === 'admin') return true;
  const granted = savedPermissionsFor(user, staffPermissions) ?? defaultModulesForRole(role);
  return granted.includes(moduleId);
}

// Keeps only known modules the role can use, in menu order.
export function cleanModuleList(list, role) {
  const set = new Set(Array.isArray(list) ? list : []);
  return MODULE_IDS.filter(id => set.has(id) && roleCanUse(role, id));
}
