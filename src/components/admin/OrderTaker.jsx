import { useEffect, useMemo, useRef, useState } from 'react';
import './ordertaker.css';
import { generateOrderId, displayOrderCode } from '../../utils/orderId';
import { resolvePopsicles } from '../../utils/popsicleCatalog';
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
const roundMoney = (value) => Math.round((Math.max(0, Number(value) || 0) + Number.EPSILON) * 100) / 100;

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
  const {
    bases = [],
    flavors = [],
    toppings = [],
    packs = [],
    popsicles,
    literConfig = {},
  } = catalog || {};

  const channels = enabledOrderChannels(shopConfig);
  const ticketRef = useRef(null);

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

  // Búsqueda automática de cliente frecuente por teléfono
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
      price: roundMoney(it.price),
      quantity: Math.max(1, Math.round(Number(it.quantity) || 1)),
    }));
    setCart(cloned);
    showAlert?.('Pedido cargado', `Se cargaron ${cloned.length} producto(s) del último pedido de ${matchedCallerOrder.customer?.name || 'este cliente'}.`, 'success');
  };

  const activeBases = bases.filter(b => b && b.active !== false);
  const activeFlavorsList = flavors.filter(f => f && f.active !== false);

  const allPopsicles = resolvePopsicles(popsicles).filter(p => p && p.active !== false);

  const allToppings = toppings && toppings.length > 0
    ? toppings.filter(t => t && t.active !== false)
    : [
        { id: 'topping_fudge', name: 'Fudge de Chocolate', price: 1.5 },
        { id: 'topping_oreo', name: 'Galleta Oreo', price: 1.5 },
        { id: 'topping_mani', name: 'Maní Tostado', price: 1.0 },
        { id: 'topping_chispas', name: 'Chispas de Colores', price: 1.0 },
      ];

  const searchNorm = catalogSearch.trim().toLowerCase();
  const matchesSearch = (text) => !searchNorm || String(text || '').toLowerCase().includes(searchNorm);

  const visibleBases = activeBases.filter(b => matchesSearch(b.name));
  const visibleFlavors = activeFlavorsList.filter(f => matchesSearch(f.name));
  const visibleToppings = allToppings.filter(t => matchesSearch(t.name));
  const visiblePopsicles = allPopsicles.filter(p => matchesSearch(p.name));
  const visiblePacks = packs.filter(p => p && p.active !== false && (matchesSearch(p.name) || matchesSearch(p.items)));

  const literBasePrice = roundMoney(literConfig?.price ?? 16);
  const literMaxFlavors = Math.max(1, parseInt(literConfig?.maxFlavors, 10) || 3);

  // Sabores favoritos de la casa para el botón de Litro Favoritos en 1 toque
  const popularFlavors = activeFlavorsList.filter(f => f.isPopular);
  const houseLiterFlavors = [...popularFlavors, ...activeFlavorsList.filter(f => !popularFlavors.includes(f))]
    .slice(0, Math.min(3, literMaxFlavors));

  // --- ARMADOR DE HELADO (ENVASE O POTE 1 LITRO) ---
  const handleSelectBase = (base) => {
    setActiveLiter(null);
    setActiveIceCream(prev => {
      if (prev?.base?.id === base.id) return prev;
      return {
        type: 'custom',
        base,
        scoops: prev?.scoops || [],
        toppings: prev?.toppings || [],
        overridePrice: '',
      };
    });
    setActiveQuantity(1);
  };

  const handleStartLiterBuilder = () => {
    setActiveIceCream(null);
    setActiveLiter(prev => prev || {
      maxFlavors: literMaxFlavors,
      basePrice: literBasePrice,
      flavors: [],
      toppings: [],
      overridePrice: '',
    });
    setActiveQuantity(1);
  };

  const handleSelectFlavor = (flavor) => {
    if (activeLiter) {
      setActiveLiter(prev => {
        if (!prev) return prev;
        if (prev.flavors.length >= prev.maxFlavors) {
          showAlert?.('Litro completo', `El pote de 1 litro admite hasta ${prev.maxFlavors} sabores. Toca "−" en un sabor elegido si deseas cambiarlo.`, 'info');
          return prev;
        }
        return { ...prev, flavors: [...prev.flavors, flavor] };
      });
      return;
    }

    // Si aún no eligió envase, seleccionamos automáticamente el primer envase disponible para marcar de inmediato
    if (!activeIceCream) {
      const defaultBase = activeBases[0] || { id: 'cono', name: 'Cono', price: 0 };
      setActiveIceCream({
        type: 'custom',
        base: defaultBase,
        scoops: [flavor],
        toppings: [],
        overridePrice: '',
      });
      setActiveQuantity(1);
      return;
    }

    setActiveIceCream(prev => ({
      ...prev,
      scoops: [...prev.scoops, flavor],
    }));
  };

  const handleRemoveOneFlavor = (flavorId) => {
    if (activeLiter) {
      setActiveLiter(prev => {
        if (!prev) return prev;
        const lastIdx = prev.flavors.map(f => String(f.id)).lastIndexOf(String(flavorId));
        if (lastIdx < 0) return prev;
        return { ...prev, flavors: prev.flavors.filter((_, idx) => idx !== lastIdx) };
      });
      return;
    }
    if (activeIceCream) {
      setActiveIceCream(prev => {
        if (!prev) return prev;
        const lastIdx = prev.scoops.map(f => String(f.id)).lastIndexOf(String(flavorId));
        if (lastIdx < 0) return prev;
        return { ...prev, scoops: prev.scoops.filter((_, idx) => idx !== lastIdx) };
      });
    }
  };

  const handleToggleTopping = (topping) => {
    if (activeLiter) {
      setActiveLiter(prev => {
        if (!prev) return prev;
        const exists = prev.toppings.some(t => String(t.id) === String(topping.id));
        return {
          ...prev,
          toppings: exists
            ? prev.toppings.filter(t => String(t.id) !== String(topping.id))
            : [...prev.toppings, topping],
        };
      });
      return;
    }

    if (!activeIceCream) {
      const defaultBase = activeBases[0] || { id: 'cono', name: 'Cono', price: 0 };
      setActiveIceCream({
        type: 'custom',
        base: defaultBase,
        scoops: [],
        toppings: [topping],
        overridePrice: '',
      });
      setActiveQuantity(1);
      return;
    }

    setActiveIceCream(prev => {
      if (!prev) return prev;
      const exists = prev.toppings.some(t => String(t.id) === String(topping.id));
      return {
        ...prev,
        toppings: exists
          ? prev.toppings.filter(t => String(t.id) !== String(topping.id))
          : [...prev.toppings, topping],
      };
    });
  };

  const calculateActiveCustomUnitPrice = () => {
    if (!activeIceCream) return 0;
    if (activeIceCream.overridePrice !== '' && !Number.isNaN(Number(activeIceCream.overridePrice))) {
      return roundMoney(activeIceCream.overridePrice);
    }
    const basePrice = Number(activeIceCream.base?.price || 0);
    const scoopsPrice = activeIceCream.scoops.reduce((sum, f) => sum + Number(f.price || 0), 0);
    const toppingsPrice = activeIceCream.toppings.reduce((sum, t) => sum + Number(t.price || 0), 0);
    return roundMoney(basePrice + scoopsPrice + toppingsPrice);
  };

  const calculateActiveLiterUnitPrice = () => {
    if (!activeLiter) return 0;
    if (activeLiter.overridePrice !== '' && !Number.isNaN(Number(activeLiter.overridePrice))) {
      return roundMoney(activeLiter.overridePrice);
    }
    const base = Number(activeLiter.basePrice ?? literBasePrice);
    const toppingsPrice = (activeLiter.toppings || []).reduce((sum, t) => sum + Number(t.price || 0), 0);
    return roundMoney(base + toppingsPrice);
  };

  const buildDraftCartItem = () => {
    const qty = Math.max(1, activeQuantity || 1);
    if (activeLiter && activeLiter.flavors.length > 0) {
      const unitPrice = calculateActiveLiterUnitPrice();
      const flavorNames = activeLiter.flavors.map(f => f.name).join(', ');
      const toppingSuffix = activeLiter.toppings?.length > 0 ? ` + ${activeLiter.toppings.length} extra(s)` : '';
      return {
        id: `liter_${Date.now()}`,
        type: 'liter',
        name: `Pote 1 Litro (${flavorNames})${toppingSuffix}`,
        flavors: activeLiter.flavors.map(f => ({ id: f.id, name: f.name, price: roundMoney(f.price) })),
        scoops: activeLiter.flavors.map(f => ({ id: f.id, name: f.name, price: roundMoney(f.price) })),
        toppings: (activeLiter.toppings || []).map(t => ({ id: t.id, name: t.name, price: roundMoney(t.price) })),
        price: unitPrice,
        quantity: qty,
      };
    }
    if (activeIceCream && activeIceCream.scoops.length > 0) {
      const unitPrice = calculateActiveCustomUnitPrice();
      return {
        type: 'custom',
        id: `custom_${Date.now()}`,
        base: { id: activeIceCream.base.id, name: activeIceCream.base.name, price: roundMoney(activeIceCream.base.price) },
        scoops: activeIceCream.scoops.map(f => ({ id: f.id, name: f.name, price: roundMoney(f.price) })),
        toppings: activeIceCream.toppings.map(t => ({ id: t.id, name: t.name, price: roundMoney(t.price) })),
        price: unitPrice,
        name: `Helado en ${activeIceCream.base.name} (${activeIceCream.scoops.length} bola${activeIceCream.scoops.length === 1 ? '' : 's'})`,
        quantity: qty,
      };
    }
    return null;
  };

  const handleCommitActiveBuilder = () => {
    if (activeLiter && activeLiter.flavors.length === 0) {
      showAlert?.('Elige sabores', 'Selecciona al menos 1 sabor para el Pote de 1 Litro.', 'warning');
      return null;
    }
    if (activeIceCream && activeIceCream.scoops.length === 0) {
      showAlert?.('Elige sabores', 'Selecciona al menos 1 sabor para el envase.', 'warning');
      return null;
    }
    const built = buildDraftCartItem();
    if (!built) return null;
    setCart(prev => [...prev, built]);
    setActiveIceCream(null);
    setActiveLiter(null);
    setActiveQuantity(1);
    return built;
  };

  // --- PRODUCTOS DIRECTOS EN 1 TOQUE (CON MARCADO Y CONTADOR EN VIVO) ---
  const getDirectItemQty = (id, type) =>
    cart
      .filter(it => String(it.id) === String(id) && it.type === type)
      .reduce((sum, it) => sum + Math.max(1, Number(it.quantity) || 1), 0);

  const handleChangeDirectItem = (item, delta) => {
    const cleanPrice = roundMoney(item.price);
    setCart(prev => {
      const existingIdx = prev.findIndex(i => String(i.id) === String(item.id) && i.type === item.type);
      if (existingIdx >= 0) {
        const nextQty = (Number(prev[existingIdx].quantity) || 1) + delta;
        if (nextQty <= 0) {
          return prev.filter((_, idx) => idx !== existingIdx);
        }
        return prev.map((it, idx) => (idx === existingIdx ? { ...it, quantity: nextQty } : it));
      }
      if (delta > 0) {
        return [...prev, { ...item, price: cleanPrice, quantity: delta }];
      }
      return prev;
    });
  };

  const handleUpdateItemQuantity = (index, delta) => {
    setCart(prev => prev.map((item, i) => {
      if (i === index) {
        const newQty = (Number(item.quantity) || 1) + delta;
        return newQty > 0 ? { ...item, quantity: newQty } : null;
      }
      return item;
    }).filter(Boolean));
  };

  const handleEditItemPrice = (index, rawPrice) => {
    setCart(prev => prev.map((item, i) => (i === index ? { ...item, price: rawPrice } : item)));
  };

  const handleRemoveItem = (index) => {
    setCart(prev => prev.filter((_, i) => i !== index));
  };

  // --- CÁLCULOS EXACTOS Y TRANSPARENTES ---
  const totalCartUnits = cart.reduce((sum, item) => sum + Math.max(1, Math.round(Number(item.quantity) || 1)), 0);
  const subtotal = roundMoney(
    cart.reduce((sum, item) => {
      const unit = roundMoney(item.price);
      const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
      return sum + roundMoney(unit * qty);
    }, 0)
  );

  const rawZoneFee = zones.length > 0 ? zoneDeliveryFee(shopConfig, selectedZone, deliveryFee) : (Number(deliveryFee) || 0);
  const baseShipping = roundMoney(Number.isFinite(rawZoneFee) ? rawZoneFee : (Number(deliveryFee) || 0));
  const qualifiesFreeDelivery = shopConfig?.freeDeliveryEnabled !== false
    && Number(freeDeliveryThreshold) > 0
    && subtotal >= Number(freeDeliveryThreshold)
    && subtotal > 0;

  // Si el ticket está vacío (0 productos), el envío es S/ 0.00 para no mostrar S/ 4.00 en blanco
  const autoDeliveryFee = (orderType === 'Delivery' && cart.length > 0)
    ? (qualifiesFreeDelivery ? 0 : baseShipping)
    : 0;

  const hasManualShipping = customDeliveryFee !== '' && Number.isFinite(Number(customDeliveryFee));
  const effectiveDeliveryFee = (orderType === 'Delivery' && cart.length > 0)
    ? (hasManualShipping ? roundMoney(customDeliveryFee) : autoDeliveryFee)
    : 0;

  const grandTotal = roundMoney(subtotal + effectiveDeliveryFee);

  const pendingDraftItem = buildDraftCartItem();
  const pendingDraftLineTotal = pendingDraftItem ? roundMoney(pendingDraftItem.price * pendingDraftItem.quantity) : 0;
  const previewDraftShipping = (orderType === 'Delivery' && pendingDraftItem)
    ? (hasManualShipping
        ? roundMoney(customDeliveryFee)
        : (shopConfig?.freeDeliveryEnabled !== false && Number(freeDeliveryThreshold) > 0 && pendingDraftLineTotal >= Number(freeDeliveryThreshold) ? 0 : baseShipping))
    : 0;
  const buttonPreviewTotal = (cart.length === 0 && pendingDraftItem)
    ? roundMoney(pendingDraftLineTotal + previewDraftShipping)
    : grandTotal;

  // Contadores de selección para marcar sabores y toppings en las tarjetas
  const selectedFlavorCount = (flavorId) => {
    if (activeLiter) return activeLiter.flavors.filter(f => String(f.id) === String(flavorId)).length;
    if (activeIceCream) return activeIceCream.scoops.filter(f => String(f.id) === String(flavorId)).length;
    return 0;
  };

  const isToppingSelected = (toppingId) => {
    if (activeLiter) return (activeLiter.toppings || []).some(t => String(t.id) === String(toppingId));
    if (activeIceCream) return (activeIceCream.toppings || []).some(t => String(t.id) === String(toppingId));
    return false;
  };

  // --- GUARDAR PEDIDO ---
  const handleCreateOrder = async () => {
    if (isSavingOrder) return;

    let finalCart = cart;
    if (pendingDraftItem) {
      if (finalCart.length === 0) {
        finalCart = [pendingDraftItem];
        setCart(finalCart);
        setActiveIceCream(null);
        setActiveLiter(null);
        setActiveQuantity(1);
      } else if (window.confirm(`Tienes "${pendingDraftItem.name}" (S/ ${pendingDraftLineTotal.toFixed(2)}) listo en el armador. ¿Deseas incluirlo en el pedido antes de guardar?`)) {
        finalCart = [...finalCart, pendingDraftItem];
        setCart(finalCart);
        setActiveIceCream(null);
        setActiveLiter(null);
        setActiveQuantity(1);
      }
    }

    if (finalCart.length === 0) {
      showAlert?.('Pedido vacío', 'Selecciona al menos un producto del catálogo.', 'warning');
      return;
    }

    const isDelivery = orderType === 'Delivery';
    const isLlevar = orderType === 'Llevar';
    const isMesa = orderType === 'Mesa';
    const cleanName = customerName.trim();
    const phoneDigits = cleanDigits(customerPhone);

    if ((isDelivery || isLlevar) && !cleanName) {
      showAlert?.('Falta nombre', 'Ingresa el nombre del cliente que realizó el pedido.', 'warning');
      return;
    }
    if (isDelivery && phoneDigits.length < 7) {
      showAlert?.('Falta teléfono', 'Ingresa el celular del cliente para contactarlo en la entrega.', 'warning');
      return;
    }
    if (isDelivery && zones.length > 0 && !selectedZone) {
      showAlert?.('Falta zona', 'Selecciona la zona de entrega para calcular el envío.', 'warning');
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

    const sanitizedItems = finalCart.map(item => ({
      ...item,
      price: roundMoney(item.price),
      quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
    }));
    const finalSubtotal = roundMoney(
      sanitizedItems.reduce((sum, item) => sum + roundMoney(item.price * item.quantity), 0)
    );
    const finalFreeDelivery = shopConfig?.freeDeliveryEnabled !== false
      && Number(freeDeliveryThreshold) > 0
      && finalSubtotal >= Number(freeDeliveryThreshold)
      && finalSubtotal > 0;
    const finalShipping = isDelivery
      ? (hasManualShipping ? roundMoney(customDeliveryFee) : (finalFreeDelivery ? 0 : baseShipping))
      : 0;
    const finalGrandTotal = roundMoney(finalSubtotal + finalShipping);

    if (finalGrandTotal === 0) {
      if (!window.confirm('⚠️ El monto total de este pedido es S/ 0.00. ¿Confirmas registrarlo como pedido de cortesía?')) {
        return;
      }
    }

    const isCourtesy = finalGrandTotal === 0;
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
      total: finalSubtotal,
      deliveryFee: finalShipping,
      grandTotal: finalGrandTotal,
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
      showAlert?.('Pedido registrado', `Pedido #${displayOrderCode(confirmedOrder.id)} guardado (${initialStatus === 'Por Corroborar' ? 'Validando' : initialStatus === 'Entregado' ? 'Entregado' : 'En preparación'}).`, 'success');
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

  const renderDirectCard = (item, icon, accentColor = 'var(--primary-color)') => {
    const qty = getDirectItemQty(item.id, item.type);
    const selected = qty > 0;
    return (
      <div
        key={`${item.type}-${item.id}`}
        role="button"
        tabIndex={0}
        onClick={() => handleChangeDirectItem(item, 1)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleChangeDirectItem(item, 1);
          }
        }}
        className={`ot-card ${selected ? 'is-selected' : ''}`}
        aria-pressed={selected}
      >
        {selected && <span className="ot-card-badge">✓ {qty}</span>}
        <span className="ot-card-name">{icon} {item.label || item.name}</span>
        {item.subtitle && (
          <span style={{ fontSize: '0.69rem', color: 'var(--text-light)', lineHeight: 1.2 }}>
            {item.subtitle}
          </span>
        )}
        <span className="ot-card-price" style={{ color: selected ? 'var(--primary-color)' : accentColor }}>
          S/ {roundMoney(item.price).toFixed(2)}
        </span>
        {selected && (
          <div className="ot-card-stepper" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="ot-card-step-btn"
              aria-label={`Quitar uno de ${item.label || item.name}`}
              onClick={() => handleChangeDirectItem(item, -1)}
            >
              −
            </button>
            <span style={{ fontSize: '0.76rem', fontWeight: 800, minWidth: '16px' }}>{qty}</span>
            <button
              type="button"
              className="ot-card-step-btn"
              aria-label={`Sumar uno de ${item.label || item.name}`}
              onClick={() => handleChangeDirectItem(item, 1)}
            >
              +
            </button>
          </div>
        )}
      </div>
    );
  };

  const expressCones = [
    { id: 'quick_cono_1', type: 'quick_ice', label: 'Cono 1 Bola', name: 'Cono Simple (1 Bola)', price: 5.0 },
    { id: 'quick_cono_2', type: 'quick_ice', label: 'Cono 2 Bolas', name: 'Cono Doble (2 Bolas)', price: 8.0 },
    { id: 'quick_copa_3', type: 'quick_ice', label: 'Copa 3 Bolas', name: 'Copa Artesanal (3 Bolas)', price: 12.0 },
  ];

  const activeDraftUnitPrice = activeLiter
    ? calculateActiveLiterUnitPrice()
    : activeIceCream
      ? calculateActiveCustomUnitPrice()
      : 0;
  const activeDraftTotal = roundMoney(activeDraftUnitPrice * Math.max(1, activeQuantity || 1));

  return (
    <div className="ot-shell">
      {/* Cabecera compacta */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h2 style={{ fontSize: '1.25rem', margin: 0 }}>📞 Tomador de Pedidos</h2>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-light)' }}>
            Elige primero los productos a la izquierda y completa los datos del cliente en el ticket de la derecha.
          </span>
        </div>
        {orderContext && onBack && (
          <button type="button" className="btn btn-secondary" onClick={onBack} style={{ padding: '6px 14px', fontSize: '0.82rem' }}>
            ← Volver al monitor
          </button>
        )}
      </div>

      {/* Confirmación de pedido recién creado con botones de 1 toque */}
      {lastCreatedOrder && (
        <div role="status" className="ot-banner-created">
          <div style={{ flex: '1 1 260px' }}>
            <div style={{ fontWeight: 800, fontSize: '0.96rem', color: 'var(--text-dark)' }}>
              ✅ Pedido #{displayOrderCode(lastCreatedOrder.id)} registrado ({lastCreatedOrder.customer?.name} · S/ {Number(lastCreatedOrder.grandTotal || 0).toFixed(2)})
            </div>
            <div style={{ fontSize: '0.78rem', marginTop: '2px', color: 'var(--text-light)' }}>
              Envía al cliente su código y seguimiento en vivo:
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {createdSmsHref && (
              <a
                href={createdSmsHref}
                style={{ padding: '7px 12px', borderRadius: '8px', background: '#1d4ed8', color: '#fff', fontWeight: 700, fontSize: '0.8rem', textDecoration: 'none' }}
              >
                📱 Enviar SMS
              </a>
            )}
            {createdWaHref && (
              <a
                href={createdWaHref}
                target="_blank"
                rel="noopener noreferrer"
                style={{ padding: '7px 12px', borderRadius: '8px', background: '#0E7A5C', color: '#fff', fontWeight: 700, fontSize: '0.8rem', textDecoration: 'none' }}
              >
                💬 Enviar WhatsApp
              </a>
            )}
            {createdTrackingUrl && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '7px 10px', fontSize: '0.78rem' }}
                onClick={() => {
                  navigator.clipboard?.writeText(createdTrackingUrl)
                    .then(() => showAlert?.('Copiado', 'Enlace de seguimiento copiado.', 'success'))
                    .catch(() => {});
                }}
              >
                📋 Copiar link
              </button>
            )}
            <button
              type="button"
              onClick={() => setLastCreatedOrder(null)}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-dark)', fontWeight: 800, fontSize: '1.15rem', cursor: 'pointer', padding: '2px 6px' }}
              aria-label="Cerrar confirmación"
            >
              ×
            </button>
          </div>
        </div>
      )}

      <div className="ot-grid">
        {/* ════════════════════════════════════════════════════════════════
            COLUMNA IZQUIERDA (ADELANTE): CATÁLOGO Y ARMADO DE PRODUCTOS
            ════════════════════════════════════════════════════════════════ */}
        <div className="ot-catalog-col">
          {/* Buscador rápido */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <input
              type="search"
              aria-label="Buscar producto o sabor en el catálogo"
              className="form-control"
              placeholder="🔍 Buscar sabor, paleta, pack o envase mientras hablas con el cliente..."
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              style={{ flex: 1, padding: '10px 14px', fontSize: '0.88rem' }}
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

          {/* SECCIÓN ARMADOR: ENVASE O POTE 1 LITRO + SABORES + TOPPINGS */}
          <div className="ot-panel">
            {/* PASO 1: ENVASE O POTE 1 LITRO */}
            <div className="ot-section-head">
              <h3>1. Selecciona Envase o Pote de 1 Litro</h3>
              {(activeIceCream || activeLiter) && (
                <button
                  type="button"
                  onClick={() => { setActiveIceCream(null); setActiveLiter(null); setActiveQuantity(1); }}
                  style={{ background: 'none', border: 'none', color: 'var(--danger)', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                >
                  Reiniciar selección
                </button>
              )}
            </div>

            <div className="ot-cards" style={{ marginBottom: '16px' }}>
              {visibleBases.map(b => {
                const isSelected = activeIceCream?.base?.id === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    className={`ot-card ${isSelected ? 'is-selected-solid' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectBase(b)}
                  >
                    {isSelected && <span className="ot-card-badge">✓</span>}
                    <span style={{ fontSize: '1.35rem', lineHeight: 1 }}>
                      {b.name.toLowerCase().includes('cono') ? '🍦' : '🍧'}
                    </span>
                    <span className="ot-card-name">{b.name}</span>
                    <span className="ot-card-price">S/ {roundMoney(b.price).toFixed(2)}</span>
                  </button>
                );
              })}

              {literConfig?.active !== false && matchesSearch('litro pote familiar') && (
                <button
                  type="button"
                  className={`ot-card ${activeLiter ? 'is-selected-solid' : ''}`}
                  aria-pressed={Boolean(activeLiter)}
                  onClick={handleStartLiterBuilder}
                  style={!activeLiter ? { borderColor: '#f59e0b' } : undefined}
                >
                  {activeLiter && <span className="ot-card-badge">✓</span>}
                  <span style={{ fontSize: '1.35rem', lineHeight: 1 }}>🍨</span>
                  <span className="ot-card-name">Armar 1 Litro</span>
                  <span className="ot-card-price">S/ {literBasePrice.toFixed(2)}</span>
                </button>
              )}
            </div>

            {/* PASO 2: SABORES (SIEMPRE INTERACTIVOS Y CON MARCADO CLARO) */}
            <div className="ot-section-head">
              <h3>
                2. Agrega Sabores{' '}
                {activeLiter
                  ? `(${activeLiter.flavors.length}/${activeLiter.maxFlavors} elegidos)`
                  : activeIceCream?.scoops?.length > 0
                    ? `(${activeIceCream.scoops.length} bola${activeIceCream.scoops.length === 1 ? '' : 's'})`
                    : ''}
              </h3>
              <small>
                {activeLiter
                  ? `El precio base S/ ${literBasePrice.toFixed(2)} cubre hasta ${activeLiter.maxFlavors} sabores`
                  : 'Toca un sabor para marcarlo (puedes repetir bolas)'}
              </small>
            </div>

            <div className="ot-cards-compact" style={{ marginBottom: '16px' }}>
              {visibleFlavors.map(f => {
                const count = selectedFlavorCount(f.id);
                const selected = count > 0;
                const literIsFull = Boolean(activeLiter && activeLiter.flavors.length >= activeLiter.maxFlavors);
                return (
                  <div
                    key={f.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={selected}
                    className={`ot-card ${selected ? 'is-selected' : ''}`}
                    style={literIsFull && !selected ? { opacity: 0.5 } : undefined}
                    onClick={() => handleSelectFlavor(f)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectFlavor(f);
                      }
                    }}
                  >
                    {selected && (
                      <span className="ot-card-badge">
                        ✓ {count > 1 ? `×${count}` : '1'}
                      </span>
                    )}
                    <span className="ot-card-name">{f.name}</span>
                    <span className="ot-card-price">
                      {activeLiter
                        ? (selected ? '✓ Elegido' : literIsFull ? `Máx. ${activeLiter.maxFlavors}` : '+ Elegir sabor')
                        : `+ S/ ${roundMoney(f.price).toFixed(2)}`}
                    </span>
                    {selected && (
                      <div className="ot-card-stepper" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="ot-card-step-btn"
                          aria-label={`Quitar sabor ${f.name}`}
                          onClick={() => handleRemoveOneFlavor(f.id)}
                        >
                          −
                        </button>
                        <span style={{ fontSize: '0.75rem', fontWeight: 800, minWidth: '14px' }}>{count}</span>
                        <button
                          type="button"
                          className="ot-card-step-btn"
                          aria-label={`Repetir sabor ${f.name}`}
                          onClick={() => handleSelectFlavor(f)}
                          disabled={literIsFull}
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* PASO 3: TOPPINGS Y SALSAS (HABILITADO TANTO EN ENVASE COMO EN 1 LITRO, SUMA SU PRECIO REAL) */}
            <div className="ot-section-head">
              <h3>
                3. Agrega Toppings o Salsas al Helado{' '}
                {(() => {
                  const tCount = activeLiter
                    ? (activeLiter.toppings?.length || 0)
                    : (activeIceCream?.toppings?.length || 0);
                  return tCount > 0 ? `(${tCount} marcado${tCount === 1 ? '' : 's'})` : '(Opcional)';
                })()}
              </h3>
              <small>Toca para marcar o desmarcar · Se suma al precio del helado o litro</small>
            </div>

            <div className="ot-cards-compact">
              {visibleToppings.map(t => {
                const selected = isToppingSelected(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={selected}
                    className={`ot-card ${selected ? 'is-selected' : ''}`}
                    onClick={() => handleToggleTopping(t)}
                  >
                    {selected && <span className="ot-card-badge">✓</span>}
                    <span className="ot-card-name">{t.name}</span>
                    <span className="ot-card-price">+ S/ {roundMoney(t.price).toFixed(2)}</span>
                  </button>
                );
              })}
            </div>

            {/* BARRA EN VIVO DEL HELADO O LITRO EN ARMADO (JUSTO DEBAJO DE LOS TOPPINGS) */}
            {(activeIceCream || activeLiter) && (
              <div className="ot-builder-bar">
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: '0.9rem', color: 'var(--primary-color)' }}>
                    {activeLiter
                      ? `🍨 Pote 1 Litro (${activeLiter.flavors.length}/${activeLiter.maxFlavors} sabores)`
                      : `🍦 ${activeIceCream.base.name} (${activeIceCream.scoops.length} bola${activeIceCream.scoops.length === 1 ? '' : 's'})`}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-dark)', marginTop: '2px' }}>
                    {activeLiter ? (
                      <>
                        {activeLiter.flavors.length > 0
                          ? `Sabores: ${activeLiter.flavors.map(f => f.name).join(', ')}`
                          : 'Falta elegir al menos 1 sabor'}
                        {activeLiter.toppings?.length > 0 && ` · Toppings: ${activeLiter.toppings.map(t => t.name).join(', ')}`}
                      </>
                    ) : (
                      <>
                        {activeIceCream.scoops.length > 0
                          ? `Sabores: ${activeIceCream.scoops.map(f => f.name).join(', ')}`
                          : 'Falta elegir al menos 1 sabor'}
                        {activeIceCream.toppings?.length > 0 && ` · Toppings: ${activeIceCream.toppings.map(t => t.name).join(', ')}`}
                      </>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', border: '1px solid var(--border-color)', borderRadius: '8px', background: 'var(--bg-secondary)' }}>
                    <button
                      type="button"
                      onClick={() => setActiveQuantity(q => Math.max(1, q - 1))}
                      style={{ border: 'none', background: 'transparent', padding: '5px 10px', cursor: 'pointer', fontWeight: 800 }}
                      aria-label="Restar cantidad"
                    >
                      −
                    </button>
                    <span style={{ padding: '0 6px', fontWeight: 800, fontSize: '0.86rem' }}>{activeQuantity}</span>
                    <button
                      type="button"
                      onClick={() => setActiveQuantity(q => q + 1)}
                      style={{ border: 'none', background: 'transparent', padding: '5px 10px', cursor: 'pointer', fontWeight: 800, color: 'var(--primary-color)' }}
                      aria-label="Sumar cantidad"
                    >
                      +
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '8px 14px', fontSize: '0.86rem', fontWeight: 800 }}
                    onClick={handleCommitActiveBuilder}
                  >
                    ➕ Añadir al Ticket · S/ {activeDraftTotal.toFixed(2)}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* SECCIÓN 4: PRODUCTOS DIRECTOS EN 1 TOQUE (TODOS MARCAN CANTIDAD SELECCIONADA) */}
          <div className="ot-panel">
            <div className="ot-section-head">
              <h3>⚡ Productos Directos en 1 Toque</h3>
              <small>Cada tarjeta muestra cuántos llevas en el pedido (✓)</small>
            </div>

            {/* Packs, Combos y Litro Rápido */}
            {(visiblePacks.length > 0 || literConfig?.active !== false) && (
              <div style={{ marginBottom: '14px' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-dark)', display: 'block', marginBottom: '6px' }}>
                  🎁 Packs, Combos y Litro Rápido
                </span>
                <div className="ot-cards">
                  {literConfig?.active !== false && matchesSearch('litro rapido favoritos familiar') && (
                    renderDirectCard(
                      {
                        id: 'liter_house_fast',
                        type: 'liter',
                        label: 'Litro Favoritos',
                        subtitle: houseLiterFlavors.length > 0 ? houseLiterFlavors.map(f => f.name).join(' + ') : 'Sabores surtidos',
                        name: houseLiterFlavors.length > 0
                          ? `Pote 1 Litro (${houseLiterFlavors.map(f => f.name).join(', ')})`
                          : 'Helado 1 Litro Familiar',
                        flavors: houseLiterFlavors.map(f => ({ id: f.id, name: f.name })),
                        scoops: houseLiterFlavors.map(f => ({ id: f.id, name: f.name })),
                        price: literBasePrice,
                      },
                      '🍨',
                      '#b45309'
                    )
                  )}
                  {visiblePacks.map(p =>
                    renderDirectCard(
                      {
                        id: p.id,
                        type: 'pack',
                        label: p.name,
                        subtitle: p.items || '',
                        name: `Pack: ${p.name}`,
                        items: p.items || '',
                        price: roundMoney(p.price),
                      },
                      '🎁',
                      'var(--success)'
                    )
                  )}
                </div>
              </div>
            )}

            {/* Paletas Artesanales */}
            {visiblePopsicles.length > 0 && (
              <div style={{ marginBottom: '14px' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-dark)', display: 'block', marginBottom: '6px' }}>
                  🍭 Paletas Artesanales
                </span>
                <div className="ot-cards">
                  {visiblePopsicles.map(p =>
                    renderDirectCard(
                      {
                        id: p.id,
                        type: 'popsicle',
                        label: p.name,
                        name: `Paleta: ${p.name}`,
                        price: roundMoney(p.price || 3.0),
                      },
                      '🍭',
                      'var(--info)'
                    )
                  )}
                </div>
              </div>
            )}

            {/* Conos y Copas Express */}
            {!searchNorm && (
              <div style={{ marginBottom: '14px' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-dark)', display: 'block', marginBottom: '6px' }}>
                  🍦 Conos y Copas Express
                </span>
                <div className="ot-cards">
                  {expressCones.map(ec => renderDirectCard(ec, ec.id === 'quick_copa_3' ? '🍨' : '🍦', '#b45309'))}
                </div>
              </div>
            )}

            {/* Toppings y Salsas Sueltos */}
            {visibleToppings.length > 0 && (
              <div>
                <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-dark)', display: 'block', marginBottom: '6px' }}>
                  ✨ Toppings y Salsas Adicionales (Sueltos)
                </span>
                <div className="ot-cards-compact">
                  {visibleToppings.map(t =>
                    renderDirectCard(
                      {
                        id: t.id,
                        type: 'topping_direct',
                        label: t.name,
                        name: `Extra: ${t.name}`,
                        price: roundMoney(t.price || 1.0),
                      },
                      '✨',
                      'var(--primary-color)'
                    )
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ════════════════════════════════════════════════════════════════
            COLUMNA DERECHA (FIJA/STICKY): TICKET EN VIVO Y DATOS DE LLAMADA
            ════════════════════════════════════════════════════════════════ */}
        <div className="ot-ticket-col" ref={ticketRef}>
          {/* 1. TICKET DE CUENTA EN VIVO ARRIBA PARA VER CADA SUMA AL INSTANTE */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px', marginBottom: '8px' }}>
              <h3 style={{ fontSize: '1rem', margin: 0, fontWeight: 800 }}>
                🧾 Ticket de Cuenta ({totalCartUnits})
              </h3>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  style={{ background: 'none', border: 'none', color: 'var(--danger)', fontSize: '0.76rem', cursor: 'pointer', fontWeight: 700 }}
                >
                  Vaciar ticket
                </button>
              )}
            </div>

            {/* Aviso si tiene un helado o litro listo en el armador pero aún no pulsó Añadir */}
            {pendingDraftItem && (
              <div style={{
                marginBottom: '8px',
                padding: '8px 10px',
                borderRadius: '10px',
                background: 'color-mix(in srgb, var(--warning) 14%, var(--bg-primary))',
                border: '1.5px solid var(--warning)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
                fontSize: '0.76rem'
              }}>
                <div>
                  <strong style={{ display: 'block', color: 'var(--text-dark)' }}>
                    🛠️ En armado: {pendingDraftItem.name}
                  </strong>
                  <span style={{ color: 'var(--text-light)' }}>
                    S/ {pendingDraftLineTotal.toFixed(2)} (aún no sumado al ticket)
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: '5px 10px', fontSize: '0.75rem', fontWeight: 800, whiteSpace: 'nowrap' }}
                  onClick={handleCommitActiveBuilder}
                >
                  + Sumar
                </button>
              </div>
            )}

            {cart.length === 0 ? (
              <p style={{ fontSize: '0.82rem', color: 'var(--text-light)', margin: '6px 0 10px', textAlign: 'center', padding: '12px 8px', borderRadius: '10px', border: '1px dashed var(--border-color)' }}>
                Toca los productos a la izquierda para ir sumándolos aquí.
              </p>
            ) : (
              <ul className="ot-ticket-items">
                {cart.map((item, idx) => {
                  const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
                  const unit = roundMoney(item.price);
                  const lineTotal = roundMoney(unit * qty);
                  const subDetails = [];
                  if (item.type === 'custom' || item.type === 'liter') {
                    const sc = (item.scoops || item.flavors || []).map(s => (typeof s === 'string' ? s : s.name)).filter(Boolean).join(', ');
                    const tp = (item.toppings || []).map(t => (typeof t === 'string' ? t : t.name)).filter(Boolean).join(', ');
                    if (sc) subDetails.push(`Sabores: ${sc}`);
                    if (tp) subDetails.push(`Extras: ${tp}`);
                  }
                  return (
                    <li key={idx} className="ot-ticket-row">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', flexShrink: 0 }}>
                            <button
                              type="button"
                              onClick={() => handleUpdateItemQuantity(idx, -1)}
                              style={{ border: 'none', background: 'transparent', padding: '2px 6px', cursor: 'pointer', fontWeight: 800 }}
                              aria-label="Restar 1"
                            >
                              −
                            </button>
                            <span style={{ padding: '0 4px', fontWeight: 800, fontSize: '0.8rem' }}>{qty}</span>
                            <button
                              type="button"
                              onClick={() => handleUpdateItemQuantity(idx, 1)}
                              style={{ border: 'none', background: 'transparent', padding: '2px 6px', cursor: 'pointer', fontWeight: 800, color: 'var(--primary-color)' }}
                              aria-label="Sumar 1"
                            >
                              +
                            </button>
                          </div>
                          <span style={{ fontWeight: 700, fontSize: '0.81rem', lineHeight: 1.25 }}>{item.name}</span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          <strong style={{ fontSize: '0.85rem', fontVariantNumeric: 'tabular-nums', color: 'var(--text-dark)' }}>
                            S/ {lineTotal.toFixed(2)}
                          </strong>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', padding: '0 3px', fontSize: '1.05rem', fontWeight: 800, lineHeight: 1 }}
                            title="Eliminar producto"
                          >
                            ×
                          </button>
                        </div>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', paddingLeft: '4px' }}>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-light)', flex: 1 }}>
                          {subDetails.join(' · ') || `${qty} × S/ ${unit.toFixed(2)}`}
                        </span>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.7rem', color: 'var(--text-light)' }}>
                          c/u S/
                          <input
                            type="number"
                            step="0.50"
                            min="0"
                            aria-label={`Precio unitario de ${item.name}`}
                            className="form-control"
                            style={{ width: '58px', padding: '1px 4px', fontSize: '0.75rem', height: '22px', textAlign: 'right' }}
                            value={item.price}
                            onChange={(e) => handleEditItemPrice(idx, e.target.value)}
                          />
                        </label>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* RESUMEN EXACTO DE IMPORTES */}
            <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '2px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.83rem', color: 'var(--text-light)', fontVariantNumeric: 'tabular-nums' }}>
                <span>Subtotal productos ({totalCartUnits}):</span>
                <strong>S/ {subtotal.toFixed(2)}</strong>
              </div>

              {orderType === 'Delivery' && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.83rem', color: 'var(--text-light)', gap: '8px' }}>
                  <span>
                    Envío Delivery{' '}
                    {cart.length > 0 && qualifiesFreeDelivery && !hasManualShipping ? (
                      <small style={{ color: 'var(--success)', fontWeight: 700 }}>(Gratis ≥ S/ {Number(freeDeliveryThreshold).toFixed(0)})</small>
                    ) : null}
                  </span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <span>S/</span>
                    <input
                      aria-label="Costo de envío"
                      type="number"
                      step="0.50"
                      min="0"
                      className="form-control"
                      style={{ width: '68px', padding: '2px 6px', fontSize: '0.82rem', height: '26px', textAlign: 'right', fontWeight: 700 }}
                      placeholder={effectiveDeliveryFee.toFixed(2)}
                      value={customDeliveryFee}
                      onChange={(e) => setCustomDeliveryFee(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: '1.22rem', fontWeight: 900, paddingTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                <span>TOTAL A COBRAR:</span>
                <span style={{ color: 'var(--primary-color)' }}>S/ {grandTotal.toFixed(2)}</span>
              </div>
            </div>
          </div>

          {/* 2. DATOS DEL CLIENTE / LLAMADA COMPACTOS Y ORDENADOS */}
          <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <strong style={{ fontSize: '0.86rem', color: 'var(--text-dark)' }}>👤 Datos del Cliente y Pago</strong>

            <div className="form-group" style={{ margin: 0 }}>
              <label style={{ fontSize: '0.76rem', fontWeight: 700 }}>Tipo de Atención / Canal</label>
              <select
                aria-label="Tipo de Atención"
                className="form-control"
                style={{ padding: '7px 10px', fontSize: '0.84rem' }}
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
                <label style={{ fontSize: '0.76rem', fontWeight: 700 }}>Número de mesa</label>
                <select
                  aria-label="Número de mesa"
                  className="form-control"
                  style={{ padding: '7px 10px', fontSize: '0.84rem' }}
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
                <label style={{ fontSize: '0.76rem', fontWeight: 700 }}>
                  📞 Teléfono / Celular de quien llama {orderType === 'Delivery' ? '*' : '(opcional)'}
                </label>
                <input
                  aria-label="Teléfono del cliente"
                  type="tel"
                  inputMode="numeric"
                  className="form-control"
                  style={{ padding: '7px 10px', fontSize: '0.85rem' }}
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
                    fontSize: '0.75rem'
                  }}>
                    <div style={{ fontWeight: 700, color: 'var(--text-dark)' }}>
                      ✨ Cliente frecuente: {matchedCallerOrder.customer?.name}
                      {matchedCallerOrder.customer?.address ? ` · ${matchedCallerOrder.customer.address}` : ''}
                    </div>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '5px' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                        onClick={handleApplyMatchedCaller}
                      >
                        ✓ Usar sus datos
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '4px 8px', fontSize: '0.72rem' }}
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
              <label style={{ fontSize: '0.76rem', fontWeight: 700 }}>
                Nombre del cliente {['Delivery', 'Llevar'].includes(orderType) ? '*' : '(opcional)'}
              </label>
              <input
                aria-label="Nombre del cliente"
                type="text"
                className="form-control"
                style={{ padding: '7px 10px', fontSize: '0.85rem' }}
                placeholder="Ej: Carlos Mendoza"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </div>

            {orderType === 'Delivery' && (
              <>
                {zones.length > 0 && (
                  <div className="form-group" style={{ margin: 0 }}>
                    <label style={{ fontSize: '0.76rem', fontWeight: 700 }}>Zona de entrega *</label>
                    <select
                      aria-label="Zona de entrega"
                      className="form-control"
                      style={{ padding: '7px 10px', fontSize: '0.84rem' }}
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
                  <label style={{ fontSize: '0.76rem', fontWeight: 700 }}>Dirección de entrega *</label>
                  <input
                    aria-label="Dirección de entrega"
                    type="text"
                    className="form-control"
                    style={{ padding: '7px 10px', fontSize: '0.85rem' }}
                    placeholder="Ej: Av. Perú 345, frente al mercado"
                    value={customerAddress}
                    onChange={(e) => setCustomerAddress(e.target.value)}
                  />
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label style={{ fontSize: '0.76rem', fontWeight: 600 }}>Referencia (opcional)</label>
                  <input
                    aria-label="Referencia de entrega"
                    type="text"
                    className="form-control"
                    style={{ padding: '7px 10px', fontSize: '0.84rem' }}
                    placeholder="Ej: Portón verde, 2do piso"
                    value={customerReference}
                    onChange={(e) => setCustomerReference(e.target.value)}
                  />
                </div>
              </>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 700 }}>Método de pago</label>
                <select
                  aria-label="Método de pago"
                  className="form-control"
                  style={{ padding: '7px 8px', fontSize: '0.82rem' }}
                  value={paymentMethod}
                  onChange={(e) => setSelectedPaymentMethod(e.target.value)}
                >
                  {enabledPaymentMethods.map(method => (
                    <option key={method} value={method}>{method}</option>
                  ))}
                </select>
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 700 }}>Estado del cobro</label>
                <select
                  aria-label="Estado del cobro"
                  className="form-control"
                  style={{ padding: '7px 8px', fontSize: '0.82rem' }}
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
              <label style={{ fontSize: '0.75rem', fontWeight: 600 }}>Nota / Vuelto (opcional)</label>
              <input
                aria-label="Nota del pedido"
                type="text"
                className="form-control"
                style={{ padding: '7px 10px', fontSize: '0.84rem' }}
                placeholder="Ej: Paga con S/ 50, llevar vuelto · Sin maní"
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
              />
            </div>

            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', marginTop: '6px', padding: '12px', fontSize: '0.95rem', fontWeight: 800 }}
              onClick={handleCreateOrder}
              disabled={(cart.length === 0 && !pendingDraftItem) || isSavingOrder || !orderType}
            >
              {isSavingOrder
                ? 'Guardando pedido…'
                : `✅ Confirmar Pedido · S/ ${buttonPreviewTotal.toFixed(2)}`}
            </button>
          </div>
        </div>
      </div>

      {/* Barra flotante en móviles para saltar directo al ticket */}
      {(totalCartUnits > 0 || pendingDraftItem) && (
        <button
          type="button"
          className="ot-mobile-jump"
          onClick={() => ticketRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}
        >
          <span>🧾 Ver Ticket ({totalCartUnits + (pendingDraftItem ? pendingDraftItem.quantity : 0)} prod.)</span>
          <span>S/ {buttonPreviewTotal.toFixed(2)} →</span>
        </button>
      )}
    </div>
  );
}
