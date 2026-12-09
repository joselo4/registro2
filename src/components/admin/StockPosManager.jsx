import { useRef, useState } from 'react';
import { requestPos } from '../../utils/inventoryClient.js';
import { peruDay } from '../../utils/operations.js';
import { Choice, OperationForm, Pagination } from './BusinessForms.jsx';
import { useAdminListing } from './useAdminListing.js';
import './warehouse.css';
import './supply.css';

const channelLabels = { minorista:'Minorista', mayorista:'Mayorista' };
const viewLabels = { shifts:'Caja', prices:'Tarifas', sales:'Ventas y costos' };
const methods = ['Efectivo','Yape','Plin','Transferencia','Tarjeta'];
const currency = new Intl.NumberFormat('es-PE',{ style:'currency',currency:'PEN' });
const timestamp = new Intl.DateTimeFormat('es-PE',{ dateStyle:'short',timeStyle:'short',timeZone:'America/Lima' });
const soles = value => currency.format(Number(value)/100);
const displayItem = item => `${item.sku} · ${item.name} (${item.unit})`;
const displayShift = shift => `${shift.warehouse_name} · ${timestamp.format(new Date(shift.opened_at))}`;
const notices = { open:'Turno abierto.',close:'Turno cerrado y arqueo guardado.',price:'Versión de tarifa guardada.',
  sell:'Venta y salida de inventario guardadas.',collect:'Abono y turno conciliados.' };

function Amount({ name, label, zero = false, max = 100000000 }) {
  return <label>{label} (S/)<input name={name} type="number" inputMode="decimal" min={zero ? '0' : '.01'} max={max} step=".01" required /></label>;
}

function ChannelSelect({ empty = false, value, onChange }) {
  return <label>Canal<select name="channel" value={value} onChange={onChange}>
    {empty && <option value="">Todos</option>}
    {Object.entries(channelLabels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
  </select></label>;
}

function PaymentSelect({ withCredit = false, onChange }) {
  return <label>Medio de pago<select name="method" required onChange={onChange}>
    {[...methods,...(withCredit ? ['Crédito'] : [])].map(method => <option key={method}>{method}</option>)}
  </select></label>;
}

function SaleForm({ data,onSave,today }) {
  const [credit,setCredit] = useState(false);
  const [keys,setKeys] = useState([0]);
  const next = useRef(1);
  function parse(fields) {
    const lines = keys.map(key => ({ item:fields[`item-${key}`], quantity:fields[`qty-${key}`] }));
    return { lines,shift:fields.shift,account:fields.account,due:fields.due,method:fields.method,reference:fields.reference,channel:fields.channel };
  }
  return <OperationForm action="sell" label="Confirmar venta" onSave={onSave} parse={parse} reset={() => { setKeys([0]); setCredit(false); }}>
    <Choice name="shift" label="Turno de venta" rows={data.shifts} display={displayShift}/>
    <ChannelSelect />
    <PaymentSelect withCredit onChange={event => setCredit(event.target.value==='Crédito')} />
    <label>Referencia de la venta<input name="reference" required maxLength={100} /></label>
    {credit && <>
      <Choice name="account" label="Cuenta de crédito" rows={data.accounts}/>
      <label>Fecha de vencimiento<input name="due" type="date" min={today} required /></label>
    </>}
    <div className="supply-lines">
      {keys.map((key,index) => <fieldset key={key} className="warehouse-form">
        <legend>Artículo {index+1}</legend>
        <Choice name={`item-${key}`} label="Artículo del almacén" rows={data.items} display={displayItem}/>
        <label>Cantidad<input name={`qty-${key}`} type="number" inputMode="decimal" min=".001" max="1000000000" step=".001" required/></label>
        {keys.length > 1 && <button type="button" className="btn btn-secondary" onClick={() => setKeys(keys.filter(item => item!==key))}>Quitar línea {index+1}</button>}
      </fieldset>)}
      <button type="button" className="btn btn-secondary" disabled={keys.length>=40} onClick={() => setKeys([...keys,next.current++])}>Añadir artículo</button>
    </div>
  </OperationForm>;
}

function CollectionForm({ data,onSave,revision }) {
  const [account,setAccount] = useState('');
  const [page,setPage] = useState(0);
  const [debtId,setDebtId] = useState('');
  return <>
    <label>Cuenta<select value={account} onChange={event => { setAccount(event.target.value); setDebtId(''); setPage(0); }}>
      <option value="">Selecciona una cuenta</option>
      {data.accounts.map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}
    </select></label>
    {account && <DebtSelection {...{ data,onSave,revision,account,page,setPage,debtId,setDebtId }} />}
  </>;
}

function DebtSelection({ data,onSave,revision,account,page,setPage,debtId,setDebtId }) {
  const result = useAdminListing(requestPos,{ view:'debts',account,page },revision);
  if (!result) return <p role="status">Consultando deudas…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  const debt = result.data.rows.find(row => row.id===debtId);
  return <>
    <label>Deuda pendiente<select value={debtId} onChange={event => setDebtId(event.target.value)}>
      <option value="">Selecciona una deuda</option>
      {result.data.rows.map(row => <option key={row.id} value={row.id}>{row.reference} · {soles(row.balance_cents)}</option>)}
    </select></label>
    {(page > 0 || result.data.more) && <Pagination data={result.data} page={page} setPage={value => { setPage(value); setDebtId(''); }}/>}
    {debt && <OperationForm action="collect" label="Cobrar en este turno" onSave={onSave} extra={{ receivable:debt.id }}>
      <Choice name="shift" label="Turno de cobro" rows={data.shifts} display={displayShift}/>
      <Amount name="amount" label="Monto abonado" max={Number(debt.balance_cents)/100}/>
      <PaymentSelect />
      <label>Referencia de cobro<input name="reference" maxLength={80} required/></label>
    </OperationForm>}
  </>;
}

function ShiftCard({ shift,onSave }) {
  return <article className="supply-card">
    <h3>{displayShift(shift)}</h3>
    <p>{shift.closed_at ? `Cerrado el ${timestamp.format(new Date(shift.closed_at))}` : 'Turno abierto'}</p>
    <p>Ventas {soles(shift.sold_cents)} · Costo directo {soles(shift.cost_cents)} · Crédito originado {soles(shift.credit_cents)}</p>
    <p>Cobros de ventas {soles(shift.paid_cents)} · Abonos de crédito {soles(shift.recovered_cents)}</p>
    <p>Efectivo esperado {soles(shift.cash_expected_cents)}
      {shift.closed_at && ` · Contado ${soles(shift.counted_cents)} · Diferencia ${soles(Number(shift.counted_cents)-Number(shift.cash_expected_cents))}`}
    </p>
    {!shift.closed_at && <details><summary>Cerrar turno</summary>
      <OperationForm action="close" id={shift.id} label="Guardar cierre" onSave={onSave}>
        <Amount name="counted" label="Efectivo contado" zero />
        <label>Nota del arqueo<input name="note" maxLength={180} required /></label>
      </OperationForm>
    </details>}
  </article>;
}

function Shifts({ data,onSave,revision,today }) {
  const [page,setPage] = useState(0);
  const result = useAdminListing(requestPos,{ view:'shifts',page },revision);
  const hasShift = data.shifts.length > 0;
  return <>
    <details><summary>Abrir turno</summary>
      <OperationForm action="open" label="Abrir caja" onSave={onSave}>
        <Choice name="warehouse" label="Almacén" rows={data.warehouses.filter(warehouse => !data.shifts.some(shift => shift.warehouse_id===warehouse.id))} />
        <Amount name="opening" label="Fondo inicial" zero />
      </OperationForm>
    </details>
    {hasShift ? <>
      <details><summary>Nueva venta con inventario</summary><SaleForm data={data} onSave={onSave} today={today} /></details>
      {data.accounts.length>0 && <details><summary>Cobrar una deuda en caja</summary>
        <CollectionForm data={data} onSave={onSave} revision={revision}/>
      </details>}
    </> : <p>Abre un turno para registrar una venta o un cobro.</p>}
    {!result && <p role="status">Consultando turnos…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data && <>
      {result.data.rows.map(shift => <ShiftCard key={shift.id} shift={shift} onSave={onSave} />)}
      {(result.data.more || page>0) && <Pagination data={result.data} page={page} setPage={setPage}/>}
    </>}
  </>;
}

function Prices({ data,revision,onSave }) {
  const [page,setPage] = useState(0);
  const result = useAdminListing(requestPos,{ view:'prices',page },revision);
  return <>
    <details><summary>Configurar tarifa por volumen</summary>
      <OperationForm action="price" label="Guardar versión" parse={fields => ({ ...fields,enabled:fields.enabled==='on' })} onSave={onSave}>
        <Choice name="item" label="Artículo" rows={data.items} display={displayItem} />
        <ChannelSelect />
        <label>Cantidad mínima<input name="minimum" type="number" min=".001" max="1000000000" step=".001" required /></label>
        <Amount name="price" label="Precio por unidad de inventario" />
        <label className="credit-check"><input type="checkbox" name="enabled" defaultChecked /> Tarifa activa</label>
      </OperationForm>
    </details>
    {!result && <p role="status">Consultando tarifas…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data && <>
      {result.data.rows.length ? <ul className="supply-suppliers">{result.data.rows.map(row => {
        const item = data.items.find(entry => entry.id===row.item_id);
        return <li key={row.id}><strong>{item?.name}</strong> · {channelLabels[row.channel]} · desde {row.min_quantity} {item?.unit}
          {' · '}{soles(row.price_cents)} por unidad{row.enabled ? '' : ' · Inactiva'}</li>;
      })}</ul> : <p>Configura al menos una tarifa por artículo para vender.</p>}
      {(result.data.more || page>0) && <Pagination data={result.data} page={page} setPage={setPage}/>}
    </>}
  </>;
}

function Sales({ revision,today,notifyError }) {
  const [filter,setFilter] = useState({ channel:'',from:today,to:today,page:0 });
  const [exporting,setExporting] = useState(false);
  const result = useAdminListing(requestPos,{ view:'sales',...filter },revision);
  const { page } = filter;
  function change(field,value) { setFilter({ ...filter,[field]:value,page:0 }); }
  async function exportSales(format) {
    setExporting(true);
    try {
      const rows = [];
      for (let cursor=0; cursor<80; cursor++) {
        const batch = await requestPos({ view:'sales',...filter,page:cursor });
        rows.push(...batch.rows);
        if (!batch.more) break;
        if (cursor===79) throw new Error('La consulta supera 2.000 ventas. Reduce el período de exportación.');
      }
      const { saveInventoryExport } = await import('../../utils/inventoryExport.js');
      await saveInventoryExport({
        format,filename:`FRIOZO-ventas-${today}`,title:'Ventas y costo directo',
        headings:['Fecha (Lima)','Referencia','Canal','Medio','Venta (S/)','Costo (S/)','Margen (S/)'],
        rows:rows.map(row => [timestamp.format(new Date(row.created_at)),row.reference,channelLabels[row.channel],row.method,
          Number(row.total_cents)/100,Number(row.cost_cents)/100,(Number(row.total_cents)-Number(row.cost_cents))/100]),
      });
    } catch (error) { notifyError(error.message); }
    finally { setExporting(false); }
  }
  return <>
    <div className="warehouse-controls">
      <ChannelSelect empty value={filter.channel} onChange={event => change('channel',event.target.value)}/>
      <label>Desde<input type="date" value={filter.from} onChange={event => change('from',event.target.value)}/></label>
      <label>Hasta<input type="date" value={filter.to} onChange={event => change('to',event.target.value)}/></label>
    </div>
    {!result && <p role="status">Consultando ventas…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data && <>
      {result.data.rows.length ? result.data.rows.map(row => <article className="supply-card" key={row.id}>
        <h3>{row.reference}</h3>
        <p>{channelLabels[row.channel]} · {row.method} · {timestamp.format(new Date(row.created_at))}</p>
        <p>Importe {soles(row.total_cents)} · Costo directo {soles(row.cost_cents)} · Margen {soles(Number(row.total_cents)-Number(row.cost_cents))}</p>
        {row.receipt && <p>Deuda {row.receipt.reference} · Saldo {soles(row.receipt.balance_cents)}</p>}
        <details><summary>Detalle de artículos</summary><ul>{row.lines.map(line => <li key={line.item.sku}>
          {line.quantity} {line.item.unit} de {line.item.name} · {soles(line.price_cents)} por unidad · {soles(line.total_cents)}
        </li>)}</ul></details>
      </article>) : <p>No hay ventas en este período.</p>}
      {(result.data.more || page>0) && <Pagination data={result.data} page={page} setPage={value => setFilter({ ...filter,page:value })}/>}
      {result.data.rows.length>0 && <div className="warehouse-actions" role="group" aria-label="Exportar ventas del período">
        {['CSV','Excel','PDF'].map(format => <button className="btn btn-secondary" key={format} type="button"
          disabled={exporting} onClick={() => exportSales(format)}>{format} del período</button>)}
      </div>}
    </>}
  </>;
}

export default function StockPosManager({ initialView } = {}) {
  const [view,setView] = useState(() => Object.hasOwn(viewLabels, initialView) ? initialView : 'shifts');
  const [revision,setRevision] = useState(0);
  const [notice,setNotice] = useState(null);
  const setup = useAdminListing(requestPos,{ view:'setup' },revision);
  async function save(body) {
    setNotice(null);
    try {
      await requestPos({},body);
      setNotice({ message:notices[body.action] });
      setRevision(value => value+1);
      return true;
    } catch (error) { setNotice({ message:error.message,failed:true }); return false; }
  }
  const data = setup?.data;
  const today = peruDay(Date.now());
  return <section className="warehouse-panel supply-panel" aria-labelledby="stock-pos-title">
    <div className="warehouse-heading"><h2 id="stock-pos-title">Ventas con inventario</h2>
      <button type="button" className="btn btn-secondary" onClick={() => setRevision(value => value+1)}>Actualizar</button>
    </div>
    <div className="warehouse-actions" role="group" aria-label="Ventas con inventario">
      {Object.entries(viewLabels).map(([id,label]) => <button type="button" key={id} aria-pressed={view===id}
        className={`btn ${view===id ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setView(id); setNotice(null); }}>{label}</button>)}
    </div>
    {notice && <p role={notice.failed ? 'alert' : 'status'}>{notice.message}</p>}
    {!setup && <p role="status">Cargando almacenes y caja…</p>}
    {setup?.error && <p role="alert">{setup.error}</p>}
    {data && view==='shifts' && <Shifts {...{ data,onSave:save,revision,today }}/>}
    {data && view==='prices' && <Prices {...{ data,onSave:save,revision }}/>}
    {data && view==='sales' && <Sales revision={revision} today={today} notifyError={message => setNotice({ message,failed:true })}/>}
  </section>;
}
