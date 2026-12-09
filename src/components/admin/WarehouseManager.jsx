import { useEffect, useRef, useState } from 'react';
import { requestInventory } from '../../utils/inventoryClient.js';
import { peruDay } from '../../utils/operations.js';
import './warehouse.css';

const movementNames = { entrada: 'Entrada', salida: 'Salida', traslado: 'Traslado', merma: 'Merma' };
const emptySetup = { warehouses: [], items: [] };
const limaTime = new Intl.DateTimeFormat('es-PE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Lima' });

function SetupForm({ type, onSave }) {
  const item = type === 'item';
  const [busy, setBusy] = useState(false);
  return (
    <form className="warehouse-form" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form));
      setBusy(true);
      try {
        if (await onSave({ action: type, ...values })) form.reset();
      } finally { setBusy(false); }
    }}>
      <h3>{item ? 'Nuevo artículo' : 'Nuevo almacén'}</h3>
      <label>{item ? 'SKU' : 'Código de almacén'}
        <input name="code" required maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,31}" autoCapitalize="characters" />
      </label>
      <label>{item ? 'Nombre del artículo' : 'Nombre del almacén'}<input name="name" required maxLength={120} /></label>
      {item && <label>Unidad
        <select name="unit">
          <option value="und">Unidades</option><option value="kg">Kilogramos</option><option value="l">Litros</option>
        </select>
      </label>}
      <button type="submit" className="btn btn-secondary" disabled={busy}>{item ? 'Crear artículo' : 'Crear almacén'}</button>
    </form>
  );
}

function MovementForm({ warehouses, items, onSave }) {
  const [kind, setKind] = useState('entrada');
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  const options = warehouses.map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}</option>);
  return (
    <form className="warehouse-form" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form));
      const fingerprint = JSON.stringify(values);
      if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, id: crypto.randomUUID() };
      setBusy(true);
      try {
        if (await onSave({ action: 'movement', id: pending.current.id, ...values })) {
          pending.current = null;
          form.reset();
          setKind('entrada');
        }
      } finally { setBusy(false); }
    }}>
      <h3>Registrar movimiento</h3>
      <label>Tipo de movimiento
        <select name="kind" value={kind} onChange={event => setKind(event.target.value)}>
          {Object.entries(movementNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>Artículo
        <select name="item" required defaultValue="">
          <option value="" disabled>Selecciona un artículo</option>
          {items.map(item => <option key={item.id} value={item.id}>{item.sku} · {item.name} ({item.unit})</option>)}
        </select>
      </label>
      {kind !== 'entrada' && <label>Almacén de origen<select name="source" required defaultValue=""><option value="" disabled>Selecciona el origen</option>{options}</select></label>}
      {['entrada', 'traslado'].includes(kind) && <label>Almacén de destino<select name="destination" required defaultValue=""><option value="" disabled>Selecciona el destino</option>{options}</select></label>}
      <label>Código de lote<input name="lot" required maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,31}" autoCapitalize="characters" /></label>
      {kind === 'entrada' && <label>Vencimiento (si aplica)<input name="expiry" type="date" min="1000-01-01" max="9999-12-31" /></label>}
      <label>Cantidad<input name="quantity" type="number" required min="0.001" max="1000000000" step="0.001" inputMode="decimal" /></label>
      <label>Motivo o referencia<input name="reason" required maxLength={240} /></label>
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Registrar movimiento'}</button>
    </form>
  );
}

function pageTable(view, rows, warehouses, today) {
  const warehouseCode = (id) => warehouses.find(row => row.id === id)?.code || '';
  if (view === 'ledger') return {
    headings: ['Fecha (Lima)', 'Movimiento', 'SKU', 'Lote', 'Origen', 'Destino', 'Cantidad', 'Unidad', 'Motivo', 'Operador (ID)'],
    rows: rows.map(row => [
      limaTime.format(new Date(row.created_at)), movementNames[row.kind], row.lot.item.sku, row.lot.code,
      warehouseCode(row.source_id), warehouseCode(row.destination_id), Number(row.quantity), row.lot.item.unit,
      row.reason, row.created_by,
    ]),
  };
  return {
    headings: ['SKU', 'Artículo', 'Lote', 'Vencimiento', 'Existencia', 'Unidad', 'Estado'],
    rows: rows.map(row => [
      row.sku, row.name, row.code, row.expires_on || '', Number(row.quantity), row.unit,
      !row.expires_on ? 'Sin fecha' : row.expires_on < today ? 'Vencido' : row.expires_on === today ? 'Vence hoy' : 'Vigente',
    ]),
  };
}

export default function WarehouseManager({ initialView } = {}) {
  const [setup, setSetup] = useState(emptySetup);
  const [loadState, setLoadState] = useState('Cargando almacenes y artículos…');
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState({ warehouse: '', view: initialView === 'ledger' ? 'ledger' : 'balances', page: 0 });
  const [result, setResult] = useState(null);
  const [issue, setIssue] = useState('');
  const [message, setMessage] = useState('');
  const [exporting, setExporting] = useState(false);
  const { warehouses, items } = setup;
  const { warehouse, view, page } = selection;

  useEffect(() => {
    let active = true;
    requestInventory().then(data => {
      if (!active) return;
      setSetup(data);
      setLoadState('');
      setSelection(current => current.warehouse || !data.warehouses.length ? current : { ...current, warehouse: data.warehouses[0].id });
    }).catch(error => { if (active) setLoadState(error.message); });
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    if (!warehouse) return;
    let active = true;
    requestInventory({ warehouse, view, page }).then(data => {
      if (active) setResult({ data, warehouse, view, page, revision });
    }).catch(error => {
      if (active) setResult({ error: error.message, warehouse, view, page, revision });
    });
    return () => { active = false; };
  }, [revision, warehouse, view, page]);

  async function save(body) {
    setIssue('');
    setMessage('');
    try {
      await requestInventory({}, body);
      setMessage({ item: 'Artículo creado.', warehouse: 'Almacén creado.', movement: 'Movimiento guardado en el Kardex.' }[body.action]);
      if (body.action === 'movement') setSelection(current => ({ ...current, page: 0 }));
      setRevision(value => value + 1);
      return true;
    } catch (error) {
      setIssue(error.message);
      return false;
    }
  }

  const current = result?.warehouse === warehouse && result.view === view && result.page === page && result.revision === revision
    ? result : null;
  const today = peruDay(Date.now());
  const table = current?.data ? pageTable(view, current.data.rows, warehouses, today) : null;
  const warehouseCode = warehouses.find(row => row.id === warehouse)?.code;
  const reportTitle = view === 'ledger' ? 'Kardex' : 'Existencias por lote';

  async function download(format) {
    setExporting(true);
    setIssue('');
    try {
      const { saveInventoryExport } = await import('../../utils/inventoryExport.js');
      await saveInventoryExport({
        format, ...table,
        title: `${reportTitle} · ${warehouseCode} · página ${page + 1}`,
        filename: `FRIOZO-${view === 'ledger' ? 'kardex' : 'existencias'}-${warehouseCode}-${today}-${page + 1}`,
      });
    } catch (error) {
      setIssue(error.message || 'No se pudo crear el archivo.');
    } finally { setExporting(false); }
  }

  return (
    <section className="warehouse-panel" aria-labelledby="warehouse-title">
      <div className="warehouse-heading">
        <h2 id="warehouse-title">Almacenes y Kardex</h2>
        <button className="btn btn-secondary" type="button" onClick={() => setRevision(value => value + 1)}>Actualizar</button>
      </div>
      <p>Registra existencias por lote, traslados y mermas. La carta y los pedidos siguen gestionándose en sus módulos.</p>
      {loadState && <p role="status">{loadState}</p>}
      {issue && <p role="alert">{issue}</p>}
      {message && <p role="status">{message}</p>}
      {!loadState && <>
        <details>
          <summary>Alta de almacenes y artículos</summary>
          <div className="warehouse-setup"><SetupForm type="warehouse" onSave={save} /><SetupForm type="item" onSave={save} /></div>
        </details>
        {warehouses.length > 0 && items.length > 0
          ? <details><summary>Registrar entrada, salida, traslado o merma</summary><MovementForm warehouses={warehouses} items={items} onSave={save} /></details>
          : <p>Crea un almacén y un artículo para registrar el primer movimiento.</p>}
      </>}
      {warehouses.length > 0 && <>
        <div className="warehouse-controls">
          <label>Consultar almacén
            <select value={warehouse} onChange={event => setSelection({ warehouse: event.target.value, view, page: 0 })}>
              {warehouses.map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}
            </select>
          </label>
          <label>Vista
            <select value={view} onChange={event => setSelection({ warehouse, view: event.target.value, page: 0 })}>
              <option value="balances">Existencias y vencimientos</option><option value="ledger">Kardex</option>
            </select>
          </label>
        </div>
        {!current && <p role="status">Consultando inventario…</p>}
        {current?.error && <p role="alert">{current.error}</p>}
        {table && <>
          {table.rows.length === 0 ? <p role="status">Esta consulta todavía no tiene registros.</p> :
          <div className="warehouse-table" tabIndex={0} role="region" aria-label={reportTitle}>
            <table>
              <caption>{reportTitle} · {warehouseCode}</caption>
              <thead><tr>{table.headings.map(heading => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
              <tbody>{table.rows.map((values, i) => <tr key={current.data.rows[i].id ?? current.data.rows[i].lot_id}>
                {values.map((value, j) => <td key={table.headings[j]}>{value ?? ''}</td>)}
              </tr>)}</tbody>
            </table>
          </div>}
          {(table.rows.length > 0 || page > 0) && <div className="warehouse-controls">
            <div className="warehouse-actions" role="group" aria-label="Paginación">
              <button type="button" className="btn btn-secondary" disabled={page === 0} onClick={() => setSelection({ warehouse, view, page: page - 1 })}>Anterior</button>
              <span>Página {page + 1}</span>
              <button type="button" className="btn btn-secondary" disabled={!current.data.more} onClick={() => setSelection({ warehouse, view, page: page + 1 })}>Siguiente</button>
            </div>
            {table.rows.length > 0 && <div className="warehouse-actions" role="group" aria-label="Exportar página actual">
              {['CSV', 'Excel', 'PDF'].map(format => <button type="button" key={format} className="btn btn-secondary" disabled={exporting} onClick={() => download(format)}>{format}</button>)}
            </div>}
          </div>}
        </>}
      </>}
    </section>
  );
}
