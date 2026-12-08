import { useEffect, useMemo, useState } from 'react';
import { generateOrderId } from '../../utils/orderId';
import { INITIAL_POPSICLES } from '../../utils/mockData';
import { enabledOrderChannels } from '../../utils/orderChannels';
import { normalizeZones, zoneDeliveryFee } from '../../utils/deliveryZones';
import { getEnabledPaymentMethods, selectPaymentMethod } from '../../utils/paymentMethods';
import {
  buildOrderTrackingUrl,
  buildSmsHref,
  buildWhatsAppHref,
  formatOrderStatusMessage,
  formatTrackingShareMessage,
  normalizeSmsTemplates,
} from '../../utils/orderMessaging';

const cleanDigits = (value) => String(value || '').replace(/\D/g, '');

const createReceiptUuid = () => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

export default function OrderTaker({
  catalog,
  onPlaceOrder,
  showAlert,
  shopConfig,
  orders = [],
  orderContext,
  onBack,
  onCreated,
  deliveryFee = 0,
  freeDeliveryThreshold = 0,
  storeName = 'Friozo',
}) {
  const { bases = [], flavors = [], toppings = [], packs = [], popsicles = [], literConfig = {} } = catalog || {};
  const channels = enabledOrderChannels(shopConfig);

  const availableOrderTypes = useMemo(() => {
    const list = [];
    if (channels.Delivery) {
      list.push({ value: 'Delivery', label: '🛵 Delivery (Llamada / Domicilio)' });
      list.push({ value: 'Llevar', label: '🥡 Para llevar / Recojo en tienda' });
    }
    if (channels.Barra) {
      list.push({ value: 'Barra', label: 'Atención en Barra / Tienda' });
    }
    if (channels.Mesa) {
      list.push({ value: 'Mesa', label: 'Atención en Mesa' });
    }
    if (list.length === 0) {
      list.push({ value: 'Llevar', label: '📞 Pedido por llamada (Recojo)' });
    }
    return list;
  }, [channels.Delivery, channels.Barra, channels.Mesa]);

  const [cart, setCart] = useState([]);
  const [orderType, setOrderType] = useState(() => orderContext?.orderType || availableOrderTypes[0]?.value || 'Delivery');
  const [tableNumber, setTableNumber] = useState(() => (orderContext?.tableNumber ? String(orderContext.tableNumber) : ''));
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerReference, setCustomerReference] = useState('');
  const [selectedZone, setSelectedZone] = useState('');
  const [customDeliveryFee, setCustomDeliveryFee] = useState('');
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState('Efectivo');
  const [paymentMode, setPaymentMode] = useState('al_llegar'); // al_llegar | verificado | por_validar | entregado_ahora
  const [orderNotes, setOrderNotes] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');

  const [activeIceCream, setActiveIceCream] = useState(null);
  const [activeLiter, setActiveLiter] = useState(null);
  const [activeQuantity, setActiveQuantity] = useState(1);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [lastCreatedOrder, setLastCreatedOrder] = useState(null);

  const zones = useMemo(() => normalizeZones(shopConfig?.deliveryZones), [shopConfig?.deliveryZones]);
  const enabledPaymentMethods = useMemo(() => getEnabledPaymentMethods(shopConfig), [shopConfig]);
  const paymentMethod = selectPaymentMethod(selectedPaymentMethod, enabledPaymentMethods);

  useEffect(() => {
    if (orderContext?.orderType) {
      setOrderType(orderContext.orderType);
      setTableNumber(orderContext.tableNumber ? String(orderContext.tableNumber) : '');
      setCustomerName('');
    }
  }, [orderContext]);

  useEffect(() => {
    if (!availableOrderTypes.some(opt => opt.value === orderType)) {
      setOrderType(availableOrderTypes[0]?.value || 'Delivery');
    }
  }, [availableOrderTypes, orderType]);

  useEffect(() => {
    if (paymentMode === 'entregado_ahora' && !['Barra', 'Llevar'].includes(orderType)) {
      setPaymentMode('al_llegar');
    }
  }, [orderType, paymentMode]);

  // Búsqueda automática de cliente recurrente cuando llaman por teléfono
  const matchedCallerOrder = useMemo(() => {
    const digits = cleanDigits(customerPhone);
    if (digits.length < 7) return null;
    const tail = digits.slice(-9);
    const genericNames = new Set(['operador', 'mostrador', 'cliente en barra', 'cliente']);
    const sorted = [...(Array.isArray(orders) ? orders : [])].sort(
      (a, b) => (Date.parse(b?.date) || 0) - (Date.parse(a?.date) || 0)
    );
    return sorted.find(o => {
      const oDigits = cleanDigits(o?.customer?.phone);
      if (oDigits.length < 7) return false;
      const matchesPhone = digits.length >= 9 ? oDigits.slice(-9) === tail : oDigits.endsWith(digits);
      if (!matchesPhone) return false;
      const nameLower = String(o?.customer?.name || '').trim().toLowerCase();
      return Boolean(nameLower) && !genericNames.has(nameLower) && !nameLower.startsWith('mesa ');
    }) || null;
  }, [customerPhone, orders]);

  const handleApplyMatchedCaller = () => {
    if (!matchedCallerOrder?.customer) return;
    const c = matchedCallerOrder.customer;
    if (c.name) setCustomerName(c.name);
    if (c.address && !String(c.address).toLowerCase().startsWith('mesa ')) {
      setCustomerAddress(c.address);
    }
    if (c.reference) setCustomerReference(c.reference);
    if (c.zone && zones.some(z => z.name.toLowerCase() === String(c.zone).toLowerCase())) {
      setSelectedZone(c.zone);
    }
    showAlert?.('Cliente autocompletado', `Datos cargados de ${c.name}.`, 'info');
  };

  const handleRepeatCallerOrder = () => {
    if (!matchedCallerOrder || !Array.isArray(matchedCallerOrder.items) || matchedCallerOrder.items.length === 0) return;
    handleApplyMatchedCaller();
    const cloned = matchedCallerOrder.items.map(it => ({
      ...it,
      price: Math.max(0, Number(it.price) || 0),
      quantity: Math.max(1, Math.round(Number(it.quantity) || 1)),
    }));
    setCart(cloned);
    showAlert?.('Pedido cargado', `Se cargaron ${cloned.length} producto(s) del último pedido de ${matchedCallerOrder.customer?.name || 'este cliente'}.`, 'success');
  };

  const allPopsicles = (popsicles && popsicles.length > 0)
    ? popsicles.filter(p => p.active !== false)
    : INITIAL_POPSICLES;

  const allToppings = (toppings && toppings.length > 0)
    ? toppings.filter(t => t.active !== false)
    : [
        { id: 'topping_fudge', name: 'Fudge de Chocolate', price: 1.5 },
        { id: 'topping_oreo', name: 'Galleta Oreo', price: 1.5 },
        { id: 'topping_mani', name: 'Maní Tostado', price: 1.0 },
        { id: 'topping_chispas', name: 'Chispas de Colores', price: 1.0 }
      ];

  const searchNorm = catalogSearch.trim().toLowerCase();
  const matchesSearch = (text) => !searchNorm || String(text || '').toLowerCase().includes(searchNorm);

  const visibleBases = bases.filter(b => b.active !== false && matchesSearch(b.name));
  const visibleFlavors = flavors.filter(f => f.active !== false && matchesSearch(f.name));
  const visibleToppings = allToppings.filter(t => matchesSearch(t.name));
  const visiblePopsicles = allPopsicles.filter(p => matchesSearch(p.name));
  const visiblePacks = packs.filter(p => p.active !== false && (matchesSearch(p.name) || matchesSearch(p.items)));

  const handleSelectBase = (base) => {
    setActiveLiter(null);
    setActiveIceCream({
      type: 'custom',
      base,
      scoops: [],
      toppings: [],
      overridePrice: ''
    });
    setActiveQuantity(1);
  };

  const handleStartLiterBuilder = () => {
    setActiveIceCream(null);
    setActiveLiter({
      maxFlavors: Math.max(1, Number(literConfig?.maxFlavors) || 3),
      price: Number(literConfig?.price || 28),
      flavors: [],
    });
    setActiveQuantity(1);
  };

  const handleSelectFlavor = (flavor) => {
    if (activeLiter) {
      setActiveLiter(prev => {
        if (!prev) return prev;
        if (prev.flavors.length >= prev.maxFlavors) {
          showAlert?.('Máximo alcanzado', `El pote de 1 litro admite hasta ${prev.maxFlavors} sabores.`, 'info');
          return prev;
        }
        return { ...prev, flavors: [...prev.flavors, flavor] };
      });
      return;
    }
    if (!activeIceCream) {
      showAlert?.('Atención', 'Primero selecciona un envase (Cono, Vaso) o "Armar Pote de 1 Litro" para elegir sabores.', 'warning');
      return;
    }
    setActiveIceCream(prev => ({
      ...prev,
      scoops: [...prev.scoops, flavor]
    }));
  };

  const handleSelectTopping = (topping) => {
    if (!activeIceCream) {
      showAlert?.('Atención', 'Primero selecciona un envase (Cono, Vaso, etc.) para agregarle toppings.', 'warning');
      return;
    }
    setActiveIceCream(prev => ({
      ...prev,
      toppings: [...prev.toppings, topping]
    }));
  };

  const calculateActivePrice = () => {
    if (!activeIceCream) return 0;
    if (activeIceCream.overridePrice !== '' && !isNaN(activeIceCream.overridePrice)) {
      return Number(activeIceCream.overridePrice);
    }
    const basePrice = Number(activeIceCream.base?.price || 0);
    const scoopsPrice = activeIceCream.scoops.reduce((sum, f) => sum + Number(f.price || 0), 0);
    const toppingsPrice = activeIceCream.toppings.reduce((sum, t) => sum + Number(t.price || 0), 0);
    return basePrice + scoopsPrice + toppingsPrice;
  };

  const handleAddActiveToCart = () => {
    if (!activeIceCream || activeIceCream.scoops.length === 0) {
      showAlert?.('Atención', 'Agrega al menos un sabor al envase antes de añadirlo a la cuenta.', 'warning');
      return;
    }
    const price = Math.max(0, Number(calculateActivePrice()) || 0);
    const name = `Helado en ${activeIceCream.base.name} - ${activeIceCream.scoops.length} bola(s)`;
    const qty = Math.max(1, activeQuantity || 1);

    setCart(prev => [...prev, { ...activeIceCream, price, name, quantity: qty }]);
    setActiveIceCream(null);
    setActiveQuantity(1);
    showAlert?.('Añadido', `${qty > 1 ? `${qty}x ` : ''}Helado añadido a la cuenta.`, 'success');
  };

  const handleAddLiterToCart = () => {
    if (!activeLiter || activeLiter.flavors.length === 0) {
      showAlert?.('Atención', 'Elige al menos un sabor para el pote de 1 litro.', 'warning');
      return;
    }
    const qty = Math.max(1, activeQuantity || 1);
    const flavorNames = activeLiter.flavors.map(f => f.name).join(', ');
    const price = Math.max(0, Number(activeLiter.price) || 0);
    const literItem = {
      id: `liter_${Date.now()}`,
      type: 'liter',
      name: `Pote 1 Litro (${flavorNames})`,
      flavors: activeLiter.flavors.map(f => ({ id: f.id, name: f.name })),
      scoops: activeLiter.flavors.map(f => ({ id: f.id, name: f.name })),
      price,
      quantity: qty,
    };
    setCart(prev => [...prev, literItem]);
    setActiveLiter(null);
    setActiveQuantity(1);
    showAlert?.('Añadido', `${qty > 1 ? `${qty}x ` : ''}Pote de 1 Litro añadido a la cuenta.`, 'success');
  };

  const handleAddDirectItem = (item, qty = 1) => {
    setCart(prev => {
      const existingIdx = prev.findIndex(i => i.id === item.id && i.type === item.type && i.name === item.name);
      if (existingIdx >= 0) {
        return prev.map((it, idx) => idx === existingIdx ? { ...it, quantity: (it.quantity || 1) + qty } : it);
      }
      return [...prev, { ...item, price: Number(item.price) || 0, quantity: qty }];
    });
    showAlert?.('Añadido', `${qty > 1 ? `${qty}x ` : ''}${item.name} añadido a la cuenta.`, 'success');
  };

  const handleUpdateItemQuantity = (index, delta) => {
    setCart(prev => prev.map((item, i) => {
      if (i === index) {
        const newQty = (item.quantity || 1) + delta;
        return newQty > 0 ? { ...item, quantity: newQty } : null;
      }
      return item;
    }).filter(Boolean));
  };

  const handleEditItemPrice = (index, newPrice) => {
    setCart(prev => prev.map((item, i) => i === index ? { ...item, price: newPrice } : item));
  };

  const handleRemoveItem = (index) => {
    setCart(prev => prev.filter((_, i) => i !== index));
  };

  const subtotal = Number(
    cart.reduce((sum, item) => sum + (Math.max(0, Number(item.price) || 0) * Math.max(1, Number(item.quantity) || 1)), 0).toFixed(2)
  );

  const rawZoneFee = zones.length > 0 ? zoneDeliveryFee(shopConfig, selectedZone, deliveryFee) : (Number(deliveryFee) || 0);
  const baseShipping = Number.isFinite(rawZoneFee) ? rawZoneFee : (Number(deliveryFee) || 0);
  const qualifiesFreeDelivery = shopConfig?.freeDeliveryEnabled !== false
    && Number(freeDeliveryThreshold) > 0
    && subtotal >= Number(freeDeliveryThreshold)
    && subtotal > 0;
  const autoDeliveryFee = orderType === 'Delivery' ? (qualifiesFreeDelivery ? 0 : baseShipping) : 0;
  const effectiveDeliveryFee = orderType === 'Delivery'
    ? (customDeliveryFee !== '' && Number.isFinite(Number(customDeliveryFee))
      ? Math.max(0, Number(customDeliveryFee))
      : autoDeliveryFee)
    : 0;
  const grandTotal = Number((subtotal + effectiveDeliveryFee).toFixed(2));

  const handleCreateOrder = async () => {
    if (isSavingOrder) return;
    if (cart.length === 0) {
      showAlert?.('Atención', 'Agrega al menos un producto al pedido.', 'warning');
      return;
    }

    const isDelivery = orderType === 'Delivery';
    const isLlevar = orderType === 'Llevar';
    const isMesa = orderType === 'Mesa';
    const cleanName = customerName.trim();
    const phoneDigits = cleanDigits(customerPhone);

    if ((isDelivery || isLlevar) && !cleanName) {
      showAlert?.('Falta nombre', 'Ingresa el nombre del cliente que llama.', 'warning');
      return;
    }
    if (isDelivery && phoneDigits.length < 7) {
      showAlert?.('Falta teléfono', 'Ingresa el teléfono o celular del cliente para poder contactarlo en la entrega.', 'warning');
      return;
    }
    if (isDelivery && zones.length > 0 && !selectedZone) {
      showAlert?.('Falta zona', 'Selecciona la zona de reparto para calcular el envío.', 'warning');
      return;
    }
    if (isDelivery && customerAddress.trim().length < 5) {
      showAlert?.('Falta dirección', 'Escribe la dirección de entrega (mínimo 5 caracteres).', 'warning');
      return;
    }

    const parsedTable = isMesa ? tableNumber : undefined;
    if (isMesa && (!/^[1-9]\d{0,2}$/.test(parsedTable) || Number(parsedTable) > Number(shopConfig?.totalTables || 12))) {
      showAlert?.('Atención', 'Selecciona una mesa válida.', 'warning');
      return;
    }
    if (isMesa && orders.some(o => ['Mesa', 'Mesa_Llevar'].includes(o.customer?.orderType) && String(o.customer?.tableNumber) === parsedTable && o.status !== 'Cancelado' && !o.tablePaid)) {
      showAlert?.('Mesa ocupada', `La mesa ${parsedTable} ya tiene un pedido activo. Agrégale productos desde el monitor.`, 'warning');
      return;
    }

    if (grandTotal === 0) {
      if (!window.confirm('⚠️ El monto total de este pedido es S/ 0.00. ¿Confirmas registrarlo como pedido de cortesía?')) {
        return;
      }
    }

    const isCourtesy = grandTotal === 0;
    const orderId = generateOrderId();
    const submissionKey = createReceiptUuid();
    const now = new Date().toISOString();

    let initialStatus = 'Preparando';
    let paymentVerified = isCourtesy;
    let paymentTiming = isCourtesy ? 'Anticipado' : 'Al llegar';

    if (!isCourtesy) {
      if (paymentMode === 'verificado') {
        initialStatus = 'Preparando';
        paymentVerified = true;
        paymentTiming = 'Anticipado';
      } else if (paymentMode === 'por_validar') {
        initialStatus = 'Por Corroborar';
        paymentVerified = false;
        paymentTiming = 'Anticipado';
      } else if (paymentMode === 'entregado_ahora' && ['Barra', 'Llevar'].includes(orderType)) {
        initialStatus = 'Entregado';
        paymentVerified = true;
        paymentTiming = 'Anticipado';
      } else {
        initialStatus = 'Preparando';
        paymentVerified = false;
        paymentTiming = 'Al llegar';
      }
    }

    const sanitizedItems = cart.map(item => ({
      ...item,
      price: Number(Math.max(0, Number(item.price) || 0).toFixed(2)),
      quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
    }));

    const resolvedAddress = isDelivery
      ? customerAddress.trim()
      : isMesa
        ? `Mesa ${parsedTable}`
        : isLlevar
          ? 'Recojo en tienda (Pedido por llamada)'
          : 'Atención en Barra';

    const cleanNotes = orderNotes.trim();
    const newOrder = {
      id: orderId,
      submissionKey,
      customer: {
        name: cleanName || (isMesa ? `Mesa ${parsedTable}` : 'Cliente en Barra'),
        phone: phoneDigits || 'Operador',
        address: resolvedAddress,
        ...(isDelivery && customerReference.trim() ? { reference: customerReference.trim() } : {}),
        ...(isDelivery && selectedZone ? { zone: selectedZone } : {}),
        ...(cleanNotes ? { notes: cleanNotes } : {}),
        orderType,
        ...(isMesa ? { tableNumber: parsedTable } : {}),
        paymentMethod: isCourtesy ? 'Cortesía/Gratis' : paymentMethod,
        paymentTiming,
      },
      ...(cleanNotes ? { notes: cleanNotes } : {}),
      items: sanitizedItems,
      total: subtotal,
      deliveryFee: Number(effectiveDeliveryFee.toFixed(2)),
      grandTotal,
      status: initialStatus,
      paymentVerified,
      tablePaid: false,
      revision: 1,
      date: now,
      updatedAt: now,
      statusHistory: [{ status: initialStatus, timestamp: now }],
      paymentMethod: isCourtesy ? 'Cortesía/Gratis' : paymentMethod,
      orderType,
      isOperator: true,
    };

    setIsSavingOrder(true);
    try {
      const saved = await onPlaceOrder(newOrder);
      const confirmedOrder = saved && typeof saved === 'object' ? { ...newOrder, ...saved } : newOrder;
      setLastCreatedOrder(confirmedOrder);
      showAlert?.('Pedido registrado', `Pedido #${confirmedOrder.id} guardado (${initialStatus === 'Por Corroborar' ? 'Validando' : initialStatus === 'Entregado' ? 'Entregado' : 'En preparación'}).`, 'success');
      setCart([]);
      setActiveIceCream(null);
      setActiveLiter(null);
      setActiveQuantity(1);
      setCustomerPhone('');
      setCustomerName('');
      setCustomerAddress('');
      setCustomerReference('');
      setCustomDeliveryFee('');
      setOrderNotes('');
      if (onCreated) onCreated(confirmedOrder);
    } catch (error) {
      showAlert?.('No se confirmó el pedido', error.message || 'Revisa la conexión e intenta nuevamente.', 'warning');
    } finally {
      setIsSavingOrder(false);
    }
  };

  const createdPhoneDigits = cleanDigits(lastCreatedOrder?.customer?.phone);
  const createdHasPhone = createdPhoneDigits.length >= 7;
  const createdTrackingUrl = lastCreatedOrder ? buildOrderTrackingUrl(lastCreatedOrder) : '';
  const createdSmsHref = createdHasPhone
    ? buildSmsHref(
        createdPhoneDigits,
        formatOrderStatusMessage({
          template: normalizeSmsTemplates(shopConfig?.smsTemplates)[lastCreatedOrder.status],
          order: lastCreatedOrder,
          status: lastCreatedOrder.status,
          storeName,
        })
      )
    : '';
  const createdWaHref = createdHasPhone
    ? buildWhatsAppHref(createdPhoneDigits, formatTrackingShareMessage({ order: lastCreatedOrder, storeName }))
    : '';

  return (
    <div style={{ padding: '16px', maxWidth: '1240px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {lastCreatedOrder && (
        <div
          role="status"
          style={{
            background: '#ecfdf5',
            border: '2px solid #059669',
            borderRadius: '12px',
            padding: '14px 16px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            color: '#065f46'
          }}
        >
          <div style={{ flex: '1 1 280px' }}>
            <div style={{ fontWeight: 800, fontSize: '0.98rem' }}>
              ✅ Pedido #{lastCreatedOrder.id} registrado ({lastCreatedOrder.customer?.name} · S/ {Number(lastCreatedOrder.grandTotal || 0).toFixed(2)})
            </div>
            <div style={{ fontSize: '0.8rem', marginTop: '3px', color: '#047857' }}>
              Envíale al cliente su código y enlace de seguimiento en vivo con 1 toque:
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {createdSmsHref && (
              <a
                href={createdSmsHref}
                style={{ padding: '7px 12px', borderRadius: '8px', background: '#1d4ed8', color: '#fff', fontWeight: 700, fontSize: '0.8rem', textDecoration: 'none' }}
              >
                📱 Enviar SMS al cliente
              </a>
            )}
            {createdWaHref && (
              <a
                href={createdWaHref}
                target="_blank"
                rel="noopener noreferrer"
                style={{ padding: '7px 12px', borderRadius: '8px', background: '#0E7A5C', color: '#fff', fontWeight: 700, fontSize: '0.8rem', textDecoration: 'none' }}
              >
                💬 Enviar por WhatsApp
              </a>
            )}
            {createdTrackingUrl && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '7px 10px', fontSize: '0.78rem' }}
                onClick={() => {
                  navigator.clipboard?.writeText(createdTrackingUrl)
                    .then(() => showAlert?.('Copiado', 'Enlace de seguimiento copiado al portapapeles.', 'success'))
                    .catch(() => {});
                }}
              >
                📋 Copiar link
              </button>
            )}
            <button
              type="button"
              onClick={() => setLastCreatedOrder(null)}
              style={{ background: 'transparent', border: 'none', color: '#065f46', fontWeight: 800, fontSize: '1.1rem', cursor: 'pointer', padding: '2px 6px' }}
              aria-label="Cerrar confirmación"
            >
              ×
            </button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {/* Columna Izquierda: Datos de la Llamada y Cuenta */}
        <div style={{ flex: '1 1 360px', background: 'var(--bg-secondary)', borderRadius: '12px', padding: '18px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div>
            <h2 style={{ fontSize: '1.18rem', margin: 0 }}>📞 Tomador de Pedidos</h2>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-light)' }}>
              Toma pedidos por llamada telefónica, delivery, recojo en tienda o salón.
            </span>
          </div>

          {orderContext && onBack && (
            <button type="button" className="btn btn-secondary" onClick={onBack} style={{ alignSelf: 'flex-start', padding: '6px 12px', fontSize: '0.8rem' }}>
              ← Volver al monitor
            </button>
          )}

          <div className="form-group" style={{ margin: 0 }}>
            <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Tipo de Atención / Canal</label>
            <select
              aria-label="Tipo de Atención"
              className="form-control"
              value={orderType}
              onChange={(e) => setOrderType(e.target.value)}
            >
              {availableOrderTypes.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>

          {orderType === 'Mesa' && (
            <div className="form-group" style={{ margin: 0 }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Número de mesa</label>
              <select
                aria-label="Número de mesa"
                className="form-control"
                value={tableNumber}
                onChange={e => setTableNumber(e.target.value)}
              >
                <option value="">Selecciona una mesa</option>
                {Array.from({ length: Number(shopConfig?.totalTables) || 12 }, (_, i) => i + 1).map(number => (
                  <option
                    key={number}
                    value={number}
                    disabled={orders.some(o => ['Mesa', 'Mesa_Llevar'].includes(o.customer?.orderType) && String(o.customer?.tableNumber) === String(number) && o.status !== 'Cancelado' && !o.tablePaid)}
                  >
                    Mesa {number}
                  </option>
                ))}
              </select>
            </div>
          )}

          {orderType !== 'Mesa' && (
            <div className="form-group" style={{ margin: 0 }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>
                📞 Teléfono / Celular de quien llama {orderType === 'Delivery' ? '*' : '(opcional)'}
              </label>
              <input
                aria-label="Teléfono del cliente"
                type="tel"
                inputMode="numeric"
                className="form-control"
                placeholder="Ej: 987654321"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
              />
              {matchedCallerOrder && (
                <div style={{
                  marginTop: '6px',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  background: 'rgba(16, 185, 129, 0.1)',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  fontSize: '0.76rem'
                }}>
                  <div style={{ fontWeight: 700, color: 'var(--text-dark)' }}>
                    ✨ Cliente registrado: {matchedCallerOrder.customer?.name}
                    {matchedCallerOrder.customer?.address ? ` · ${matchedCallerOrder.customer.address}` : ''}
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '4px 9px', fontSize: '0.73rem' }}
                      onClick={handleApplyMatchedCaller}
                    >
                      ✓ Autocompletar datos
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '4px 9px', fontSize: '0.73rem' }}
                      onClick={handleRepeatCallerOrder}
                    >
                      🔄 Cargar último pedido
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="form-group" style={{ margin: 0 }}>
            <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>
              Nombre del cliente {['Delivery', 'Llevar'].includes(orderType) ? '*' : '(opcional)'}
            </label>
            <input
              aria-label="Nombre del cliente"
              type="text"
              className="form-control"
              placeholder="Ej: Carlos Mendoza"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
            />
          </div>

          {orderType === 'Delivery' && (
            <>
              {zones.length > 0 && (
                <div className="form-group" style={{ margin: 0 }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Zona de entrega *</label>
                  <select
                    aria-label="Zona de entrega"
                    className="form-control"
                    value={selectedZone}
                    onChange={(e) => {
                      setSelectedZone(e.target.value);
                      setCustomDeliveryFee('');
                    }}
                  >
                    <option value="">Selecciona zona...</option>
                    {zones.map(zone => (
                      <option key={zone.name} value={zone.name}>
                        {zone.name} · {zone.fee > 0 ? `S/ ${zone.fee.toFixed(2)}` : 'Envío gratis'}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="form-group" style={{ margin: 0 }}>
                <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Dirección de entrega *</label>
                <input
                  aria-label="Dirección de entrega"
                  type="text"
                  className="form-control"
                  placeholder="Ej: Av. Perú 345, frente al mercado"
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: '8px' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label style={{ fontSize: '0.78rem', fontWeight: 600 }}>Referencia (opcional)</label>
                  <input
                    aria-label="Referencia de entrega"
                    type="text"
                    className="form-control"
                    placeholder="Ej: Portón verde, 2do piso"
                    value={customerReference}
                    onChange={(e) => setCustomerReference(e.target.value)}
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label style={{ fontSize: '0.78rem', fontWeight: 600 }}>Envío (S/)</label>
                  <input
                    aria-label="Costo de envío"
                    type="number"
                    step="0.50"
                    min="0"
                    className="form-control"
                    placeholder={autoDeliveryFee.toFixed(2)}
                    value={customDeliveryFee}
                    onChange={(e) => setCustomDeliveryFee(e.target.value)}
                  />
                </div>
              </div>
            </>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label style={{ fontSize: '0.78rem', fontWeight: 700 }}>Método de pago</label>
              <select
                aria-label="Método de pago"
                className="form-control"
                value={paymentMethod}
                onChange={(e) => setSelectedPaymentMethod(e.target.value)}
              >
                {enabledPaymentMethods.map(method => (
                  <option key={method} value={method}>{method}</option>
                ))}
              </select>
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              <label style={{ fontSize: '0.78rem', fontWeight: 700 }}>Estado del cobro</label>
              <select
                aria-label="Estado del cobro"
                className="form-control"
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
              >
                <option value="al_llegar">Cobrar al entregar</option>
                <option value="verificado">Pago ya verificado</option>
                <option value="por_validar">Validar pago después</option>
                {['Barra', 'Llevar'].includes(orderType) && (
                  <option value="entregado_ahora">Cobrado y entregado ya</option>
                )}
              </select>
            </div>
          </div>

          <div className="form-group" style={{ margin: 0 }}>
            <label style={{ fontSize: '0.78rem', fontWeight: 600 }}>Nota del pedido / Vuelto (opcional)</label>
            <input
              aria-label="Nota del pedido"
              type="text"
              className="form-control"
              placeholder="Ej: Paga con S/ 50, llevar vuelto · Sin maní"
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
            />
          </div>

          {/* Builder Activo (Envase o Pote 1 Litro) */}
          <div style={{
            marginTop: '4px',
            padding: '12px',
            background: 'var(--bg-primary, #ffffff)',
            borderRadius: '10px',
            border: (activeIceCream || activeLiter) ? '2px solid var(--primary-color)' : '1px dashed var(--border-color)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <h3 style={{ fontSize: '0.92rem', margin: 0, color: 'var(--primary-color)' }}>
                {activeLiter ? `🍨 Armando Pote 1 Litro (máx. ${activeLiter.maxFlavors} sabores)` : '🛠️ Armando Helado Actual'}
              </h3>
              {(activeIceCream || activeLiter) && (
                <button
                  type="button"
                  onClick={() => { setActiveIceCream(null); setActiveLiter(null); }}
                  style={{ background: 'none', border: 'none', color: 'var(--text-light)', fontSize: '0.75rem', cursor: 'pointer', fontWeight: 700 }}
                >
                  Cancelar
                </button>
              )}
            </div>

            {activeLiter ? (
              <div>
                {activeLiter.flavors.length === 0 ? (
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-light)', margin: '0 0 8px 0' }}>
                    Toca los sabores a la derecha (1 a {activeLiter.maxFlavors} sabores).
                  </p>
                ) : (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
                    {activeLiter.flavors.map((f, idx) => (
                      <span
                        key={`${f.id}-${idx}`}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 8px', borderRadius: '999px', background: 'rgba(233, 30, 99, 0.12)', fontSize: '0.76rem', fontWeight: 700 }}
                      >
                        {f.name}
                        <button
                          type="button"
                          onClick={() => setActiveLiter(prev => ({ ...prev, flavors: prev.flavors.filter((_, i) => i !== idx) }))}
                          style={{ border: 'none', background: 'none', cursor: 'pointer', fontWeight: 800, color: 'var(--danger)', padding: 0 }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontWeight: 700, fontSize: '0.8rem' }}>S/.</span>
                    <input
                      type="number"
                      step="0.50"
                      min="0"
                      className="form-control"
                      style={{ width: '72px', padding: '4px 6px', fontSize: '0.84rem' }}
                      value={activeLiter.price}
                      onChange={(e) => setActiveLiter(prev => ({ ...prev, price: e.target.value }))}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '6px 12px', fontSize: '0.82rem', fontWeight: 700 }}
                    onClick={handleAddLiterToCart}
                  >
                    Añadir Litro
                  </button>
                </div>
              </div>
            ) : !activeIceCream ? (
              <p style={{ fontSize: '0.8rem', color: 'var(--text-light)', margin: 0, lineHeight: 1.4 }}>
                Elige un envase a la derecha para armar un helado, o usa los productos directos de 1 toque.
              </p>
            ) : (
              <div>
                <p style={{ margin: '0 0 5px 0', fontSize: '0.86rem', fontWeight: 700 }}>
                  Envase: {activeIceCream.base.name}
                </p>
                <ul style={{ paddingLeft: '18px', margin: '0 0 10px 0', fontSize: '0.8rem', color: 'var(--text-dark)' }}>
                  {activeIceCream.scoops.map((f, i) => (
                    <li key={i}>Sabor: <strong>{f.name}</strong> (+S/ {Number(f.price || 0).toFixed(2)})</li>
                  ))}
                  {activeIceCream.toppings.map((t, i) => (
                    <li key={i}>Topping: <strong>{t.name}</strong> (+S/ {Number(t.price || 0).toFixed(2)})</li>
                  ))}
                </ul>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontWeight: 700, fontSize: '0.82rem' }}>S/.</span>
                    <input
                      type="number"
                      step="0.10"
                      min="0"
                      style={{ width: '68px', padding: '4px 6px', fontSize: '0.85rem' }}
                      className="form-control"
                      placeholder={calculateActivePrice().toFixed(2)}
                      value={activeIceCream.overridePrice !== undefined ? activeIceCream.overridePrice : ''}
                      onChange={(e) => setActiveIceCream(prev => ({ ...prev, overridePrice: e.target.value }))}
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--bg-secondary)' }}>
                      <button
                        type="button"
                        onClick={() => setActiveQuantity(q => Math.max(1, q - 1))}
                        style={{ border: 'none', background: 'transparent', padding: '3px 8px', cursor: 'pointer', fontWeight: 800, color: 'var(--text-dark)' }}
                      >
                        -
                      </button>
                      <span style={{ padding: '0 6px', fontWeight: 800, fontSize: '0.85rem' }}>{activeQuantity}</span>
                      <button
                        type="button"
                        onClick={() => setActiveQuantity(q => q + 1)}
                        style={{ border: 'none', background: 'transparent', padding: '3px 8px', cursor: 'pointer', fontWeight: 800, color: 'var(--primary-color)' }}
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '6px 12px', fontSize: '0.82rem', fontWeight: 700 }}
                      onClick={handleAddActiveToCart}
                    >
                      Añadir {activeQuantity > 1 ? `(${activeQuantity})` : ''}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Ticket de Cuenta */}
          <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '6px' }}>
              <h3 style={{ fontSize: '0.96rem', margin: 0, fontWeight: 700 }}>Ticket de Cuenta ({cart.reduce((s, i) => s + (Number(i.quantity) || 1), 0)})</h3>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  style={{ background: 'none', border: 'none', color: 'var(--danger)', fontSize: '0.75rem', cursor: 'pointer', fontWeight: 600 }}
                >
                  Limpiar todo
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <p style={{ fontSize: '0.82rem', color: 'var(--text-light)', margin: '10px 0' }}>
                No hay productos agregados al pedido.
              </p>
            ) : (
              <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0', fontSize: '0.84rem', maxHeight: '260px', overflowY: 'auto' }}>
                {cart.map((item, idx) => (
                  <li key={idx} style={{ display: 'flex', flexDirection: 'column', padding: '7px 0', borderBottom: '1px dashed var(--border-color)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: 1 }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderRadius: '6px' }}>
                          <button
                            type="button"
                            onClick={() => handleUpdateItemQuantity(idx, -1)}
                            style={{ border: 'none', background: 'transparent', padding: '2px 6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.85rem' }}
                          >
                            -
                          </button>
                          <span style={{ padding: '0 4px', fontWeight: 800, fontSize: '0.82rem' }}>{item.quantity || 1}</span>
                          <button
                            type="button"
                            onClick={() => handleUpdateItemQuantity(idx, 1)}
                            style={{ border: 'none', background: 'transparent', padding: '2px 6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.85rem', color: 'var(--primary-color)' }}
                          >
                            +
                          </button>
                        </div>
                        <span style={{ fontWeight: 600, fontSize: '0.83rem' }}>{item.name}</span>
                      </div>

                      <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-light)' }}>S/.</span>
                        <input
                          type="number"
                          step="0.10"
                          min="0"
                          className="form-control"
                          style={{ width: '60px', padding: '2px 4px', fontSize: '0.82rem', height: 'auto' }}
                          value={item.price}
                          onChange={(e) => handleEditItemPrice(idx, e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(idx)}
                          style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', padding: '0 4px', fontSize: '1.1rem', fontWeight: 'bold' }}
                          title="Eliminar producto"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                    {item.type === 'custom' && (
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-light)', marginTop: '2px', paddingLeft: '8px' }}>
                        {item.scoops?.map(s => (typeof s === 'string' ? s : s.name)).join(', ')}
                        {item.toppings?.length > 0 ? ` + ${item.toppings.map(t => (typeof t === 'string' ? t : t.name)).join(', ')}` : ''}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <div style={{ marginTop: '6px', paddingTop: '10px', borderTop: '2px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {orderType === 'Delivery' && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: 'var(--text-light)' }}>
                    <span>Subtotal productos:</span>
                    <span>S/ {subtotal.toFixed(2)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: 'var(--text-light)' }}>
                    <span>Delivery {qualifiesFreeDelivery && customDeliveryFee === '' ? '(Gratis por monto)' : ''}:</span>
                    <span>S/ {effectiveDeliveryFee.toFixed(2)}</span>
                  </div>
                </>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.18rem', fontWeight: 800 }}>
                <span>TOTAL:</span>
                <span style={{ color: 'var(--primary-color)' }}>S/ {grandTotal.toFixed(2)}</span>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', marginTop: '12px', padding: '12px', fontSize: '0.95rem', fontWeight: 700 }}
              onClick={handleCreateOrder}
              disabled={cart.length === 0 || isSavingOrder || !orderType}
            >
              {isSavingOrder ? 'Guardando pedido…' : '✅ Confirmar y Registrar Pedido'}
            </button>
          </div>
        </div>

        {/* Columna Derecha: Buscador y Catálogo Rápido */}
        <div style={{ flex: '2 1 500px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Buscador instantáneo durante la llamada */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <input
              type="search"
              aria-label="Buscar producto o sabor en el catálogo"
              className="form-control"
              placeholder="🔍 Buscar rápido sabor, paleta, pack o envase mientras hablas con el cliente..."
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              style={{ flex: 1, padding: '10px 12px', fontSize: '0.88rem' }}
            />
            {catalogSearch && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '8px 12px', fontSize: '0.8rem' }}
                onClick={() => setCatalogSearch('')}
              >
                Limpiar
              </button>
            )}
          </div>

          {/* 1. BASES Y POTE DE 1 LITRO */}
          <div>
            <h2 style={{ fontSize: '1.02rem', marginBottom: '8px', color: 'var(--primary-color)', borderBottom: '1px solid var(--border-color)', paddingBottom: '4px', fontWeight: 700 }}>
              1. Selecciona Envase o Pote de 1 Litro
            </h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(115px, 1fr))', gap: '8px' }}>
              {visibleBases.map(b => (
                <button
                  key={b.id}
                  type="button"
                  style={{
                    padding: '9px 6px',
                    background: activeIceCream?.base?.id === b.id ? 'var(--primary-color)' : 'var(--bg-primary, #ffffff)',
                    color: activeIceCream?.base?.id === b.id ? '#fff' : 'inherit',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    textAlign: 'center',
                    transition: 'all 0.15s'
                  }}
                  onClick={() => handleSelectBase(b)}
                >
                  <span style={{ fontSize: '1.35rem', display: 'block', marginBottom: '2px' }}>
                    {b.name.toLowerCase().includes('cono') ? '🍦' : '🍧'}
                  </span>
                  <span style={{ display: 'block', fontWeight: 600, fontSize: '0.78rem', marginBottom: '2px' }}>{b.name}</span>
                  <span style={{ fontSize: '0.74rem', opacity: 0.9 }}>S/ {Number(b.price || 0).toFixed(2)}</span>
                </button>
              ))}
              {literConfig?.active !== false && matchesSearch('litro pote familiar') && (
                <button
                  type="button"
                  style={{
                    padding: '9px 6px',
                    background: activeLiter ? 'var(--primary-color)' : 'color-mix(in srgb, var(--warning) 14%, var(--bg-primary, #ffffff))',
                    color: activeLiter ? '#fff' : 'inherit',
                    border: '1px solid #f59e0b',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    textAlign: 'center'
                  }}
                  onClick={handleStartLiterBuilder}
                >
                  <span style={{ fontSize: '1.35rem', display: 'block', marginBottom: '2px' }}>🍨</span>
                  <span style={{ display: 'block', fontWeight: 700, fontSize: '0.78rem', marginBottom: '2px' }}>Armar 1 Litro</span>
                  <span style={{ fontSize: '0.74rem', fontWeight: 700 }}>S/ {Number(literConfig?.price || 28).toFixed(2)}</span>
                </button>
              )}
            </div>
          </div>

          {/* 2. SABORES */}
          <div style={{ opacity: (activeIceCream || activeLiter) ? 1 : 0.55, transition: 'opacity 0.2s' }}>
            <h2 style={{ fontSize: '1.02rem', marginBottom: '8px', color: 'var(--primary-color)', borderBottom: '1px solid var(--border-color)', paddingBottom: '4px', fontWeight: 700 }}>
              2. Agrega Sabores {activeLiter ? `(Pote 1 Litro: ${activeLiter.flavors.length}/${activeLiter.maxFlavors})` : ''}
            </h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '8px' }}>
              {visibleFlavors.map(f => (
                <button
                  key={f.id}
                  type="button"
                  style={{
                    padding: '8px 6px',
                    background: 'var(--bg-primary, #ffffff)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    cursor: (activeIceCream || activeLiter) ? 'pointer' : 'not-allowed',
                    textAlign: 'center'
                  }}
                  onClick={() => handleSelectFlavor(f)}
                  disabled={!activeIceCream && !activeLiter}
                >
                  <span style={{ display: 'block', fontWeight: 600, fontSize: '0.78rem', marginBottom: '2px' }}>{f.name}</span>
                  <span style={{ color: 'var(--primary-color)', fontSize: '0.74rem', fontWeight: 600 }}>
                    {activeLiter ? 'Incluido' : `+ S/ ${Number(f.price || 0).toFixed(2)}`}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* 3. TOPPINGS PARA EL CONO */}
          <div style={{ opacity: activeIceCream ? 1 : 0.5, transition: 'opacity 0.2s' }}>
            <h2 style={{ fontSize: '1.02rem', marginBottom: '8px', color: 'var(--primary-color)', borderBottom: '1px solid var(--border-color)', paddingBottom: '4px', fontWeight: 700 }}>
              3. Agrega Toppings al Helado
            </h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '8px' }}>
              {visibleToppings.map(t => (
                <button
                  key={t.id}
                  type="button"
                  style={{
                    padding: '8px 6px',
                    background: 'var(--bg-primary, #ffffff)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    cursor: activeIceCream ? 'pointer' : 'not-allowed',
                    textAlign: 'center'
                  }}
                  onClick={() => handleSelectTopping(t)}
                  disabled={!activeIceCream}
                >
                  <span style={{ display: 'block', fontWeight: 600, fontSize: '0.78rem', marginBottom: '2px' }}>{t.name}</span>
                  <span style={{ color: 'var(--primary-color)', fontSize: '0.74rem', fontWeight: 600 }}>+ S/ {Number(t.price || 0).toFixed(2)}</span>
                </button>
              ))}
            </div>
          </div>

          {/* EXTRAS DIRECTOS Y VENTA RÁPIDA EN 1 TOQUE */}
          <div style={{ background: 'rgba(0,0,0,0.02)', padding: '14px', borderRadius: '12px', border: '1px solid var(--border-color)' }}>
            <h2 style={{ fontSize: '1.05rem', marginBottom: '12px', color: 'var(--primary-color)', borderBottom: '2px solid var(--border-color)', paddingBottom: '6px', fontWeight: 800 }}>
              ⚡ Productos Directos en 1 Toque (Packs, Paletas y Express)
            </h2>

            {/* Packs y Combos */}
            {(visiblePacks.length > 0 || literConfig?.active !== false) && (
              <div style={{ marginBottom: '14px' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-dark)', display: 'block', marginBottom: '6px' }}>
                  🎁 Packs, Combos y Litro Rápido
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(135px, 1fr))', gap: '8px' }}>
                  {literConfig?.active !== false && matchesSearch('Helado 1 Litro Familiar') && (
                    <button
                      type="button"
                      style={{ padding: '9px 8px', background: 'color-mix(in srgb, var(--warning) 12%, var(--bg-secondary))', border: '1px solid #fcd34d', borderRadius: '8px', cursor: 'pointer', textAlign: 'center' }}
                      onClick={() => handleAddDirectItem({ id: 'liter', type: 'liter', name: 'Helado 1 Litro Familiar', price: Number(literConfig?.price || 28.0) })}
                    >
                      <span style={{ display: 'block', fontWeight: 700, fontSize: '0.82rem', marginBottom: '3px' }}>🍨 Litro Directo</span>
                      <span style={{ color: 'var(--warning)', fontSize: '0.8rem', fontWeight: 'bold' }}>S/ {Number(literConfig?.price || 28.0).toFixed(2)}</span>
                    </button>
                  )}
                  {visiblePacks.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      style={{ padding: '9px 8px', background: 'color-mix(in srgb, var(--success) 12%, var(--bg-secondary))', border: '1px solid #86efac', borderRadius: '8px', cursor: 'pointer', textAlign: 'center' }}
                      onClick={() => handleAddDirectItem({ id: p.id, type: 'pack', name: 'Pack: ' + p.name, items: p.items || '', price: Number(p.price) })}
                    >
                      <span style={{ display: 'block', fontWeight: 700, fontSize: '0.82rem', marginBottom: '3px' }}>🎁 {p.name}</span>
                      <span style={{ color: 'var(--success)', fontSize: '0.8rem', fontWeight: 'bold' }}>S/ {Number(p.price).toFixed(2)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Paletas Artesanales */}
            {visiblePopsicles.length > 0 && (
              <div style={{ marginBottom: '14px' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-dark)', display: 'block', marginBottom: '6px' }}>
                  🍭 Paletas Artesanales
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '8px' }}>
                  {visiblePopsicles.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      style={{ padding: '9px 8px', background: 'color-mix(in srgb, var(--info) 12%, var(--bg-secondary))', border: '1px solid #93c5fd', borderRadius: '8px', cursor: 'pointer', textAlign: 'center' }}
                      onClick={() => handleAddDirectItem({ id: p.id, type: 'popsicle', name: 'Paleta: ' + p.name, price: Number(p.price || 3.0) })}
                    >
                      <span style={{ display: 'block', fontWeight: 700, fontSize: '0.82rem', marginBottom: '3px' }}>🍭 {p.name}</span>
                      <span style={{ color: 'var(--info)', fontSize: '0.8rem', fontWeight: 'bold' }}>S/ {Number(p.price || 3.0).toFixed(2)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Venta Rápida de Conos Express */}
            {!searchNorm && (
              <div style={{ marginBottom: '14px' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-dark)', display: 'block', marginBottom: '6px' }}>
                  🍦 Conos y Copas Express
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '8px' }}>
                  <button
                    type="button"
                    style={{ padding: '9px 8px', background: 'color-mix(in srgb, var(--warning) 12%, var(--bg-secondary))', border: '1px solid #fdba74', borderRadius: '8px', cursor: 'pointer', textAlign: 'center' }}
                    onClick={() => handleAddDirectItem({ id: 'quick_cono_1', type: 'quick_ice', name: 'Cono Simple (1 Bola)', price: 5.0 })}
                  >
                    <span style={{ display: 'block', fontWeight: 700, fontSize: '0.82rem' }}>🍦 Cono 1 Bola</span>
                    <span style={{ color: 'var(--warning)', fontSize: '0.8rem', fontWeight: 'bold' }}>S/ 5.00</span>
                  </button>
                  <button
                    type="button"
                    style={{ padding: '9px 8px', background: 'color-mix(in srgb, var(--warning) 12%, var(--bg-secondary))', border: '1px solid #fdba74', borderRadius: '8px', cursor: 'pointer', textAlign: 'center' }}
                    onClick={() => handleAddDirectItem({ id: 'quick_cono_2', type: 'quick_ice', name: 'Cono Doble (2 Bolas)', price: 8.0 })}
                  >
                    <span style={{ display: 'block', fontWeight: 700, fontSize: '0.82rem' }}>🍦🍦 Cono 2 Bolas</span>
                    <span style={{ color: 'var(--warning)', fontSize: '0.8rem', fontWeight: 'bold' }}>S/ 8.00</span>
                  </button>
                  <button
                    type="button"
                    style={{ padding: '9px 8px', background: 'color-mix(in srgb, var(--accent-violet) 12%, var(--bg-secondary))', border: '1px solid #f0abfc', borderRadius: '8px', cursor: 'pointer', textAlign: 'center' }}
                    onClick={() => handleAddDirectItem({ id: 'quick_copa_3', type: 'quick_ice', name: 'Copa Artesanal (3 Bolas)', price: 12.0 })}
                  >
                    <span style={{ display: 'block', fontWeight: 700, fontSize: '0.82rem' }}>🍨 Copa 3 Bolas</span>
                    <span style={{ color: 'var(--accent-violet)', fontSize: '0.8rem', fontWeight: 'bold' }}>S/ 12.00</span>
                  </button>
                </div>
              </div>
            )}

            {/* Toppings y Salsas Sueltos */}
            {visibleToppings.length > 0 && (
              <div>
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-dark)', display: 'block', marginBottom: '6px' }}>
                  ✨ Toppings y Salsas Adicionales
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '8px' }}>
                  {visibleToppings.map(t => (
                    <button
                      key={t.id}
                      type="button"
                      style={{ padding: '7px 8px', background: 'var(--bg-primary, #ffffff)', border: '1px solid var(--border-color)', borderRadius: '8px', cursor: 'pointer', textAlign: 'center' }}
                      onClick={() => handleAddDirectItem({ id: t.id, type: 'topping_direct', name: 'Extra: ' + t.name, price: Number(t.price || 1.0) })}
                    >
                      <span style={{ display: 'block', fontWeight: 600, fontSize: '0.78rem' }}>{t.name}</span>
                      <span style={{ color: 'var(--primary-color)', fontSize: '0.74rem', fontWeight: 'bold' }}>+ S/ {Number(t.price || 1.0).toFixed(2)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
