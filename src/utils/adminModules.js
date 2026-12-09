// Single source of truth for the admin panel: which modules exist, how they are grouped
// in the menu, which roles can actually work in each one and what each role gets by default.
// The menu (AdminPanel) and the permission editor (UserManager) both read from here.

const normalize = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

export const ROLE_OPTIONS = [
  { value: 'Administrador', label: 'Administrador' },
  { value: 'Operador', label: 'Operador' },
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
  if (role.includes('operador')) return 'operador';
  if (role.includes('cajero') || role === 'caja') return 'cajero';
  if (role.includes('vendedor')) return 'vendedor';
  if (role.includes('cocina') || role.includes('prepar')) return 'cocina';
  if (role.includes('repartidor') || role.includes('delivery')) return 'repartidor';
  if (role.includes('mozo') || role.includes('salon') || role.includes('salón')) return 'mozo';
  return '';
}

export const isAdminRole = (user) => roleKey(user) === 'admin';
export const STAFF_ROLE_KEYS = ['operador', 'cajero', 'vendedor', 'cocina', 'repartidor', 'mozo'];
const ROLE_KEYS = ['admin', ...STAFF_ROLE_KEYS];

// Menu groups, in the order they appear (also the mobile bottom bar).
export const MODULE_GROUPS = [
  { id: 'operacion', label: 'Operación', icon: 'pulse' },
  { id: 'salon', label: 'Salón', icon: 'table' },
  { id: 'clientes', label: 'Clientes', icon: 'contacts' },
  { id: 'caja', label: 'Caja', icon: 'wallet' },
  { id: 'ajustes', label: 'Ajustes', icon: 'gear' },
];

// Modules in menu order. A `family` shows as one menu entry with tabs inside.
//   defaults:  roles that receive the module when they have no custom permissions.
//   adminOnly: only the administrator, never assignable to other roles.
//   All non-adminOnly modules can be freely enabled or disabled per collaborator by the admin.
export const ADMIN_MODULES = [
  { id: 'management', group: 'operacion', icon: 'store', label: 'Centro de gestión', hint: 'Acceso a las áreas de FRIOZO', adminOnly: true },
  // Operación: Tomar pedido adelante, seguido del flujo natural Validar → Preparación → Reparto y Resumen.
  { id: 'ordertaker', group: 'operacion', family: 'operacion', icon: 'receipt', label: 'Tomar pedido', hint: 'Llamadas, delivery, recojo o mostrador', roles: STAFF_ROLE_KEYS, defaults: ['operador', 'cajero', 'vendedor', 'mozo'] },
  { id: 'orders', group: 'operacion', family: 'operacion', icon: 'box', label: 'Validar', hint: 'Validar, preparar y despachar pedidos', roles: STAFF_ROLE_KEYS, defaults: ['operador', 'cajero', 'vendedor'] },
  { id: 'kds', group: 'operacion', family: 'operacion', icon: 'chef', label: 'Preparación', hint: 'Comandas en preparación', roles: STAFF_ROLE_KEYS, defaults: ['operador', 'cocina'] },
  { id: 'driver_panel', group: 'operacion', family: 'operacion', icon: 'scooter', label: 'Reparto', hint: 'Llevar y entregar pedidos', roles: STAFF_ROLE_KEYS, defaults: ['repartidor'] },
  { id: 'operations', group: 'operacion', family: 'operacion', icon: 'pulse', label: 'Resumen', hint: 'Pulso del día, metas y existencias', roles: STAFF_ROLE_KEYS, defaults: ['operador'] },
  { id: 'routes', group: 'operacion', icon: 'pin', label: 'Rutas de reparto', hint: 'Itinerarios, paradas y carritos', adminOnly: true },

  { id: 'table_orders', group: 'salon', icon: 'table', label: 'Mesas', hint: 'Cuentas y llamados de mesa', roles: STAFF_ROLE_KEYS, defaults: ['vendedor', 'mozo'], storeService: true },

  { id: 'crm', group: 'clientes', family: 'clientes', icon: 'contacts', label: 'Clientes', hint: 'Historial y cupones', roles: STAFF_ROLE_KEYS, defaults: ['cajero', 'vendedor'] },
  { id: 'growth', group: 'clientes', icon: 'star', label: 'Fidelización y referidos', hint: 'Puntos, canjes y liquidaciones', adminOnly: true },
  { id: 'surveys', group: 'clientes', family: 'clientes', icon: 'star', label: 'Encuestas', hint: 'Opiniones de clientes', roles: STAFF_ROLE_KEYS, defaults: ['vendedor'] },
  { id: 'whatsapp', group: 'clientes', family: 'whatsapp', icon: 'chat', label: 'Chats', menuLabel: 'WhatsApp', hint: 'Responder a clientes', roles: STAFF_ROLE_KEYS, defaults: ['operador', 'cajero'] },
  { id: 'botpanel', group: 'clientes', family: 'whatsapp', icon: 'sparkle', label: 'Bot', menuLabel: 'WhatsApp', hint: 'Configurar el bot', roles: STAFF_ROLE_KEYS, defaults: ['cajero'] },

  { id: 'finance', group: 'caja', family: 'caja', icon: 'wallet', label: 'Caja', menuLabel: 'Caja y ventas', hint: 'Turnos, gastos y finanzas', roles: STAFF_ROLE_KEYS, defaults: ['cajero'] },
  { id: 'stats', group: 'caja', family: 'caja', icon: 'trend', label: 'Metas e ingresos', menuLabel: 'Caja y ventas', hint: 'Avance de ventas', roles: STAFF_ROLE_KEYS, defaults: [] },
  { id: 'analytics', group: 'caja', family: 'caja', icon: 'funnel', label: 'Embudo', menuLabel: 'Caja y ventas', hint: 'Conversiones de la web', adminOnly: true },
  { id: 'credit', group: 'caja', icon: 'wallet', label: 'Créditos y cobranzas', hint: 'Límites, abonos y saldos vencidos', adminOnly: true },
  { id: 'stock_pos', group: 'caja', icon: 'receipt', label: 'Ventas con inventario', hint: 'Tarifas, turnos, costos y ventas a crédito', adminOnly: true },

  { id: 'inventory', group: 'ajustes', icon: 'icecream', label: 'Carta', hint: 'Sabores, envases, paletas y packs', roles: STAFF_ROLE_KEYS, defaults: ['vendedor'] },
  { id: 'store_layout', group: 'ajustes', icon: 'store', label: 'Editor de tienda', hint: 'Portada, secciones, borradores y versiones', adminOnly: true },
  { id: 'warehouse', group: 'ajustes', icon: 'box', label: 'Almacenes y Kardex', hint: 'Existencias, lotes, traslados y mermas', adminOnly: true },
  { id: 'supply', group: 'ajustes', icon: 'chef', label: 'Compras y producción', hint: 'Proveedores, recepciones, recetas y costos por lote', adminOnly: true },
  { id: 'agenda', group: 'ajustes', icon: 'pin', label: 'Reservas y equipos', hint: 'Turnos de eventos, congeladoras y carritos', adminOnly: true },
  { id: 'locations', group: 'ajustes', icon: 'pin', label: 'Carritos y ubicación', hint: 'Dónde está cada carrito', roles: STAFF_ROLE_KEYS, defaults: ['vendedor', 'repartidor'] },
  { id: 'users', group: 'ajustes', icon: 'users', label: 'Personal', hint: 'Cuentas y permisos', adminOnly: true },
  { id: 'settings', group: 'ajustes', icon: 'gear', label: 'Todos los ajustes', hint: 'Tienda, pagos y avisos', roles: STAFF_ROLE_KEYS, defaults: [] },
];

export const MODULE_IDS = ADMIN_MODULES.map(m => m.id);
const byId = new Map(ADMIN_MODULES.map(m => [m.id, m]));
export const getModule = (id) => byId.get(id);

// Whether a role can be granted a module (admin can open everything; non-adminOnly modules can be assigned to any staff role).
export function roleCanUse(role, moduleId) {
  const mod = byId.get(moduleId);
  if (!mod || !ROLE_KEYS.includes(role)) return false;
  if (role === 'admin') return true;
  if (mod.adminOnly) return false;
  return true;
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
