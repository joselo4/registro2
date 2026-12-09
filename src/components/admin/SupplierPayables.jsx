import { useState } from 'react';
import { requestSupply } from '../../utils/inventoryClient.js';
import { OperationForm, Pagination } from './BusinessForms.jsx';
import { useAdminListing } from './useAdminListing.js';

const pen = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });
const money = cents => pen.format(Number(cents) / 100);
const methods = ['Efectivo','Yape','Plin','Transferencia','Tarjeta','Otro'];

export function InvoiceReceipts({ order, onSave, revision }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="btn btn-secondary" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Vincular documento de proveedor</button>
    {open && <ReceiptForm order={order} onSave={onSave} revision={revision} />}
  </>;
}

function ReceiptForm({ order, onSave, revision }) {
  const [page,setPage] = useState(0);
  const [selected,setSelected] = useState({});
  const result = useAdminListing(requestSupply,{ view:'unbilled',id:order.id,page },revision);
  const keys = Object.keys(selected);
  if (!result) return <p role="status">Cargando recepciones pendientes…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  if (!result.data.rows.length && page === 0 && !keys.length) return <p>Todas las recepciones de esta orden ya están vinculadas.</p>;
  return <OperationForm action="invoice" extra={{ purchase:order.id,receipts:keys }} onSave={onSave} label="Registrar cuenta por pagar"
    reset={() => { setSelected({}); setPage(0); }} disabled={!keys.length}>
    <fieldset className="warehouse-form">
      <legend>Recepciones incluidas en el documento</legend>
      {result.data.rows.map(row => <label key={row.id}>
        <span>{row.item} · {row.document} · {row.quantity}</span>
        <input type="checkbox" checked={Object.hasOwn(selected,row.id)} disabled={keys.length >= 100 && !Object.hasOwn(selected,row.id)}
          onChange={event => {
            const next = { ...selected };
            if (event.target.checked) next[row.id] = row.document;
            else delete next[row.id];
            setSelected(next);
          }} />
      </label>)}
      <p>{keys.length} seleccionadas{keys.length > 0 && <button type="button" className="btn btn-secondary" onClick={() => setSelected({})}>Limpiar selección</button>}</p>
      {(page > 0 || result.data.more) && <Pagination data={result.data} page={page} setPage={setPage} />}
    </fieldset>
    <label>Serie, número o referencia<input name="reference" required maxLength={80} /></label>
    <label>Fecha de emisión<input name="issued" type="date" required /></label>
    <label>Fecha de vencimiento<input name="due" type="date" required /></label>
    <label>Importe del documento (S/)<input name="amount" type="number" inputMode="decimal" min="0.01" max="100000000" step="0.01" required /></label>
  </OperationForm>;
}

function SupplierPaymentHistory({ id,revision }) {
  const [page,setPage] = useState(0);
  const result = useAdminListing(requestSupply,{ view:'supplierPayments',id,page },revision);
  if (!result) return <p role="status">Cargando pagos…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  return <>
    {result.data.rows.length > 0 ? <ul>{result.data.rows.map(row => <li key={row.id}>
      {row.paid_on} · {row.method} · {row.reference} · {money(row.amount_cents)}
    </li>)}</ul> : <p>Sin pagos registrados.</p>}
    {(page > 0 || result.data.more) && <Pagination data={result.data} page={page} setPage={setPage} />}
  </>;
}

export function PayableCard({ invoice,onSave,revision }) {
  const [history,setHistory] = useState(false);
  const pending = Number(invoice.balance_cents);
  return <article className="supply-card">
    <h3>{invoice.reference} · {invoice.supplier.name}</h3>
    <p>Compra {invoice.purchase.reference} · Emisión {invoice.issued_on} · Vencimiento {invoice.due_on}</p>
    <p>Recepciones {money(invoice.expected_cents)} · Documento {money(invoice.amount_cents)} · Pagado {money(invoice.paid_cents)} · Saldo {money(pending)}</p>
    {invoice.discrepancy_note && <p>Aprobación de diferencia · {invoice.discrepancy_note}</p>}
    {!invoice.reconciled_at && <details><summary>Conciliar diferencia antes de pagar</summary>
      <OperationForm action="approveDifference" id={invoice.id} onSave={onSave} label="Aprobar diferencia">
        <label>Motivo<textarea name="note" required maxLength={180} /></label>
      </OperationForm>
    </details>}
    {invoice.reconciled_at && pending > 0 && <details><summary>Registrar pago a proveedor</summary>
      <OperationForm action="supplierPayment" extra={{invoice:invoice.id}} onSave={onSave} label="Registrar pago">
        <label>Referencia del pago<input name="reference" required maxLength={80} /></label>
        <label>Importe (S/)<input name="amount" type="number" inputMode="decimal" min="0.01" max={pending / 100} step="0.01" required /></label>
        <label>Medio<select name="method" defaultValue="" required>
          <option value="" disabled>Seleccionar</option>{methods.map(method => <option key={method}>{method}</option>)}
        </select></label>
        <label>Fecha de pago<input name="paid" type="date" min={invoice.issued_on} required /></label>
      </OperationForm>
    </details>}
    {Number(invoice.paid_cents) > 0 && <>
      <button className="btn btn-secondary" type="button" aria-expanded={history} onClick={() => setHistory(!history)}>Historial de pagos</button>
      {history && <SupplierPaymentHistory id={invoice.id} revision={revision} />}
    </>}
  </article>;
}
