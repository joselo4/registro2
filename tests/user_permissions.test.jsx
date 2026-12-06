import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';

import UserManager from '../src/components/admin/UserManager.jsx';

test('la lista de personal muestra los módulos que abre cada persona', () => {
  const html = renderToStaticMarkup(
    <UserManager currentUser={{ email: 'admin@donhelado.com', role: 'Administrador' }} staffUsers={[{ email: 'r@x.com', name: 'Rafa', role: 'Repartidor', status: 'Activo' }]} staffPermissions={{}} />
  );
  assert.match(html, /Reparto · Carritos y ubicación \(según rol\)/);
});
