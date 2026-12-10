import { HERO_IMAGE, HERO_IMAGE_LIMITS, heroImageSizes, resolveHeroImage } from '../../utils/storefrontHero';
import './HeroImageSizeSettings.css';

const devices = { desktop: 'Computadora', mobile: 'Celular' };

export default function HeroImageSizeSettings({ source, value, onChange, onSave }) {
  const image = resolveHeroImage(source);
  const custom = image !== HERO_IMAGE;
  const sizes = heroImageSizes(value, custom);

  return <fieldset className="hero-size-settings">
    <legend>Tamaño de la imagen</legend>
    <p>El ancho se adapta al espacio disponible. La imagen conserva su proporción.</p>
    <div className="hero-size-devices">
      {Object.entries(devices).map(([device, label]) => {
        const { min, max } = HERO_IMAGE_LIMITS[device];
        const update = width => onChange({ ...sizes, [device]: width });
        return <div className="hero-size-device" key={device}>
          <label htmlFor={`hero-image-width-${device}`}>Ancho en {label.toLowerCase()} (px)</label>
          <div className="hero-size-controls">
            <input id={`hero-image-width-${device}`} className="form-control" type="number" min={min} max={max} step="1"
              value={value?.[device] ?? sizes[device]} onChange={event => update(event.target.value)}
              onBlur={() => onChange(sizes)} />
            <input type="range" min={min} max={max} step="1" value={sizes[device]}
              aria-label={`Deslizador de ancho en ${label.toLowerCase()}`} onChange={event => update(Number(event.target.value))} />
          </div>
          <div className={`hero-size-preview is-${device}`} style={{ '--hero-preview-width': `${sizes[device] / 2}px` }}>
            <img src={image} alt={`Vista previa en ${label.toLowerCase()}`} width="180" height="180" loading="lazy" />
          </div>
        </div>;
      })}
    </div>
    <div className="admin-image-controls">
      <button type="button" className="btn btn-primary" onClick={onSave}>Guardar ajustes</button>
      <button type="button" className="btn btn-secondary" onClick={() => onChange(heroImageSizes(undefined, custom))}>Restaurar tamaño</button>
    </div>
  </fieldset>;
}
