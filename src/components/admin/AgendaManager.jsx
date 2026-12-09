import { useState } from 'react';
import { requestAgenda } from '../../utils/inventoryClient.js';
import { peruDay } from '../../utils/operations.js';
import { Choice, CodeField, OperationForm, Pagination } from './BusinessForms.jsx';
import { useAdminListing } from './useAdminListing.js';
import './warehouse.css';
import './supply.css';

const localTime = new Intl.DateTimeFormat('es-PE', { dateStyle:'short',timeStyle:'short',timeZone:'America/Lima' });
const assetStates = { available:'Disponible',assigned:'En custodia',maintenance:'En mantenimiento' };
const bookingStates = { requested:'Solicitada',confirmed:'Confirmada',cancelled:'Cancelada',completed:'Completada' };
const assetActions = { assign:'Asignar custodia',return:'Registrar devolución',maintenance:'Iniciar mantenimiento',release:'Cerrar mantenimiento' };
const savedText = { asset:'Equipo registrado.',resource:'Recurso disponible en la agenda.',moveAsset:'Movimiento registrado.',
  book:'Solicitud de reserva registrada.',bookingState:'Estado de reserva actualizado.',visibility:'Visibilidad actualizada.' };

function Log({ view, id, revision }) {
  const [page,setPage] = useState(0);
  const list = useAdminListing(requestAgenda,{ view,id,page },revision);
  if (!list) return <p role="status">Cargando historial…</p>;
  if (list.error) return <p role="alert">{list.error}</p>;
  return <>
    {list.data.rows.length ? <ul>{list.data.rows.map(row => <li key={row.id}>
      {localTime.format(new Date(row.created_at))} · {assetActions[row.action] || bookingStates[row.state]} · {row.note}
      {row.location && ` · ${row.location}`}{row.custodian && ` · ${row.custodian}`}
      <small> · Operador {row.created_by}</small>
    </li>)}</ul> : <p>Sin cambios registrados.</p>}
    {(page > 0 || list.data.more) && <Pagination data={list.data} page={page} setPage={setPage} />}
  </>;
}

function LogButton({ view, id, revision }) {
  const [open,setOpen] = useState(false);
  return <>
    <button type="button" className="btn btn-secondary" aria-expanded={open} onClick={() => setOpen(value => !value)}>Historial</button>
    {open && <Log view={view} id={id} revision={revision} />}
  </>;
}

function AssetCard({ asset, onSave, revision }) {
  const actions = asset.state === 'available' ? ['assign','maintenance'] : asset.state === 'assigned' ? ['return'] : ['release'];
  const [action,setAction] = useState(actions[0]);
  const selected = actions.includes(action) ? action : actions[0];
  return <article className="supply-card">
    <h3>{asset.code} · {asset.name}</h3>
    <p>{asset.kind === 'carrito' ? 'Carrito' : 'Congeladora'} · {assetStates[asset.state]}{asset.serial && ` · serie ${asset.serial}`}</p>
    <p>{asset.location}{asset.custodian && ` · Custodia de ${asset.custodian}`}</p>
    <details>
      <summary>Mover equipo</summary>
      <OperationForm action="moveAsset" label="Registrar movimiento" extra={{ asset:asset.id }} onSave={onSave}>
        <label>Movimiento<select name="operation" value={selected} onChange={event => setAction(event.target.value)}>
          {actions.map(value => <option value={value} key={value}>{assetActions[value]}</option>)}
        </select></label>
        <label>Nueva ubicación<input name="location" maxLength={160} required /></label>
        {selected === 'assign' && <label>Responsable de custodia<input name="custodian" maxLength={120} required /></label>}
        <label>Motivo o referencia<input name="note" maxLength={240} required /></label>
      </OperationForm>
    </details>
    <LogButton view="assetEvents" id={asset.id} revision={revision} />
  </article>;
}

function Assets({ data,onSave,revision }) {
  const [term,setTerm] = useState('');
  const [kind,setKind] = useState('');
  const query = term.trim().toLocaleLowerCase('es-PE');
  const assets = data.assets.filter(asset => (!kind || kind === asset.kind)
    && [asset.code,asset.name,asset.serial,asset.custodian,asset.location].some(value => value?.toLocaleLowerCase('es-PE').includes(query)));
  return <>
    <details><summary>Nuevo equipo</summary>
      <OperationForm action="asset" label="Registrar equipo" onSave={onSave}>
        <CodeField name="code" label="Código de inventario" />
        <label>Nombre del equipo<input name="name" maxLength={120} required /></label>
        <label>Tipo<select name="kind"><option value="congeladora">Congeladora</option><option value="carrito">Carrito</option></select></label>
        <label>Número de serie<input name="serial" maxLength={80} /></label>
        <label>Ubicación inicial<input name="location" maxLength={160} required /></label>
      </OperationForm>
    </details>
    <div className="warehouse-controls">
      <label>Buscar equipo<input type="search" value={term} onChange={event => setTerm(event.target.value)} /></label>
      <label>Tipo de equipo<select value={kind} onChange={event => setKind(event.target.value)}>
        <option value="">Todos</option><option value="congeladora">Congeladoras</option><option value="carrito">Carritos</option>
      </select></label>
    </div>
    {assets.length ? assets.map(asset => <AssetCard key={asset.id} asset={asset} onSave={onSave} revision={revision} />)
      : <p role="status">No hay equipos para esta consulta.</p>}
  </>;
}

function BookingCard({ booking, onSave, revision }) {
  const changes = booking.state === 'requested' ? ['confirmed','cancelled']
    : booking.state === 'confirmed' ? ['completed','cancelled'] : [];
  return <article className="supply-card">
    <h3>{booking.title} · {booking.resource.name}</h3>
    <p>{bookingStates[booking.state]} · {booking.guests} asistentes{booking.created_by === null ? ' · Solicitud en línea' : ''}</p>
    <p>{localTime.format(new Date(booking.starts_at))} a {localTime.format(new Date(booking.ends_at))}</p>
    <p>{booking.contact_name} · {booking.contact_phone}</p>
    {changes.length > 0 && <details><summary>Cambiar estado</summary>
      <OperationForm action="bookingState" extra={{ booking:booking.id }} label="Guardar estado" onSave={onSave}>
        <label>Estado<select name="state">
          {changes.map(state => <option key={state} value={state}>{bookingStates[state]}</option>)}
        </select></label>
        <label>Motivo o referencia<input name="note" maxLength={240} required /></label>
      </OperationForm>
    </details>}
    <LogButton view="bookingEvents" id={booking.id} revision={revision} />
  </article>;
}

function Calendar({ data,onSave,revision }) {
  const [filter,setFilter] = useState({ day:peruDay(Date.now()),state:'',page:0 });
  const { day,state,page } = filter;
  const result = useAdminListing(requestAgenda,{ view:'bookings',day,state,page },revision);
  const linkedAssets = new Set(data.resources.map(resource => resource.asset_id));
  const [savingResource,setSavingResource] = useState('');
  return <>
    <details><summary>Nuevo recurso para eventos</summary>
      <OperationForm action="resource" label="Registrar recurso" onSave={onSave}>
        <CodeField name="code" label="Código del recurso" />
        <label>Nombre del recurso<input name="name" maxLength={120} required /></label>
        <label>Aforo<input name="capacity" type="number" required min="1" max="10000" step="1" /></label>
        <Choice name="asset" label="Equipo vinculado" rows={data.assets.filter(asset => !linkedAssets.has(asset.id))} optional />
      </OperationForm>
    </details>
    {data.resources.length > 0 && <details><summary>Recursos publicados</summary>
      <p><a href="/#reservas" target="_blank" rel="noreferrer">Abrir formulario público de reservas</a></p>
      <ul className="supply-suppliers">{data.resources.map(resource => <li key={resource.id}>
        <strong>{resource.name}</strong><span>{resource.public_enabled ? 'Publicado' : 'Privado'}</span>
        <button className="btn btn-secondary" type="button" disabled={Boolean(savingResource)} onClick={async () => {
          setSavingResource(resource.id);
          try { await onSave({ action:'visibility',id:resource.id,enabled:!resource.public_enabled }); }
          finally { setSavingResource(''); }
        }}>{resource.public_enabled ? 'Ocultar' : 'Publicar'}</button>
      </li>)}</ul>
    </details>}
    {data.resources.length ? <details><summary>Nueva solicitud de reserva</summary>
      <OperationForm action="book" label="Registrar solicitud" onSave={onSave}>
        <Choice name="resource" label="Recurso" rows={data.resources} display={row => `${row.name} · aforo ${row.capacity}`} />
        <label>Nombre del evento<input name="title" maxLength={120} required /></label>
        <label>Persona de contacto<input name="name" maxLength={120} required /></label>
        <label>Teléfono de contacto<input name="phone" type="tel" maxLength={22} required /></label>
        <label>Asistentes<input name="guests" type="number" min="1" max="10000" step="1" required /></label>
        <label>Inicio (hora de Lima)<input type="datetime-local" name="start" required /></label>
        <label>Fin (hora de Lima)<input type="datetime-local" name="end" required /></label>
      </OperationForm>
    </details> : <p>Crea un recurso para registrar solicitudes de reserva.</p>}
    <div className="warehouse-controls">
      <label>Fecha en Lima<input type="date" value={day} onChange={event => setFilter({ ...filter,day:event.target.value,page:0 })} /></label>
      <label>Estado de la reserva<select value={state} onChange={event => setFilter({ ...filter,state:event.target.value,page:0 })}>
        <option value="">Todos</option>{Object.entries(bookingStates).map(([value,name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
      {day && <button className="btn btn-secondary" type="button" onClick={() => setFilter({ ...filter,day:'',page:0 })}>Ver todas las fechas</button>}
    </div>
    {!result && <p role="status">Cargando agenda…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data && <>
      {result.data.rows.length ? result.data.rows.map(booking => <BookingCard key={booking.id} booking={booking} onSave={onSave} revision={revision} />)
        : <p role="status">No hay reservas para esta consulta.</p>}
      {(page > 0 || result.data.more) && <Pagination data={result.data} page={page} setPage={next => setFilter({ ...filter,page:next })} />}
    </>}
  </>;
}

export default function AgendaManager({ initialView } = {}) {
  const [view,setView] = useState(initialView === 'assets' ? 'assets' : 'bookings');
  const [revision,setRevision] = useState(0);
  const [notice,setNotice] = useState(null);
  const setup = useAdminListing(requestAgenda,{ view:'setup' },revision);
  async function save(body) {
    setNotice(null);
    try {
      await requestAgenda({},body);
      setNotice({ text:savedText[body.action] });
      setRevision(value => value + 1);
      return true;
    } catch (error) {
      setNotice({ text:error.message,failed:true });
      return false;
    }
  }
  const data = setup?.data;
  return <section className="warehouse-panel supply-panel" aria-labelledby="agenda-title">
    <div className="warehouse-heading">
      <h2 id="agenda-title">Reservas y equipos</h2>
      <button className="btn btn-secondary" type="button" onClick={() => setRevision(value => value + 1)}>Actualizar</button>
    </div>
    <div className="warehouse-actions" role="group" aria-label="Reservas y equipos">
      {Object.entries({ bookings:'Agenda de eventos',assets:'Congeladoras y carritos' }).map(([value,label]) => (
        <button type="button" key={value} className={`btn ${view === value ? 'btn-primary' : 'btn-secondary'}`}
          aria-pressed={view === value} onClick={() => { setView(value); setNotice(null); }}>{label}</button>
      ))}
    </div>
    {notice && <p role={notice.failed ? 'alert' : 'status'}>{notice.text}</p>}
    {!setup && <p role="status">Cargando equipos y recursos…</p>}
    {setup?.error && <p role="alert">{setup.error}</p>}
    {data && (view === 'assets' ? <Assets data={data} onSave={save} revision={revision} /> : <Calendar data={data} onSave={save} revision={revision} />)}
  </section>;
}
