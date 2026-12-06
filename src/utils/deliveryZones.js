// Delivery by zone: one list in the panel (Ajustes → Delivery) used by the shop's checkout,
// the server's price check and the WhatsApp bot. With no zones, the single delivery fee applies.
const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ');
const key = value => clean(value).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function normalizeZones(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.map(zone => ({
    name: clean(zone?.name).slice(0, 60),
    fee: Math.round(Math.max(0, Number(zone?.fee) || 0) * 100) / 100,
    aliases: (Array.isArray(zone?.aliases) ? zone.aliases : String(zone?.aliases || '').split(','))
      .map(a => clean(a).slice(0, 40)).filter(Boolean).slice(0, 12),
  })).filter(zone => zone.name && !seen.has(key(zone.name)) && seen.add(key(zone.name))).slice(0, 40);
}

export const findZone = (zones, name) => normalizeZones(zones).find(zone => key(zone.name) === key(name)) || null;

// Fee for this order: the zone's fee when zones exist, otherwise the general fee.
// Returns NaN when the shop uses zones and the customer has not picked a valid one.
export function zoneDeliveryFee(shopConfig, zoneName, baseFee) {
  const zones = normalizeZones(shopConfig?.deliveryZones);
  if (!zones.length) return Number(baseFee) || 0;
  const zone = findZone(zones, zoneName);
  return zone ? zone.fee : NaN;
}
