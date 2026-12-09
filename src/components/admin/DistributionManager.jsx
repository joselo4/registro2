import { useState } from 'react';
import { requestRoutes } from '../../utils/inventoryClient.js';
import { peruDay } from '../../utils/operations.js';
import { Choice, OperationForm, Pagination } from './BusinessForms.jsx';
import { RouteCard } from './RouteCards.jsx';
import { useAdminListing } from './useAdminListing.js';
import './warehouse.css';
import './supply.css';

function RoutePlan({ data,orders,onSave }) {
  const [driver,setDriver]=useState('');
  const [stops,setStops]=useState([]);
  const candidate=data.drivers.find(row=>row.id===driver);
  const assigned=candidate ? orders.filter(row=>row.customer?.orderType==='Delivery'
    && ['Preparando','En camino','Listo','Pendiente'].includes(row.status)
    && (String(row.assignedDriver?.id)===candidate.id || row.assignedDriver?.email?.toLowerCase()===candidate.email.toLowerCase())) : [];
  function reorder(index,offset) {
    setStops(current=>{
      const next=[...current]; [next[index],next[index+offset]]=[next[index+offset],next[index]]; return next;
    });
  }
  return <OperationForm action="plan" label="Guardar ruta" extra={{driver,stops}} reset={()=>{setDriver('');setStops([]);}} onSave={onSave} disabled={!stops.length}>
    <label>Nombre de ruta<input name="name" maxLength={120} required/></label>
    <label>Fecha (Lima)<input type="date" name="day" min={peruDay(Date.now())} defaultValue={peruDay(Date.now())} required/></label>
    <label>Repartidor<select value={driver} required onChange={event=>{setDriver(event.target.value);setStops([]);}}>
      <option value="">Selecciona un repartidor</option>
      {data.drivers.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label>
    <Choice name="asset" label="Carrito físico" rows={data.assets.filter(asset=>asset.state!=='maintenance')} optional/>
    <div className="supply-lines">
      <label>Añadir pedido asignado<select value="" onChange={event=>setStops([...stops,event.target.value])} disabled={stops.length>=25}>
        <option value="">Selecciona un pedido</option>
        {assigned.filter(row=>!stops.includes(row.id)).map(row=><option key={row.id} value={row.id}>
          {row.id} · {row.customer.address || row.customer.zone || 'Ubicación registrada'}
        </option>)}
      </select></label>
      {stops.length>0 && <ol>{stops.map((stop,index)=><li key={stop}>
        {stop} <div className="warehouse-actions">
          <button type="button" className="btn btn-secondary" disabled={index===0} onClick={()=>reorder(index,-1)}>Subir {stop}</button>
          <button type="button" className="btn btn-secondary" disabled={index===stops.length-1} onClick={()=>reorder(index,1)}>Bajar {stop}</button>
          <button type="button" className="btn btn-secondary" onClick={()=>setStops(stops.filter(id=>id!==stop))}>Quitar {stop}</button>
        </div>
      </li>)}</ol>}
      {candidate && !assigned.length && <p>No hay pedidos pendientes asignados a este repartidor.</p>}
    </div>
  </OperationForm>;
}

function CartLinks({ data,onSave }) {
  return <details><summary>Vincular carritos al mapa operativo</summary>
    <OperationForm action="link" label="Guardar vínculo" onSave={onSave}>
      <Choice name="asset" label="Carrito físico" rows={data.assets}/>
      <Choice name="map" label="Registro de ubicación" rows={data.map} display={row=>`${row.name} · ${row.active?'compartiendo':'pausado'}`}/>
    </OperationForm>
    {data.links.length>0 && <ul className="supply-suppliers">{data.links.map(link=>{
      const label=data.assets.find(asset=>asset.id===link.asset_id);
      const location=data.map.find(row=>row.id===link.map_key);
      const maps=location?.lat!=null && location?.lng!=null ? `https://www.google.com/maps/search/?api=1&query=${location.lat},${location.lng}` : null;
      return <li key={link.asset_id}><strong>{label?.name}</strong> · {location?.name || 'Ubicación sin registro actual'}
        {maps && <> · <a href={maps} target="_blank" rel="noreferrer">{location.active?'Ubicación compartida':'Última ubicación'}</a></>}</li>;
    })}</ul>}
  </details>;
}

export default function DistributionManager({ orders=[] }) {
  const [revision,setRevision]=useState(0);
  const [page,setPage]=useState(0);
  const [notice,setNotice]=useState(null);
  const setup=useAdminListing(requestRoutes,{view:'setup'},revision);
  const list=useAdminListing(requestRoutes,{view:'routes',page},revision);
  async function save(body) {
    try {
      await requestRoutes({},body);
      setNotice({text:body.action==='plan'?'Ruta guardada.':body.action==='link'?'Vínculo registrado.':'Ruta actualizada.'});
      setRevision(value=>value+1);
      return true;
    } catch(error) { setNotice({text:error.message,failed:true}); return false; }
  }
  return <section className="warehouse-panel supply-panel" aria-labelledby="routes-title">
    <div className="warehouse-heading"><h2 id="routes-title">Rutas de reparto</h2>
      <button type="button" className="btn btn-secondary" onClick={()=>setRevision(value=>value+1)}>Actualizar</button></div>
    {notice && <p role={notice.failed?'alert':'status'}>{notice.text}</p>}
    {!setup && <p role="status">Consultando repartidores y equipo…</p>}
    {setup?.error && <p role="alert">{setup.error}</p>}
    {setup?.data && <>
      <details><summary>Planificar ruta</summary><RoutePlan data={setup.data} {...{orders,onSave:save}}/></details>
      <CartLinks data={setup.data} onSave={save}/>
    </>}
    {list?.error && list.error !== setup?.error && <p role="alert">{list.error}</p>}
    {list?.data && <>
      {list.data.rows.length ? list.data.rows.map(route=><RouteCard key={route.id} {...{route,orders,revision,onSave:save}} admin/>)
        : <p>Todavía no hay rutas registradas.</p>}
      {(list.data.more || page>0) && <Pagination data={list.data} page={page} setPage={setPage}/>}
    </>}
  </section>;
}
