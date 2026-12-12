import { useState } from 'react';
import DessertPreview from './DessertPreview';
import Icon from './Icon';
import PackPhoto, { LiterPhoto } from './PackPhoto';
import { preferWebp } from '../utils/imageUrl';

// Use one framing and fallback across the shelf, product details and checkout.
export default function ProductPhoto({ kind, item = {}, eager = false }) {
  const [failed, setFailed] = useState('');
  const src = preferWebp(item?.image);
  const alt = kind === 'liter' ? 'Pote de helado de 1 litro' : item?.name || 'Producto';
  if (src && src !== failed) {
    return <img src={src} alt={alt} width="240" height="240" loading={eager ? 'eager' : 'lazy'}
      decoding="async" onError={() => setFailed(src)} />;
  }
  if (kind === 'classic') return <DessertPreview compact base={{ id: 'cono', name: 'Cono' }} scoops={[item]} />;
  if (kind === 'liter') return <LiterPhoto />;
  if (kind === 'pack') return <PackPhoto pack={item} />;
  return <Icon name={kind === 'popsicle' ? 'popsicle' : 'sparkle'} size={48} />;
}
