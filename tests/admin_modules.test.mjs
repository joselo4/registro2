import test from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_MODULES, MODULE_GROUPS, canOpenModule, defaultModulesForRole, cleanModuleList, roleKey } from '../src/utils/adminModules.js';

test('Operación reúne Resumen, Corroborar, Preparación y Reparto en orden', () => {
  const operacion = ADMIN_MODULES.filter(m => m.family === 'operacion').map(m => [m.id, m.label]);
  assert.deepEqual(operacion, [['operations', 'Resumen'], ['orders', 'Corroborar'], ['kds', 'Preparación'], ['driver_panel', 'Reparto']]);
  assert.equal(MODULE_GROUPS[0].label, 'Operación');
  assert.ok(ADMIN_MODULES.every(m => MODULE_GROUPS.some(g => g.id === m.group)));
});

test('cada rol entra por defecto solo a su parte de la operación', () => {
  const op = (role) => defaultModulesForRole(role).filter(id => ADMIN_MODULES.find(m => m.id === id).family === 'operacion');
  assert.deepEqual(op('Cajero'), ['orders']);
  assert.deepEqual(op('Cocina'), ['kds']);
  assert.deepEqual(op('Repartidor'), ['driver_panel']);
  assert.equal(defaultModulesForRole('Administrador').length, ADMIN_MODULES.length);
});

test('los módulos se otorgan uno por uno y el rol limita lo que el servidor rechazaría', () => {
  const cajero = { email: 'caja@x.com', role: 'Cajero' };
  assert.equal(canOpenModule(cajero, 'orders', {}), true);
  assert.equal(canOpenModule(cajero, 'operations', {}), false);
  assert.equal(canOpenModule(cajero, 'operations', { 'caja@x.com': ['operations'] }), true);
  assert.equal(canOpenModule(cajero, 'orders', { 'caja@x.com': ['operations'] }), false);

  const cocina = { email: 'cocina@x.com', role: 'Cocina' };
  assert.equal(canOpenModule(cocina, 'orders', { 'cocina@x.com': ['orders', 'kds'] }), false);
  assert.equal(canOpenModule(cocina, 'kds', { 'cocina@x.com': ['orders', 'kds'] }), true);
  assert.equal(canOpenModule({ email: 'v@x.com', role: 'Vendedor' }, 'analytics', { 'v@x.com': ['analytics'] }), false);
  assert.equal(canOpenModule({ email: 'admin@donhelado.com', role: '' }, 'analytics', {}), true);
});

test('la lista guardada se limpia y sigue el orden del menú', () => {
  assert.deepEqual(cleanModuleList(['driver_panel', 'cash_register', 'orders', 'kds'], roleKey('Repartidor')), ['driver_panel']);
  assert.deepEqual(cleanModuleList(['driver_panel', 'orders'], 'cajero'), ['orders', 'driver_panel']);
});
