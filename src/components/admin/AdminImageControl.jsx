import { useId, useState } from 'react';
import { safePromotionUrl } from '../../utils/promotion';
import './AdminImageControl.css';

function ImageThumbnail({ src, alt }) {
  const [failed, setFailed] = useState(false);
  return failed ? <span className="admin-image-missing">Imagen no disponible</span> : (
    <img src={src} alt={alt} width="48" height="48" loading="lazy" decoding="async" onError={() => setFailed(true)} />
  );
}

export function AdminImagePreview({ src, name = 'la tienda', compact = false, fallback = null }) {
  const image = safePromotionUrl(src, { image: true, maxImageDataLength: 8_000_000 });
  if (!image) return fallback;
  const label = `Abrir imagen de ${name}`;
  const canOpen = !image.startsWith('data:');
  const thumbnail = <ImageThumbnail key={image} src={image} alt={canOpen ? '' : name} />;
  return canOpen ? (
    <a className={`admin-image-preview${compact ? ' is-compact' : ''}`} href={image} target="_blank" rel="noopener noreferrer" aria-label={`${label} en una pestaña nueva`} title={label}>
      {thumbnail}{!compact && <span>Abrir imagen</span>}
    </a>
  ) : <span className="admin-image-preview">{thumbnail}</span>;
}

export function AdminImageUpload({ id, label = 'Subir imagen', accept = 'image/*', onPick, busy }) {
  const generatedId = useId();
  const inputId = id || generatedId;
  return <span className="admin-image-upload">
    <input id={inputId} type="file" aria-label={label} accept={accept} disabled={busy} onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) onPick(file);
    }} />
    <label htmlFor={inputId} className="btn btn-secondary">{busy ? 'Subiendo imagen…' : label}</label>
  </span>;
}

export function AdminImageControl({ id, name, image, fallback, busy, onPick, onRemove }) {
  return <div className="admin-image-controls">
    <AdminImagePreview src={image} name={name} fallback={fallback} />
    <AdminImageUpload id={id} label="Subir foto" busy={busy} onPick={onPick} />
    {image && onRemove && <button type="button" className="btn btn-secondary" onClick={onRemove}>Quitar imagen</button>}
  </div>;
}
