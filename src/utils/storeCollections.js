import { preferWebp } from './imageUrl.js';
import { safePromotionUrl } from './promotion.js';

const collections = {
  classic: { label: 'Helados artesanales', text: 'Elige tus sabores', path: '/helados/', image: '/hero-friozo-256.webp' },
  popsicles: { label: 'Paletas', text: 'Opciones de fruta y crema', path: '/paletas/', image: '/paletas/paleta-mango-maracuya.webp' },
  liter: { label: 'Potes de 1 litro', text: 'Combina tus sabores', path: '/#litro', image: '/customizer/cup-eco.webp' },
  packs: { label: 'Packs y combos', text: 'Para compartir', path: '/promociones/', image: '/customizer/waffle-bowl.webp' },
};

// Usar la misma foto en la página estática y después de iniciar React.
export function storeCollections(order, products) {
  const categories = Array.isArray(order) ? order : Object.keys(collections);
  return [...new Set(categories)]
    .filter(id => Object.hasOwn(collections, id) && products[id]?.length)
    .map(id => {
      const fallback = collections[id].image;
      const image = products[id].map(item => safePromotionUrl(item?.image, { image: true }))
        .find(url => url && !url.startsWith('data:'));
      return { id, ...collections[id], fallback, image: preferWebp(image) || fallback };
    });
}
