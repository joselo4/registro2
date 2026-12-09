import { useState } from 'react';
import { requestCredit } from '../../utils/inventoryClient.js';
import { peruDay } from '../../utils/operations.js';
import { CodeField, OperationForm, Pagination } from './BusinessForms.jsx';
import { useAdminListing } from './useAdminListing.js';
import './warehouse.css';
import './supply.css';

const solFormatter = new Intl.NumberFormat('es-PE',{ style:'currency',currency:'PEN' });
const money = (cents) => solFormatter.format(Number(cents) / 100);
const savedText = { account:'Cuenta creada.',charge:'Deuda registrada.',limit:'Límite actualizado.',payment:'Abono aplicado.',void:'Deuda anulada.' };
const methods = ['Efectivo','Yape','Plin','Transferencia','Tarjeta','Otro'];

function Amount({ name, label, minimum = '0.01', max = '100000000', defaultValue }) {
  return <label>{label} (S/)<input name={name} required min={minimum} max={max} step="0.01"
    inputMode="decimal" type="number" defaultValue={defaultValue} /></label>;
}

function CreditHistory({ view,id,revision,label }) {
  const [open,setOpen] = useState(false);
  return <>
    <button type="button" className="btn btn-secondary" aria-expanded={open} onClick={() => setOpen(value => !value)}>{label}</button>
    {open && <HistoryRows view={view} id={id} revision={revision} />}
  </>;
}

function HistoryRows({ view,id,revision }) {
  const [page,setPage] = useState(0);
  const result = useAdminListing(requestCredit,{ view,id,page },revision);
  if (!result) return <p role="status">Cargando historial…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  return <>
    {result.data.rows.length ? <ul>{result.data.rows.map(row => <li key={row.id}>
      {view === 'limits'
        ? `${peruDay(row.created_at)} · ${money(row.previous_cents)} → ${money(row.next_cents)} · ${row.reason}`
        : `${row.received_on} · ${row.method} · ${row.reference} · ${money(row.amount_cents)}`}
      <small> · Operador {row.created_by}</small>
    </li>)}</ul> : <p>Sin movimientos registrados.</p>}
    {(result.data.more || page > 0) && <Pagination data={result.data} page={page} setPage={setPage} />}
  </>;
}

function Receivable({ row,revision,onSave,today }) {
  const pending = Number(row.balance_cents) > 0;
  const state = row.voided_at ? 'Anulada' : !pending ? 'Pagada' : row.due_on < today ? 'Vencida' : 'Pendiente';
  return <article className="supply-line-record">
    <h4>{row.reference} · {state}</h4>
    <p>Emisión {row.issued_on} · Vencimiento {row.due_on}</p>
    <p>Importe {money(row.amount_cents)} · Abonado {money(row.paid_cents)} · Saldo {money(row.balance_cents)}</p>
    {row.void_reason && <p>Motivo de anulación {row.void_reason}</p>}
    {pending && <details><summary>Registrar abono</summary>
      <OperationForm action="payment" extra={{ receivable:row.id }} onSave={onSave} label="Aplicar abono">
        <Amount name="amount" label="Importe abonado" max={Number(row.balance_cents) / 100} />
        <label>Método<select name="method">{methods.map(method => <option key={method} value={method}>{method}</option>)}</select></label>
        <label>Fecha del abono<input type="date" required name="received" min={row.issued_on} max={today} defaultValue={today} /></label>
        <label>Referencia del cobro<input name="reference" required maxLength={80} /></label>
      </OperationForm>
    </details>}
    {pending && Number(row.paid_cents) === 0 && <details><summary>Anular deuda</summary>
      <OperationForm action="void" id={row.id} onSave={onSave} label="Confirmar anulación">
        <label>Motivo de anulación<input name="note" required maxLength={180} /></label>
      </OperationForm>
    </details>}
    {Number(row.paid_cents) > 0 && <CreditHistory view="payments" id={row.id} revision={revision} label="Ver abonos" />}
  </article>;
}

function AccountDetail({ account,revision,onSave,today }) {
  const [page,setPage] = useState(0);
  const [late,setLate] = useState(false);
  const result = useAdminListing(requestCredit,{ view:'receivables',id:account.id,page,late:late ? '1' : '0' },revision);
  return <>
    <details><summary>Registrar deuda documentada</summary>
      <OperationForm action="charge" extra={{ account:account.id }} onSave={onSave} label="Registrar deuda">
        <label>Referencia del documento<input name="reference" required maxLength={80} /></label>
        <Amount name="amount" label="Importe de la deuda" />
        <label>Fecha de emisión<input type="date" name="issued" required max={today} defaultValue={today} /></label>
        <label>Fecha de vencimiento<input type="date" name="due" required /></label>
      </OperationForm>
    </details>
    <details><summary>Cambiar límite</summary>
      <OperationForm action="limit" extra={{ account:account.id }} onSave={onSave} label="Actualizar límite">
        <Amount name="limit" label="Nuevo límite" minimum="0" defaultValue={Number(account.limit_cents) / 100} />
        <label>Motivo o aprobación<input name="note" required maxLength={180} /></label>
      </OperationForm>
      <CreditHistory view="limits" id={account.id} revision={revision} label="Historial de límites" />
    </details>
    <label className="credit-check"><input type="checkbox" checked={late} onChange={event => { setLate(event.target.checked); setPage(0); }} /> Solo deudas vencidas</label>
    {!result && <p role="status">Consultando deudas…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data && <>
      {result.data.rows.length ? result.data.rows.map(row => <Receivable key={row.id} row={row} today={today} onSave={onSave} revision={revision} />)
        : <p>No hay deudas para esta consulta.</p>}
      {(result.data.more || page > 0) && <Pagination data={result.data} page={page} setPage={setPage} />}
    </>}
  </>;
}

function AccountCard({ account,revision,onSave,today }) {
  const [open,setOpen] = useState(false);
  return <article className="supply-card">
    <h3>{account.code} · {account.name}</h3>
    {account.phone && <p>{account.phone}</p>}
    <p>Límite {money(account.limit_cents)} · Pendiente {money(account.outstanding_cents)} · Vencido {money(account.overdue_cents)}</p>
    <p>Disponible {money(Number(account.limit_cents)-Number(account.outstanding_cents))}</p>
    <button type="button" className="btn btn-secondary" aria-expanded={open} onClick={() => setOpen(value => !value)}>Estado de cuenta</button>
    {open && <AccountDetail account={account} revision={revision} onSave={onSave} today={today} />}
  </article>;
}

export default function CreditManager() {
  const [revision,setRevision] = useState(0);
  const [notice,setNotice] = useState(null);
  const [search,setSearch] = useState('');
  const [filter,setFilter] = useState({ code:'',late:'0',page:0 });
  const [exporting,setExporting] = useState(false);
  const result = useAdminListing(requestCredit,{ view:'accounts',...filter },revision);
  const today = peruDay(Date.now());
  async function save(body) {
    setNotice(null);
    try {
      await requestCredit({},body);
      setNotice({ text:savedText[body.action] });
      setRevision(value => value + 1);
      return true;
    } catch (error) {
      setNotice({ text:error.message,failed:true });
      return false;
    }
  }
  async function exportPage(format) {
    setExporting(true);
    setNotice(null);
    try {
      const { saveInventoryExport } = await import('../../utils/inventoryExport.js');
      await saveInventoryExport({
        format,title:`Cobranzas al ${today} · página ${filter.page + 1}`,filename:`FRIOZO-cobranzas-${today}-${filter.page + 1}`,
        headings:['Código','Cliente','Límite (S/)','Saldo (S/)','Vencido (S/)','Disponible (S/)'],
        rows:result.data.rows.map(account => [account.code,account.name,Number(account.limit_cents) / 100,
          Number(account.outstanding_cents) / 100,Number(account.overdue_cents) / 100,
          (Number(account.limit_cents)-Number(account.outstanding_cents)) / 100]),
      });
    } catch (error) { setNotice({ text:error.message,failed:true }); }
    finally { setExporting(false); }
  }
  return <section className="warehouse-panel supply-panel" aria-labelledby="credit-title">
    <div className="warehouse-heading">
      <h2 id="credit-title">Créditos y cobranzas</h2>
      <button type="button" className="btn btn-secondary" onClick={() => setRevision(value => value + 1)}>Actualizar</button>
    </div>
    <p>Registra deudas respaldadas por un documento y concilia sus abonos por separado de la caja.</p>
    {notice && <p role={notice.failed ? 'alert' : 'status'}>{notice.text}</p>}
    <details><summary>Nueva cuenta de crédito</summary>
      <OperationForm action="account" onSave={save} label="Crear cuenta">
        <CodeField name="code" label="Código de cuenta" />
        <label>Nombre del cliente<input name="name" required maxLength={120} /></label>
        <label>Teléfono<input name="phone" type="tel" maxLength={22} /></label>
        <Amount name="limit" label="Límite autorizado" minimum="0" />
      </OperationForm>
    </details>
    <div className="warehouse-controls">
      <form className="warehouse-actions" onSubmit={event => {
        event.preventDefault();
        setFilter({ ...filter,code:search,page:0 });
      }}>
        <label>Código de cuenta<input type="search" maxLength={32} value={search} onChange={event => setSearch(event.target.value)} /></label>
        <button type="submit" className="btn btn-secondary">Buscar</button>
      </form>
      <label className="credit-check"><input type="checkbox" checked={filter.late === '1'}
        onChange={event => setFilter({ ...filter,late:event.target.checked ? '1' : '0',page:0 })} /> Solo cuentas con vencidos</label>
    </div>
    {!result && <p role="status">Consultando cuentas…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data && <>
      {result.data.rows.length ? result.data.rows.map(account => <AccountCard key={account.id} account={account} today={today} revision={revision} onSave={save} />)
        : <p role="status">No hay cuentas para esta consulta.</p>}
      {(result.data.more || filter.page > 0) && <Pagination data={result.data} page={filter.page} setPage={page => setFilter({ ...filter,page })} />}
      {result.data.rows.length > 0 && <div className="warehouse-actions" role="group" aria-label="Exportar página actual">
        {['CSV','Excel','PDF'].map(format => <button type="button" className="btn btn-secondary" key={format}
          disabled={exporting} onClick={() => exportPage(format)}>{format}</button>)}
      </div>}
    </>}
  </section>;
}
