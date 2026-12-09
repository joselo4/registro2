export const normalizeSearchValue = value => String(value ?? '')
  .normalize('NFD')
  .replace(/\p{M}/gu, '')
  .toLocaleLowerCase('es-PE')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim();

const spanish = new Intl.Collator('es-PE', { sensitivity: 'base', numeric: true });

export function matchesCatalogSearch(item, query) {
  const tokens = normalizeSearchValue(query).split(' ').filter(Boolean);
  if (tokens.length === 0) return true;
  const parts = Array.isArray(item.items) ? item.items.map(part => typeof part === 'string' ? part : part?.name) : [item.items];
  const text = normalizeSearchValue([item.name, item.description, ...parts].join(' '));
  return tokens.every(token => text.includes(token));
}

export function selectCatalogItems(items, { query, budget, sort, price = item => Number(item.price) }) {
  const limit = budget ? Math.round(Number(budget) * 100) : Infinity;
  const matches = items.filter(item => matchesCatalogSearch(item, query) && Math.round(price(item) * 100) <= limit);
  if (sort === 'name') return matches.sort((a, b) => spanish.compare(a.name, b.name));
  if (sort === 'price-asc') return matches.sort((a, b) => price(a) - price(b));
  if (sort === 'price-desc') return matches.sort((a, b) => price(b) - price(a));
  return matches;
}
