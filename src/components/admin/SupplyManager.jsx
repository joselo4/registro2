import { useRef, useState } from 'react';
import { requestSupply } from '../../utils/inventoryClient.js';
import { Choice, CodeField, OperationForm as SupplyForm, Pagination } from './BusinessForms.jsx';
import { InvoiceReceipts, PayableCard } from './SupplierPayables.jsx';
import { useAdminListing } from './useAdminListing.js';
import './warehouse.css';
import './supply.css';

const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN', maximumFractionDigits: 6 });
const quantityFormat = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 3 });
const dateTime = new Intl.DateTimeFormat('es-PE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Lima' });
const quantity = (amount, unit = '') => `${quantityFormat.format(Number(amount))} ${unit}`.trim();
const stockItem = (item) => `${item.sku} · ${item.name} (${item.unit})`;
const shortDate = (value) => value ? dateTime.format(new Date(value)) : '';

const useSupply = (params, revision) => useAdminListing(requestSupply,params,revision);

function QuantityField({ label = 'Cantidad', name = 'quantity', unit, max = '1000000000' }) {
  return <label>{label}{unit ? ` (${unit})` : ''}
    <input name={name} required type="number" inputMode="decimal" min="0.001" max={max} step="0.001" />
  </label>;
}


function MultiLine({ rows, resetLines, onAdd, items, purchase }) {
  return <div className="supply-lines">
    {rows.map((key, index) => <fieldset className="warehouse-form" key={key}>
      <legend>{purchase ? 'Artículo' : 'Insumo'} {index + 1}</legend>
      <Choice name={`item-${key}`} label="Artículo y unidad" rows={items} display={stockItem} />
      <QuantityField name={`quantity-${key}`} />
      {purchase && <label>Costo unitario (S/)<input name={`cost-${key}`} type="number" required min="0" max="1000000" step="0.0001" /></label>}
      {rows.length > 1 && <button type="button" className="btn btn-secondary" onClick={() => resetLines(rows.filter(value => value !== key))}>Quitar línea {index + 1}</button>}
    </fieldset>)}
    <button type="button" className="btn btn-secondary" disabled={rows.length >= (purchase ? 40 : 30)} onClick={onAdd}>
      {purchase ? 'Añadir artículo' : 'Añadir insumo'}
    </button>
  </div>;
}

function OrderForm({ data, onSave, purchase }) {
  const [rows, setRows] = useState([0]);
  const next = useRef(1);
  const parse = (values) => {
    const lines = rows.map(key => ({
      item: values[`item-${key}`], quantity: values[`quantity-${key}`],
      ...(purchase ? { cost: values[`cost-${key}`] } : {}),
    }));
    return purchase
      ? { lines, supplier: values.supplier, warehouse: values.warehouse, reference: values.reference }
      : { lines, item: values.item, name: values.name, quantity: values.quantity };
  };
  return <SupplyForm onSave={onSave} parse={parse} reset={() => setRows([0])}
    action={purchase ? 'createPurchase' : 'createRecipe'} label={purchase ? 'Crear orden de compra' : 'Guardar versión'}>
    {purchase ? <>
      <Choice name="supplier" label="Proveedor" rows={data.suppliers} />
      <Choice name="warehouse" label="Almacén de recepción" rows={data.warehouses} />
      <label>Referencia de compra<input name="reference" required maxLength={100} /></label>
    </> : <>
      <Choice name="item" label="Producto elaborado" rows={data.items} display={stockItem} />
      <label>Nombre de la receta<input name="name" required maxLength={120} /></label>
      <QuantityField label="Rendimiento por tanda" />
    </>}
    <MultiLine rows={rows} resetLines={setRows} onAdd={() => setRows([...rows, next.current++])} items={data.items} purchase={purchase} />
  </SupplyForm>;
}

function SupplyHistory({ view, id, revision }) {
  const [page, setPage] = useState(0);
  const result = useSupply({ view, id, page }, revision);
  if (!result) return <p role="status">Cargando trazabilidad…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  const receipts = view === 'receipts';
  return <>
    {result.data.rows.length ? <ul>
      {result.data.rows.map(row => <li key={row.id || row.movement_id}>
        {receipts
          ? `${row.document} · ${quantity(row.quantity)} · lote ${row.move.lot.code} · ${shortDate(row.created_at)}`
          : `${row.move.lot.item.name} · lote ${row.move.lot.code} · ${quantity(row.move.quantity,row.move.lot.item.unit)} · ${money.format(row.unit_cost)} por unidad`}
      </li>)}
    </ul> : <p>Esta consulta no tiene movimientos registrados.</p>}
    {(result.data.more || page > 0) && <Pagination data={result.data} page={page} setPage={setPage} />}
  </>;
}

function HistoryButton({ view, label, id, revision }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="btn btn-secondary" aria-expanded={open} onClick={() => setOpen(value => !value)}>{label}</button>
    {open && <SupplyHistory id={id} view={view} revision={revision} />}
  </>;
}

function EndOrder({ action, id, title, onSave }) {
  const [busy, setBusy] = useState(false);
  return <button type="button" className="btn btn-secondary" disabled={busy} onClick={async () => {
    if (!window.confirm(`${title}?`)) return;
    setBusy(true);
    try { await onSave({ action, id }); } finally { setBusy(false); }
  }}>{title}</button>;
}

function PurchaseCard({ order, revision, onSave }) {
  const outstanding = order.lines.some(line => Number(line.ordered) > Number(line.received));
  const received = order.lines.some(line => Number(line.received) > 0);
  const status = order.cancelled_at ? 'Saldo cancelado' : !outstanding ? 'Recibida' : received ? 'Recepción parcial' : 'Pendiente';
  return <article className="supply-card">
    <h3>{order.reference} · {order.supplier.name}</h3>
    <p>{status} · {order.warehouse.name} · {shortDate(order.created_at)}</p>
    {order.lines.map(line => {
      const remaining = (Math.round(Number(line.ordered) * 1000) - Math.round(Number(line.received) * 1000)) / 1000;
      return <div className="supply-line-record" key={line.id}>
        <p><strong>{line.item.name}</strong> · {quantity(line.received,line.item.unit)} de {quantity(line.ordered,line.item.unit)} · {money.format(line.unit_cost)} por unidad</p>
        {!order.cancelled_at && remaining > 0 && <details>
          <summary>Recibir {line.item.name}</summary>
          <SupplyForm action="receive" extra={{ line: line.id }} onSave={onSave} label="Registrar recepción">
            <CodeField />
            <label>Vencimiento<input type="date" name="expiry" min="1000-01-01" max="9999-12-31" /></label>
            <QuantityField unit={line.item.unit} max={remaining} />
            <label>Guía, factura o referencia<input name="document" required maxLength={100} /></label>
          </SupplyForm>
        </details>}
        {Number(line.received) > 0 && <HistoryButton view="receipts" id={line.id} revision={revision} label="Ver recepciones" />}
      </div>;
    })}
    {received && <InvoiceReceipts order={order} revision={revision} onSave={onSave} />}
    {!order.cancelled_at && outstanding && <EndOrder action="cancelPurchase" id={order.id} title="Cancelar saldo pendiente" onSave={onSave} />}
  </article>;
}

function RecipeCard({ recipe, warehouses, onSave }) {
  return <article className="supply-card">
    <h3>{recipe.name} · versión {recipe.version}</h3>
    <p>{recipe.output.name} · {quantity(recipe.standard_yield,recipe.output.unit)} por tanda</p>
    <ul>{recipe.materials.map(material => <li key={material.item.id}>{material.item.name} · {quantity(material.quantity,material.item.unit)}</li>)}</ul>
    <details>
      <summary>Planificar producción</summary>
      <SupplyForm action="plan" extra={{ recipe: recipe.id }} onSave={onSave} label="Planificar orden">
        <Choice name="warehouse" label="Almacén de producción" rows={warehouses} />
        <label>Tandas<input name="batches" type="number" required min="1" max="1000" step="1" defaultValue="1" /></label>
      </SupplyForm>
    </details>
  </article>;
}

function ProductionCard({ order, revision, onSave }) {
  const planned = order.state === 'planned';
  const complete = order.state === 'completed';
  return <article className="supply-card">
    <h3>{order.recipe.name} · versión {order.recipe.version}</h3>
    <p>{planned ? 'Planificada' : complete ? 'Elaborada' : 'Cancelada'} · {order.warehouse.name} · {shortDate(order.created_at)}</p>
    <p>{order.batch_count} tandas · Rendimiento previsto {quantity(Number(order.recipe.standard_yield) * order.batch_count, order.recipe.output.unit)}</p>
    {planned && <>
      <details>
        <summary>Registrar elaboración</summary>
        <SupplyForm action="complete" id={order.id} onSave={onSave} label="Completar producción">
          <CodeField label="Código del lote elaborado" />
          <label>Vencimiento<input name="expiry" type="date" min="1000-01-01" max="9999-12-31" /></label>
          <QuantityField label="Rendimiento real" unit={order.recipe.output.unit} />
          <label>Costo adicional total (S/)<input name="extra" type="number" min="0" max="1000000000" step="0.0001" required defaultValue="0" /></label>
        </SupplyForm>
      </details>
      <EndOrder action="cancelProduction" id={order.id} title="Cancelar orden planificada" onSave={onSave} />
    </>}
    {complete && <>
      <p>Lote {order.output?.lot.code} · {quantity(order.actual_yield,order.recipe.output.unit)}</p>
      <p>Insumos {money.format(order.materials_cost)} · Adicionales {money.format(order.additional_cost)} · Costo unitario {money.format(order.unit_cost)}</p>
      <HistoryButton view="consumptions" id={order.id} revision={revision} label="Ver lotes consumidos" />
    </>}
  </article>;
}

const tabs = [
  ['purchases','Compras'], ['suppliers','Proveedores'], ['payables','Cuentas por pagar'], ['recipes','Recetas'], ['production','Producción'],
];
const saveMessages = {
  createSupplier:'Proveedor creado.', createPurchase:'Orden de compra creada.', receive:'Recepción y entrada de inventario registradas.',
  cancelPurchase:'Saldo pendiente cancelado.', createRecipe:'Versión de receta guardada.', plan:'Orden de producción planificada.',
  complete:'Producción completada y registrada en Kardex.', cancelProduction:'Orden de producción cancelada.',
  invoice:'Documento vinculado a las recepciones.', approveDifference:'Diferencia conciliada.', supplierPayment:'Pago a proveedor registrado.',
};

function SupplyList({ view, data, revision, onSave }) {
  const [page, setPage] = useState(0);
  const result = useSupply({ view, page },revision);
  if (!result) return <p role="status">Consultando registros…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  return <>
    {result.data.rows.length === 0 && <p>Esta página no tiene registros.</p>}
    {result.data.rows.map(order => {
      if (view === 'purchases') return <PurchaseCard key={order.id} order={order} revision={revision} onSave={onSave} />;
      if (view === 'payables') return <PayableCard key={order.id} invoice={order} revision={revision} onSave={onSave} />;
      if (view === 'recipes') return <RecipeCard key={order.id} recipe={order} warehouses={data.warehouses} onSave={onSave} />;
      return <ProductionCard key={order.id} order={order} revision={revision} onSave={onSave} />;
    })}
    {(page > 0 || result.data.more) && <Pagination data={result.data} page={page} setPage={setPage} />}
  </>;
}

export default function SupplyManager({ initialView } = {}) {
  const [view, setView] = useState(() => tabs.some(([id]) => id === initialView) ? initialView : 'purchases');
  const [revision, setRevision] = useState(0);
  const [alert, setAlert] = useState(null);
  const setup = useSupply({ view: 'setup' }, revision);

  async function save(body) {
    setAlert(null);
    try {
      await requestSupply({}, body);
      setAlert({ text: saveMessages[body.action] });
      setRevision(value => value + 1);
      return true;
    } catch (error) {
      setAlert({ text: error.message, failed: true });
      return false;
    }
  }

  const data = setup?.data;
  return <section className="warehouse-panel supply-panel" aria-labelledby="supply-title">
    <div className="warehouse-heading">
      <h2 id="supply-title">Compras y producción</h2>
      <button className="btn btn-secondary" type="button" onClick={() => setRevision(value => value + 1)}>Actualizar</button>
    </div>
    <div className="warehouse-actions" role="group" aria-label="Compras y producción">
      {tabs.map(([id,label]) => <button key={id} type="button" className={`btn ${view === id ? 'btn-primary' : 'btn-secondary'}`}
        aria-pressed={view === id} onClick={() => { setView(id); setAlert(null); }}>{label}</button>)}
    </div>
    {alert && <p role={alert.failed ? 'alert' : 'status'}>{alert.text}</p>}
    {!setup && <p role="status">Cargando artículos, proveedores y almacenes…</p>}
    {setup?.error && <p role="alert">{setup.error}</p>}
    {data && view === 'suppliers' && <>
      <details>
        <summary>Nuevo proveedor</summary>
        <SupplyForm action="createSupplier" onSave={save} label="Crear proveedor">
          <CodeField name="code" label="Código de proveedor" />
          <label>Nombre o razón social<input name="name" required maxLength={120} /></label>
          <label>RUC<input name="ruc" inputMode="numeric" pattern="[0-9]{11}" maxLength={11} /></label>
          <label>Contacto<input name="contact" maxLength={160} /></label>
        </SupplyForm>
      </details>
      {data.suppliers.length ? <ul className="supply-suppliers">
        {data.suppliers.map(row => <li key={row.id}><strong>{row.code} · {row.name}</strong>{row.ruc && <span>RUC {row.ruc}</span>}{row.contact && <span>{row.contact}</span>}</li>)}
      </ul> : <p>Registra tu primer proveedor para crear una orden de compra.</p>}
    </>}
    {data && view === 'purchases' && (data.suppliers.length && data.warehouses.length && data.items.length
      ? <details><summary>Nueva orden de compra</summary><OrderForm data={data} purchase onSave={save} /></details>
      : <p>Registra un proveedor, un almacén y un artículo para crear una orden.</p>)}
    {data && view === 'recipes' && (data.items.length > 1
      ? <details><summary>Nueva receta o versión</summary><OrderForm data={data} onSave={save} /></details>
      : <p>Registra el producto elaborado y sus insumos como artículos en Almacenes y Kardex.</p>)}
    {data && view !== 'suppliers' && <SupplyList key={view} view={view} data={data} revision={revision} onSave={save} />}
  </section>;
}
