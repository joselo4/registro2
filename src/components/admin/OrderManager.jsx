import { useState, useEffect } from 'react';
import { buildSmsHref, formatOrderStatusMessage, normalizeSmsTemplates, formatDriverDispatchMessage, buildWhatsAppHref } from '../../utils/orderMessaging';
import { getCollectionPaymentMethods } from '../../utils/paymentMethods';
import { isPaymentOnArrival, orderPaymentTiming, requiresAdvancePayment, isRecognizedSale, orderRecognizedAt } from '../../utils/orderLifecycle';
import { getOrderStageInfo } from '../../utils/orderValidation';
import { printThermalTicket } from '../../utils/escposTicket';
import {
  playPaymentVerifiedSound,
  playKitchenSound,
  triggerDeviceVibration
} from '../../utils/appAudioNotifications';
import { sanitizeHTML } from '../../utils/security';


export default function OrderManager({
  onOpenWhatsApp,
  orders,
  onUpdateOrders,
  onUpdateOrderStatus,
  flavors,
  bases,
  packs,
  storeName,
  storePhone,
  ticketCustomMessage,
  addLog,
  currentUser,
  showAlert,
  shopConfig,
  activeSubTab: activeSubTabProp,
  staffUsers = [],
  onUpdateStaffUsers,
  focus = null
}) {
  const alert = (msg) => {
    if (showAlert) {
      const isError = msg.toLowerCase().includes('error') || msg.toLowerCase().includes('falló') || msg.toLowerCase().includes('no se puede') || msg.toLowerCase().includes('inválido') || msg.toLowerCase().includes('vacío') || msg.toLowerCase().includes('obligatorio') || msg.toLowerCase().includes('ya existe');
      const isSuccess = msg.toLowerCase().includes('éxito') || msg.toLowerCase().includes('guardados') || msg.toLowerCase().includes('actualizados') || msg.toLowerCase().includes('sincronizados');
      const type = isError ? 'warning' : isSuccess ? 'success' : 'info';
      const title = isError ? 'Atención' : isSuccess ? 'Operación Exitosa' : 'Aviso';
      showAlert(title, msg, type);
    } else {
      window.alert(msg);
    }
  };

  // --- Sub Tab: orders o surveys ---
  const [activeSubTab, setActiveSubTab] = useState(activeSubTabProp || 'orders');

  useEffect(() => {
    if (activeSubTabProp) {
      setActiveSubTab(activeSubTabProp);
    }
  }, [activeSubTabProp]);

  // --- Estados Locales de Filtro y Búsqueda ---
  const [orderFilter, setOrderFilter] = useState(focus?.filter || 'all');
  // The panel's attention banner opens this list already filtered to the orders it named.
  useEffect(() => {
    if (focus?.filter) setOrderFilter(focus.filter);
  }, [focus?.key, focus?.filter]);
  const [searchQuery, setSearchQuery] = useState(''); 
  const [dateFilterType, setDateFilterType] = useState('all'); // all, today, yesterday, 7days, custom
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  const [ratingFilter, setRatingFilter] = useState('all'); // all, low, high
  const [ordersLimit, setOrdersLimit] = useState(20); // 20, 40, 60, all
  const [driverFilter, setDriverFilter] = useState('all'); // all, unassigned, driverIdentifier
  const [quickDriverModal, setQuickDriverModal] = useState(null); // { order }
  const [quickDriverName, setQuickDriverName] = useState('');
  const [quickDriverPhone, setQuickDriverPhone] = useState('');

  const openStatusSms = (order, newStatus) => {
    if (shopConfig?.smsNotificationsEnabled !== true) return;
    const href = buildSmsHref(
      order.customer?.phone,
      formatOrderStatusMessage({
        template: normalizeSmsTemplates(shopConfig.smsTemplates)[newStatus],
        order,
        status: newStatus,
        storeName,
      })
    );
    if (!href) {
      alert('El pedido no tiene un teléfono válido para SMS.');
      return;
    }
    window.location.assign(href);
  };

  const handleStatusChange = async (order, newStatus, logText, patch = {}) => {
    if (!await onUpdateOrderStatus(order.id, newStatus, patch)) return false;
    addLog(logText);
    openStatusSms(order, newStatus);
    return true;
  };

  const handleTogglePaymentVerified = async (order) => {
    if (order.paymentVerified) {
      alert('El cobro ya fue confirmado y no puede volver a marcarse como pendiente. Registra una devolución por separado si corresponde.');
      return;
    }
    const nextVerified = !order.paymentVerified;
    if (nextVerified && !window.confirm(`¿Confirmas que recibiste S/. ${Number(order.grandTotal || 0).toFixed(2)} por ${order.customer?.paymentMethod}? Verifica el abono real antes de registrar el cobro.`)) return;
    const updated = {
      ...order,
      paymentVerified: nextVerified,
      updatedAt: new Date().toISOString()
    };
    if (!await onUpdateOrders(orders.map(o => o.id === order.id ? updated : o))) return;
    if (nextVerified) {
      playPaymentVerifiedSound();
      triggerDeviceVibration([150, 80, 150]);
      if (addLog) addLog(`Abono de S/. ${Number(order.grandTotal || 0).toFixed(2)} por ${order.customer?.paymentMethod || 'digital'} verificado para pedido ${order.id} por ${currentUser?.name}`);
      alert(`Abono de S/. ${Number(order.grandTotal || 0).toFixed(2)} para pedido #${order.id} marcado como verificado con éxito.`);
    } else {
      if (addLog) addLog(`Abono de pedido ${order.id} marcado como pendiente de verificación por ${currentUser?.name}`);
    }
  };

  const handleValidateAndAcceptOrder = async (order) => {
    const isDigital = requiresAdvancePayment(order);
    const totalStr = Number(order.grandTotal || 0).toFixed(2);
    const payMethod = order.customer?.paymentMethod || 'Pago digital';

    if (isDigital && !order.paymentVerified) {
      const confirmVal = window.confirm(
        `📱 VALIDACIÓN DE PAGO DIGITAL (${payMethod}):\n\n` +
        `• Pedido #${order.id} - ${order.customer?.name || 'Cliente'}\n` +
        `• Total a verificar: S/. ${totalStr}\n\n` +
        `¿Confirmas que ya verificaste el abono de S/. ${totalStr} en la cuenta de ${payMethod}?\n\n` +
        `[Aceptar] = Abono Verificado y pasar a cola de preparación.\n` +
        `[Cancelar] = Mantener en espera si aún no has revisado el comprobante.`
      );
      if (!confirmVal) return;

      const updated = {
        ...order,
        paymentVerified: true,
        status: 'Pendiente',
        updatedAt: new Date().toISOString()
      };
      if (!await onUpdateOrders(orders.map(o => o.id === order.id ? updated : o))) return;
      playPaymentVerifiedSound();
      if (addLog) addLog(`Pedido ${order.id} aceptado con abono verificado de S/. ${totalStr} por ${currentUser?.name}`);
      openStatusSms(order, 'Pendiente');
      return;
    }

    handleStatusChange(order, 'Pendiente', `Pedido ${order.id} aceptado y confirmado por ${currentUser?.name}`);
  };

  const handleSendToKitchen = async (order) => {
    if (!await handleStatusChange(order, 'Preparando', `Pedido ${order.id} enviado a cocina por ${currentUser?.name}`)) return;
    playKitchenSound();
    triggerDeviceVibration([200, 100, 200]);

  };

  const handleCompleteOrder = async order => {
    if (order.paymentVerified) return handleStatusChange(order, 'Entregado', `Pedido ${order.id} entregado por ${currentUser?.name}`);
    if (!isPaymentOnArrival(order)) {
      alert('El pago anticipado sigue pendiente. Verifica primero que el abono ingresó a la cuenta de la tienda.');
      return false;
    }
    const total = Number(order.grandTotal || 0).toFixed(2);
    const method = order.customer?.paymentMethod || 'el medio acordado';
    if (!window.confirm(`¿Confirmas que recibiste S/. ${total} por ${method} y entregaste el pedido #${order.id}?`)) return false;
    return handleStatusChange(
      order,
      'Entregado',
      `Pedido ${order.id} entregado y cobrado por ${currentUser?.name}`,
      { paymentVerified: true }
    );
  };

  const handleAssignDriver = async (order, driverIdentifier) => {
    if (driverIdentifier === '__NEW_DRIVER__') {
      setQuickDriverModal({ order });
      return;
    }
    let assignedDriver = null;
    const selectedUser = (staffUsers || []).find(u => String(u.id || u.email) === String(driverIdentifier));
    if (selectedUser) {
      assignedDriver = {
        id: selectedUser.id || selectedUser.email,
        name: selectedUser.name || selectedUser.email,
        email: selectedUser.email,
        phone: selectedUser.phone || ''
      };
    } else if (order.assignedDriver && String(order.assignedDriver.id || order.assignedDriver.email) === String(driverIdentifier)) {
      assignedDriver = order.assignedDriver;
    }

    const updated = {
      ...order,
      assignedDriver,
      updatedAt: new Date().toISOString()
    };
    const success = await onUpdateOrders(orders.map(o => o.id === order.id ? updated : o));
    if (success !== false) {
      if (addLog) {
        addLog(`Repartidor ${assignedDriver ? assignedDriver.name : 'desasignado'} para pedido ${order.id}`);
      }
      if (assignedDriver) {
        alert(`🛵 Repartidor ${assignedDriver.name} asignado al pedido ${order.id}.`);
      }
    } else {
      alert("No se pudo asignar el repartidor. Por favor verifica tu conexión.");
    }
  };

  const handleSaveQuickDriver = async (e) => {
    e.preventDefault();
    if (!quickDriverModal?.order) return;
    const cleanName = sanitizeHTML(quickDriverName).trim();
    const cleanPhone = sanitizeHTML(quickDriverPhone).trim();
    if (!cleanName) {
      alert("Por favor ingresa el nombre del repartidor.");
      return;
    }
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
    const newDriverUser = {
      id: `driver_${Date.now()}`,
      name: cleanName,
      email: `${slug || 'repartidor'}@donhelado.com`,
      phone: cleanPhone,
      role: 'Repartidor',
      status: 'Activo'
    };

    const assignedDriver = {
      id: newDriverUser.id,
      name: newDriverUser.name,
      email: newDriverUser.email,
      phone: newDriverUser.phone
    };

    const targetOrder = quickDriverModal.order;
    const updated = {
      ...targetOrder,
      assignedDriver,
      updatedAt: new Date().toISOString()
    };

    const saved = await onUpdateOrders(orders.map(o => o.id === targetOrder.id ? updated : o));
    if (!saved) return;
    setQuickDriverModal(null);
    setQuickDriverName('');
    setQuickDriverPhone('');
    const nextStaff = [...(staffUsers || []), newDriverUser];
    if (onUpdateStaffUsers) onUpdateStaffUsers(nextStaff);
    if (addLog) {
      addLog(`Repartidor ${assignedDriver.name} registrado y asignado al pedido ${targetOrder.id}`);
    }
    alert(`¡Repartidor ${assignedDriver.name} registrado y asignado con éxito!`);
  };

  const handleDispatchToDriverWhatsApp = (order) => {
    const assigned = order.assignedDriver;
    if (!assigned) {
      alert("Primero asigna un repartidor a este pedido.");
      return;
    }
    const driverUser = (staffUsers || []).find(u => String(u.id || u.email) === String(assigned.id || assigned.email));
    let targetPhone = driverUser?.phone || assigned.phone || '';
    if (!targetPhone) {
      targetPhone = window.prompt(`Ingresa el número de WhatsApp del repartidor (${assigned.name || 'Repartidor'}):`, '987654321');
      if (targetPhone && driverUser && onUpdateStaffUsers) {
        const updatedStaff = (staffUsers || []).map(u => String(u.id || u.email) === String(driverUser.id || driverUser.email) ? { ...u, phone: targetPhone.trim() } : u);
        onUpdateStaffUsers(updatedStaff);
      }
    }
    if (!targetPhone) return;

    const message = formatDriverDispatchMessage({
      order,
      storeName,
      driverName: assigned.name
    });
    const href = buildWhatsAppHref(targetPhone, message);
    const win = window.open(href, '_blank', 'noopener,noreferrer');
    if (win) win.opener = null;
    if (addLog) {
      addLog(`Hoja de ruta despachada por WhatsApp a ${assigned.name} para pedido ${order.id}`);
    }
  };

  // --- Estados de Edición de Pedidos ---
  const [editingOrder, setEditingOrder] = useState(null);
  const [editNewFlavorId, setEditNewFlavorId] = useState(flavors[0]?.id || '');
  const [editNewBaseId, setEditNewBaseId] = useState('cono');
  const [editNewPackId, setEditNewPackId] = useState(packs[0]?.id || '');

  // --- Exportar Pedidos a Excel (CSV) ---
  const handleExportCSV = () => {
    if (orders.length === 0) {
      alert("No hay pedidos registrados para exportar.");
      return;
    }
    
    let csvContent = "\uFEFF"; // BOM para UTF-8 en Excel
    csvContent += "ID Pedido,Fecha,Cliente,WhatsApp,Dirección,Forma Pago,Monto Pedido,Delivery,Monto Total,Estado\n";
    
    orders.forEach(o => {
      const dateStr = new Date(o.date).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const row = [
        o.id,
        `"${dateStr}"`,
        `"${o.customer.name.replace(/"/g, '""')}"`,
        `"${o.customer.phone}"`,
        `"${o.customer.address.replace(/"/g, '""')}"`,
        o.customer.paymentMethod,
        Number(o.total || 0).toFixed(2),
        Number(o.deliveryFee || 0).toFixed(2),
        Number(o.grandTotal || 0).toFixed(2),
        o.status
      ].join(",");
      csvContent += row + "\n";
    });
    
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `pedidos_${storeName.toLowerCase().replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    addLog(`Base de datos de pedidos exportada a archivo CSV por ${currentUser?.name}.`);
  };

  // --- Reporte de WhatsApp ---
  const todayString = new Date().toDateString();
  const ordersToday = orders.filter(o => isRecognizedSale(o) && new Date(orderRecognizedAt(o)).toDateString() === todayString);
  const salesToday = ordersToday.reduce((sum, o) => sum + o.grandTotal, 0);
  const avgTicket = ordersToday.length > 0 ? (salesToday / ordersToday.length) : 0;

  const handleExportSalesReport = () => {
    const today = new Date().toLocaleDateString('es-PE');
    const textReport = `📊 REPORTE DE VENTAS DIARIO - ${storeName.toUpperCase()} (${today})\n` +
      `• Pedidos Válidos Hoy: ${ordersToday.length}\n` +
      `• Ventas de Hoy: S/. ${salesToday.toFixed(2)}\n` +
      `• Ticket Promedio Hoy: S/. ${avgTicket.toFixed(2)}\n` +
      `---------------------------\n` +
      (ordersToday.length > 0 
        ? ordersToday.map(o => `[${o.status}] ${o.id} - ${o.customer.name} - S/. ${Number(o.grandTotal || 0).toFixed(2)}`).join('\n')
        : 'Sin pedidos el día de hoy.'
      );
      
    navigator.clipboard.writeText(textReport)
      .then(() => alert("¡Reporte de ventas copiado al portapapeles! Listo para enviar por WhatsApp."))
      .catch(() => alert("Error al copiar reporte."));
  };

  const handleStartEditingOrder = (order) => {
    setEditingOrder(JSON.parse(JSON.stringify(order)));
    if (flavors.length > 0) setEditNewFlavorId(flavors[0].id);
    if (packs.length > 0) setEditNewPackId(packs[0].id);
  };

  // --- RENDER SECCIÓN EDICIÓN ---
  if (editingOrder) {
    const subtotal = editingOrder.items.reduce((sum, item) => sum + (item.price * (item.quantity || 1)), 0);
    const grandTotal = subtotal + parseFloat(editingOrder.deliveryFee || 0);

    const handleUpdateItemQty = (idx, amount) => {
      const nextItems = [...editingOrder.items];
      const nextQty = Math.max(1, (nextItems[idx].quantity || 1) + amount);
      nextItems[idx].quantity = nextQty;
      setEditingOrder({ ...editingOrder, items: nextItems });
    };

    const handleUpdateItemPrice = (idx, priceVal) => {
      const nextItems = [...editingOrder.items];
      nextItems[idx].price = parseFloat(priceVal) || 0;
      setEditingOrder({ ...editingOrder, items: nextItems });
    };

    const handleRemoveItem = (idx) => {
      const nextItems = editingOrder.items.filter((_, i) => i !== idx);
      setEditingOrder({ ...editingOrder, items: nextItems });
    };

    const handleAddFlavorToOrder = () => {
      const f = flavors.find(flavor => flavor.id === editNewFlavorId);
      const b = bases.find(base => base.id === editNewBaseId);
      if (!f || !b) return;
      
      const newItem = {
        type: 'custom',
        base: { id: b.id, name: b.name, price: b.price },
        scoops: [{ id: f.id, name: f.name, price: f.price, color: f.color }],
        toppings: [],
        price: f.price + b.price,
        quantity: 1,
        name: `Helado de ${f.name} en ${b.name}`
      };
      setEditingOrder({ ...editingOrder, items: [...editingOrder.items, newItem] });
    };

    const handleAddPackToOrder = () => {
      const p = packs.find(pack => pack.id === editNewPackId);
      if (!p) return;
      
      const newItem = {
        type: 'pack',
        id: p.id,
        name: p.name,
        price: p.price,
        items: p.items,
        quantity: 1
      };
      setEditingOrder({ ...editingOrder, items: [...editingOrder.items, newItem] });
    };

    const handleSaveOrderEdits = async () => {
      if (editingOrder.items.length === 0) {
        alert("El pedido debe tener al menos un producto.");
        return;
      }
      
      const finalSubtotal = editingOrder.items.reduce((sum, item) => sum + (item.price * (item.quantity || 1)), 0);
      const finalGrandTotal = Math.max(0, finalSubtotal + parseFloat(editingOrder.deliveryFee || 0) - Number(editingOrder.discount || 0));

      const updatedOrder = {
        ...editingOrder,
        total: finalSubtotal,
        grandTotal: finalGrandTotal
      };

      const nextOrders = orders.map(o => o.id === editingOrder.id ? updatedOrder : o);
      if (!await onUpdateOrders(nextOrders)) return;
      addLog(`Pedido ${editingOrder.id} modificado por el operador (${currentUser?.name}).`);
      setEditingOrder(null);
      alert("¡Pedido actualizado con éxito!");
    };

    return (
      <div className="glass" style={{ padding: '20px', borderRadius: 'var(--radius-lg)' }}>
        <h3 style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '10px', marginBottom: '15px' }}>
          ✏️ Editar Pedido: <span style={{ color: 'var(--primary-color)' }}>{editingOrder.id}</span>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-light)', marginLeft: '10px', fontWeight: 'normal' }}>
            ({new Date(editingOrder.date).toLocaleDateString('es-PE')} {new Date(editingOrder.date).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: true })})
          </span>
        </h3>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '15px', marginBottom: '20px' }} className="admin-stats-columns">
          {/* Datos del Cliente */}
          <div className="glass" style={{ padding: '15px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <strong style={{ fontSize: '0.85rem' }}>👤 Datos del Cliente</strong>
            <div className="form-group">
              <label style={{ fontSize: '0.75rem' }}>Nombre</label>
              <input aria-label="Nombre" 
                type="text" 
                className="form-control" 
                style={{ fontSize: '0.8rem', padding: '6px' }} 
                value={editingOrder.customer.name} 
                onChange={(e) => setEditingOrder({
                  ...editingOrder,
                  customer: { ...editingOrder.customer, name: e.target.value }
                })}
              />
            </div>
            <div className="form-group">
              <label style={{ fontSize: '0.75rem' }}>Teléfono</label>
              <input aria-label="Teléfono" 
                type="text" 
                className="form-control" 
                style={{ fontSize: '0.8rem', padding: '6px' }} 
                value={editingOrder.customer.phone} 
                onChange={(e) => setEditingOrder({
                  ...editingOrder,
                  customer: { ...editingOrder.customer, phone: e.target.value }
                })}
              />
            </div>
            <div className="form-group">
              <label style={{ fontSize: '0.75rem' }}>Dirección de Entrega</label>
              <input aria-label="Dirección de Entrega" 
                type="text" 
                className="form-control" 
                style={{ fontSize: '0.8rem', padding: '6px' }} 
                value={editingOrder.customer.address} 
                onChange={(e) => setEditingOrder({
                  ...editingOrder,
                  customer: { ...editingOrder.customer, address: e.target.value }
                })}
              />
            </div>
            <div className="form-group">
              <label style={{ fontSize: '0.75rem' }}>Método de Pago</label>
              <select aria-label="Método de Pago" 
                className="form-control" 
                style={{ fontSize: '0.8rem', padding: '6px' }} 
                value={editingOrder.customer.paymentMethod}
                onChange={(e) => setEditingOrder({
                  ...editingOrder,
                  customer: { ...editingOrder.customer, paymentMethod: e.target.value }
                })}
              >
                {getCollectionPaymentMethods(shopConfig, orders.find(order => order.id === editingOrder.id)).map(method => <option key={method} value={method}>{method}</option>)}
              </select>
            </div>
            {editingOrder.customer.orderType === 'Delivery' && !['Efectivo', 'Tarjeta'].includes(editingOrder.customer.paymentMethod) && (
              <div className="form-group">
                <label htmlFor="order-payment-timing">Modalidad de pago</label>
                <select id="order-payment-timing" className="form-control" value={orderPaymentTiming(editingOrder)}
                  onChange={event => setEditingOrder({ ...editingOrder, customer: { ...editingOrder.customer, paymentTiming: event.target.value } })}>
                  <option value="Al llegar">Pago al llegar</option>
                  <option value="Anticipado">Pago anticipado</option>
                </select>
              </div>
            )}
          </div>

          {/* Agregar Producto */}
          <div className="glass" style={{ padding: '15px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <strong style={{ fontSize: '0.85rem' }}>➕ Agregar Producto al Pedido</strong>
            
            <div style={{ background: 'rgba(0,0,0,0.02)', padding: '10px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 'bold', display: 'block', marginBottom: '6px' }}>🍦 Helado Simple</span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '6px' }}>
                <select 
                  className="form-control" 
                  style={{ fontSize: '0.75rem', padding: '4px', flex: 1, minWidth: '100px' }}
                  value={editNewFlavorId}
                  onChange={(e) => setEditNewFlavorId(e.target.value)}
                >
                  {flavors.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                <select 
                  className="form-control" 
                  style={{ fontSize: '0.75rem', padding: '4px', flex: 1, minWidth: '100px' }}
                  value={editNewBaseId}
                  onChange={(e) => setEditNewBaseId(e.target.value)}
                >
                  {bases.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <button type="button" className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '0.75rem', width: '100%' }} onClick={handleAddFlavorToOrder}>
                ➕ Agregar Helado
              </button>
            </div>

            <div style={{ background: 'rgba(0,0,0,0.02)', padding: '10px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 'bold', display: 'block', marginBottom: '6px' }}>🎁 Combo o Promoción</span>
              <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
                <select 
                  className="form-control" 
                  style={{ fontSize: '0.75rem', padding: '4px', flex: 1 }}
                  value={editNewPackId}
                  onChange={(e) => setEditNewPackId(e.target.value)}
                >
                  {packs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <button type="button" className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '0.75rem', width: '100%' }} onClick={handleAddPackToOrder}>
                ➕ Agregar Combo
              </button>
            </div>
          </div>
        </div>

        {/* Detalle de Artículos */}
        <div className="glass" style={{ padding: '15px', marginBottom: '20px' }}>
          <strong style={{ fontSize: '0.85rem', display: 'block', marginBottom: '10px' }}>🍨 Productos en el Pedido</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {editingOrder.items.map((item, idx) => {
              let itemLabel = item.name;
              if (item.type === 'custom') {
                const scoopsStr = item.scoops ? item.scoops.map(s => typeof s === 'string' ? s : s.name).join(', ') : 'Sabor';
                const baseStr = item.base ? item.base.name : 'Envase';
                itemLabel = `Helado de ${scoopsStr} en ${baseStr}`;
              }
              return (
                <div key={idx} style={{ 
                  display: 'flex', 
                  justifyContent: 'space-between', 
                  alignItems: 'center', 
                  background: 'var(--bg-primary)', 
                  padding: '8px 12px', 
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  flexWrap: 'wrap',
                  gap: '10px'
                }}>
                  <div style={{ flex: 1, minWidth: '150px' }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 'bold', color: 'var(--text-dark)' }}>{itemLabel}</span>
                  </div>
                  
                  <div style={{ display: 'flex', alignItems: 'center', gap: '15px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>Cant:</span>
                      <button type="button" className="btn btn-secondary" style={{ padding: '2px 6px', fontSize: '0.75rem' }} onClick={() => handleUpdateItemQty(idx, -1)}>-</button>
                      <span style={{ fontSize: '0.8rem', fontWeight: 'bold', minWidth: '15px', textAlign: 'center' }}>{item.quantity || 1}</span>
                      <button type="button" className="btn btn-secondary" style={{ padding: '2px 6px', fontSize: '0.75rem' }} onClick={() => handleUpdateItemQty(idx, 1)}>+</button>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>Precio Unit:</span>
                      <input 
                        type="number" 
                        step="0.10" 
                        className="form-control" 
                        style={{ fontSize: '0.75rem', padding: '4px', width: '70px', height: '24px' }} 
                        value={item.price} 
                        onChange={(e) => handleUpdateItemPrice(idx, e.target.value)}
                      />
                    </div>

                    <button 
                      type="button" 
                      className="btn btn-secondary" 
                      style={{ padding: '4px 8px', color: 'var(--danger)', borderColor: 'rgba(231, 76, 60, 0.2)' }}
                      onClick={() => handleRemoveItem(idx)}
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Envío y Totales */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '15px', alignItems: 'flex-start', marginBottom: '20px' }} className="admin-stats-columns">
          <div className="glass" style={{ padding: '15px' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label style={{ fontSize: '0.78rem', fontWeight: 'bold' }}>🚚 Costo de Delivery / Envío</label>
              <input aria-label="🚚 Costo de Delivery / Envío" 
                type="number" 
                step="0.50" 
                className="form-control" 
                style={{ fontSize: '0.8rem', padding: '6px', marginTop: '5px' }} 
                value={editingOrder.deliveryFee} 
                onChange={(e) => setEditingOrder({ ...editingOrder, deliveryFee: parseFloat(e.target.value) || 0 })}
              />
            </div>
          </div>

          <div className="glass" style={{ padding: '15px', display: 'flex', flexDirection: 'column', gap: '4px', textAlign: 'right' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>Subtotal: S/. {subtotal.toFixed(2)}</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>Envío: S/. {parseFloat(editingOrder.deliveryFee || 0).toFixed(2)}</div>
            <div style={{ fontSize: '1.15rem', fontWeight: 'bold', color: 'var(--primary-color)', marginTop: '4px' }}>
              Total General: S/. {grandTotal.toFixed(2)}
            </div>
          </div>
        </div>

        {/* Acciones */}
        <div style={{ display: 'flex', gap: '10px' }}>
          <button type="button" className="btn btn-primary" style={{ flex: 1, padding: '10px' }} onClick={handleSaveOrderEdits}>
            💾 Guardar Cambios en Pedido
          </button>
          <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '10px' }} onClick={() => setEditingOrder(null)}>
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  // --- FILTRAR PEDIDOS ---
  let filtered = orderFilter === 'all' ? orders : orders.filter(o => o.status === orderFilter);
  if (searchQuery.trim() !== '') {
    const q = searchQuery.toLowerCase().trim();
    filtered = filtered.filter(o => 
      (o?.id || '').toLowerCase().includes(q) || 
      (o?.customer?.name || '').toLowerCase().includes(q) || 
      (o?.customer?.phone || '').toLowerCase().includes(q) ||
      (o?.customer?.address || '').toLowerCase().includes(q) ||
      (o?.assignedDriver?.name || '').toLowerCase().includes(q) ||
      (o?.assignedDriver?.phone || '').toLowerCase().includes(q)
    );
  }

  // Filtrar por fecha
  if (dateFilterType !== 'all') {
    const now = new Date();
    filtered = filtered.filter(o => {
      const orderDate = new Date(o.date);
      
      if (dateFilterType === 'today') {
        return orderDate.toDateString() === now.toDateString();
      }
      
      if (dateFilterType === 'yesterday') {
        const yesterday = new Date();
        yesterday.setDate(now.getDate() - 1);
        return orderDate.toDateString() === yesterday.toDateString();
      }
      
      if (dateFilterType === '7days') {
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(now.getDate() - 7);
        return orderDate >= sevenDaysAgo;
      }
      
      if (dateFilterType === 'custom') {
        let start = dateStart ? new Date(dateStart + 'T00:00:00') : null;
        let end = dateEnd ? new Date(dateEnd + 'T23:59:59') : null;
        
        if (start && end) {
          return orderDate >= start && orderDate <= end;
        } else if (start) {
          return orderDate >= start;
        } else if (end) {
          return orderDate <= end;
        }
      }
      return true;
    });
  }

  // Filtrar por repartidor asignado
  if (driverFilter !== 'all') {
    filtered = filtered.filter(o => {
      if (driverFilter === 'unassigned') {
        return !o.assignedDriver;
      }
      const dId = String(o.assignedDriver?.id || o.assignedDriver?.email || '');
      return dId === driverFilter;
    });
  }

  const todayStr = new Date().toDateString();
  const kpis = {
    toCorroborate: orders.filter(o => o.status === 'Por Corroborar').length,
    pending: orders.filter(o => o.status === 'Pendiente').length,
    preparing: orders.filter(o => o.status === 'Preparando').length,
    ready: orders.filter(o => o.status === 'Listo').length,
    delivery: orders.filter(o => o.status === 'En camino').length,
    delivered: orders.filter(o => o.status === 'Entregado').length,
    todaySales: orders
      .filter(o => o.status !== 'Cancelado' && new Date(o.date).toDateString() === todayStr)
      .reduce((sum, o) => sum + (o.grandTotal || 0), 0)
  };

  const displayedOrders = ordersLimit === 'all' ? filtered : filtered.slice(0, ordersLimit);

  // --- FILTRAR ENCUESTAS ---
  const surveyOrders = orders.filter(o => o.survey);
  const filteredSurveys = surveyOrders.filter(o => {
    if (ratingFilter === 'low') return o.survey.rating <= 3;
    if (ratingFilter === 'high') return o.survey.rating >= 4;
    return true;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Subnavegación */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
        <button className={`admin-action-btn ${activeSubTab === 'orders' ? 'active' : ''}`} style={{ padding: '6px 12px', fontSize: '0.8rem', fontWeight: 600, border: 'none', background: activeSubTab === 'orders' ? 'var(--primary-color)' : 'rgba(0,0,0,0.05)', color: activeSubTab === 'orders' ? 'white' : 'inherit', borderRadius: '6px', cursor: 'pointer' }} onClick={() => setActiveSubTab('orders')}>📦 Pedidos</button>
        <button className={`admin-action-btn ${activeSubTab === 'surveys' ? 'active' : ''}`} style={{ padding: '6px 12px', fontSize: '0.8rem', fontWeight: 600, border: 'none', background: activeSubTab === 'surveys' ? 'var(--primary-color)' : 'rgba(0,0,0,0.05)', color: activeSubTab === 'surveys' ? 'white' : 'inherit', borderRadius: '6px', cursor: 'pointer' }} onClick={() => setActiveSubTab('surveys')}>⭐ Encuestas y Opiniones</button>
      </div>

      {activeSubTab === 'orders' ? (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', flexWrap: 'wrap', gap: '10px' }}>
            <h3 style={{ margin: 0 }}>Control de Pedidos ({filtered.length})</h3>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button className="btn btn-secondary" style={{ padding: '6px 10px', fontSize: '0.8rem' }} onClick={handleExportCSV}>
                📥 Descargar Excel (CSV)
              </button>
              <button className="btn btn-secondary" style={{ padding: '6px 10px', fontSize: '0.8rem' }} onClick={handleExportSalesReport}>
                💬 Enviar Reporte
              </button>
            </div>
          </div>

          {/* Pipeline Visualizador de Etapas Ordenadas (Secuencial de 1 a 5) */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
            gap: '8px',
            marginBottom: '16px',
            padding: '8px',
            background: 'rgba(0,0,0,0.02)',
            borderRadius: '12px',
            border: '1px solid var(--border-color)'
          }}>
            {[
              { id: 'Por Corroborar', step: '1', label: 'Por validar', icon: '⏳', count: kpis.toCorroborate, color: 'var(--warning)', desc: 'Validar pago/datos' },
              { id: 'Pendiente', step: '2', label: 'Confirmados', icon: '📋', count: kpis.pending, color: 'var(--info)', desc: 'En cola de cocina' },
              { id: 'Preparando', step: '3', label: 'Preparando', icon: '👨‍🍳', count: kpis.preparing, color: 'var(--accent-violet)', desc: 'En elaboración' },
              { id: 'Listo', step: '4', label: 'Listos', icon: '✅', count: kpis.ready, color: 'var(--success)', desc: 'Por entregar o despachar' },
              { id: 'En camino', step: '5', label: 'En camino', icon: '🛵', count: kpis.delivery, color: 'var(--delivery-ink)', desc: 'Despachado' },
              { id: 'Entregado', step: '6', label: 'Entregados', icon: '🎉', count: kpis.delivered, color: 'var(--success, #27ae60)', desc: 'Completados' }
            ].map(st => {
              const isSelected = orderFilter === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setOrderFilter(orderFilter === st.id ? 'all' : st.id)}
                  style={{
                    border: isSelected ? `2px solid ${st.color}` : '1px solid var(--border-color)',
                    background: isSelected ? 'var(--bg-secondary, #fff)' : 'color-mix(in srgb, var(--bg-secondary) 60%, transparent)',
                    borderRadius: '8px',
                    padding: '8px 10px',
                    cursor: 'pointer',
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px',
                    transition: 'all 0.15s ease',
                    boxShadow: isSelected ? `0 2px 8px color-mix(in srgb, ${st.color} 15%, transparent)` : 'none'
                  }}
                  title={`Filtrar por ${st.label}`}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, color: st.color }}>
                      {st.icon} Paso {st.step}
                    </span>
                    <span style={{
                      background: st.count > 0 ? st.color : 'rgba(0,0,0,0.08)',
                      color: st.count > 0 ? '#fff' : 'inherit',
                      fontSize: '0.68rem',
                      fontWeight: 700,
                      padding: '1px 6px',
                      borderRadius: '10px'
                    }}>
                      {st.count}
                    </span>
                  </div>
                  <strong style={{ fontSize: '0.8rem', color: 'var(--text-dark)' }}>{st.label}</strong>
                  <span style={{ fontSize: '0.65rem', color: 'var(--text-light)' }}>{st.desc}</span>
                </button>
              );
            })}
          </div>

          <div style={{ marginBottom: '15px' }}>
            <input
              type="text"
              className="form-control"
              aria-label="Buscar pedido por código o cliente" placeholder="🔍 Buscar por ID de pedido o nombre de cliente..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          {/* Filtros Combinados */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: '15px', marginBottom: '15px' }}>
            <div style={{ 
              display: 'flex', 
              gap: '8px', 
              alignItems: 'center', 
              flexWrap: 'wrap', 
              padding: '10px', 
              background: 'rgba(0,0,0,0.02)', 
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-color)',
              height: '100%'
            }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--text-dark)' }}>📅 Filtrar Fecha:</span>
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', flex: 1 }}>
                {[
                  { id: 'all', label: 'Todos' },
                  { id: 'today', label: 'Hoy' },
                  { id: 'yesterday', label: 'Ayer' },
                  { id: '7days', label: 'Últimos 7 días' },
                  { id: 'custom', label: 'Rango' }
                ].map(df => (
                  <button
                    key={df.id}
                    type="button"
                    className={`filter-btn ${dateFilterType === df.id ? 'active' : ''}`}
                    onClick={() => setDateFilterType(df.id)}
                    style={{ fontSize: '0.7rem', padding: '4px 8px', whiteSpace: 'nowrap' }}
                  >
                    {df.label}
                  </button>
                ))}
              </div>
              
              {dateFilterType === 'custom' && (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', width: '100%', marginTop: '8px' }}>
                  <input
                    type="date"
                    className="form-control"
                    style={{ fontSize: '0.75rem', padding: '4px 8px', width: 'auto', flex: 1 }}
                    value={dateStart}
                    onChange={(e) => setDateStart(e.target.value)}
                  />
                  <span style={{ fontSize: '0.75rem' }}>a</span>
                  <input
                    type="date"
                    className="form-control"
                    style={{ fontSize: '0.75rem', padding: '4px 8px', width: 'auto', flex: 1 }}
                    value={dateEnd}
                    onChange={(e) => setDateEnd(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div style={{ 
              display: 'flex', 
              gap: '8px', 
              alignItems: 'center', 
              flexWrap: 'wrap', 
              padding: '10px', 
              background: 'rgba(0,0,0,0.02)', 
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-color)',
              height: '100%'
            }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--text-dark)' }}>🔢 Mostrar Últimos:</span>
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', flex: 1 }}>
                {[
                  { id: 20, label: '20' },
                  { id: 40, label: '40' },
                  { id: 60, label: '60' },
                  { id: 'all', label: 'Todos' }
                ].map(lim => (
                  <button
                    key={lim.id}
                    type="button"
                    className={`filter-btn ${ordersLimit === lim.id ? 'active' : ''}`}
                    onClick={() => setOrdersLimit(lim.id)}
                    style={{ fontSize: '0.7rem', padding: '4px 8px', minWidth: '40px', textAlign: 'center' }}
                  >
                    {lim.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ 
              display: 'flex', 
              gap: '8px', 
              alignItems: 'center', 
              flexWrap: 'wrap', 
              padding: '10px', 
              background: 'rgba(0,0,0,0.02)', 
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-color)',
              height: '100%'
            }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--text-dark)' }}>🛵 Repartidor:</span>
              <select aria-label="Filtrar por repartidor"
                value={driverFilter}
                onChange={(e) => setDriverFilter(e.target.value)}
                style={{
                  fontSize: '0.75rem',
                  padding: '4px 8px',
                  borderRadius: '4px',
                  border: '1px solid var(--border-color)',
                  background: 'var(--bg-secondary, #fff)',
                  color: 'var(--text-dark)',
                  flex: 1
                }}
              >
                <option value="all">Todos los repartidores</option>
                <option value="unassigned">⚠️ Sin repartidor asignado</option>
                {staffUsers.map(u => (
                  <option key={u.id || u.email} value={u.id || u.email}>
                    🛵 {u.name || u.email} {u.role ? `(${u.role})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Banner Informativo de Finalidad de Repartidores */}
          <div style={{
            padding: '10px 14px',
            background: 'linear-gradient(135deg, rgba(255, 68, 31, 0.08) 0%, rgba(255, 68, 31, 0.02) 100%)',
            borderRadius: '8px',
            border: '1px solid rgba(255, 68, 31, 0.3)',
            marginBottom: '14px',
            fontSize: '0.8rem',
            color: 'var(--text-dark)',
            lineHeight: 1.5
          }}>
            <strong>🛵 Finalidad de Asignar Repartidores:</strong> Al asignar un motorizado a un pedido delivery, éste se añade a su pantalla móvil (<em>pestaña Mis Repartos</em>), el cliente puede ver quién le entregará su pedido para contactarlo y puedes despacharle la hoja de ruta con 1 toque al WhatsApp con el botón <strong>📲 Despachar</strong>.
          </div>

          <div style={{ display: 'flex', gap: '5px', overflowX: 'auto', paddingBottom: '6px', marginBottom: '15px' }}>
            {[
              { id: 'all', label: 'Todos', count: orders.length },
              { id: 'Por Corroborar', label: '⏳ Por Validar', count: kpis.toCorroborate, highlight: kpis.toCorroborate > 0 },
              { id: 'Pendiente', label: '📋 Confirmados (Cocina)', count: kpis.pending },
              { id: 'Preparando', label: '👨‍🍳 Preparando', count: kpis.preparing },
              { id: 'Listo', label: '✅ Listos', count: kpis.ready },
              { id: 'En camino', label: '🛵 En camino', count: kpis.delivery },
              { id: 'Entregado', label: '🎉 Entregados', count: kpis.delivered },
              { id: 'Cancelado', label: '🛑 Cancelados', count: orders.filter(o => o.status === 'Cancelado').length }
            ].map(f => (
              <button
                key={f.id}
                className={`filter-btn ${orderFilter === f.id ? 'active' : ''}`}
                onClick={() => setOrderFilter(f.id)}
                style={{
                  fontSize: '0.75rem',
                  padding: '5px 11px',
                  whiteSpace: 'nowrap',
                  fontWeight: f.highlight ? 800 : 500,
                  borderColor: f.highlight ? '#e67e22' : undefined,
                  color: f.highlight && orderFilter !== f.id ? '#b45309' : undefined,
                  background: f.highlight && orderFilter !== f.id ? '#fffbeb' : undefined
                }}
              >
                {f.label} ({f.count})
              </button>
            ))}
          </div>

          <div className="glass admin-table-container">
            <table className="admin-table order-management-table">
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Cliente</th>
                  <th>Monto y Pago</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan="4" className="order-empty-cell" style={{ textAlign: 'center', color: 'var(--text-light)', padding: '20px' }}>
                      No se encontraron pedidos.
                    </td>
                  </tr>
                ) : (
                  displayedOrders.map(order => {
                    const isDelivery = String(order.customer?.orderType || '').toLowerCase() === 'delivery' || (order.deliveryFee > 0);
                    const isMesa = order.customer?.orderType === 'Mesa' || Boolean(order.customer?.tableNumber);

                    const stage = getOrderStageInfo(order.status, isDelivery);

                    return (
                    <tr key={order.id} style={isDelivery ? { background: 'rgba(255, 68, 31, 0.02)' } : {}}>
                      <td data-label="Pedido">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <strong>{order.id}</strong>
                          {isDelivery && (
                            <span className="badge badge-delivery" style={{
                              background: 'var(--delivery-color, #FF441F)',
                              color: '#fff',
                              fontSize: '0.65rem',
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: '4px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px'
                            }}>
                              🛵 DELIVERY
                            </span>
                          )}
                          {order.customer?.orderType === 'Mesa' && (
                            <span className="badge" style={{
                              background: '#3498db',
                              color: '#fff',
                              fontSize: '0.65rem',
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: '4px'
                            }}>
                              🍽️ Mesa {order.customer?.tableNumber || ''}
                            </span>
                          )}
                          {(order.customer?.orderType === 'Llevar' || order.customer?.orderType === 'Barra' || order.customer?.orderType === 'Mesa_Llevar') && (
                            <span className="badge" style={{
                              background: '#9b59b6',
                              color: '#fff',
                              fontSize: '0.65rem',
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: '4px'
                            }}>
                              🥡 {order.customer?.orderType === 'Barra' ? 'BARRA' : 'LLEVAR'}
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px', flexWrap: 'wrap' }}>
                          <span style={{
                            fontSize: '0.66rem',
                            fontWeight: 700,
                            padding: '2px 6px',
                            borderRadius: '4px',
                            background: `color-mix(in srgb, ${stage.color} 8%, transparent)`,
                            color: stage.color,
                            border: `1px solid color-mix(in srgb, ${stage.color} 25%, transparent)`,
                            display: 'inline-block'
                          }}>
                            {stage.text}
                          </span>
                          <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>
                            {new Date(order.date).toLocaleDateString('es-PE')} {new Date(order.date).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: true })}
                          </span>
                        </div>

                        {/* Aviso específico para pedidos Por Validar */}
                        {order.status === 'Por Corroborar' && (
                          <div style={{
                            marginTop: '6px',
                            padding: '6px 9px',
                            borderRadius: '6px',
                            background: 'color-mix(in srgb, var(--warning) 12%, var(--bg-secondary))',
                            border: '1px solid #fcd34d',
                            fontSize: '0.73rem',
                            color: 'var(--warning)',
                            lineHeight: 1.35
                          }}>
                            <div style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--warning)', marginBottom: '2px' }}>
                              <span>⚠️</span>
                              <span>{requiresAdvancePayment(order) ? 'VALIDACIÓN DE PAGO:' : 'CONFIRMACIÓN DEL PEDIDO:'}</span>
                            </div>
                            {requiresAdvancePayment(order) ? (
                              <div>
                                Verificar abono de <strong>S/. {Number(order.grandTotal || 0).toFixed(2)}</strong> por <strong>{order.customer?.paymentMethod || 'Pago digital'}</strong>.
                                {order.customer?.operationCode ? (
                                  <div style={{ marginTop: '2px', fontWeight: 700, color: 'var(--accent-violet)' }}>
                                    N° Op: <span style={{ fontFamily: 'monospace', background: 'color-mix(in srgb, var(--accent-violet) 12%, var(--bg-secondary))', padding: '1px 5px', borderRadius: '3px' }}>{order.customer.operationCode}</span>
                                  </div>
                                ) : (
                                  <div style={{ marginTop: '2px', color: 'var(--danger)' }}>
                                    (Sin N° de operación · Pedir voucher o verificar en app bancaria)
                                  </div>
                                )}
                              </div>
                            ) : isDelivery && isPaymentOnArrival(order) && !order.paymentVerified ? (
                              <div>
                                <strong>PAGO AL LLEGAR:</strong> acepta el pedido sin validar un abono. Informa al repartidor que debe cobrar <strong>S/. {Number(order.grandTotal || 0).toFixed(2)}</strong> por <strong>{order.customer?.paymentMethod || 'el medio acordado'}</strong> antes de entregarlo.
                              </div>
                            ) : order.customer?.orderType === 'Mesa' ? (
                              <div>
                                Validar comanda de <strong>Mesa {order.customer?.tableNumber || ''}</strong> con el mozo antes de pasar a cocina.
                              </div>
                            ) : isDelivery ? (
                              <div>
                                Confirmar dirección de entrega y cambio para cobrar <strong>S/. {Number(order.grandTotal || 0).toFixed(2)}</strong> en efectivo.
                              </div>
                            ) : (
                              <div>
                                Confirmar recepción de comanda para iniciar preparación en barra.
                              </div>
                            )}
                          </div>
                        )}
                        {isDelivery && order.status !== 'Por Corroborar' && !['Entregado', 'Cancelado'].includes(order.status) && isPaymentOnArrival(order) && !order.paymentVerified && (
                          <div role="status" style={{
                            marginTop: '6px',
                            padding: '7px 9px',
                            borderRadius: '6px',
                            background: 'color-mix(in srgb, var(--warning) 12%, var(--bg-secondary))',
                            border: '1px solid #fb923c',
                            color: 'var(--warning)',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            lineHeight: 1.35
                          }}>
                            💰 COBRO PENDIENTE EN REPARTO: el cliente eligió pagar al llegar. El repartidor debe cobrar S/. {Number(order.grandTotal || 0).toFixed(2)} por {order.customer?.paymentMethod || 'el medio acordado'} antes de entregar.
                          </div>
                        )}
                        {isDelivery && (
                          <div style={{ marginTop: '5px', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                            {!['En camino', 'Entregado', 'Cancelado'].includes(order.status) ? (
                              <select
                                aria-label="Asignar repartidor"
                                value={order.assignedDriver?.id || order.assignedDriver?.email || ''}
                                onChange={(e) => handleAssignDriver(order, e.target.value)}
                                style={{
                                  fontSize: '0.72rem',
                                  padding: '4px 7px',
                                  borderRadius: '6px',
                                  border: '1px solid var(--delivery-color, #FF441F)',
                                  background: 'var(--bg-secondary, #fff)',
                                  color: 'var(--text-dark)',
                                  maxWidth: '185px'
                                }}
                              >
                                <option value="">🛵 Asignar repartidor...</option>
                                {order.assignedDriver && !staffUsers.some(u => String(u.id || u.email) === String(order.assignedDriver.id || order.assignedDriver.email)) && (
                                  <option value={order.assignedDriver.id || order.assignedDriver.email}>
                                    🛵 {order.assignedDriver.name || order.assignedDriver.email} (Asignado)
                                  </option>
                                )}
                                {staffUsers.map(u => (
                                  <option key={u.id || u.email} value={u.id || u.email}>
                                    {String(u.role || '').toLowerCase().includes('repartidor') ? '🛵 ' : '👤 '}
                                    {u.name || u.email} {u.role ? `(${u.role})` : ''}
                                  </option>
                                ))}
                                <option value="__NEW_DRIVER__">➕ Registrar nuevo repartidor...</option>
                              </select>
                            ) : (
                              <span style={{
                                padding: '4px 8px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: 700,
                                background: order.status === 'Cancelado' ? '#fee2e2' : '#e0f2fe',
                                color: order.status === 'Cancelado' ? '#b91c1c' : '#075985'
                              }}>
                                {order.status === 'Cancelado'
                                  ? '🚫 Pedido cancelado · sin despacho'
                                  : order.status === 'Entregado'
                                    ? `✅ Entregado por ${order.assignedDriver?.name || 'repartidor'}`
                                    : `🛵 En ruta con ${order.assignedDriver?.name || 'repartidor'}`}
                              </span>
                            )}
                            {order.assignedDriver && order.status === 'Listo' && (
                              <button
                                type="button"
                                className="admin-action-btn"
                                onClick={() => handleDispatchToDriverWhatsApp(order)}
                                style={{
                                  background: '#0E7A5C',
                                  color: '#fff',
                                  fontSize: '0.68rem',
                                  padding: '3px 6px',
                                  borderRadius: '4px',
                                  border: 'none',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '2px'
                                }}
                                title={`Enviar hoja de ruta por WhatsApp a ${order.assignedDriver.name}`}
                              >
                                📲 Despachar
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td data-label="Cliente">
                        <div style={{ fontWeight: 600, fontSize: '0.85rem' }}>{order.customer.name}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>{order.customer.address}</div>
                        {order.source === 'whatsapp' && (
                          <div className="wa-order-source">
                            <span className="wa-source-badge">WhatsApp</span>
                            {onOpenWhatsApp && order.waId && (
                              <button type="button" className="wa-source-open" onClick={() => onOpenWhatsApp(order.waId)}>Abrir chat</button>
                            )}
                          </div>
                        )}
                      </td>
                      <td data-label="Monto y pago">
                        <strong style={{ color: 'var(--primary-color)', fontSize: '0.95rem', display: 'block' }}>
                          S/. {Number(order.grandTotal || 0).toFixed(2)}
                        </strong>
                        {/* Insignias de Forma de Pago y Estado de Verificación */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', marginTop: '4px' }}>
                          {String(order.customer?.paymentMethod || '').toLowerCase().includes('yape') && (
                            <span style={{
                              background: '#7b1fa2',
                              color: '#fff',
                              fontSize: '0.66rem',
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: '4px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              width: 'fit-content'
                            }}>
                              📱 Yape
                            </span>
                          )}
                          {String(order.customer?.paymentMethod || '').toLowerCase().includes('plin') && (
                            <span style={{
                              background: '#00727f',
                              color: '#fff',
                              fontSize: '0.66rem',
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: '4px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              width: 'fit-content'
                            }}>
                              💸 Plin
                            </span>
                          )}
                          {String(order.customer?.paymentMethod || '').toLowerCase().includes('efectivo') && (
                            <span style={{
                              background: '#16a34a',
                              color: '#fff',
                              fontSize: '0.66rem',
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: '4px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              width: 'fit-content'
                            }}>
                              💵 Efectivo
                            </span>
                          )}
                          {order.customer?.operationCode && (
                            <span style={{
                              fontSize: '0.66rem',
                              fontFamily: 'monospace',
                              fontWeight: 700,
                              color: 'var(--primary-color)',
                              background: 'rgba(255, 107, 129, 0.1)',
                              padding: '1px 5px',
                              borderRadius: '4px',
                              width: 'fit-content'
                            }} title={`Código de operación: ${order.customer.operationCode}`}>
                              Op: {order.customer.operationCode}
                            </span>
                          )}

                          {order.status === 'Cancelado' ? (
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--danger)' }}>Pedido cancelado · sin cobro</span>
                          ) : Number(order.grandTotal || 0) <= 0 ? (
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--success)' }}>Cortesía · sin importe pendiente</span>
                          ) : isPaymentOnArrival(order) && (
                            <span style={{ fontSize: '0.875rem', fontWeight: 700 }}>Pago al llegar · {order.paymentVerified ? 'Cobrado' : 'Pendiente de cobro'}</span>
                          )}
                          {['Transferencia', 'Tarjeta'].includes(order.customer?.paymentMethod) && <span>{order.customer.paymentMethod}</span>}
                          {order.status === 'Cancelado' || Number(order.grandTotal || 0) <= 0 ? null : order.paymentVerified ? (
                            <span
                              style={{
                                background: 'color-mix(in srgb, var(--success) 12%, var(--bg-secondary))',
                                color: 'var(--success)',
                                border: '1px solid #86efac',
                                borderRadius: '4px',
                                padding: '2px 6px',
                                fontSize: '0.64rem',
                                fontWeight: 700,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '2px',
                                width: 'fit-content'
                              }}
                              title="Cobro confirmado. Para mantener la trazabilidad no se puede revertir desde el pedido."
                            >
                              ✓ Cobro Verificado
                            </span>
                          ) : requiresAdvancePayment(order) ? (
                              <button
                                type="button"
                                onClick={() => handleTogglePaymentVerified(order)}
                                style={{
                                  background: 'color-mix(in srgb, var(--warning) 12%, var(--bg-secondary))',
                                  color: 'var(--warning)',
                                  border: '1px solid #f59e0b',
                                  borderRadius: '4px',
                                  padding: '2px 6px',
                                  fontSize: '0.64rem',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '2px',
                                  width: 'fit-content'
                                }}
                                title="Clic para confirmar verificación del comprobante en la cuenta"
                              >
                                ⚠️ Validar Abono
                              </button>
                          ) : isPaymentOnArrival(order) && isDelivery ? (
                            <span style={{ fontSize: '0.64rem', color: 'var(--warning)', fontWeight: 700 }}>
                              🚚 Cobro a cargo del repartidor
                            </span>
                          ) : isPaymentOnArrival(order) ? (
                            <span style={{ fontSize: '0.64rem', color: 'var(--warning)', fontWeight: 700 }}>🏪 Cobro pendiente en tienda</span>
                          ) : (
                            <span style={{ fontSize: '0.64rem', color: 'var(--danger)', fontWeight: 700 }}>Pago pendiente de validar</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Acciones" className="order-actions-cell">
                        <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' }}>
                          {/* Acciones principales secuenciales adaptadas al canal */}
                          {order.status === 'Por Corroborar' && (
                            <button
                              className="admin-action-btn"
                              style={{
                                color: '#fff',
                                fontWeight: 800,
                                background: '#b34700',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '6px 10px',
                                fontSize: '0.78rem',
                                boxShadow: '0 2px 6px rgba(179,71,0,0.3)',
                                cursor: 'pointer'
                              }}
                              onClick={() => handleValidateAndAcceptOrder(order)}
                              title={requiresAdvancePayment(order) ? 'Validar el abono y aceptar el pedido' : 'Aceptar el pedido sin validar pago; cobrará el repartidor al entregar'}
                            >
                              {requiresAdvancePayment(order) ? '✅ Validar pago y aceptar' : '✅ Aceptar · cobra reparto'}
                            </button>
                          )}
                          {order.status === 'Pendiente' && (
                            <button
                              className="admin-action-btn"
                              style={{
                                color: '#fff',
                                fontWeight: 800,
                                background: '#1f6391',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '6px 10px',
                                fontSize: '0.78rem',
                                boxShadow: '0 2px 6px rgba(41,128,185,0.3)',
                                cursor: 'pointer'
                              }}
                              onClick={() => handleSendToKitchen(order)}
                              title="Enviar a cocina o barra para su elaboración"
                            >
                              👨‍🍳 Enviar a Cocina
                            </button>
                          )}
                          {order.status === 'Preparando' && <button className="admin-action-btn" onClick={() => handleStatusChange(order, 'Listo', `Pedido ${order.id} listo para entregar`)}>✅ Marcar listo</button>}
                          {order.status === 'Listo' && isDelivery && (
                            <button
                              className="admin-action-btn"
                              style={{
                                color: '#fff',
                                fontWeight: 800,
                                background: 'var(--delivery-color, #FF441F)',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '6px 10px',
                                fontSize: '0.78rem',
                                boxShadow: '0 2px 6px rgba(255,68,31,0.3)',
                                cursor: 'pointer'
                              }}
                              onClick={() => {
                                if (!order.assignedDriver) {
                                  alert("⚠️ Para despachar a ruta, primero debes asignar un repartidor al pedido.");
                                  setQuickDriverModal({ order });
                                  return;
                                }
                                handleStatusChange(order, 'En camino', `Pedido ${order.id} despachado a ruta por ${currentUser?.name}`);
                              }}
                              title="Despachar con repartidor a domicilio"
                            >
                              🛵 Despachar a Ruta
                            </button>
                          )}
                          {order.status === 'Listo' && isMesa && (
                            <button
                              className="admin-action-btn"
                              style={{
                                color: '#fff',
                                fontWeight: 800,
                                background: '#27ae60',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '6px 10px',
                                fontSize: '0.78rem',
                                cursor: 'pointer'
                              }}
                              onClick={() => handleStatusChange(order, 'Entregado', `Pedido ${order.id} servido en mesa por ${currentUser?.name}`)}
                              title="Marcar como servido en mesa"
                            >
                              🍽️ Servir a Mesa
                            </button>
                          )}
                          {order.status === 'Listo' && !isDelivery && !isMesa && (
                            <button
                              className="admin-action-btn"
                              style={{
                                color: '#fff',
                                fontWeight: 800,
                                background: '#27ae60',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '6px 10px',
                                fontSize: '0.78rem',
                                cursor: 'pointer'
                              }}
                              onClick={() => handleCompleteOrder(order)}
                              title="Marcar como entregado al cliente"
                            >
                              🥡 Entregar a Cliente
                            </button>
                          )}
                          {order.status === 'En camino' && (
                            <button
                              className="admin-action-btn"
                              style={{
                                color: '#fff',
                                fontWeight: 800,
                                background: '#16a34a',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '6px 10px',
                                fontSize: '0.78rem',
                                boxShadow: '0 2px 6px rgba(22,163,74,0.3)',
                                cursor: 'pointer'
                              }}
                              onClick={() => handleCompleteOrder(order)}
                              title="Confirmar recepción del cliente y registrar cobranza"
                            >
                              🎉 Marcar Entregado
                            </button>
                          )}

                          {/* Botón rápido para solicitar voucher por WhatsApp si es Yape/Plin y no está verificado */}
                          {requiresAdvancePayment(order) && !order.paymentVerified && (
                            <a
                              href={`https://wa.me/${String(order.customer?.phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(`¡Hola ${order.customer?.name || ''}! Te saludamos de ${storeName}. Por favor compártenos la captura o constancia de tu transferencia por ${order.customer?.paymentMethod} (S/. ${Number(order.grandTotal || 0).toFixed(2)}) para iniciar la preparación de tu pedido #${order.id}. ¡Muchas gracias!`)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="admin-action-btn"
                              style={{
                                textDecoration: 'none',
                                color: 'var(--accent-violet)',
                                background: 'rgba(123, 31, 162, 0.1)',
                                border: '1px solid #7b1fa2',
                                borderRadius: '4px',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                padding: '3px 6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px'
                              }}
                              title="Solicitar comprobante por WhatsApp al cliente"
                            >
                              📸 Pedir Voucher
                            </a>
                          )}

                          {order.status !== 'Entregado' && order.status !== 'Cancelado' && (
                            <button 
                              className="admin-action-btn" 
                              style={{ color: 'var(--danger)' }} 
                              onClick={() => { 
                                if (window.confirm(`⚠️ ¿Estás seguro de que deseas CANCELAR el pedido ${order.id} de ${order.customer.name}?`)) {
                                  handleStatusChange(order, 'Cancelado', `Pedido ${order.id} CANCELADO por ${currentUser?.name}`); 
                                }
                              }}
                              title="Cancelar Pedido"
                            >
                              ✕ Cancelar
                            </button>
                          )}
                          {order.status !== 'Cancelado' && (
                            <button
                              type="button"
                              className="admin-action-btn"
                              style={{ color: 'var(--info)' }}
                              title="Editar Pedido"
                              onClick={() => handleStartEditingOrder(order)}
                            >
                              ✏️ Editar
                            </button>
                          )}
                          <a 
                            href={`https://wa.me/${String(order.customer.phone || '').replace(/\D/g, '')}`} 
                            target="_blank" 
                            rel="noopener noreferrer" 
                            className="admin-action-btn" 
                            style={{ textDecoration: 'none', color: 'var(--success)', textAlign: 'center' }}
                          >
                            💬 Chat
                          </a>
                          {shopConfig?.escposPrintEnabled !== false && (
                            <button
                              type="button"
                              className="admin-action-btn"
                              style={{ color: 'var(--delivery-ink)', fontWeight: 600 }}
                              title="Imprimir ticket térmico ESC/POS (58mm / 80mm)"
                              onClick={() => {
                                printThermalTicket({
                                  type: isDelivery ? 'delivery' : 'comanda',
                                  order,
                                  storeName: storeName || 'Friozo',
                                  storePhone: storePhone || '',
                                  ticketCustomMessage: ticketCustomMessage || ''
                                });
                              }}
                            >
                              🧾 Térmica ESC/POS
                            </button>
                          )}
                          <button
                            type="button"
                            className="admin-action-btn"
                            style={{ color: 'var(--warning)' }}
                            title="Imprimir ticket de comanda para la cocina"
                            onClick={() => {
                              const dateStr = new Date(order.date).toLocaleString('es-PE', { 
                                day: '2-digit', month: '2-digit', year: 'numeric', 
                                hour: '2-digit', minute: '2-digit', second: '2-digit' 
                              });
                              
                              const itemsHtml = order.items.map((item, idx) => {
                                const itemPrice = parseFloat(item.price || 0);
                                const itemQuantity = item.quantity || 1;
                                const itemTotal = itemPrice * itemQuantity;
                                if (item.type === 'custom') {
                                  const scoopsStr = item.scoops ? item.scoops.map(s => typeof s === 'string' ? s : s.name).join(', ') : 'Ninguno';
                                  const toppingsStr = item.toppings && item.toppings.length > 0 ? item.toppings.map(t => typeof t === 'string' ? t : t.name).join(', ') : 'Ninguno';
                                  const syrupStr = item.syrup ? item.syrup.name : 'Ninguna';
                                  return `
                                    <div style="border-bottom: 1px dashed #333; padding: 6px 0; font-family: 'Courier New', Courier, monospace;">
                                      <div style="font-size: 1.05rem; font-weight: bold;">[${idx + 1}] HELADO PERSONALIZADO x ${itemQuantity}</div>
                                      <div style="margin-left: 10px; font-size: 0.9rem; line-height: 1.3;">
                                        • <b>Base:</b> ${item.base ? item.base.name : 'No especificada'}<br/>
                                        • <b>Sabores:</b> ${scoopsStr}<br/>
                                        • <b>Toppings:</b> ${toppingsStr}<br/>
                                        • <b>Salsa:</b> ${syrupStr}<br/>
                                        • <b>Precio:</b> S/. ${itemPrice.toFixed(2)} c/u (Total: S/. ${itemTotal.toFixed(2)})
                                      </div>
                                    </div>
                                  `;
                                } else {
                                  return `
                                    <div style="border-bottom: 1px dashed #333; padding: 6px 0; font-family: 'Courier New', Courier, monospace;">
                                      <div style="font-size: 1.05rem; font-weight: bold;">[${idx + 1}] COMBO/PACK x ${itemQuantity}</div>
                                      <div style="margin-left: 10px; font-size: 0.9rem; line-height: 1.3;">
                                        • <b>Nombre:</b> ${item.name}<br/>
                                        • <b>Contenido:</b> ${item.items || 'Pack promocional'}<br/>
                                        • <b>Precio:</b> S/. ${itemPrice.toFixed(2)} c/u (Total: S/. ${itemTotal.toFixed(2)})
                                      </div>
                                    </div>
                                  `;
                                }
                              }).join('');

                              const printFrame = document.createElement('iframe');
                              printFrame.style.position = 'fixed';
                              printFrame.style.left = '-9999px';
                              printFrame.style.width = '0px';
                              printFrame.style.height = '0px';
                              printFrame.style.border = 'none';
                              document.body.appendChild(printFrame);

                              const doc = printFrame.contentWindow.document;
                              doc.open();
                              doc.write(`
                                <html>
                                  <head>
                                    <title>Comanda - ${order.id}</title>
                                    <style>
                                      @media print {
                                        @page { size: auto; margin: 0mm; }
                                        body { margin: 0; }
                                      }
                                      body { 
                                        font-family: 'Courier New', Courier, monospace; 
                                        width: 260px; 
                                        margin: 0 auto; 
                                        padding: 8px; 
                                        color: #000;
                                        background: #fff;
                                        font-size: 11px;
                                        line-height: 1.3;
                                      }
                                      .header { text-align: center; border-bottom: 2px double #000; padding-bottom: 6px; margin-bottom: 8px; }
                                      .title { font-size: 1.3rem; font-weight: bold; margin: 3px 0; letter-spacing: 1px; }
                                      .section-title { font-size: 0.95rem; font-weight: bold; border-bottom: 1px solid #000; border-top: 1px solid #000; padding: 4px 0; margin-top: 8px; text-align: center; }
                                      .totals-table { width: 100%; border-collapse: collapse; margin-top: 8px; font-family: 'Courier New', Courier, monospace; font-size: 0.9rem; }
                                      .totals-table td { padding: 2px 0; }
                                      .footer { text-align: center; margin-top: 15px; border-top: 1px dashed #000; padding-top: 8px; font-size: 0.8rem; }
                                    </style>
                                  </head>
                                  <body>
                                    <div class="header">
                                      <div style="font-size: 1.15rem; font-weight: bold;">🍦 ${storeName.toUpperCase()} 🍦</div>
                                      <div class="title">PEDIDO: ${order.id}</div>
                                      <div style="font-size: 0.8rem;">Fecha: ${dateStr}</div>
                                    </div>

                                    <div style="margin-bottom: 8px; font-size: 0.9rem; border-bottom: 1px dashed #000; padding-bottom: 6px;">
                                      <b>CLIENTE:</b> ${order.customer.name}<br/>
                                      <b>TELÉFONO:</b> ${order.customer.phone}<br/>
                                      <b>PAGO:</b> ${order.customer.paymentMethod || 'Yape/Plin'}<br/>
                                      <b>DIRECCIÓN:</b> ${order.customer.address}
                                    </div>

                                    <div class="section-title">🍨 DETALLE DEL PEDIDO 🍨</div>
                                    <div style="margin-top: 4px;">
                                      ${itemsHtml}
                                    </div>

                                    <table class="totals-table">
                                      <tr>
                                        <td>Subtotal:</td>
                                        <td style="text-align: right;">S/. ${(order.total || 0).toFixed(2)}</td>
                                      </tr>
                                      ${(order.discount && order.discount > 0) ? `
                                      <tr>
                                        <td>Descuento ${order.couponCode ? `(${order.couponCode})` : ''}:</td>
                                        <td style="text-align: right;">-S/. ${(order.discount || 0).toFixed(2)}</td>
                                      </tr>
                                      ` : ''}
                                      <tr>
                                        <td>Envío:</td>
                                        <td style="text-align: right;">S/. ${(order.deliveryFee || 0).toFixed(2)}</td>
                                      </tr>
                                      <tr style="font-weight: bold; border-top: 1px double #000; font-size: 1rem;">
                                        <td style="padding-top: 4px;">TOTAL A PAGAR:</td>
                                        <td style="text-align: right; padding-top: 4px;">S/. ${(order.grandTotal || 0).toFixed(2)}</td>
                                      </tr>
                                    </table>

                                    <div class="footer">
                                      <div style="font-weight: bold; font-size: 0.85rem; margin-bottom: 4px;">⚠️ ¡ATENCIÓN COCINA / REPARTO!</div>
                                      <div style="margin-bottom: 8px; font-size: 0.75rem;">Mantener cadena de frío. Entregar con máxima higiene.</div>
                                      ${ticketCustomMessage ? `<div style="margin-top: 6px; font-size: 0.8rem; font-style: italic; font-weight: bold; border-top: 1px dashed #000; padding-top: 6px; color: #111;">${sanitizeHTML(ticketCustomMessage)}</div>` : ''}
                                      <div style="margin-top: 8px; font-size: 0.7rem; color: #555;">Impreso desde el panel de Friozo.</div>
                                    </div>
                                  </body>
                                </html>
                              `);
                              doc.close();

                              printFrame.contentWindow.focus();
                              printFrame.contentWindow.print();
                              setTimeout(() => {
                                document.body.removeChild(printFrame);
                              }, 1000);

                              addLog(`Comanda de Cocina impresa para el pedido ${order.id}.`);
                            }}
                          >
                            🖨️ Ticket
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* VISTA DE ENCUESTAS */
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', flexWrap: 'wrap', gap: '10px' }}>
            <h3 style={{ margin: 0 }}>⭐ Encuestas de Satisfacción de Clientes ({filteredSurveys.length})</h3>
            <div style={{ display: 'flex', gap: '5px' }}>
              {['all', 'low', 'high'].map(f => (
                <button
                  key={f}
                  type="button"
                  className={`filter-btn ${ratingFilter === f ? 'active' : ''}`}
                  onClick={() => setRatingFilter(f)}
                  style={{ fontSize: '0.75rem', padding: '5px 10px' }}
                >
                  {f === 'all' && 'Todas'}
                  {f === 'low' && 'Críticas (1-3 🍦)'}
                  {f === 'high' && 'Excelentes (4-5 🍦)'}
                </button>
              ))}
            </div>
          </div>

          {filteredSurveys.length === 0 ? (
            <div className="glass" style={{ padding: '30px', textAlign: 'center', color: 'var(--text-light)' }}>
              <span style={{ fontSize: '3rem', display: 'block', marginBottom: '10px' }}>🍦📋</span>
              <strong>No se encontraron encuestas</strong>
              <p style={{ fontSize: '0.8rem', marginTop: '6px', margin: 0 }}>
                Las opiniones de los clientes aparecerán aquí cuando califiquen su pedido entregado.
              </p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: '15px' }}>
              {filteredSurveys.map(order => {
                const waUrl = buildWhatsAppHref(order.customer?.phone, `Hola ${order.customer?.name || 'cliente'}, nos comunicamos de ${storeName} con relación a tu pedido ${order.id}...`);
                
                const surveyDateStr = order.survey.date 
                  ? new Date(order.survey.date).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) 
                  : 'Reciente';

                return (
                  <div key={order.id} className="glass" style={{ 
                    padding: '15px', 
                    border: `1px solid ${order.survey.rating <= 3 ? 'var(--danger)' : 'var(--success)'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    boxShadow: 'var(--shadow-sm)',
                    position: 'relative'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ color: 'var(--primary-color)', fontSize: '0.95rem' }}>{order.id}</strong>
                      <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>🕒 {surveyDateStr}</span>
                    </div>

                    <div style={{ display: 'flex', gap: '4px', fontSize: '1.2rem', color: 'var(--primary-color)', margin: '2px 0' }}>
                      {[1, 2, 3, 4, 5].map(idx => (
                        <span key={idx} style={{ filter: idx <= order.survey.rating ? 'none' : 'grayscale(100%) opacity(20%)' }}>🍦</span>
                      ))}
                      <strong style={{ fontSize: '0.8rem', color: 'var(--text-dark)', marginLeft: '6px', alignSelf: 'center' }}>
                        ({order.survey.rating}/5)
                      </strong>
                    </div>

                    {order.survey.comment && (
                      <div style={{ 
                        background: 'rgba(0,0,0,0.015)', 
                        padding: '8px 10px', 
                        borderRadius: '6px', 
                        fontSize: '0.8rem', 
                        fontStyle: 'italic', 
                        lineHeight: '1.4', 
                        borderLeft: '2px solid var(--border-color)',
                        color: 'var(--text-dark)'
                      }}>
                        "{order.survey.comment}"
                      </div>
                    )}

                    <div style={{ fontSize: '0.78rem', color: 'var(--text-light)', borderTop: '1px solid rgba(0,0,0,0.05)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      <div>👤 <b>Cliente:</b> {order.customer.name}</div>
                      {order.customer.phone && <div>📞 <b>Teléfono:</b> {order.customer.phone}</div>}
                      <div>📍 <b>Dirección:</b> {order.customer.address}</div>
                      <div>🛵 <b>Estado Pedido:</b> {order.status}</div>
                    </div>

                    {waUrl && (
                      <div style={{ marginTop: 'auto', paddingTop: '10px' }}>
                        <a 
                          href={waUrl} 
                          target="_blank" 
                          rel="noopener noreferrer" 
                          className="btn btn-secondary" 
                          style={{ 
                            width: '100%', 
                            padding: '6px', 
                            fontSize: '0.75rem', 
                            display: 'inline-flex', 
                            alignItems: 'center', 
                            justifyContent: 'center', 
                            gap: '4px', 
                            backgroundColor: '#0E7A5C', 
                            borderColor: '#0E7A5C', 
                            color: 'white',
                            borderRadius: '6px',
                            textDecoration: 'none',
                            fontWeight: '600'
                          }}
                        >
                          💬 Contactar por WhatsApp
                        </a>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal Rápido para Registrar y Asignar Repartidor */}
      {quickDriverModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.65)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999999,
          padding: '16px'
        }}>
          <div style={{
            background: 'var(--bg-secondary, #fff)',
            borderRadius: '14px',
            maxWidth: '460px',
            width: '100%',
            padding: '24px',
            boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
            border: '1px solid var(--border-color)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ margin: 0, fontSize: '1.15rem', color: 'var(--text-dark)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                🛵 Asignar Repartidor a Pedido #{quickDriverModal.order?.id}
              </h3>
              <button
                type="button"
                onClick={() => { setQuickDriverModal(null); setQuickDriverName(''); setQuickDriverPhone(''); }}
                style={{ background: 'transparent', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: 'var(--text-light)' }}
              >
                ✕
              </button>
            </div>

            <div style={{ fontSize: '0.82rem', color: 'var(--text-light)', marginBottom: '16px' }}>
              Cliente: <strong>{quickDriverModal.order?.customer?.name}</strong> · Dirección: {quickDriverModal.order?.customer?.address || 'Por coordinar'}
            </div>

            {/* Si ya hay personal registrado, permitir seleccionar uno rápidamente */}
            {staffUsers.length > 0 && (
              <div style={{ marginBottom: '16px', padding: '12px', background: 'rgba(0,0,0,0.02)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, marginBottom: '6px' }}>
                  Seleccionar colaborador existente:
                </label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <select
                    id="quick-select-existing-driver"
                    defaultValue=""
                    style={{ flex: 1, padding: '8px', borderRadius: '6px', border: '1px solid var(--border-color)', fontSize: '0.85rem' }}
                  >
                    <option value="">-- Seleccionar de la lista --</option>
                    {staffUsers.map(u => (
                      <option key={u.id || u.email} value={u.id || u.email}>
                        {String(u.role || '').toLowerCase().includes('repartidor') ? '🛵 ' : '👤 '}
                        {u.name || u.email} {u.role ? `(${u.role})` : ''} {u.phone ? `· 📞 ${u.phone}` : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '8px 14px', fontSize: '0.8rem', whiteSpace: 'nowrap' }}
                    onClick={() => {
                      const sel = document.getElementById('quick-select-existing-driver');
                      if (sel && sel.value) {
                        handleAssignDriver(quickDriverModal.order, sel.value);
                        setQuickDriverModal(null);
                      } else {
                        alert("Selecciona un colaborador de la lista.");
                      }
                    }}
                  >
                    Asignar
                  </button>
                </div>
              </div>
            )}

            {/* O registrar un nuevo repartidor en 1 paso */}
            <form onSubmit={handleSaveQuickDriver} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--delivery-ink)' }}>
                O registrar nuevo repartidor / motorizado:
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>
                  Nombre completo del motorizado:
                </label>
                <input aria-label="Nombre completo del motorizado"
                  type="text"
                  placeholder="Ej: Carlos Mendoza"
                  value={quickDriverName}
                  onChange={(e) => setQuickDriverName(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', fontSize: '0.85rem' }}
                  required
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, marginBottom: '4px' }}>
                  Celular / WhatsApp para despacho (9 dígitos):
                </label>
                <input aria-label="Celular / WhatsApp para despacho (9 dígitos)"
                  type="tel"
                  placeholder="Ej: 987654321"
                  value={quickDriverPhone}
                  onChange={(e) => setQuickDriverPhone(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', fontSize: '0.85rem' }}
                />
                <small style={{ color: 'var(--text-light)', fontSize: '0.7rem' }}>
                  Permite despacharle la hoja de ruta con 1 toque al WhatsApp y que el cliente lo contacte.
                </small>
              </div>

              <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 1, padding: '10px', fontSize: '0.85rem', fontWeight: 700, background: 'var(--delivery-color, #FF441F)', borderColor: 'var(--delivery-color, #FF441F)' }}
                >
                  ✓ Guardar y Asignar
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '10px 16px', fontSize: '0.85rem' }}
                  onClick={() => { setQuickDriverModal(null); setQuickDriverName(''); setQuickDriverPhone(''); }}
                >
                  Cancelar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
