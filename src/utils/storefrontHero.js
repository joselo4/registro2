import { safePromotionUrl } from './promotion.js';

export const HERO_IMAGE = '/hero-friozo-v2.webp';
export const HERO_SRCSET = '/hero-friozo-256.webp 256w, /hero-friozo-512.webp 512w, /hero-friozo-v2.webp 768w';
export const HOME_HERO_TITLE = 'Tu antojo, a tu manera.';
export const HOME_HERO_DESCRIPTION = 'Elige tu sabor, arma un helado con tus toppings o pide un pack para compartir.';

export const HERO_IMAGE_LIMITS = {
  desktop: { min: 180, max: 600 },
  mobile: { min: 90, max: 320 },
};

export function resolveHeroImage(value) {
  return safePromotionUrl(value, { image: true, maxImageDataLength: 8_000_000 }) || HERO_IMAGE;
}

export function heroImageSizes(value, custom = false) {
  const defaults = custom ? { desktop: 510, mobile: 190 } : { desktop: 390, mobile: 150 };
  return Object.fromEntries(Object.entries(HERO_IMAGE_LIMITS).map(([device, { min, max }]) => {
    const raw = value?.[device];
    const size = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
    return [device, Number.isFinite(size) ? Math.min(max, Math.max(min, Math.round(size))) : defaults[device]];
  }));
}

export function heroImagePresentation(value, source) {
  const size = heroImageSizes(value, source !== HERO_IMAGE);
  const wideMobile = size.mobile > 150;
  return {
    classes: `${size.desktop > 390 ? ' cover-image-wide' : ''}${wideMobile ? ' cover-image-wide-mobile' : ''}`,
    widths: { '--cover-image-desktop': `${size.desktop}px`, '--cover-image-mobile': `${size.mobile}px` },
    sizes: `(max-width: 700px) ${size.mobile}px, ${size.desktop}px`,
  };
}

export const HERO_SIZES = heroImagePresentation(undefined, HERO_IMAGE).sizes;
