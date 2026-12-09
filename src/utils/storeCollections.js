const collections = {
  classic: { label: 'Helados artesanales', text: 'Elige tus sabores', path: '/helados/', image: '/hero-friozo-256.webp' },
  popsicles: { label: 'Paletas', text: 'Opciones de fruta y crema', path: '/paletas/', image: '/paletas/paleta-mango-maracuya.webp' },
  liter: { label: 'Potes de 1 litro', text: 'Combina tus sabores', path: '/#litro', image: '/customizer/cup-eco.webp' },
  packs: { label: 'Packs y combos', text: 'Para compartir', path: '/promociones/', image: '/customizer/waffle-bowl.webp' },
};

export function storeCollections(order, availability) {
  const categories = Array.isArray(order) ? order : Object.keys(collections);
  return [...new Set(categories)]
    .filter(id => Object.hasOwn(collections, id) && availability[id])
    .map(id => ({ id, ...collections[id] }));
}
