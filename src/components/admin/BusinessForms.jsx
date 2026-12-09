import { useRef, useState } from 'react';

export function Choice({ name, label, rows, display = row => `${row.code} · ${row.name}`, optional = false }) {
  return <label>{label}<select name={name} defaultValue="" required={!optional}>
    <option value="" disabled={!optional}>{optional ? 'Ninguno' : 'Seleccionar'}</option>
    {rows.map(row => <option key={row.id} value={row.id}>{display(row)}</option>)}
  </select></label>;
}

export function CodeField({ name = 'lot', label = 'Código de lote' }) {
  return <label>{label}<input name={name} required maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,31}" autoCapitalize="characters" /></label>;
}

export function OperationForm({ action, onSave, id, extra, parse = values => values, reset, label, children, disabled = false }) {
  const pending = useRef(null);
  const [busy, setBusy] = useState(false);
  return <form className="warehouse-form" onSubmit={async event => {
    event.preventDefault();
    if (busy || disabled) return;
    const form = event.currentTarget;
    const values = { ...parse(Object.fromEntries(new FormData(form))), ...extra };
    const fingerprint = JSON.stringify(values);
    if (!id && pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, id: crypto.randomUUID() };
    setBusy(true);
    try {
      if (await onSave({ ...values, action, id: id || pending.current.id })) {
        pending.current = null;
        form.reset();
        reset?.();
      }
    } finally { setBusy(false); }
  }}>
    {children}
    <button type="submit" className="btn btn-primary" disabled={busy || disabled}>{busy ? 'Guardando…' : label}</button>
  </form>;
}

export function Pagination({ data, page, setPage }) {
  return <div className="warehouse-actions" role="group" aria-label="Paginación">
    <button type="button" className="btn btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button>
    <span>Página {page + 1}</span>
    <button type="button" className="btn btn-secondary" disabled={!data.more} onClick={() => setPage(page + 1)}>Siguiente</button>
  </div>;
}
