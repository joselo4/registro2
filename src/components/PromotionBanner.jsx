import { useEffect, useState } from 'react';
import { isPromotionVisible, normalizePromotion } from '../utils/promotion';
import { checkCoupon } from '../utils/apiClient';
import { preferWebp } from '../utils/imageUrl';
import './promotion.css';

export default function PromotionBanner({ promotion, tableNumber, onAction, onCoupon, onClaimed, preview = false, eager = false }) {
  const [now, setNow] = useState(Date.now);
  const [failedImage, setFailedImage] = useState('');
  const p = normalizePromotion(promotion);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const claim = async () => {
    if (checking || !onCoupon) return;
    setChecking(true);
    setError('');
    const result = await checkCoupon(p.coupon.trim().toUpperCase());
    setChecking(false);
    if (!result.coupon) { setError(result.error); return; }
    onCoupon(result.coupon);
    onClaimed?.();
  };
  useEffect(() => {
    if (preview || (!p.startsAt && !p.endsAt)) return;
    // Start and end times have minute precision; checking twice a minute is enough.
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [preview, p.startsAt, p.endsAt]);
  if (!preview && !isPromotionVisible(p, { tableNumber, now })) return null;
  const hasImage = p.layout !== 'text-only' && p.image && failedImage !== p.image;
  return (
    <section className={`promotion-banner ${p.layout} ${hasImage ? 'has-image' : 'no-image'}`} aria-label="Promoción destacada" style={{
      '--promo-bg': p.background, '--promo-text': p.textColor,
      '--promo-button': p.buttonColor, '--promo-button-text': p.buttonTextColor,
      '--promo-title-size': `${p.titleSize}px`, '--promo-height': `${p.height}px`, '--promo-radius': `${p.radius}px`,
    }}>
      <div className="promotion-copy">
        {p.eyebrow && <span className="promotion-eyebrow">{p.eyebrow}</span>}
        {p.offerLabel && <span className="promotion-offer-label">{p.offerLabel}</span>}
        <h2>{p.title}</h2>
        {p.description && <p>{p.description}</p>}
        {(p.originalPrice || p.salePrice) && <div className="promotion-prices">
          {p.originalPrice && <span>Antes <s>{p.originalPrice}</s></span>}
          {p.salePrice && <strong>{p.salePrice}</strong>}
        </div>}
        <div className="promotion-actions">
          {p.buttonText && (p.action === 'link' && p.link
            ? <a className="promotion-button" href={preview ? undefined : p.link} aria-disabled={preview || undefined}>{p.buttonText} <span aria-hidden="true">↗</span></a>
            : <button type="button" className="promotion-button" disabled={preview} onClick={() => onAction?.(p.action)}>{p.buttonText} <span aria-hidden="true">→</span></button>)}
          {p.coupon && <button type="button" className="promotion-coupon" disabled={preview || checking || !onCoupon}
            aria-busy={checking} onClick={claim}>
            {checking ? 'Comprobando…' : 'Usar cupón'} <strong>{p.coupon}</strong>
          </button>}
        </div>
        {error && <p role="alert">{error}</p>}
        {p.terms && <small className="promotion-terms">{p.terms}</small>}
      </div>
      {hasImage && <div className="promotion-image"><img src={preferWebp(p.image)} alt={p.imageAlt} loading={eager ? 'eager' : 'lazy'} decoding="async" style={{ objectFit: p.imageFit }} onError={() => setFailedImage(p.image)} /></div>}
    </section>
  );
}
