import { useEffect, useRef, useState } from 'react';
import { apiUrl } from '../utils/apiClient.js';
import { peruDay } from '../utils/operations.js';
import './reservations.css';

const endpoint = () => apiUrl('/api/reservas');

export default function PublicReservations({ onBack }) {
  const [resourceId,setResource] = useState('');
  const [read,setRead] = useState(null);
  const [revision,setRevision] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [receipt,setReceipt] = useState('');
  const pending = useRef(null);
  const confirmation = useRef(null);
  const minStart = `${peruDay(Date.now())}T00:00`;

  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    const timer = setTimeout(() => controller.abort(),10000);
    fetch(endpoint(),{ signal:controller.signal,cache:'no-store' })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.resources)) throw new Error(data.error || 'No pudimos cargar los recursos.');
        if (live) setRead({ resources:data.resources });
      }).catch(problem => {
        if (live) setRead({ error:problem.message });
      }).finally(() => clearTimeout(timer));
    return () => { live = false; clearTimeout(timer); controller.abort(); };
  },[revision]);

  useEffect(() => {
    if (receipt) confirmation.current?.focus();
  },[receipt]);

  const resource = read?.resources?.find(item => item.id === resourceId);
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const payload = { ...values,contactAllowed:values.contactAllowed === 'on' };
    const tag = JSON.stringify(payload);
    if (pending.current?.tag !== tag) pending.current = { id:crypto.randomUUID(),tag };
    const { id } = pending.current;
    setBusy(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(),12000);
    try {
      const response = await fetch(endpoint(),{
        method:'POST',headers:{ 'Content-Type':'application/json' },
        body:JSON.stringify({ ...payload,id }),signal:controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.id !== id || data.status !== 'requested') {
        throw new Error(data?.error || 'No pudimos confirmar que recibimos tu solicitud. Reintenta con los mismos datos.');
      }
      setReceipt(id);
      pending.current = null;
    } catch (problem) {
      setError(problem.name === 'AbortError' || problem.name === 'TypeError'
        ? 'Revisa tu conexión y reintenta con los mismos datos.' : problem.message);
    } finally { clearTimeout(timer); setBusy(false); }
  }

  return <section className="event-request" aria-labelledby="reservation-title">
    <button type="button" className="btn btn-secondary" onClick={onBack}>Volver a la carta</button>
    <h1 id="reservation-title">Reservas para eventos</h1>
    {receipt ? <div ref={confirmation} tabIndex={-1} role="status">
      <h2>Recibimos tu solicitud</h2>
      <p>FRIOZO revisará la disponibilidad y se comunicará contigo para confirmar el evento.</p>
      <p>Referencia <strong>{receipt}</strong></p>
    </div> : <>
      {!read && <p role="status">Consultando opciones para tu evento…</p>}
      {read?.error && <>
        <p role="alert">No pudimos consultar las reservas. Intenta nuevamente.</p>
        <button type="button" className="btn btn-secondary" onClick={() => { setRead(null); setRevision(value => value + 1); }}>Reintentar</button>
      </>}
      {read?.resources?.length === 0 && <p>En este momento la tienda no recibe solicitudes de reservas en línea.</p>}
      {read?.resources?.length > 0 && <>
        <p>Cuéntanos cuándo será tu evento. Confirmaremos la disponibilidad por teléfono.</p>
        <form onSubmit={submit}>
          <label className="event-request-wide">Recurso
            <select name="resource" value={resourceId} onChange={event => setResource(event.target.value)} required>
              <option value="" disabled>Seleccionar</option>
              {read.resources.map(item => <option key={item.id} value={item.id}>{item.name} · hasta {item.capacity} personas</option>)}
            </select>
          </label>
          <label>Evento<input name="title" required maxLength={120} /></label>
          <label>Asistentes<input name="guests" type="number" min="1" max={resource?.capacity || 10000} required /></label>
          <label>Inicio (hora de Lima)<input name="start" type="datetime-local" min={minStart} required /></label>
          <label>Fin (hora de Lima)<input name="end" type="datetime-local" min={minStart} required /></label>
          <label>Nombre de contacto<input name="name" autoComplete="name" required maxLength={120} /></label>
          <label>Teléfono<input name="phone" type="tel" autoComplete="tel" required maxLength={22} /></label>
          <label className="event-request-wide event-request-consent"><input type="checkbox" name="contactAllowed" required /> Autorizo a FRIOZO a contactarme para gestionar esta reserva.</label>
          {error && <p role="alert" className="event-request-wide">{error}</p>}
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Enviando…' : 'Enviar solicitud'}</button>
        </form>
      </>}
    </>}
  </section>;
}
