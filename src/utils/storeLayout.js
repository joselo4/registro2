export const storeSections = [
  { id:'featured', label:'Productos destacados' },
  { id:'benefits', label:'Ventajas de la tienda' },
  { id:'delivery', label:'Información de delivery' },
  { id:'catalog', label:'Carta y búsqueda' },
  { id:'builder', label:'Personalización y guía de sabores' },
  { id:'testimonials', label:'Opiniones de clientes' },
];
const known = storeSections.map(section=>section.id);
const fields = { title:72,description:180,catalogTitle:70,catalogDescription:160 };
const shortening = (value,max) => typeof value==='string' ? value.replace(/\p{Cc}/gu,' ').trim().slice(0,max) : '';

export function normalizeStoreLayout(value) {
  const source=value && typeof value==='object' ? value : {};
  const sections=[...new Set((Array.isArray(source.sections) ? source.sections : []).filter(id=>known.includes(id)))];
  for(const id of known) if(!sections.includes(id)) sections.push(id);
  const hidden=[...new Set((Array.isArray(source.hidden) ? source.hidden : []).filter(id=>known.includes(id) && id!=='catalog'))];
  return { sections,hidden,reservations:source.reservations===true,
    ...Object.fromEntries(Object.entries(fields).map(([key,max])=>[key,shortening(source[key],max)])) };
}
