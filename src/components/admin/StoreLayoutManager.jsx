import { useRef, useState } from 'react';
import { requestLayout } from '../../utils/inventoryClient.js';
import { normalizeStoreLayout,storeSections } from '../../utils/storeLayout.js';
import { HERO_IMAGE, HOME_HERO_TITLE, HOME_HERO_DESCRIPTION } from '../../utils/storefrontHero.js';
import { Pagination } from './BusinessForms.jsx';
import { AdminImagePreview } from './AdminImageControl';
import { useAdminListing } from './useAdminListing.js';
import './warehouse.css';
import './storeLayout.css';

const labels=Object.fromEntries(storeSections.map(section=>[section.id,section.label]));
const labelFields={
  title:['Título de portada',72,HOME_HERO_TITLE],
  description:['Descripción de portada',180,HOME_HERO_DESCRIPTION],
  catalogTitle:['Título de la carta',70,'La carta de Friozo'],
  catalogDescription:['Descripción de la carta',160,'Elige tus favoritos y arma tu pedido en minutos.'],
};
const dateFormat=new Intl.DateTimeFormat('es-PE',{dateStyle:'short',timeStyle:'short',timeZone:'America/Lima'});

function Preview({ layout, storeName, storeHeroImage, flavors, packs }) {
  const [narrow,setNarrow]=useState(false);
  const products=[...packs,...flavors].filter(item=>item && item.active!==false).slice(0,3);
  return <section className="layout-preview" aria-labelledby="layout-preview-title">
    <div className="warehouse-heading"><h3 id="layout-preview-title">Vista previa</h3>
      <button type="button" className="btn btn-secondary" aria-pressed={narrow} onClick={()=>setNarrow(value=>!value)}>Ancho móvil</button>
    </div>
    <div className={`layout-preview-device ${narrow?'layout-preview-narrow':''}`}>
      <div className="layout-preview-hero">
        <div><strong>{storeName || 'Friozo'}</strong><h4>{layout.title || labelFields.title[2]}</h4>
          <p>{layout.description || labelFields.description[2]}</p>
          {layout.reservations && <p className="layout-preview-link">Reservar para un evento</p>}
        </div>
        <AdminImagePreview src={storeHeroImage || HERO_IMAGE} name="portada de la tienda" compact />
      </div>
      {layout.sections.filter(section=>!layout.hidden.includes(section)).map(section=><div className="layout-preview-section" key={section}>
        <strong>{section==='catalog' ? layout.catalogTitle || `La carta de ${storeName || 'Friozo'}`:labels[section]}</strong>
        {section==='catalog' && <p>{layout.catalogDescription || labelFields.catalogDescription[2]}</p>}
        {section==='featured' && products.length>0 && <ul>{products.map((product,index)=><li key={`${product.id}-${index}`}>{product.name}</li>)}</ul>}
      </div>)}
    </div>
  </section>;
}

function Editor({ initial,storeName,storeHeroImage,flavors,packs,onRefresh }) {
  const [layout,setLayout]=useState(()=>normalizeStoreLayout(initial.draft || initial.current?.value));
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState(null);
  const pending=useRef(null);
  const [page,setPage]=useState(0);
  const history=useAdminListing(requestLayout,{page},initial.current?.id || '');
  const [base,setBase]=useState(initial.current?.id || null);
  function move(index,delta) {
    const sections=[...layout.sections];
    [sections[index],sections[index+delta]]=[sections[index+delta],sections[index]];
    setLayout({...layout,sections});
  }
  async function save(action,version) {
    if (busy) return;
    setNotice(null);
    setBusy(true);
    const content={action,base,layout,restore:version?.id};
    const fingerprint=JSON.stringify(content);
    if (pending.current?.fingerprint!==fingerprint) pending.current={fingerprint,id:crypto.randomUUID()};
    try {
      const result=await requestLayout({}, {...content,id:pending.current.id});
      pending.current=null;
      if (action!=='draft') {
        setBase(result.id);
        if (action==='restore') setLayout(normalizeStoreLayout(version.value));
      }
      setNotice({text:action==='draft'?'Borrador guardado.':'Diseño vigente guardado.'});
      onRefresh();
    } catch(error) { setNotice({text:error.message,failed:true}); }
    finally { setBusy(false); }
  }
  return <>
    {notice && <p role={notice.failed?'alert':'status'}>{notice.text}</p>}
    <div className="layout-editor-grid">
      <section aria-labelledby="layout-sections-title">
        <h3 id="layout-sections-title">Portada y secciones</h3>
        <div className="warehouse-form">
          {Object.entries(labelFields).map(([key,[label,max,placeholder]])=><label key={key}>{label}
            <input maxLength={max} placeholder={placeholder} value={layout[key]} onChange={event=>setLayout({...layout,[key]:event.target.value})}/>
          </label>)}
        </div>
        <label className="layout-check"><input type="checkbox" checked={layout.reservations} onChange={event=>setLayout({...layout,reservations:event.target.checked})}/> Mostrar enlace de reservas</label>
        <ol className="layout-section-list">
          {layout.sections.map((section,index)=><li key={section}>
            <label className="layout-check">
              <input type="checkbox" checked={!layout.hidden.includes(section)} disabled={section==='catalog'} onChange={event=>
                setLayout({...layout,hidden:event.target.checked?layout.hidden.filter(id=>id!==section):[...layout.hidden,section]})}/>
              {labels[section]}
            </label>
            <div className="warehouse-actions">
              <button className="btn btn-secondary" type="button" disabled={index===0} onClick={()=>move(index,-1)} aria-label={`Subir ${labels[section]}`}>Subir</button>
              <button className="btn btn-secondary" type="button" disabled={index===layout.sections.length-1} onClick={()=>move(index,1)} aria-label={`Bajar ${labels[section]}`}>Bajar</button>
            </div>
          </li>)}
        </ol>
        <div className="warehouse-actions">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>save('draft')}>Guardar borrador</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={()=>save('publish')}>Publicar diseño vigente</button>
        </div>
      </section>
      <Preview {...{layout,storeName,storeHeroImage,flavors,packs}}/>
    </div>
    <details><summary>Historial de diseño</summary>
      {initial.current?.id!==base && <p role="status">Volviendo a consultar el diseño vigente…</p>}
      {history?.error && <p role="alert">{history.error}</p>}
      {(page===0?initial:history?.data)?.rows.map(version=><div className="warehouse-actions layout-version" key={version.id}>
        <span>{dateFormat.format(new Date(version.created_at))} · {version.value.title || 'Portada de Friozo'}{version.id===base?' · Vigente':''}</span>
        {version.id!==base && <button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>save('restore',version)}>Publicar esta versión</button>}
      </div>)}
      {initial.rows.length===0 && <p>Todavía no hay versiones publicadas.</p>}
      {(page>0 || initial.more) && <Pagination data={page===0?initial:history?.data || {more:false}} page={page} setPage={setPage}/>}
    </details>
  </>;
}

export default function StoreLayoutManager({storeName,storeHeroImage,flavors=[],packs=[]}) {
  const [revision,setRevision]=useState(0);
  const [reloadAt,setReloadAt]=useState(0);
  const result=useAdminListing(requestLayout,{page:0},revision);
  const available=result?.data && result.revision>=reloadAt;
  return <section className="warehouse-panel" aria-labelledby="layout-title">
    <div className="warehouse-heading"><h2 id="layout-title">Editor de tienda</h2>
      <button type="button" className="btn btn-secondary" onClick={()=>{setReloadAt(revision+1);setRevision(revision+1);}}>Recargar diseño</button>
    </div>
    {!available && !result?.error && <p role="status">Consultando el diseño…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {available && <Editor key={reloadAt} initial={result.data} {...{storeName,storeHeroImage,flavors,packs}}
      onRefresh={()=>setRevision(value=>value+1)}/>}
  </section>;
}
