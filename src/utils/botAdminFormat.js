// Pure helpers of the «Bot WhatsApp» module (no network; tested with node).
const SOL = new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const soles = value => `S/ ${SOL.format(Number(value) || 0)}`;

// "opcion:a|b|c" → ['a','b','c']
export const fieldOptions = type => (String(type).startsWith('opcion:') ? String(type).slice(7).split('|') : []);

// Only what changed goes back to the bot (and never a secret placeholder).
export function settingsChanges(groups, draft) {
  const changes = {};
  for (const group of Object.values(groups || {})) {
    for (const field of group.campos || []) {
      if (field.secreto || !(field.nombre in draft)) continue;
      let value = draft[field.nombre];
      if (field.tipo === 'numero') value = value === '' ? 0 : Number(value);
      if (value !== field.valor) changes[field.nombre] = value;
    }
  }
  return changes;
}

export const splitPhrases = text => String(text || '').split(/[\n,]/).map(s => s.trim()).filter(Boolean).slice(0, 40);
