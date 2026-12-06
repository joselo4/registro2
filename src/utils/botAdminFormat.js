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

// Quick replies review: what the customer writes is compared without accents, signs or case.
export const normalizePhrase = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim();

// Problems visible without asking the bot: the same phrase in two replies, a phrase that is
// part of another reply's phrase (the shorter one can win), and phrases too short to be safe.
export function phraseConflicts(replies) {
  const active = (replies || []).filter(r => r && r.activa !== false);
  const issues = [];
  const seen = new Map();
  for (const reply of active) {
    for (const phrase of reply.frases || []) {
      const p = normalizePhrase(phrase);
      if (!p) continue;
      if (p.length < 4) issues.push({ reply: reply.nombre, phrase, kind: 'corta', text: `«${phrase}» es muy corta: puede saltar en mensajes que no tienen nada que ver.` });
      const owner = seen.get(p);
      if (owner && owner !== reply.nombre) issues.push({ reply: reply.nombre, phrase, kind: 'repetida', other: owner, text: `«${phrase}» también está en «${owner}»: solo una de las dos puede responder.` });
      else seen.set(p, reply.nombre);
    }
  }
  for (const reply of active) {
    for (const phrase of reply.frases || []) {
      const p = normalizePhrase(phrase);
      for (const other of active) {
        if (other === reply) continue;
        const hit = (other.frases || []).find(q => { const n = normalizePhrase(q); return n && n !== p && n.length >= 4 && ` ${p} `.includes(` ${n} `); });
        if (hit) issues.push({ reply: reply.nombre, phrase, kind: 'contenida', other: other.nombre, text: `«${phrase}» contiene «${hit}», que es de «${other.nombre}»: puede responder esa en su lugar.` });
      }
    }
  }
  return issues;
}

// What the bot's own test said for one phrase of a reply.
export function probeVerdict(reply, phrase, result) {
  if (result?.encontrada && result.nombre === reply.nombre) return null;
  if (result?.encontrada) return { reply: reply.nombre, phrase, kind: 'otra', other: result.nombre, text: `Si escriben «${phrase}», el bot responde «${result.nombre}» en vez de «${reply.nombre}».` };
  return { reply: reply.nombre, phrase, kind: 'ninguna', text: `Si escriben «${phrase}», no sale esta respuesta: contesta la IA.` };
}
