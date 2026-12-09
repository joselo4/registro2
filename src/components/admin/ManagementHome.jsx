import Icon from '../Icon';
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

export default function ManagementHome({ onNavigate, canOpen, toValidate, preparing, delivering }) {
  const queue = [
    ['orders', 'Por validar', toValidate], ['kds', 'En preparación', preparing], ['driver_panel', 'En reparto', delivering],
  ];
  return <section className="management-home" aria-labelledby="management-title">
    <div className="management-head">
      <h1 id="management-title">Centro de gestión</h1>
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
