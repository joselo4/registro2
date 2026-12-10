import { useEffect, useMemo, useState } from 'react';
import Icon from '../Icon';
import { weeklyOrderSales } from '../../utils/operations';
import { requestPos } from '../../utils/inventoryClient';
import './ManagementHome.css';

const areas = [
  { id: 'orders', title: 'Pedidos y reparto', icon: 'scooter', entries: [
    ['orders', 'Validar pedidos'], ['kds', 'Preparación'],
    ['driver_panel', 'Entregas'], ['routes', 'Rutas de reparto'], ['table_orders', 'Mesas'],
  ] },
  { id: 'warehouse', title: 'Inventario y producción', icon: 'box', entries: [
    ['warehouse', 'Existencias por almacén', 'balances'], ['warehouse', 'Kardex, lotes y mermas', 'ledger'],
    ['supply', 'Órdenes de compra', 'purchases'], ['supply', 'Proveedores', 'suppliers'],
    ['supply', 'Recetas e insumos', 'recipes'], ['supply', 'Órdenes de producción', 'production'],
  ] },
  { id: 'sales', title: 'Ventas y finanzas', icon: 'wallet', entries: [
    ['stock_pos', 'Punto de venta y turnos', 'shifts'], ['stock_pos', 'Tarifas mayoristas y minoristas', 'prices'],
    ['stock_pos', 'Ventas por canal y margen', 'sales'], ['credit', 'Créditos y cobranzas'],
    ['supply', 'Cuentas por pagar', 'payables'], ['finance', 'Caja y gastos'],
  ] },
  { id: 'shop', title: 'Tienda y clientes', icon: 'icecream', entries: [
    ['inventory', 'Carta y productos'], ['store_layout', 'Editor de tienda'], ['crm', 'Clientes y cupones'],
    ['growth', 'Fidelización y referidos'], ['whatsapp', 'Chats de WhatsApp'], ['analytics', 'Analítica de la tienda'],
  ] },
  { id: 'assets', title: 'Eventos y equipos', icon: 'pin', entries: [
    ['agenda', 'Reservas y eventos', 'bookings'], ['agenda', 'Congeladoras y carritos', 'assets'], ['locations', 'Mapa de carritos'],
  ] },
  { id: 'team', title: 'Administración', icon: 'users', entries: [
    ['users', 'Personal, roles y permisos'], ['stats', 'Metas e ingresos'], ['settings', 'Configuración y auditoría'],
  ] },
];

const soles = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });
const units = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 3 });
const weekday = new Intl.DateTimeFormat('es-PE', { weekday: 'short', timeZone: 'America/Lima' });
const shortDate = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'short', timeZone: 'America/Lima' });

function BusinessSummary({ orders, synced, canSeeMargin, onNavigate, storeName }) {
  const [now, setNow] = useState(Date.now);
  const [margin, setMargin] = useState(null);
  const { week, today, topProducts } = useMemo(() => weeklyOrderSales(orders, now), [orders, now]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!canSeeMargin) return;
    let active = true;
    const load = () => requestPos({ view: 'margin_today' }).then(result => {
      if (active) setMargin(Number.isFinite(result.grossCents) ? result.grossCents : null);
    }).catch(() => { if (active) setMargin(null); });
    load();
    const timer = setInterval(load, 60000);
    return () => { active = false; clearInterval(timer); };
  }, [canSeeMargin]);

  const maxDay = Math.max(1, ...week.map(day => day.cents));
  return <>
    <p className="management-brand">{storeName} <span>Business</span></p>
    <div className="management-summary-head">
      <div><h1 id="management-title">Centro de gestión</h1><p>Resumen del negocio · hora de Lima</p></div>
    </div>
    <div className="management-kpis">
      <article><span>Ventas de hoy</span><strong>{synced ? soles.format(today.cents / 100) : '—'}</strong><small>Pedidos entregados y cobrados</small></article>
      <article><span>Pedidos de hoy</span><strong>{synced ? units.format(today.orders) : '—'}</strong><small>Entregados y cobrados</small></article>
      <article><span>Ticket promedio</span><strong>{synced && today.orders ? soles.format(today.cents / today.orders / 100) : '—'}</strong><small>Por pedido de hoy</small></article>
      {canSeeMargin && <article><span>Utilidad bruta</span><strong>{margin === null ? '—' : soles.format(margin / 100)}</strong><small>Caja con inventario · hoy</small></article>}
    </div>
    {!synced ? <p className="management-summary-status" role="status">El resumen aparecerá cuando se sincronicen los pedidos.</p> : <div className="management-insights">
      <section className="management-insight" aria-labelledby="management-week-title">
        <h2 id="management-week-title">Ventas de los últimos 7 días</h2>
        <p>{shortDate.format(new Date(`${week[0].date}T12:00:00-05:00`))} – {shortDate.format(new Date(`${today.date}T12:00:00-05:00`))}</p>
        <ol className="management-bars">{week.map(day => <li key={day.date}>
          <span className="management-bar-value">{soles.format(day.cents / 100)}</span>
          <div className="management-bar-track" aria-hidden="true"><span style={{ height: `${day.cents / maxDay * 100}%` }} /></div>
          <time dateTime={day.date}>{weekday.format(new Date(`${day.date}T12:00:00-05:00`))}</time>
        </li>)}</ol>
      </section>
      <section className="management-insight" aria-labelledby="management-products-title">
        <h2 id="management-products-title">Productos más vendidos</h2><p>Unidades en pedidos de los últimos 7 días</p>
        {topProducts.length ? <ol className="management-top-products">{topProducts.map(([name, amount]) => <li key={name}>
          <div><span>{name}</span><strong>{units.format(amount)} uds.</strong></div>
          <progress max={topProducts[0][1]} value={amount} aria-label={name} />
        </li>)}</ol> : <p className="management-summary-status">Aún no hay productos vendidos en este período.</p>}
        <button type="button" className="management-report-link" onClick={() => onNavigate('stats')}>Ver metas e ingresos <Icon name="arrow" size={17} /></button>
      </section>
    </div>}
  </>;
}

export default function ManagementHome({ onNavigate, canOpen, toValidate, preparing, delivering, orders = [], synced, storeName }) {
  const queue = [
    ['orders', 'Por validar', toValidate], ['kds', 'En preparación', preparing], ['driver_panel', 'En reparto', delivering],
  ];
  return <section className="management-home" aria-labelledby="management-title">
    <div className="management-dashboard">
      <BusinessSummary orders={orders} synced={synced} canSeeMargin={canOpen('stock_pos')} onNavigate={onNavigate} storeName={storeName} />
    </div>
    <div className="management-head">
      <h2>Operación en curso</h2>
      {canOpen('ordertaker') && <button type="button" className="management-order" onClick={() => onNavigate('ordertaker')}>
        <Icon name="receipt" size={20} /> Tomar pedido
      </button>}
    </div>
    <div className="management-queue" aria-label="Pedidos activos">
      {queue.filter(([id]) => canOpen(id)).map(([id, label, value]) => <button type="button" key={id} onClick={() => onNavigate(id)}>
        <span>{label}</span><strong>{value}</strong>
      </button>)}
    </div>
    <div className="management-grid">
      {areas.map(({ id, title, icon, entries }) => {
        const available = entries.filter(([module]) => canOpen(module));
        if (!available.length) return null;
        return <section key={id} className="management-area" aria-labelledby={`management-${id}`}>
          <h2 id={`management-${id}`}><span><Icon name={icon} size={20} /></span>{title}</h2>
          <ul>{available.map(([module, label, view]) => <li key={`${module}-${view || ''}`}>
            <button type="button" onClick={() => onNavigate(module, view)}>{label}<Icon name="arrow" size={17} /></button>
          </li>)}</ul>
        </section>;
      })}
    </div>
  </section>;
}
