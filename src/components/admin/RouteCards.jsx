import { useState } from 'react';
import { requestRoutes } from '../../utils/inventoryClient.js';
import { customerGpsInfo } from '../../utils/orderLifecycle.js';
import { OperationForm, Pagination } from './BusinessForms.jsx';
import { useAdminListing } from './useAdminListing.js';
import './warehouse.css';
import './supply.css';

const stateLabels={planned:'Planificada',started:'En curso',completed:'Completada',cancelled:'Cancelada'};

function RouteEvents({ id,revision }) {
  const [page,setPage]=useState(0);
  const result=useAdminListing(requestRoutes,{view:'events',id,page},revision);
  if (!result) return <p role="status">Consultando historial…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  return <>
    {result.data.rows.length ? <ul>{result.data.rows.map(row=><li key={row.id}>{stateLabels[row.state]} · {row.note}</li>)}</ul>
      : <p>Todavía no hay cambios de estado.</p>}
    {(result.data.more || page>0) && <Pagination data={result.data} page={page} setPage={setPage}/>}
  </>;
}

export function RouteCard({ route,orders,onSave,revision,admin=false }) {
  const [history,setHistory]=useState(false);
  const changes=route.state==='planned' ? ['started'] : route.state==='started' ? ['completed'] : [];
  if (admin && changes.length) changes.push('cancelled');
  return <article className="supply-card">
    <h3>{route.name}</h3>
    <p>{route.service_on} · {route.driver_name} · {stateLabels[route.state]}{route.asset?.name && ` · ${route.asset.name}`}</p>
    <ol>{[...route.stops].sort((a,b)=>a.position-b.position).map(stop=>{
      const order=orders.find(order=>order.id===stop.order_id);
      const customer=order?.customer;
      const address=customer?.address;
      const gps=customerGpsInfo(customer);
      const maps=gps?.directionsUrl || (address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address+', Andahuaylas, Perú')}` : null);
      return <li key={stop.order_id}>{stop.order_id}{order && ` · ${order.status}`}{address && ` · ${address}`}
        {maps && <> · <a href={maps} target="_blank" rel="noreferrer">Abrir ubicación</a></>}
        {!admin && order && ['Preparando','En camino','Pendiente','Listo'].includes(order.status) && <>
          {' · '}<button type="button" className="btn btn-secondary" onClick={()=>{
            const card=document.getElementById(`delivery-${stop.order_id}`);
            card?.scrollIntoView({block:'start'});card?.focus({preventScroll:true});
          }}>Ir al pedido {stop.order_id}</button>
        </>}
      </li>;
    })}</ol>
    {changes.length>0 && <details><summary>Cambiar estado</summary>
      <OperationForm action="state" label="Guardar estado" extra={{route:route.id}} onSave={onSave}>
        <label>Estado<select name="state">{changes.map(state=><option key={state} value={state}>{stateLabels[state]}</option>)}</select></label>
        <label>Motivo o referencia<input name="note" required maxLength={180}/></label>
      </OperationForm>
    </details>}
    {admin && <button type="button" className="btn btn-secondary" aria-expanded={history} onClick={()=>setHistory(value=>!value)}>Historial</button>}
    {history && <RouteEvents id={route.id} revision={revision}/>}
  </article>;
}

function DriverRouteList({ orders }) {
  const [revision,setRevision]=useState(0);
  const [notice,setNotice]=useState(null);
  const result=useAdminListing(requestRoutes,{view:'routes'},revision);
  async function save(body) {
    try {
      await requestRoutes({},body);
      setNotice({text:'Ruta actualizada.'});
      setRevision(value=>value+1);
      return true;
    } catch(error) { setNotice({text:error.message,failed:true}); return false; }
  }
  return <div className="warehouse-panel supply-panel">
    {notice && <p role={notice.failed?'alert':'status'}>{notice.text}</p>}
    <button type="button" className="btn btn-secondary" onClick={()=>setRevision(value=>value+1)}>Actualizar rutas</button>
    {!result && <p role="status">Consultando tus rutas…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data && (result.data.rows.length ? result.data.rows.map(route=>
      <RouteCard key={route.id} {...{route,orders,revision,onSave:save}}/>) : <p>No tienes rutas activas.</p>)}
  </div>;
}

export function DriverRoutes({ orders }) {
  const [open,setOpen]=useState(false);
  return <details className="supply-card" style={{marginBottom:'1rem'}} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Mis rutas planificadas</summary>
    {open && <DriverRouteList orders={orders}/>}
  </details>;
}
