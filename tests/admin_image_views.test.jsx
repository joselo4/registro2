import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdminImagePreview } from '../src/components/admin/AdminImageControl.jsx';
import AppReleaseManager from '../src/components/admin/AppReleaseManager.jsx';
import { HERO_IMAGE } from '../src/utils/storefrontHero.js';

test('the admin thumbnail opens the original storefront image in a separate tab', () => {
  const html = renderToStaticMarkup(<AdminImagePreview src={HERO_IMAGE} name="portada" />);
  assert.ok(html.includes(`href="${HERO_IMAGE}"`));
  assert.ok(html.includes(`src="${HERO_IMAGE}"`));
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /Abrir imagen de portada/);
});

test('the admin preview omits unsafe navigation and supports stored raster images', () => {
  const embedded = renderToStaticMarkup(<AdminImagePreview src="data:image/png;base64,iVBORw0KGgo=" name="promoción" />);
  assert.match(embedded, /<img /);
  assert.doesNotMatch(embedded, /<a /);
  const invalid = renderToStaticMarkup(<AdminImagePreview src="//example.invalid/file" name="portada" />);
  assert.equal(invalid, '');
});

test('Android upload preserves all form controls and places its actions in one row', () => {
  const html = renderToStaticMarkup(<AppReleaseManager />);
  assert.match(html, /<input(?=[^>]*\btype="file")(?=[^>]*\bname="file")[^>]*>/);
  assert.match(html, /name="versionName"/);
  assert.match(html, /name="versionCode"/);
  assert.match(html, /class="app-release-actions"[^]*name="required"[^]*Publicar versión/);
});
