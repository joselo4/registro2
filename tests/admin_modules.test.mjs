import test from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_MODULES, MODULE_GROUPS, canOpenModule, defaultModulesForRole, cleanModuleList, roleKey } from '../src/utils/adminModules.js';

test('Operación coloca Tomar pedido adelante seguido de Validar, Preparación, Reparto y Resumen', () => {
  const operacion = ADMIN_MODULES.filter(m => m.family === 'operacion').map(m => [m.id, m.label]);
  assert.deepEqual(operacion, [['ordertaker', 'Tomar pedido'], ['orders', 'Validar'], ['kds', 'Preparación'], ['driver_panel', 'Reparto'], ['operations', 'Resumen']]);
  assert.equal(MODULE_GROUPS[0].label, 'Operación');
  assert.ok(ADMIN_MODULES.every(m => MODULE_GROUPS.some(g => g.id === m.group)));
});

test('cada rol entra por defecto solo a su parte de la operación', () => {
  const op = (role) => defaultModulesForRole(role).filter(id => ADMIN_MODULES.find(m => m.id === id).family === 'operacion');
  assert.deepEqual(op('Cajero'), ['ordertaker', 'orders']);
  assert.deepEqual(op('Cocina'), ['kds']);
  assert.deepEqual(op('Repartidor'), ['driver_panel']);
  assert.deepEqual(op('Operador'), ['ordertaker', 'orders', 'kds', 'operations']);
  assert.equal(defaultModulesForRole('Administrador').length, ADMIN_MODULES.length);
  assert.equal(defaultModulesForRole('Administrador')[0], 'management');
});

test('el administrador puede delimitar módulos de un operador o asignar funciones extra a un repartidor', () => {
  const cajero = { email: 'caja@x.com', role: 'Cajero' };
  assert.equal(canOpenModule(cajero, 'orders', {}), true);
  assert.equal(canOpenModule(cajero, 'operations', {}), false);
  assert.equal(canOpenModule(cajero, 'operations', { 'caja@x.com': ['operations'] }), true);
  assert.equal(canOpenModule(cajero, 'orders', { 'caja@x.com': ['operations'] }), false);
  assert.equal(canOpenModule(cajero, 'management', { 'caja@x.com': ['management'] }), false);

  const repartidor = { email: 'rep@x.com', role: 'Repartidor' };
  assert.equal(canOpenModule(repartidor, 'orders', {}), false);
  assert.equal(canOpenModule(repartidor, 'orders', { 'rep@x.com': ['driver_panel', 'orders', 'ordertaker'] }), true);
  assert.equal(canOpenModule(repartidor, 'ordertaker', { 'rep@x.com': ['driver_panel', 'orders', 'ordertaker'] }), true);

  assert.equal(canOpenModule({ email: 'v@x.com', role: 'Vendedor' }, 'analytics', { 'v@x.com': ['analytics'] }), false);
  assert.equal(canOpenModule({ email: 'rep@x.com', role: 'Repartidor' }, 'users', { 'rep@x.com': ['users'] }), false);
  assert.equal(canOpenModule({ email: 'admin@donhelado.com', role: '' }, 'analytics', {}), false);
  assert.equal(canOpenModule({ email: 'admin@donhelado.com', role: 'Repartidor' }, 'orders', {}), false);
});

test('la lista guardada se limpia, bloquea módulos exclusivos de admin y sigue el orden del menú', () => {
  assert.deepEqual(cleanModuleList(['driver_panel', 'cash_register', 'orders', 'kds', 'users'], roleKey('Repartidor')), ['orders', 'kds', 'driver_panel']);
  assert.deepEqual(cleanModuleList(['driver_panel', 'orders'], 'cajero'), ['orders', 'driver_panel']);
});
