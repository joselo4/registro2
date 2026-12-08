import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';

import UserManager from '../src/components/admin/UserManager.jsx';

test('la lista de personal muestra los módulos que abre cada persona y permite asignar funciones extra al repartidor', () => {
  const html = renderToStaticMarkup(
    <UserManager
      currentUser={{ email: 'admin@donhelado.com', role: 'Administrador' }}
      staffUsers={[
        { email: 'r@x.com', name: 'Rafa', role: 'Repartidor', phone: '987654321', status: 'Activo' },
        { email: 'r2@x.com', name: 'Luis', role: 'Repartidor', phone: '912345678', status: 'Activo' },
      ]}
      staffPermissions={{ 'r2@x.com': ['orders', 'driver_panel', 'ordertaker'] }}
    />
  );
  assert.match(html, /Reparto · Carritos y ubicación \(según rol\)/);
  assert.match(html, /Validar · Tomar pedido · Reparto/);
  assert.match(html, /987654321/);
});
