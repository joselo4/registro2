import { isRecognizedSale, normalizeOrderStatus, orderRecognizedAt } from './orderLifecycle.js';

export const OPEN_STATUSES = ['Por Corroborar', 'Preparando', 'En camino'];
export const NEXT_STATUS = { 'Por Corroborar': 'Preparando', Preparando: 'En camino', 'En camino': 'Entregado' };
export function peruDay(date) {
  const value = new Date(date);
  if (!Number.isFinite(value.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
}
export function operationsSummary(orders, now) {
  const today = peruDay(now);
  const previous = peruDay(now - 86400000);
  const delivered = orders.filter(o => isRecognizedSale(o) && peruDay(orderRecognizedAt(o)) === today);
  const sum = rows => rows.reduce((n,o) => n + Math.max(0, Number(o.grandTotal)||0), 0);
  const revenue = sum(delivered);
  const yesterday = sum(orders.filter(o => isRecognizedSale(o) && peruDay(orderRecognizedAt(o)) === previous));
  const queue = orders.filter(o => OPEN_STATUSES.includes(normalizeOrderStatus(o?.status))).sort((a,b) => (Date.parse(a.date)||0)-(Date.parse(b.date)||0));
  const overdue = queue.filter(o => Number.isFinite(Date.parse(o.date)) && now-Date.parse(o.date) > 20*60000);
  const production = new Map();
  queue.filter(o => normalizeOrderStatus(o.status) === 'Preparando').forEach(o => (o.items || []).forEach(item => {
    if (item.type !== 'custom') return;
    (item.scoops || []).forEach(s => {
      const name = typeof s === 'string' ? s : s.name;
      if (name) production.set(name, (production.get(name)||0) + Math.max(0, Number(item.quantity)||1));
    });
  }));
  return {delivered, revenue, yesterday, change: yesterday > 0 ? (revenue-yesterday)/yesterday*100 : null, queue, overdue, average: delivered.length ? revenue/delivered.length : 0, production:[...production].sort((a,b)=>b[1]-a[1])};
}

export function weeklyOrderSales(orders, now) {
  const week = Array.from({ length: 7 }, (_, index) => ({ date: peruDay(now - (6 - index) * 86400000), cents: 0, orders: 0 }));
  const byDate = new Map(week.map(day => [day.date, day]));
  const products = new Map();
  for (const order of orders) {
    if (!isRecognizedSale(order)) continue;
    const day = byDate.get(peruDay(orderRecognizedAt(order)));
    const total = Number(order.grandTotal);
    if (!day || !Number.isFinite(total) || total < 0) continue;
    day.cents += Math.round(total * 100);
    day.orders++;
    for (const item of Array.isArray(order.items) ? order.items : []) {
      const name = String(item?.productName || item?.name || '').trim();
      const quantity = Number(item?.quantity);
      if (name && Number.isFinite(quantity) && quantity > 0) products.set(name, (products.get(name) || 0) + quantity);
    }
  }
  const today = week.at(-1);
  return { week, today, topProducts: [...products].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5) };
}
export function catalogHealth(groups) {
  const rows = groups.flatMap(group => group.items.map(item => ({...item, group:group.key, category:group.name})));
  const measured = rows.filter(p => p.stock !== '' && p.stock != null && Number.isFinite(Number(p.stock)));
  const lowStock = measured.filter(p => Number(p.stock) <= (Number(p.lowStockThreshold)||5));
  const missingCost = rows.filter(p => p.active !== false && (p.cost == null || p.cost === '' || !Number.isFinite(Number(p.cost))));
  const lowMargin = rows.filter(p => p.active !== false && Number(p.price)>0 && p.cost !== '' && p.cost != null && Number.isFinite(Number(p.cost))).map(p => ({...p, margin:(Number(p.price)-Number(p.cost))/Number(p.price)*100})).filter(p => p.margin<50).sort((a,b)=>a.margin-b.margin);
  return {rows, measured, lowStock, missingCost, lowMargin};
}
export function csvCell(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return `"${value}"`;
  let text = String(value ?? '');
  if (/^[\s\u200B-\u200F\u202A-\u202E\u2060-\u206F]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g,'""')}"`;
}

export function csvDocument(rows, separator = ',') {
  return '\uFEFF' + rows.map(row => row.map(csvCell).join(separator)).join('\r\n');
}

export function ordersCSV(orders) {
  const rows = [['Pedido','Fecha de creación (Lima)','Estado','Cliente','Método de pago','Total (PEN)'], ...orders.map(o => [o.id, Number.isFinite(Date.parse(o.date)) ? new Date(o.date).toLocaleString('es-PE',{timeZone:'America/Lima'}) : '', o.status, o.customer?.name || '', o.customer?.paymentMethod || '', Number(o.grandTotal)||0])];
  return csvDocument(rows, ';');
}
