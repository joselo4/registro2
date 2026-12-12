import { useState, useRef, useEffect } from 'react';
import Icon from './Icon';
import DessertPreview, { ScoopPhoto, ToppingPhoto } from './DessertPreview';
import { available, cleanName, creationTotal, flavorColor, money, quickScoopItem, resolveRecommendation } from '../utils/dessert';
import { syrupColor } from '../utils/toppingKinds';
import { normalizeSearchValue } from '../utils/catalogSearch';
import './customizer.css';
import './sundae.css';

const MAX_SCOOPS = 5;
const steps = [
  { label: 'Envase', title: '¿En qué lo servimos?', hint: 'Toca un envase para elegir los sabores.' },
  { label: 'Sabores', title: '¿Qué sabores te provocan?', hint: `Toca un sabor para sumarlo. Hasta ${MAX_SCOOPS} bolas.` },
  { label: 'Extras', title: '¿Algo más encima?', hint: 'Los toppings y la salsa son opcionales.' },
];
const isFruity = flavor => /fresa|mango|maracu|lim[oó]n|frut|coco|pi[ñn]a|aguaymanto/.test(`${flavor.name} ${flavor.id}`.toLowerCase());

export default function IceCreamCustomizer({bases = [], flavors = [], toppings = [], recommendations = [], onAddToCart, setView, showAlert, shopConfig, editingItem = null, seed = null, onSaveEdit, onCancelEdit}) {
  const isEditing = Boolean(editingItem && onSaveEdit);
  const defaults = seed ? {} : (shopConfig?.defaultCustomizer || {});
  const activeBases = bases.filter(available);
  const activeFlavors = flavors.filter(available);
  const activeToppings = toppings.filter(t => available(t) && t.category === 'solido');
  const activeSyrups = toppings.filter(t => available(t) && t.category === 'liquido');
  // When editing a cart item, start from exactly what the customer built.
  const editedIds = list => (Array.isArray(list) ? list : []).map(entry => (typeof entry === 'string' ? entry : entry?.id)).filter(Boolean);
  const [baseId, setBaseId] = useState(() => (isEditing && activeBases.find(b => b.id === editingItem.base?.id)?.id) || (!isEditing && seed?.baseId && activeBases.find(b => b.id === seed.baseId)?.id) || activeBases.find(b => b.id === defaults.baseId)?.id || (seed && activeBases.length ? quickScoopItem([], activeBases).base.id : activeBases[0]?.id));
  const [scoopIds, setScoopIds] = useState(() => {
    if (isEditing) return editedIds(editingItem.scoops).filter(id => activeFlavors.some(f => f.id === id)).slice(0, MAX_SCOOPS);
    if (seed?.scoopIds?.length) return editedIds(seed.scoopIds).filter(id => activeFlavors.some(f => f.id === id)).slice(0, MAX_SCOOPS);
    // Only a flavour the owner chose as default starts selected; otherwise the customer picks (price starts at the base).
    const f = activeFlavors.find(f => f.id === defaults.flavorId);
    return f ? [f.id] : [];
  });
  const [toppingIds, setToppingIds] = useState(() => isEditing
    ? editedIds(editingItem.toppings).filter(id => activeToppings.some(t => t.id === id))
    : seed?.toppingIds?.length
      ? editedIds(seed.toppingIds).filter(id => activeToppings.some(t => t.id === id))
      : activeToppings.some(t => t.id === defaults.toppingId) ? [defaults.toppingId] : []);
  const [syrupId, setSyrupId] = useState(() => {
    if (isEditing) {
      const candidates = [editingItem.syrup?.id, ...editedIds(editingItem.toppings)];
      return activeSyrups.find(t => candidates.includes(t.id))?.id || null;
    }
    return activeSyrups.find(t => t.id === (seed?.syrupId || defaults.syrupId))?.id || null;
  });
  const [step, setStep] = useState(isEditing || seed?.scoopIds?.length || seed?.baseId ? 1 : 0);
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('Todos');
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const [pulse, setPulse] = useState(0);
  const addingRef = useRef(false);
  const panelRef = useRef(null);
  const advanceTimer = useRef(null);
  const detailsRef = useRef(null);
  const presetRef = useRef(null);
  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);

  const base = activeBases.find(b => b.id === baseId) || activeBases[0];
  const scoops = scoopIds.map(id => activeFlavors.find(f => f.id === id)).filter(Boolean);
  const extras = toppingIds.map(id => activeToppings.find(t => t.id === id)).filter(Boolean);
  const syrup = activeSyrups.find(t => t.id === syrupId) || null;
  const total = creationTotal(base, scoops, extras, syrup);
  const validPresets = recommendations.map(rec => ({...rec, resolved: resolveRecommendation(rec, bases, flavors, toppings)})).filter(rec => rec.resolved);
  const search = normalizeSearchValue(query);
  const visibleFlavors = activeFlavors.filter(f => normalizeSearchValue(f.name).includes(search) && (family === 'Todos' || (family === 'Frutales' ? isFruity(f) : !isFruity(f))));
  const cheapestScoop = activeFlavors.reduce((min, f) => Math.min(min, Number(f.price) || 0), Infinity);
  const summary = [base?.name, ...scoops.map(item => item.name)].filter(Boolean).join(' · ');
  const garnish = [...extras, syrup].filter(Boolean);
  const ready = Boolean(base && scoops.length);
  const baseFrom = Math.min(...activeBases.map(item => Number(item.price)));
  const startingPrice = Number.isFinite(cheapestScoop + baseFrom) ? money(cheapestScoop + baseFrom) : null;

  const changed = message => { setNotice(message); setPulse(value => value + 1); };
  const goToStep = next => {
    window.clearTimeout(advanceTimer.current);
    setStep(next);
    window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const target = window.matchMedia('(max-width: 759px)').matches ? panel.parentElement : panel;
      target?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    });
  };
  function chooseBase(nextBase) {
    window.clearTimeout(advanceTimer.current);
    setBaseId(nextBase.id);
    changed(`${nextBase.name} elegido.`);
    if (step === 0) advanceTimer.current = window.setTimeout(() => goToStep(1), 200);
  }
  function addScoop(flavor) {
    if (scoops.length >= MAX_SCOOPS) { setNotice(`Tu helado ya tiene ${MAX_SCOOPS} bolas. Quita una para probar otro sabor.`); return; }
    setScoopIds([...scoops.map(s => s.id), flavor.id]);
    changed(scoops.length === 0 ? `${flavor.name} añadido. ¡Suma otro sabor para combinar!` : `${flavor.name} añadido a tu helado.`);
  }
  function removeScoop(index) {
    if (index < 0) return;
    setScoopIds(scoops.filter((_, i) => i !== index).map(s => s.id));
    changed('Bola retirada. Hay espacio para otro sabor.');
  }
  function toggleTopping(topping) {
    const selected = toppingIds.includes(topping.id);
    if (!selected && extras.length >= 5) { setNotice('Puedes elegir hasta cinco toppings. Quita uno para cambiarlo.'); return; }
    setToppingIds(selected ? toppingIds.filter(id => id !== topping.id) : [...toppingIds, topping.id]);
    changed(selected ? `${topping.name} retirado.` : `${topping.name} añadido.`);
  }
  function startOver() {
    setBaseId(activeBases.length ? quickScoopItem([], activeBases).base.id : null);
    setScoopIds([]);
    setToppingIds([]);
    setSyrupId(null);
    setQuery('');
    setFamily('Todos');
    changed('Elige el envase y los sabores para tu helado.');
    goToStep(0);
  }
  function applyPreset(rec) {
    if (presetRef.current) presetRef.current.open = false;
    setQuery('');
    setFamily('Todos');
    const result = resolveRecommendation(rec, bases, flavors, toppings);
    if (!result) { setNotice('Esta combinación ya no está disponible. Elige otra.'); return; }
    setBaseId(result.base.id); setScoopIds(result.scoops.map(s => s.id)); setToppingIds(result.toppings.map(t => t.id)); setSyrupId(result.syrup?.id || null);
    changed(`Elegiste ${cleanName(rec.name)}. Añádelo o dale tu toque.`);
    goToStep(1);
  }
  async function addToCart({ stayInShop = false } = {}) {
    if (addingRef.current) return;
    if (!base || !scoops.length) { setNotice('Elige un envase y al menos un sabor para continuar.'); goToStep(base ? 1 : 0); return; }
    addingRef.current = true; setAdding(true);
    try {
      const item = {type:'custom', base, scoops, toppings:extras, syrup, price:total, quantity:1, name:`Helado en ${base.name} · ${scoops.length} bola${scoops.length === 1 ? '' : 's'}`};
      const result = isEditing ? await onSaveEdit(item) : await onAddToCart(item);
      if (result === false) { addingRef.current = false; setAdding(false); return; }
      if (!isEditing) setView(stayInShop ? 'shop' : 'cart');
    } catch { addingRef.current = false; setAdding(false); if (showAlert) showAlert('No se pudo añadir', 'Intenta de nuevo. Tu combinación sigue aquí.', 'error'); else setNotice('No se pudo añadir. Intenta de nuevo.'); }
  }
  const tip = scoops.length === 1 && step === 1 && Number.isFinite(cheapestScoop)
    ? `Añade otra bola desde ${money(cheapestScoop)}.`
    : '';

  return <section className="atelier sundae-builder" aria-label="Crea tu helado">
    <header className="atelier-heading">
      <button type="button" className="atelier-back" onClick={() => (isEditing ? onCancelEdit?.() : setView('shop'))}>{isEditing ? '← Mi pedido' : '← Carta'}</button>
      <h1>{isEditing ? 'Editando tu helado' : <>Crea tu <em>helado</em></>}</h1>
      {!isEditing && startingPrice && <span className="builder-from">Desde {startingPrice}</span>}
    </header>

    {isEditing && <p className="atelier-editing-note" role="status">Al guardar se mantiene la cantidad de tu pedido.</p>}
    <div className="builder-shortcuts">
    {!isEditing && validPresets.length > 0 && <details className="atelier-quickstart" ref={presetRef}>
      <summary>Recetas de Friozo</summary>
      <div className="atelier-preset-row">{validPresets.map(rec => <button type="button" key={rec.id} onClick={() => applyPreset(rec)}>
        <span className="atelier-preset-art" aria-hidden="true"><DessertPreview compact base={rec.resolved.base} scoops={rec.resolved.scoops} toppings={rec.resolved.toppings} syrup={rec.resolved.syrup} /></span>
        <span className="atelier-preset-copy"><strong>{cleanName(rec.name)}</strong><small>{rec.resolved.scoops.map(s => s.name).join(' + ')}</small><b>{money(rec.resolved.price)}</b></span>
      </button>)}</div>
    </details>}
    {(scoops.length > 0 || garnish.length > 0) && <button type="button" className="builder-reset" onClick={startOver}>Empezar de cero</button>}
    </div>

    <div className="atelier-layout">
      <aside className="atelier-stage" aria-label="Tu helado">
        <div key={pulse} className={`atelier-stage-art ${pulse ? 'is-changing' : ''}`}>
          {base && <DessertPreview base={base} scoops={scoops} toppings={extras} syrup={syrup} />}
        </div>
        <div className="atelier-stage-meta">
          <span className="atelier-stage-count">{scoops.length}/{MAX_SCOOPS} bolas</span>
          <strong>{scoops.length ? scoops.map(s => s.name).join(' + ') : base?.name || 'Elige tu envase'}</strong>
          <small>{garnish.length ? garnish.map(t => t.name).join(' · ') : (scoops.length ? base?.name : 'Elige tu primer sabor')}</small>
          <button type="button" className="builder-details" onClick={() => detailsRef.current?.showModal()}>Ver detalle y precios</button>
        </div>
      </aside>
      <dialog ref={detailsRef} className="builder-receipt" aria-labelledby="builder-detail-title" onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
        <div>
          <h2 id="builder-detail-title">Tu combinación</h2>
          <ul className="recipe-items">
            {base && <li><span>{base.name}</span><b>{money(base.price)}</b></li>}
            {scoops.map((s,i) => <li key={`s-${i}`}><span>{s.name}</span><b>{money(s.price)}</b>
              <button type="button" aria-label={`Quitar bola ${i+1} de ${s.name}`} onClick={() => removeScoop(i)}>×</button>
            </li>)}
            {garnish.map(t => <li key={t.id}><span>{t.name}</span><b>{money(t.price)}</b>
              <button type="button" aria-label={`Quitar ${t.name}`} onClick={() => t === syrup ? setSyrupId(null) : toggleTopping(t)}>×</button>
            </li>)}
          </ul>
          <p aria-live="polite">Total por helado <strong>{money(total)}</strong></p>
          <button className="btn btn-primary" type="button" onClick={() => detailsRef.current.close()}>Volver a mi helado</button>
        </div>
      </dialog>

      <div className="atelier-controls" ref={panelRef}>
        <div className="atelier-steps" role="tablist" aria-label="Pasos de tu creación">{steps.map((item, i) => {
          const done = i === 0 ? Boolean(base) : i === 1 ? scoops.length > 0 : extras.length > 0 || Boolean(syrup);
          return <button type="button" key={item.label} role="tab" id={`atelier-tab-${i}`} aria-selected={step === i} aria-controls="atelier-step-panel" tabIndex={step === i ? 0 : -1}
            onKeyDown={e => { if (['ArrowLeft','ArrowRight'].includes(e.key)) { e.preventDefault(); const next = (i + (e.key === 'ArrowRight' ? 1 : 2)) % 3; goToStep(next); document.getElementById(`atelier-tab-${next}`)?.focus(); } }}
            onClick={() => goToStep(i)} className={`${step === i ? 'selected' : ''} ${done && step !== i ? 'done' : ''}`}>
            <span aria-hidden="true">{done && step !== i ? <Icon name="check" size={14} /> : i + 1}</span>{item.label}
          </button>;
        })}</div>

        <div id="atelier-step-panel" role="tabpanel" aria-labelledby={`atelier-tab-${step}`} className="atelier-panel">
          <div className="atelier-panel-heading"><h2>{steps[step].title}</h2><p>{steps[step].hint}</p></div>

          {step === 0 && <div className="atelier-bases">{activeBases.map(b => <button type="button" key={b.id} className={`atelier-base ${base?.id === b.id ? 'selected' : ''}`} aria-pressed={base?.id === b.id} onClick={() => chooseBase(b)}>
            <span className="atelier-choice-check" aria-hidden="true">{base?.id === b.id ? <Icon name="check" size={14} /> : ''}</span>
            <span className="builder-base-art" aria-hidden="true">
              <DessertPreview compact base={b} scoops={scoops} toppings={extras} syrup={syrup} />
            </span>
            <strong>{b.name}</strong>
            <span className="atelier-price-tag">{Number(b.price) > 0 ? `+ ${money(b.price)}` : 'Incluido'}</span>
          </button>)}{!activeBases.length && <p>No hay envases disponibles por el momento.</p>}</div>}

          {step === 1 && <>
            <div className="atelier-flavor-tools">
              <div className="atelier-families">{['Todos','Cremosos','Frutales'].map(label => <button type="button" key={label} aria-pressed={family === label} className={family === label ? 'selected' : ''} onClick={() => setFamily(label)}>{label}</button>)}</div>
              <input type="search" aria-label="Buscar sabores" placeholder="Buscar sabor…" value={query} onChange={e => setQuery(e.target.value)} />
            </div>
            <div className="atelier-flavors">{visibleFlavors.map(flavor => {
              const quantity = scoops.filter(s => s.id === flavor.id).length;
              const full = scoops.length >= MAX_SCOOPS;
              return <article className={`atelier-flavor ${quantity ? 'selected' : ''}`} key={flavor.id} style={{ '--flavor-tone': flavorColor(flavor) }}>
                <button type="button" className="atelier-flavor-add" disabled={full} onClick={() => addScoop(flavor)} aria-label={`Añadir una bola de ${flavor.name}, ${money(flavor.price)}`}>
                  <span className="atelier-flavor-photo"><ScoopPhoto flavor={flavor} preferPhoto={false} /></span>
                  <strong>{flavor.name}</strong>
                  <span className="atelier-unit-price">{money(flavor.price)}</span>
                  {!quantity && <span className="atelier-flavor-plus" aria-hidden="true">+</span>}
                </button>
                {quantity > 0 && <div className="atelier-quantity">
                  <button type="button" aria-label={`Quitar una bola de ${flavor.name}`} onClick={() => removeScoop(scoops.map(s => s.id).lastIndexOf(flavor.id))}>−</button>
                  <output aria-label={`Bolas de ${flavor.name}`}>{quantity}</output>
                  <button type="button" disabled={full} aria-label={`Añadir otra bola de ${flavor.name}`} onClick={() => addScoop(flavor)}>+</button>
                </div>}
              </article>;
            })}</div>
            {!visibleFlavors.length && <p className="atelier-empty-small">No encontramos ese sabor. <button type="button" className="builder-details" onClick={() => { setQuery(''); setFamily('Todos'); }}>Ver todos</button></p>}
          </>}

          {step === 2 && <>
            {activeToppings.length > 0 && <><h3 className="atelier-extras-heading">Toppings <span>puedes combinar</span></h3>
            <div className="atelier-toppings">{activeToppings.map(t => { const selected = toppingIds.includes(t.id); return <button type="button" key={t.id} className={`atelier-topping ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={() => toggleTopping(t)}><ToppingPhoto topping={t}/><strong>{t.name}</strong><span>+ {money(t.price)}</span><b aria-hidden="true">{selected ? <Icon name="check" size={13} /> : '+'}</b></button>; })}</div></>}
            {activeSyrups.length > 0 && <><h3 className="atelier-extras-heading">Salsa <span>elige una</span></h3>
            <div className="atelier-syrups"><button type="button" className={!syrup ? 'selected' : ''} aria-pressed={!syrup} onClick={() => { setSyrupId(null); changed('Sin salsa.'); }}><i className="atelier-syrup-swatch is-none" aria-hidden="true" /><strong>Sin salsa</strong></button>{activeSyrups.map(t => <button type="button" key={t.id} className={syrup?.id === t.id ? 'selected' : ''} aria-pressed={syrup?.id === t.id} onClick={() => { setSyrupId(t.id); changed(`${t.name} añadida.`); }}><i className="atelier-syrup-swatch" style={{ '--syrup': syrupColor(t) }} aria-hidden="true" /><strong>{t.name}</strong><span>+ {money(t.price)}</span></button>)}</div></>}
            <p className="atelier-allergen-note">¿Tienes alguna alergia? Consulta los ingredientes con la tienda antes de pedir.</p>
          </>}

          <p className="atelier-live" role="status" aria-live="polite">{notice || tip || `${scoops.length} de ${MAX_SCOOPS} bolas elegidas.`}</p>
          {step < 2 && <button type="button" className="atelier-next" onClick={() => goToStep(step + 1)}>{step === 0 ? 'Elegir sabores' : 'Añadir toppings o salsa'} →</button>}
          {!isEditing && ready && (
            <button type="button" className="builder-continue" disabled={adding} onClick={() => addToCart({ stayInShop: true })}>
              Añadir y seguir viendo la carta
            </button>
          )}
        </div>
      </div>
    </div>
    <div className="atelier-cartbar">
      <div className="atelier-cartbar-copy" aria-live="polite" aria-atomic="true">
        <small title={summary}>{ready ? 'Por helado' : 'Falta el sabor'}</small>
        <strong>{money(total)}</strong>
      </div>
      <div className="atelier-cartbar-actions">
        <button type="button" disabled={!base || !activeFlavors.length || adding} onClick={() => ready ? addToCart() : goToStep(1)}>
          {adding ? (isEditing ? 'Guardando…' : 'Añadiendo…') : !base || !activeFlavors.length ? 'No disponible' : !ready ? 'Elegir sabores' : isEditing ? 'Guardar cambios' : 'Añadir al pedido'} <span aria-hidden="true">→</span>
        </button>
      </div>
    </div>
  </section>;
}
