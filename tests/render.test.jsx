import test from 'node:test';
import assert from 'node:assert/strict';
import {renderToStaticMarkup} from 'react-dom/server';
import DessertPreview, {BasePhoto} from '../src/components/DessertPreview.jsx';
import CartItemPreview from '../src/components/CartItemPreview.jsx';
import IceCreamCustomizer from '../src/components/IceCreamCustomizer.jsx';
import OperationsCenter from '../src/components/admin/OperationsCenter.jsx';
import PromotionBanner from '../src/components/PromotionBanner.jsx';
import PromotionEditor from '../src/components/admin/PromotionEditor.jsx';
import WelcomePromotion from '../src/components/WelcomePromotion.jsx';

test('welcome announcement respects activation, schedule and loading state', () => {
  assert.equal(renderToStaticMarkup(<WelcomePromotion />), '');
  for (const props of [{promotion:{enabled:false}}, {promotion:{showWelcome:false}}, {ready:false}, {promotion:{endsAt:'2000-01-01T00:00:00Z'}}]) {
    assert.equal(renderToStaticMarkup(<WelcomePromotion {...props} />), '');
  }
  const html = renderToStaticMarkup(<WelcomePromotion promotion={{enabled:true, offerLabel:'2×1', originalPrice:'S/ 20', salePrice:'S/ 10'}} />);
  assert.ok(html.includes('<dialog'));
  assert.ok(html.includes('Cerrar promoción'));
  assert.ok(html.includes('2×1'));
  assert.ok(html.includes('<s>S/ 20</s>'));
  assert.ok(html.includes('S/ 10'));
});

test('default greeting opens on demand while custom campaigns keep automatic display', () => {
  const render = overrides => renderToStaticMarkup(<WelcomePromotion promotion={{enabled:true, ...overrides}} />);
  for (const overrides of [{}, {image:'/paletas/paleta-fresa-crema.png'}]) {
    assert.match(render(overrides), /aria-haspopup="dialog".*Bienvenida/s);
  }
  for (const overrides of [{coupon:'FRESA'}, {title:'Fin de semana'}, {image:'/foto.webp'}, {action:'packs'}]) {
    assert.doesNotMatch(render(overrides), /promotion-reopen/);
    assert.match(render(overrides), /<dialog/);
  }
});

test('banner renders customer content safely and respects disabled state', () => {
  assert.equal(renderToStaticMarkup(<PromotionBanner promotion={{enabled:false}} />), '');
  const html = renderToStaticMarkup(<PromotionBanner promotion={{title:'<script>oferta</script>', image:'', coupon:'HELADO', action:'link', link:'https://example.com/oferta'}} />);
  assert.ok(html.includes('&lt;script&gt;oferta&lt;/script&gt;'));
  assert.ok(html.includes('href="https://example.com/oferta"'));
  assert.ok(html.includes('HELADO')); assert.ok(!html.includes('class="promotion-image"'));
});
test('editor keeps incomplete input editable while preview normalizes it', () => {
  const html = renderToStaticMarkup(<PromotionEditor value={{image:'https://', titleSize:'', enabled:false}} onChange={()=>{}} onUpload={()=>{}} />);
  assert.ok(html.includes('value="https://"'));
  assert.ok(html.includes('Banner de ofertas y promociones'));
  assert.ok(html.includes('Promoción destacada'));
  assert.ok(!html.includes('src="https://"'));
});
test('all 20 container and scoop combinations render with toppings',()=>{
  for(const id of ['cono','cono-artesanal','vaso','waffle']) for(let count=1;count<=5;count++) {
    const html=renderToStaticMarkup(<DessertPreview base={{id,name:id}} scoops={Array.from({length:count},(_,i)=>({id:`fresa${i}`,name:'Fresa'}))} toppings={[{id:'chispas'},{id:'oreo'},{id:'mani'},{id:'gomitas'}]} syrup={{id:'fudge'}} />);
    assert.ok(!html.includes('NaN'));assert.ok(!html.includes('undefined'));
    // Each topping has its own drawing: cookie crumbs, peanuts, gummies and sprinkles.
    for (const color of ['#241512', '#c98a4a', '#e8364b|#3cb54a|#ff9f1c|#ffd23f|#9b5de5', '#ff4d6d|#ffb703|#2ec4b6|#4361ee|#f72585|#80ed99']) assert.match(html, new RegExp(color));
    assert.ok(html.includes('role="img"'));
  }
});
test('multiple previews do not share SVG filter IDs',()=>{
  const html=renderToStaticMarkup(<><DessertPreview scoops={[{id:'fresa'}]}/><DessertPreview scoops={[{id:'fresa'}]}/></>);
  const ids=[...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);assert.equal(ids.length,new Set(ids).size);
});
test('empty catalog and empty admin queue render useful states',()=>{
  const custom=renderToStaticMarkup(<IceCreamCustomizer onAddToCart={()=>{}} setView={()=>{}} />);
  assert.ok(custom.includes('No hay envases disponibles'));assert.ok(custom.includes('disabled=""'));
  const admin=renderToStaticMarkup(<OperationsCenter onNavigate={()=>{}} />);
  assert.ok(admin.includes('Todo está al día'));assert.ok(admin.includes('Sin base de comparación ayer'));assert.ok(!admin.includes('NaN'));
});
test('cart renders the full saved creation, even when the base has its own uploaded image',()=>{
  const item={type:'custom',base:{id:'waffle',name:'Copa waffle',image:'/old-container-only.png'},scoops:Array.from({length:5},(_,i)=>({id:`flavor-${i}`,name:`Sabor ${i+1}`})),toppings:[{id:'oreo',name:'Oreo'}],syrup:null};
  item.syrup={id:'fudge',name:'Fudge'};
  const html=renderToStaticMarkup(<CartItemPreview item={item}/>);
  assert.equal([...html.matchAll(/href="\/customizer\/gelato-scoop-neutral.webp\?v=2"/g)].length,5);
  assert.ok(html.includes('Oreo'));assert.ok(html.includes('Fudge'));assert.ok(!html.includes('old-container-only'));
  const source=renderToStaticMarkup(<DessertPreview compact {...item}/>);
  assert.equal(html,`<div class="cart-product-preview">${source}</div>`);
});
test('admin and customer container thumbnails use the same photographed asset',()=>{
  for(const id of ['cono','cono-artesanal','vaso','waffle']) {
    const admin=renderToStaticMarkup(<BasePhoto base={{id}} className="admin-base-photo"/>);
    const customer=renderToStaticMarkup(<BasePhoto base={{id}}/>);
    assert.equal(admin.match(/href="([^"]+)"/)[1],customer.match(/href="([^"]+)"/)[1]);
    const creation=renderToStaticMarkup(<DessertPreview base={{id}} scoops={[{id:'fresa'}]}/>);
    assert.ok(creation.includes(admin.match(/href="([^"]+)"/)[1]));
  }
});

test('home gift supports custom labels, manual opening, offers and valid coupon selection', () => {
  const promotion = { enabled: true, title: 'Para compartir', giftLabel: 'Mi regalo', opening: 'manual', coupon: 'DOS' };
  const html = renderToStaticMarkup(<WelcomePromotion promotion={promotion} />);
  assert.match(html, /promotion-reopen.*Mi regalo/s);
  assert.match(html, /Usar cupón.*DOS/s);
  assert.doesNotMatch(renderToStaticMarkup(<WelcomePromotion promotion={{enabled:true, opening:'entry'}} />), /promotion-reopen/);
  const editor = renderToStaticMarkup(<PromotionEditor popupValue={promotion} coupons={[
    {code:'DOS', active:true}, {code:'AGOTADO', limit:3, usedCount:3}, {code:'INACTIVO',active:false},
    {code:'VENCIDO', expiresOn:'2020-01-01'}
  ]} />);
  assert.match(editor, /Texto junto al regalo/);
  assert.match(editor, /Solo al tocar el regalo/);
  assert.match(editor, /value="DOS"/);
  assert.doesNotMatch(editor, /AGOTADO|INACTIVO|VENCIDO/);
});
