import { useState, useEffect, useRef } from 'react';
import Icon from './Icon';
import { findZone, normalizeZones, zoneDeliveryFee } from '../utils/deliveryZones';
import CartItemPreview from './CartItemPreview';
import './checkout.css';
import { generateOrderId, trackingCode } from '../utils/orderId';
import { getEnabledPaymentMethods, selectPaymentMethod, operationCodePolicy, operationCodeError } from '../utils/paymentMethods';
import { buildWhatsAppHref } from '../utils/orderMessaging';
import { sanitizeHTML, sanitizeText } from '../utils/security';
import { checkoutDigest, forgetCustomer, readCustomer, rememberCustomer } from '../utils/checkoutPrivacy';
import { addCartItem, checkoutStorage, checkoutTotals } from '../utils/checkout';
import { enabledOrderChannels, isOrderTypeEnabled, preferredOrderType } from '../utils/orderChannels';
import { validateOrderInput } from '../utils/orderValidation';
import { checkCoupon } from '../utils/apiClient';
import { suggestFreeDeliveryCloser, suggestPack } from '../utils/cartSuggestions';
import { quickScoopItem } from '../utils/dessert';

const FIELD_IDS = { zone: 'checkout-zone', name: 'checkout-name', phone: 'checkout-phone', address: 'checkout-address', table: 'checkout-table', operationCode: 'operation-code' };

export default function Cart({ 
  cart, 
  onUpdateQuantity, 
  onRemoveFromCart, 
  onEditItem,
  onPlaceOrder,
  appliedCoupon = null,
  setAppliedCoupon,
  deliveryFee = 0, 
  setView, 
  onAddToCart, 
  flavors = [], 
  bases = [],
  packs = [],
  popsicles = [],
  freeDeliveryThreshold, 
  freeDeliveryEnabled = true, 
  storePhone, 
  storeName, 
  whatsappGreeting, 
  whatsappFooter, 
  cartRecommendedPack, 
  literConfig, 
  showAlert, 
  shopOpen = true, 
  tableOrdersEnabled = false, 
  tableNumber = null, 
  occupiedTables = [], 
  shopConfig, 
  trackEvent,
  toppings = [],
  onRestoreItem
}) {
  const alert = (msg) => {
    if (showAlert) {
      const isError = msg.toLowerCase().includes('error') || msg.toLowerCase().includes('falló') || msg.toLowerCase().includes('vacío') || msg.toLowerCase().includes('incompletos') || msg.toLowerCase().includes('campos') || msg.toLowerCase().includes('inválido');
      const isSuccess = msg.toLowerCase().includes('éxito') || msg.toLowerCase().includes('aplicado');
      const type = isError ? 'warning' : isSuccess ? 'success' : 'info';
      const title = isError ? 'Atención' : isSuccess ? '¡Listo!' : 'Información';
      showAlert(title, msg, type);
    } else {
      window.alert(msg);
    }
  };

  const [saved] = useState(() => tableNumber ? null : readCustomer());
  const [remember, setRemember] = useState(Boolean(saved));
  const [name, setName] = useState(saved?.name || '');
  const [phone, setPhone] = useState(saved?.phone || '');
  const [address, setAddress] = useState(saved?.address || '');
  const [reference, setReference] = useState('');
  const [gps, setGps] = useState(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [cashBill, setCashBill] = useState('');
  const [selectedPaymentMethod, setPaymentMethod] = useState('Yape'); // Yape, Plin, Efectivo, Transferencia, Tarjeta
  const [paymentTiming, setPaymentTiming] = useState('Al llegar');
  const [morePayments, setMorePayments] = useState(false);
  const enabledPaymentMethods = getEnabledPaymentMethods(shopConfig);
  const paymentMethod = selectPaymentMethod(selectedPaymentMethod, enabledPaymentMethods);
  // Two levels: the two methods most people use, the rest one tap away.
  const primaryPayments = (() => {
    const common = enabledPaymentMethods.filter(m => m === 'Yape' || m === 'Efectivo');
    return common.length ? common : enabledPaymentMethods.slice(0, 2);
  })();
  const showAllPayments = morePayments || !primaryPayments.includes(paymentMethod);
  const shownPayments = showAllPayments ? enabledPaymentMethods : primaryPayments;
  const hiddenPayments = enabledPaymentMethods.filter(m => !shownPayments.includes(m));
  const [operationCode, setOperationCode] = useState('');
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [sendToWhatsApp, setSendToWhatsApp] = useState(shopConfig?.defaultWhatsAppEnabled ?? false);
  const [fieldErrors, setFieldErrors] = useState({});
  const clearFieldError = field => setFieldErrors(current => (current[field] ? { ...current, [field]: undefined } : current));

  // Determinar si el método de pago es digital/previo (requiere código de operación)
  const DIGITAL_PAYMENT_METHODS = ['Yape', 'Plin', 'Transferencia', 'Transferencia Bancaria', 'BCP', 'Interbank', 'BBVA', 'Lukita'];
  const isDigitalPayment = DIGITAL_PAYMENT_METHODS.some(m => paymentMethod.toLowerCase().includes(m.toLowerCase()));
  const codePolicy = operationCodePolicy(shopConfig, paymentMethod, paymentTiming);
  const { visible: showOpCodeField, required: requireOpCode } = codePolicy;

  // Extras are the toppings the owner priced in the panel: never a hardcoded price.
  const extraItems = (Array.isArray(toppings) ? toppings : [])
    .filter(t => t && t.id && t.active !== false && Number(t.price) > 0)
    .slice(0, 4)
    .map(t => ({ id: t.id, name: t.name, price: Number(t.price) }));
  const [submitError, setSubmitError] = useState(null);
  const [lastRemoved, setLastRemoved] = useState(null);
  useEffect(() => {
    if (!lastRemoved) return undefined;
    const timer = setTimeout(() => setLastRemoved(null), 7000);
    return () => clearTimeout(timer);
  }, [lastRemoved]);
  const removeItem = (index) => {
    const item = cart[index];
    if (!item) return;
    onRemoveFromCart(index);
    setLastRemoved({ item, index });
  };
  const undoRemove = () => {
    if (!lastRemoved) return;
    if (onRestoreItem) onRestoreItem(lastRemoved.item, lastRemoved.index);
    else onAddToCart(lastRemoved.item);
    setLastRemoved(null);
  };
  const undoBar = lastRemoved && (
    <div className="cart-undo" role="status">
      <span>Quitaste {lastRemoved.item.name}.</span>
      <button type="button" onClick={undoRemove}>Deshacer</button>
    </div>
  );

  const formatPhoneDisplay = (raw) => {
    const digits = String(raw || '').replace(/\D/g, '');
    const clean = digits.length === 11 && digits.startsWith('51') ? digits.slice(2) : digits;
    if (clean.length === 9) {
      return `${clean.slice(0, 3)} ${clean.slice(3, 6)} ${clean.slice(6)}`;
    }
    return clean;
  };

  const handleCopyStorePhone = () => {
    const raw = String(storePhone || '').replace(/\D/g, '');
    if (!raw) return;
    const numToCopy = raw.length === 11 && raw.startsWith('51') ? raw.slice(2) : raw;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(numToCopy);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 2200);
    } else {
      alert(`Número para ${paymentMethod}: ${numToCopy}`);
    }
  };

  const handleAddImpulseItem = (item) => {
    if (!shopOpen) return;
    onAddToCart({
      type: 'extra',
      id: item.id,
      name: item.name,
      price: item.price,
      quantity: 1,
      image: ''
    });
  };

  // Módulo de Mesas
  const channels = enabledOrderChannels(shopConfig);
  const [orderType, setOrderType] = useState(() => {
    return preferredOrderType(shopConfig, tableNumber);
  });
  const [localTableNumber, setLocalTableNumber] = useState(tableNumber || '');
  const needsTable = orderType === 'Mesa' || orderType === 'Mesa_Llevar';
  useEffect(() => {
    if (!isOrderTypeEnabled(shopConfig, orderType)) setOrderType(preferredOrderType(shopConfig, tableNumber));
  }, [shopConfig, orderType, tableNumber]);

  // Estados para Cupones de Descuento
  const [couponInput, setCouponInput] = useState('');
  const [couponExpanded, setCouponExpanded] = useState(Boolean(appliedCoupon));
  const [couponError, setCouponError] = useState('');



  // Delivery by zone when the shop set zones (same rule the server and the WhatsApp bot use)
  const deliveryZones = normalizeZones(shopConfig?.deliveryZones);
  const [deliveryZone, setDeliveryZone] = useState(() => findZone(deliveryZones, saved?.zone)?.name || '');
  const zoneFee = zoneDeliveryFee(shopConfig, deliveryZone, deliveryFee);
  const zoneMissing = orderType === 'Delivery' && deliveryZones.length > 0 && !Number.isFinite(zoneFee);

  const pricing = { deliveryFee: zoneFee, freeDeliveryEnabled, freeDeliveryThreshold, orderType, coupon: appliedCoupon };
  const { subtotal: cartSubtotal, freeDelivery: isFreeDelivery, shipping: activeDeliveryFee, discount, total } = checkoutTotals(cart, pricing);

  const missingForFreeDelivery = Math.max(0, Number(freeDeliveryThreshold || 0) - cartSubtotal);

  const [checkingCoupon, setCheckingCoupon] = useState(false);
  // The server checks the code; the order API checks it again when the order is saved.
  const handleApplyCoupon = async (e) => {
    e.preventDefault();
    setCouponError('');
    if (!couponInput.trim() || checkingCoupon) return;

    const code = couponInput.trim().toUpperCase();
    setCheckingCoupon(true);
    const result = await checkCoupon(code);
    setCheckingCoupon(false);
    if (result.coupon) {
      setAppliedCoupon(result.coupon);
      setCouponInput('');
    } else {
      setCouponError(result.error);
      setAppliedCoupon(null);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponError('');
  };

  const handleLocateCustomer = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation || locatingGps) return;
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGps({ lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) });
        setLocatingGps(false);
      },
      () => {
        setLocatingGps(false);
        alert('No pudimos leer tu GPS. Puedes indicar tu referencia escrita para el repartidor.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  // InitiateCheckout tracking
  const initiatedRef = useRef(false);
  const pendingSubmissionRef = useRef((() => {
    try { return JSON.parse(checkoutStorage.getItem('pending_order_submission')); }
    catch { return null; }
  })());
  useEffect(() => {
    if (!initiatedRef.current && trackEvent && cart && cart.length > 0) {
      initiatedRef.current = true;
      trackEvent('InitiateCheckout', {
        value: cartSubtotal,
        items: cart
      });
    }
  }, [trackEvent, cart, cartSubtotal]);

  // Devuelve los datos listos para enviar, o marca el primer campo con error.
  const prepareCheckout = () => {
    const cleanAddress = sanitizeHTML(address);
    let finalAddress = cleanAddress;
    if (orderType === 'Mesa') {
      finalAddress = `Mesa ${localTableNumber}`;
    } else if (orderType === 'Mesa_Llevar') {
      finalAddress = `Mesa ${localTableNumber} (Para Llevar)`;
    } else if (orderType === 'Barra') {
      finalAddress = `Recojo en Barra`;
    } else if (orderType === 'Llevar') {
      finalAddress = `Recojo en Tienda / Llevar`;
    }

    // Obtener valores finales con fallback si el cliente está en mesa y dejó los campos vacíos
    const rawName = (needsTable && !name.trim()) ? `Cliente Mesa ${localTableNumber || tableNumber}` : name.trim();
    const rawPhone = (needsTable && !phone.trim()) ? `Mesa` : phone.trim();

    const finalName = sanitizeHTML(rawName);
    const finalPhone = rawPhone.replace(/[^0-9A-Za-z+\s-]/g, '').trim();

    // Mismas reglas que valida el servidor, con el mensaje junto al campo.
    const activeMesaNumber = needsTable ? (localTableNumber || tableNumber) : null;
    const validation = validateOrderInput({
      name: finalName,
      phone: finalPhone,
      address: finalAddress,
      orderType,
      needsTable,
      tableNumber: activeMesaNumber,
      cart,
      paymentMethod,
      occupiedTables,
    });
    const codeError = operationCodeError(codePolicy, operationCode);
    if (codeError) validation.errors.operationCode = codeError;
    if (!validation.isValid || codeError) {
      setFieldErrors(validation.errors);
      const firstField = Object.keys(FIELD_IDS).find(field => validation.errors[field]);
      const input = firstField && document.getElementById(FIELD_IDS[firstField]);
      if (input) {
        input.focus();
        input.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      } else {
        alert(Object.values(validation.errors)[0]);
      }
      return null;
    }
    setFieldErrors({});
    return { finalName, finalPhone, finalAddress, activeMesaNumber };
  };

  const friendlyOrderError = (err) => {
    const raw = String(err?.message || '');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'Parece que no tienes conexión a internet.';
    if (/failed to fetch|network|load failed|timeout|abort|econn|\b5\d\d\b/i.test(raw)) return 'No logramos comunicarnos con la tienda.';
    if (raw && raw.length <= 160 && /[áéíóúñ¿¡]|\b(tu|pedido|precio|cupón|tienda|delivery)\b/i.test(raw) && !/error:|exception|undefined|null|stack/i.test(raw)) return raw;
    return 'Algo falló al registrar tu pedido.';
  };

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    if (isSubmitting || submittingRef.current) return;
    setSubmitError(null);
    let fallbackWhatsApp = '';
    if (!isOrderTypeEnabled(shopConfig, orderType)) {
      alert('Este canal de atención no está disponible. Elige otro antes de confirmar.');
      return;
    }
    
    if (cart.length === 0) {
      alert("El carrito está vacío.");
      return;
    }

    if (zoneMissing) {
      setFieldErrors({ zone: 'Elige tu zona para calcular el delivery.' });
      document.getElementById(FIELD_IDS.zone)?.focus();
      return;
    }
    const prepared = prepareCheckout();
    if (!prepared) return;
    const { finalName, finalPhone, finalAddress, activeMesaNumber } = prepared;

    try {
      submittingRef.current = true;
      setIsSubmitting(true);
      const sanitizedOpCode = showOpCodeField ? operationCode : '';
      const cleanReference = orderType === 'Delivery' ? sanitizeText(reference, 200) : '';
      const cashNote = paymentMethod === 'Efectivo' && !needsTable && Number(cashBill) > total
        ? `Paga en efectivo con S/ ${Number(cashBill).toFixed(2)} (llevar vuelto de S/ ${(Number(cashBill) - total).toFixed(2)})`
        : '';
      const effectivePaymentTiming = (paymentMethod === 'Efectivo' || paymentMethod === 'Tarjeta') ? 'Al llegar' : paymentTiming;
      const submissionFingerprint = await checkoutDigest(JSON.stringify({
        cart,
        name: finalName,
        phone: finalPhone,
        address: finalAddress,
        reference: cleanReference,
        ...(orderType === 'Delivery' && deliveryZones.length ? { zone: deliveryZone } : {}),
        ...(appliedCoupon ? { coupon: appliedCoupon.code } : {}),
        orderType,
        tableNumber: activeMesaNumber,
        paymentMethod,
        paymentTiming: effectivePaymentTiming,
        operationCode: sanitizedOpCode,
        cashNote,
        gps: orderType === 'Delivery' ? gps : null,
        total,
      }));
      if (!pendingSubmissionRef.current || pendingSubmissionRef.current.fingerprint !== submissionFingerprint || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pendingSubmissionRef.current.key)) {
        pendingSubmissionRef.current = {
          id: generateOrderId(),
          key: globalThis.crypto.randomUUID(),
          fingerprint: submissionFingerprint,
        };
        checkoutStorage.setItem('pending_order_submission', JSON.stringify(pendingSubmissionRef.current));
      }
      let orderId = pendingSubmissionRef.current.id;
      const newOrder = {
        id: orderId,
        submissionKey: pendingSubmissionRef.current.key,
        customer: { 
          name: finalName, 
          phone: finalPhone, 
          address: finalAddress, 
          ...(cleanReference ? { reference: cleanReference } : {}),
          ...(orderType === 'Delivery' && gps ? { gps } : {}),
          ...(cashNote ? { notes: cashNote } : {}),
          paymentMethod,
          paymentTiming: effectivePaymentTiming,
          operationCode: sanitizedOpCode || undefined,
          orderType,
          tableNumber: activeMesaNumber,
          ...(orderType === 'Delivery' && deliveryZones.length ? { zone: findZone(deliveryZones, deliveryZone)?.name || '' } : {})
        },
        items: [...cart],
        total: cartSubtotal,
        deliveryFee: activeDeliveryFee,
        discount: discount,
        couponCode: appliedCoupon ? appliedCoupon.code : null,
        grandTotal: total,
        status: 'Por Corroborar',
        statusHistory: [
          { status: 'Por Corroborar', timestamp: new Date().toISOString() }
        ],
        date: new Date().toISOString()
      };

      // Formatear Mensaje de WhatsApp
      const itemsText = cart.map(item => {
        let detailsText = '';
        if (item.type === 'custom') {
          const scoops = item.scoops.map(s => typeof s === 'string' ? s : s.name).join(', ');
          const toppings = item.toppings.map(t => typeof t === 'string' ? t : t.name).join(', ');
          const syrup = item.syrup ? item.syrup.name : '';
          detailsText = ` (${scoops}${toppings ? ` + ${toppings}` : ''}${syrup ? ` + Salsa ${syrup}` : ''})`;
        } else if (item.type === 'liter') {
          const scoops = item.scoops.map(s => typeof s === 'string' ? s : s.name).join(', ');
          detailsText = ` (Sabores: ${scoops})`;
        }
        return `${item.quantity}x ${item.name}${detailsText}`;
      }).join('\n');

      const couponLine = appliedCoupon ? `\n*Cupón:* ${appliedCoupon.code} (-S/ ${discount.toFixed(2)})` : '';
      let destLine = `*Dirección:* ${finalAddress}${cleanReference ? ` (${cleanReference})` : ''}`;
      if (orderType === 'Mesa') {
        destLine = `*Mesa:* ${activeMesaNumber} (Consumo Local)`;
      } else if (orderType === 'Mesa_Llevar') {
        destLine = `*Mesa:* ${activeMesaNumber} (Para Llevar)`;
      } else if (orderType === 'Barra') {
        destLine = `*Pedido:* Directo en Barra`;
      } else if (orderType === 'Llevar') {
        destLine = `*Pedido:* Recojo en Tienda / Llevar`;
      }
      const gpsLine = orderType === 'Delivery' && gps ? `\n*Ubicación GPS:* https://www.google.com/maps?q=${gps.lat},${gps.lng}` : '';
      const cashNoteLine = cashNote ? `\n*Nota:* ${cashNote}` : '';
      const trackerLink = `\n\n*Sigue tu pedido en vivo aquí:*\n${window.location.origin}${window.location.pathname}?track=${encodeURIComponent(orderId)}`;
      let whatsappMessage = `${whatsappGreeting}\n\n*Código:* ${trackingCode(orderId)}\n*Cliente:* ${finalName}\n${destLine}${gpsLine}\n*WhatsApp:* ${finalPhone}\n*Pago:* ${paymentMethod} · ${effectivePaymentTiming}${cashNoteLine}\n\n*Pedido:*\n${itemsText}\n\n*Subtotal:* S/ ${cartSubtotal.toFixed(2)}${couponLine}\n*Delivery:* S/ ${activeDeliveryFee.toFixed(2)}\n*Total:* S/ ${total.toFixed(2)}${trackerLink}\n\n${whatsappFooter}`;
      
      let whatsappUrl = buildWhatsAppHref(storePhone, whatsappMessage);
      // If the web can't save the order, the customer can still send it by WhatsApp (without the tracking link).
      fallbackWhatsApp = storePhone ? buildWhatsAppHref(storePhone, whatsappMessage.replace(trackerLink, '')) : '';

      // Registrar pedido en la base de datos (y esperar a que finalice la sincronización en Supabase)
      for (let attempt = 0; ; attempt++) {
        try {
          await onPlaceOrder(newOrder);
          break;
        } catch (error) {
          // Short codes can match an existing order: take another one and retry.
          if (error?.status !== 409 || !/código/i.test(error.message || '') || attempt >= 3) throw error;
          const previousId = newOrder.id;
          pendingSubmissionRef.current = { ...pendingSubmissionRef.current, id: generateOrderId(), key: globalThis.crypto.randomUUID() };
          checkoutStorage.setItem('pending_order_submission', JSON.stringify(pendingSubmissionRef.current));
          newOrder.id = pendingSubmissionRef.current.id;
          newOrder.submissionKey = pendingSubmissionRef.current.key;
          orderId = newOrder.id;
          whatsappMessage = whatsappMessage.replace(`*Código:* ${trackingCode(previousId)}`, `*Código:* ${trackingCode(orderId)}`).replace(`?track=${encodeURIComponent(previousId)}`, `?track=${encodeURIComponent(orderId)}`);
          whatsappUrl = buildWhatsAppHref(storePhone, whatsappMessage);
        }
      }
      pendingSubmissionRef.current = null;
      checkoutStorage.removeItem('pending_order_submission');
      if (remember && !needsTable) {
        rememberCustomer({ name: finalName, phone: finalPhone, address: orderType === 'Delivery' ? finalAddress : '', zone: newOrder.customer.zone });
      }

       // Track purchase event
       if (trackEvent) {
         trackEvent('Purchase', {
           value: Math.max(0, cartSubtotal - discount),
           total,
           shipping: activeDeliveryFee,
           transaction_id: orderId,
           coupon: appliedCoupon?.code,
           items: cart
         });
       }
  
       // Redirigir a WhatsApp del local si el cliente lo prefiere y la config lo permite
       const whatsappGlobalEnabled = shopConfig?.whatsappEnabled !== false;
       if (sendToWhatsApp && whatsappGlobalEnabled && whatsappUrl) {
         const waWindow = window.open(whatsappUrl, '_blank');
         if (waWindow) {
           waWindow.opener = null;
         } else if (showAlert) {
           showAlert(
             'Pedido registrado',
             `Tu código es ${orderId}. Toca el botón para enviarlo también por WhatsApp.`,
             'success',
             () => {
               const retryWindow = window.open(whatsappUrl, '_blank');
               if (retryWindow) retryWindow.opener = null;
               else window.location.assign(whatsappUrl);
             },
             'Enviar por WhatsApp'
           );
         }
       }

       if (setView) {
         setView('tracker');
       }
        
        // Permitimos volver a enviar después de abrir WhatsApp por si acaso
        setTimeout(() => { submittingRef.current = false; setIsSubmitting(false); }, 2000);
    } catch (err) {
      if (appliedCoupon && err.status === 400 && /cupón/i.test(err.message)) {
        setAppliedCoupon(null);
        setCouponExpanded(true);
      }
      console.error("Fallo al enviar pedido:", err);
      setSubmitError({ message: friendlyOrderError(err), whatsappUrl: fallbackWhatsApp });
      setIsSubmitting(false);
      submittingRef.current = false;
    }
  };

  const handleProceedToSubmit = (e) => {
    e.preventDefault();
    if (isSubmitting || !shopOpen) return;
    handleSubmit(e);
  };


  // The suggestion only stores which pack to offer; name and price come from
  // the live catalogue so the order API accepts it.
  const showDeliveryGoal = orderType === 'Delivery' && freeDeliveryEnabled && Number(freeDeliveryThreshold) > 0 && zoneFee > 0 && appliedCoupon?.type !== 'free_delivery';
  const deliveryUpsellActive = showDeliveryGoal && !isFreeDelivery;
  const missingForSuggestions = deliveryUpsellActive ? missingForFreeDelivery : 0;
  const recommendedPack = (() => {
    if (cartRecommendedPack?.active === false) return null;
    const suggestion = suggestPack({ packs, cart, missingForFreeDelivery: missingForSuggestions, preferredId: cartRecommendedPack?.id || cartRecommendedPack?.packId });
    if (!suggestion) return null;
    const { pack, unlocksFreeDelivery } = suggestion;
    return { ...pack, unlocksFreeDelivery, description: pack.items || pack.description || '' };
  })();
  const suggestion = suggestFreeDeliveryCloser({ flavors, bases, popsicles, missingForFreeDelivery: missingForSuggestions });

  const withExtra = suggestion && checkoutTotals(addCartItem(cart, suggestion.item), pricing);
  const freeDeliveryCloser = withExtra?.freeDelivery ? suggestion : null;

  const handleAddSuggestedPack = () => {
    if (!recommendedPack) return;
    onAddToCart({
      type: 'pack',
      id: recommendedPack.id,
      name: recommendedPack.name,
      price: Number(recommendedPack.price),
      items: recommendedPack.items || recommendedPack.description,
      image: recommendedPack.image || '',
      quantity: 1
    });
  };

  const renderItemDetails = (item) => {
    if (item.type === 'custom') {
      const scoopsText = (item.scoops || []).map(s => typeof s === 'string' ? s : s?.name).filter(Boolean).join(', ');
      const toppingsText = (item.toppings || []).map(t => typeof t === 'string' ? t : t?.name).filter(Boolean).join(', ');
      const syrupText = item.syrup ? (typeof item.syrup === 'string' ? item.syrup : item.syrup?.name) : '';
      
      return (
        <span style={{ fontSize: '0.8rem', color: 'var(--text-light)', display: 'block', marginTop: '4px' }}>
          {item.base?.name && <>Base: {item.base.name} <br /></>}
          {scoopsText && <>Sabores: {scoopsText}</>}
          {toppingsText && <><br />Toppings: {toppingsText}</>}
          {syrupText && <><br />Salsa: {syrupText}</>}
        </span>
      );
    } else if (item.type === 'liter') {
      const scoopsText = (item.scoops || item.flavors || []).map(s => typeof s === 'string' ? s : s?.name).filter(Boolean).join(', ');
      const toppingsText = (item.toppings || []).map(t => typeof t === 'string' ? t : t?.name).filter(Boolean).join(', ');
      const syrupText = item.syrup ? (typeof item.syrup === 'string' ? item.syrup : item.syrup?.name) : '';
      return (
        <span style={{ fontSize: '0.8rem', color: 'var(--text-light)', display: 'block', marginTop: '4px' }}>
          Pote de 1 litro <br />
          {scoopsText && <>Sabores: {scoopsText}</>}
          {toppingsText && <><br />Toppings: {toppingsText}</>}
          {syrupText && <><br />Salsa: {syrupText}</>}
        </span>
      );
    } else if (item.type === 'extra') {
      return (
        <span style={{ fontSize: '0.8rem', color: 'var(--text-light)', display: 'block', marginTop: '4px' }}>
          Topping o agregado especial
        </span>
      );
    }
    return null;
  };

  if (!cart || cart.length === 0) {
    const emptyStarters = (() => {
      if (typeof onAddToCart !== 'function') return [];
      const activeItem = entry => entry && entry.active !== false && Number.isFinite(Number(entry.price)) && Number(entry.price) > 0;
      const list = [
        ...(Array.isArray(packs) ? packs.filter(activeItem).slice(0, 1).map(pack => ({
          key: `pack-${pack.id}`,
          title: pack.name,
          subtitle: pack.items || pack.description || 'Pack para compartir',
          price: Number(pack.price),
          item: { type: 'pack', id: pack.id, name: pack.name, price: Number(pack.price), items: pack.items || '', image: pack.image || '', quantity: 1 },
        })) : []),
        ...(Array.isArray(popsicles) ? popsicles.filter(activeItem).slice(0, 1).map(pop => ({
          key: `pop-${pop.id}`,
          title: `Paleta ${pop.name}`,
          subtitle: pop.description || 'Paleta artesanal fresca',
          price: Number(pop.price),
          item: { type: 'popsicle', id: pop.id, name: pop.name, price: Number(pop.price), image: pop.image || '', quantity: 1 },
        })) : []),
        ...(Array.isArray(flavors) ? flavors.filter(activeItem).slice(0, 2).map(flavor => {
          const item = quickScoopItem(flavor, bases);
          return {
            key: `classic-${flavor.id}`,
            title: item.name,
            subtitle: flavor.description || 'Helado artesanal de 1 bola',
            price: Number(item.price),
            item,
          };
        }) : []),
      ];
      return list.slice(0, 3);
    })();

    return (
      <div className="cart-container">
        <div style={{ marginBottom: '15px', display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button className="btn btn-secondary" style={{ padding: '6px 12px', fontSize: '0.85rem' }} onClick={() => setView('shop')}>
            ← Tienda
          </button>
          <h2 style={{ fontSize: '1.5rem' }}>Tu pedido</h2>
        </div>
        {undoBar}
        <div className="cart-empty" style={{ textAlign: 'center', padding: '50px 20px', background: 'var(--bg-secondary)', borderRadius: '16px', border: '1px dashed var(--border-color)' }}>
          <div className="view-hero-icon" aria-hidden="true"><Icon name="bag" size={32} /></div>
          <h3 style={{ fontSize: '1.25rem', marginBottom: '8px' }}>Tu carrito está vacío</h3>
          <p style={{ color: 'var(--text-light)', fontSize: '0.9rem', marginBottom: '20px' }}>
            Aún no has agregado ningún helado o producto a tu pedido.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '12px 24px', fontSize: '1rem', fontWeight: 700 }}
            onClick={() => setView('shop')}
          >
            Ver la carta
          </button>
          {emptyStarters.length > 0 && (
            <div className="cart-empty-starters">
              <h4>O empieza con uno de los favoritos:</h4>
              <div className="cart-empty-starters-grid">
                {emptyStarters.map(starter => (
                  <div key={starter.key} className="cart-empty-starter-card">
                    <div>
                      <strong>{starter.title}</strong>
                      <small style={{ display: 'block', marginTop: '3px' }}>{starter.subtitle}</small>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={!shopOpen}
                      onClick={() => shopOpen && onAddToCart(starter.item)}
                    >
                      + Agregar · S/ {starter.price.toFixed(2)}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="cart-container">
      <div className="cart-page-heading">
        <button className="btn btn-secondary" style={{ padding: '6px 12px', fontSize: '0.85rem' }} onClick={() => setView('shop')}>
          ← Tienda
        </button>
        <div><h2>Tu pedido</h2><p>Revisa tus favoritos y elige cómo recibirlos.</p></div>
      </div>

      {/* 💰 BARRA DE PROGRESO DE ENVÍO GRATIS DINÁMICA */}
      {showDeliveryGoal && (
        <div className="glass free-delivery-card" style={{
          padding: '14px',
          marginBottom: '16px',
          borderRadius: '14px',
          border: isFreeDelivery ? '2px solid var(--success)' : '1px solid var(--border-color)',
          background: isFreeDelivery ? 'color-mix(in srgb, var(--success) 10%, var(--bg-secondary))' : 'var(--bg-secondary)',
          boxShadow: 'none'
        }}>
          {isFreeDelivery ? (
            <p className="free-delivery-done">
              <Icon name="check" size={18} /> <span><strong>Tu delivery es gratis.</strong> Desde S/ {Number(freeDeliveryThreshold).toFixed(2)}.</span>
            </p>
          ) : (
            <div>
              <div style={{ fontSize: '0.9rem', lineHeight: 1.4, color: 'var(--text-dark)' }}>
                <Icon name="scooter" size={18} /> Te faltan <strong style={{ color: 'var(--primary-color)' }}>S/ {missingForFreeDelivery.toFixed(2)}</strong> para tu <strong>delivery gratis</strong>
                <small style={{ display: 'block', color: 'var(--text-light)', fontSize: '0.8rem' }}>Gratis desde S/ {Number(freeDeliveryThreshold).toFixed(2)}</small>
              </div>

              <div style={{
                width: '100%',
                height: '8px',
                background: 'color-mix(in srgb, var(--text-light) 18%, var(--bg-secondary))',
                borderRadius: '6px',
                marginTop: '8px',
                overflow: 'hidden'
              }}>
                <div style={{
                  width: `${Math.min(100, (cartSubtotal / freeDeliveryThreshold) * 100)}%`,
                  height: '100%',
                  background: 'var(--fz-berry, var(--primary-color))',
                  borderRadius: '6px',
                  transition: 'width 0.4s ease'
                }}></div>
              </div>
              
              <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {freeDeliveryCloser && (
                  <>
                  <p className="delivery-comparison">
                    Con {freeDeliveryCloser.label} y delivery gratis pagas <strong>S/ {withExtra.total.toFixed(2)}</strong>.
                    {total > withExtra.total && <strong> Ahorras S/ {(total - withExtra.total).toFixed(2)} en total.</strong>}
                  </p>
                  <button
                    type="button"
                    onClick={() => shopOpen && onAddToCart(freeDeliveryCloser.item)}
                    disabled={!shopOpen}
                    className="btn btn-primary free-delivery-closer"
                  >
                    + {freeDeliveryCloser.label} · S/ {freeDeliveryCloser.item.price.toFixed(2)}
                  </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {appliedCoupon && <div className="delivery-quote" role="status">
        <strong>Cupón {appliedCoupon.code}</strong>
        <span>{appliedCoupon.description}</span>
      </div>}
      {undoBar}

      <div className="cart-layout">
        
        {/* Lista de Items */}
        <div className="cart-items-section">
          {cart.map((item, index) => (
            <div key={index} className="glass-card cart-item" style={{ padding: '10px 14px' }}>
              <div className="cart-item-info">
                <CartItemPreview item={item} literConfig={literConfig} />
                <div className="cart-item-details">
                  <h3 className="cart-item-name">{item.name}</h3>
                  {renderItemDetails(item)}
                  {onEditItem && (item.type === 'custom' || item.type === 'liter') && (
                    <button type="button" className="cart-edit-btn" disabled={!shopOpen} onClick={() => onEditItem(index)} aria-label={`Editar ${item.name}`}>
                      <Icon name="pencil" size={15} /> Editar
                    </button>
                  )}
                </div>
              </div>

              <div className="cart-item-actions" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <button className="qty-btn" disabled={!shopOpen} onClick={() => shopOpen && onUpdateQuantity(index, item.quantity - 1)} style={{ width: '32px', height: '32px', fontSize: '1rem', opacity: !shopOpen ? 0.5 : 1, cursor: !shopOpen ? 'not-allowed' : 'pointer' }} aria-label={`Quitar una unidad de ${item.name}`}>−</button>
                  <span style={{ fontWeight: 700, minWidth: '15px', textAlign: 'center', fontSize: '0.85rem' }}>{item.quantity}</span>
                  <button className="qty-btn" aria-label={`Agregar una unidad de ${item.name}`} disabled={!shopOpen || item.quantity >= 99} onClick={() => shopOpen && onUpdateQuantity(index, item.quantity + 1)} style={{ width: '32px', height: '32px', fontSize: '1rem', opacity: (!shopOpen || item.quantity >= 99) ? 0.5 : 1, cursor: (!shopOpen || item.quantity >= 99) ? 'not-allowed' : 'pointer' }}>+</button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>S/ {(item.price * item.quantity).toFixed(2)}</span>
                  <button className="remove-btn" aria-label={`Eliminar ${item.name}`} title={`Eliminar ${item.name}`} disabled={!shopOpen} onClick={() => shopOpen && removeItem(index)} style={{ padding: '2px', fontSize: '0.9rem', opacity: !shopOpen ? 0.5 : 1, cursor: !shopOpen ? 'not-allowed' : 'pointer' }}><Icon name="trash" size={19} /></button>
                </div>
              </div>
            </div>
          ))}

          {/* One suggestion at a time: free delivery first, then a pack, then extras */}
          {recommendedPack && !deliveryUpsellActive && !zoneMissing && (
            <div className="glass-card cart-pack-suggestion" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)' }}>
              <div style={{ maxWidth: '75%' }}>
                <strong style={{ fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="gift" size={16} /> {recommendedPack.unlocksFreeDelivery ? 'Súmalo y tu delivery sale GRATIS' : 'Combo recomendado'}</strong>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-light)', display: 'block', marginTop: '2px' }}>
                  {recommendedPack.name} por S/ {Number(recommendedPack.price).toFixed(2)}{recommendedPack.description ? ` (${String(recommendedPack.description).replace(/S\/\.\s?/g, 'S/ ')})` : ''}.
                </span>
              </div>
              <button 
                onClick={handleAddSuggestedPack}
                className="btn btn-secondary" 
                style={{ minHeight: '40px', padding: '6px 16px', fontSize: '0.85rem', whiteSpace: 'nowrap' }}
              >
                Sumar
              </button>
            </div>
          )}

          {!deliveryUpsellActive && !zoneMissing && !recommendedPack && extraItems.length > 0 && (
          <div className="impulse-cross-sells" style={{
            padding: '12px',
            marginTop: '10px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-color)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
              <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-dark)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                Agrega un extra
              </span>
            </div>
            <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '4px', scrollbarWidth: 'none' }}>
              {extraItems.map(imp => {
                const inCart = cart.find(i => i.id === imp.id);
                return (
                  <button
                    key={imp.id}
                    type="button"
                    disabled={!shopOpen}
                    onClick={() => handleAddImpulseItem(imp)}
                    className="impulse-chip"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '6px 10px',
                      borderRadius: '20px',
                      border: inCart ? '1.5px solid var(--success)' : '1px solid var(--border-color)',
                      background: inCart ? 'rgba(46, 204, 113, 0.1)' : 'var(--bg-secondary)',
                      cursor: shopOpen ? 'pointer' : 'not-allowed',
                      whiteSpace: 'nowrap',
                      fontSize: '0.8rem',
                      color: 'var(--text-dark)',
                      transition: 'all 0.2s ease',
                      flexShrink: 0
                    }}
                    title={`Agregar ${imp.name}`}
                  >
                    <span>{imp.name}</span>
                    <strong style={{ color: 'var(--primary-color)', marginLeft: '2px' }}>
                      +S/ {imp.price.toFixed(2)}
                    </strong>
                    {inCart && <span style={{ fontSize: '0.8rem', color: 'var(--success)', fontWeight: 700 }}>({inCart.quantity})</span>}
                  </button>
                );
              })}
            </div>
          </div>
          )}
        </div>

        {/* Formulario Exprés */}
        <div className="glass checkout-section" style={{ padding: '15px', borderRadius: 'var(--radius-md)' }}>
          <div className="checkout-heading"><h3>Finaliza tu pedido</h3><p>Completa tus datos para confirmar la compra.</p></div>
          
          {storePhone && (
          <button
            type="button"
            className="checkout-help-link"
            onClick={() => {
              const waUrl = `https://wa.me/${String(storePhone || '').replace(/\D/g, '')}?text=${encodeURIComponent('¡Hola! Estoy revisando mi carrito de compras y tengo una consulta sobre mi pedido 🍦')}`;
              const waWindow = window.open(waUrl, '_blank', 'noopener,noreferrer');
              if (waWindow) waWindow.opener = null;
            }}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" style={{ verticalAlign: 'middle' }}>
              <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946C.06 5.348 5.397.01 12.008.01c3.202.001 6.212 1.246 8.477 3.514 2.266 2.268 3.507 5.28 3.505 8.484-.004 6.657-5.34 11.997-11.953 11.997-2.005-.001-3.973-.502-5.724-1.455L0 24zm6.59-4.846c1.66.986 3.284 1.447 4.74 1.448 5.4 0 9.792-4.393 9.795-9.79.002-2.615-1.012-5.074-2.855-6.918C16.483 2.05 14.032.99 11.417.99c-5.402 0-9.794 4.393-9.797 9.79-.001 1.733.456 3.238 1.411 4.887L2.03 20.485l4.616-1.331zM16.518 14.1c-.266-.134-1.577-.777-1.821-.866-.245-.09-.423-.134-.6.134-.178.266-.689.866-.844 1.04-.155.178-.312.2-.578.066-.266-.134-1.124-.414-2.141-1.32-.79-.705-1.326-1.577-1.482-1.844-.155-.266-.017-.41.117-.543.12-.12.266-.312.4-.467.135-.156.18-.266.27-.444.09-.178.045-.334-.022-.467-.067-.134-.6-1.446-.823-1.979-.217-.523-.454-.452-.6-.452h-.51c-.178 0-.467.067-.71.334-.244.267-.933.912-.933 2.224 0 1.312.955 2.58 1.088 2.757.135.178 1.88 2.87 4.554 4.024.637.275 1.13.438 1.517.56.64.204 1.22.175 1.68.107.513-.075 1.577-.644 1.8-.1.223-.545.223-1.013.156-1.1zm-.058-.058v.058-.058z"/>
            </svg>
            <span>¿Dudas con tu pedido? Escríbenos por WhatsApp</span>
          </button>
          )}
          
          {!shopOpen && (
            <div style={{
              background: 'rgba(231, 76, 60, 0.15)',
              border: '1px solid rgba(231, 76, 60, 0.3)',
              color: 'var(--danger)',
              padding: '10px',
              borderRadius: '6px',
              fontSize: '0.8rem',
              fontWeight: 'bold',
              textAlign: 'center',
              marginBottom: '10px'
            }}>
              Lo sentimos, estamos fuera del horario de atención. El carrito se encuentra bloqueado y no se pueden enviar pedidos en este momento.
            </div>
          )}
          
          <form className="checkout-form" onSubmit={handleProceedToSubmit} noValidate style={{ gap: '10px', marginTop: '10px' }}>
            
            {(channels.Mesa || channels.Barra || channels.Delivery) && (
              <div className="form-group">
                <label style={{ fontSize: '0.8rem', fontWeight: 'bold' }}>¿Cómo lo recibes?</label>
                {tableNumber && channels.Mesa ? (
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '4px' }}>
                    <button
                      type="button"
                      className={`payment-btn ${orderType === 'Mesa' ? 'selected' : ''}`} aria-pressed={orderType === 'Mesa'}
                      onClick={() => setOrderType('Mesa')}
                      style={{ flex: 1, padding: '8px', fontSize: '0.8rem', opacity: !shopOpen ? 0.5 : 1, cursor: !shopOpen ? 'not-allowed' : 'pointer' }}
                      disabled={!shopOpen}
                    >
                      <Icon name="table" size={16} /> Consumo en mesa {tableNumber}
                    </button>
                    <button
                      type="button"
                      className={`payment-btn ${orderType === 'Mesa_Llevar' ? 'selected' : ''}`} aria-pressed={orderType === 'Mesa_Llevar'}
                      onClick={() => setOrderType('Mesa_Llevar')}
                      style={{ flex: 1, padding: '8px', fontSize: '0.8rem', opacity: !shopOpen ? 0.5 : 1, cursor: !shopOpen ? 'not-allowed' : 'pointer' }}
                      disabled={!shopOpen}
                    >
                      <Icon name="bag" size={16} /> Mesa {tableNumber}: para llevar
                    </button>
                  </div>
                ) : (
                  <div className="service-options">
                    {channels.Mesa && tableOrdersEnabled && !channels.Delivery && !channels.Barra && <button type="button" className={`payment-btn ${needsTable ? 'selected' : ''}`} aria-pressed={needsTable} onClick={() => setOrderType('Mesa')} disabled={!shopOpen}><Icon name="table" size={18} /> Mesa</button>}
                    {channels.Barra && <button type="button" className={`payment-btn ${orderType === 'Barra' ? 'selected' : ''}`} aria-pressed={orderType === 'Barra'} onClick={() => setOrderType('Barra')} disabled={!shopOpen}><Icon name="bag" size={18} /> Recojo en barra</button>}
                    {channels.Delivery && <button type="button" className={`payment-btn ${orderType === 'Delivery' ? 'selected' : ''}`} aria-pressed={orderType === 'Delivery'} onClick={() => setOrderType('Delivery')} disabled={!shopOpen}><Icon name="scooter" size={18} /> Delivery</button>}
                  </div>
                )}
              </div>
            )}

            {orderType === 'Delivery' && deliveryZones.length > 0 && (
              <div className="form-group">
                <label htmlFor={FIELD_IDS.zone} style={{ fontSize: '0.8rem' }}>Zona de entrega</label>
                <select
                  id={FIELD_IDS.zone}
                  className="form-control"
                  value={deliveryZone}
                  onChange={(e) => { setDeliveryZone(e.target.value); clearFieldError('zone'); }}
                  aria-invalid={fieldErrors.zone ? 'true' : undefined}
                  aria-describedby={fieldErrors.zone ? `${FIELD_IDS.zone}-error` : undefined}
                  required
                  disabled={!shopOpen}
                >
                  <option value="">Elige tu zona…</option>
                  {deliveryZones.map(zone => <option key={zone.name} value={zone.name}>{zone.name} · {!isFreeDelivery && zone.fee > 0 ? `S/ ${zone.fee.toFixed(2)}` : 'gratis'}</option>)}
                </select>
                {fieldErrors.zone && <small id={`${FIELD_IDS.zone}-error`} className="checkout-field-error" role="alert">{fieldErrors.zone}</small>}
              </div>
            )}

            {orderType === 'Delivery' && (
              <div className="delivery-quote" aria-live="polite">
                {zoneMissing ? 'Elige tu zona para ver el total con delivery.' : <>
                  <span>Delivery {activeDeliveryFee ? `S/ ${activeDeliveryFee.toFixed(2)}` : 'gratis'}</span>
                  <strong>Total S/ {total.toFixed(2)}</strong>
                </>}
              </div>
            )}

            {!needsTable && (
              <>
                <div className="form-group">
                  <label htmlFor={FIELD_IDS.name} style={{ fontSize: '0.8rem' }}>Tu nombre</label>
                  <input
                    id={FIELD_IDS.name}
                    name="name"
                    type="text"
                    className="form-control"
                    placeholder="Ej. Carlos Mendoza"
                    autoComplete="name"
                    autoCapitalize="words"
                    enterKeyHint="next"
                    maxLength={80}
                    value={name}
                    onChange={(e) => { setName(e.target.value); clearFieldError('name'); }}
                    aria-invalid={fieldErrors.name ? 'true' : undefined}
                    aria-describedby={fieldErrors.name ? `${FIELD_IDS.name}-error` : undefined}
                    style={{ padding: '8px 10px', fontSize: '0.85rem' }}
                    required
                    disabled={!shopOpen}
                  />
                  {fieldErrors.name && <small id={`${FIELD_IDS.name}-error`} className="checkout-field-error" role="alert">{fieldErrors.name}</small>}
                </div>

                <div className="form-group">
                  <label htmlFor={FIELD_IDS.phone} style={{ fontSize: '0.8rem' }}>Tu WhatsApp</label>
                  <input
                    id={FIELD_IDS.phone}
                    name="tel"
                    type="tel"
                    className="form-control"
                    placeholder="Ej. 987654321"
                    autoComplete="tel"
                    inputMode="numeric"
                    enterKeyHint="next"
                    maxLength={15}
                    value={phone}
                    onChange={(e) => { setPhone(e.target.value.replace(/\D/g, '')); clearFieldError('phone'); }}
                    aria-invalid={fieldErrors.phone ? 'true' : undefined}
                    aria-describedby={fieldErrors.phone ? `${FIELD_IDS.phone}-error` : undefined}
                    style={{ padding: '8px 10px', fontSize: '0.85rem' }}
                    required
                    disabled={!shopOpen}
                  />
                  {fieldErrors.phone && <small id={`${FIELD_IDS.phone}-error`} className="checkout-field-error" role="alert">{fieldErrors.phone}</small>}
                </div>
              </>
            )}

            {needsTable && (
              <div className="form-group">
                <label htmlFor={tableNumber ? undefined : FIELD_IDS.table} style={{ fontSize: '0.8rem', fontWeight: 'bold' }}>Número de mesa</label>
                {tableNumber ? (
                  <div style={{
                    padding: '10px 14px',
                    background: 'rgba(255, 64, 129, 0.08)',
                    border: '1px solid rgba(255, 64, 129, 0.2)',
                    borderRadius: '8px',
                    fontWeight: 'bold',
                    color: 'var(--primary-color)',
                    fontSize: '0.9rem',
                    textAlign: 'center',
                    marginTop: '4px'
                  }}>
                    <Icon name="table" size={16} /> Mesa {localTableNumber || tableNumber}
                  </div>
                ) : (
                  <select
                    id={FIELD_IDS.table}
                    className="form-control"
                    value={localTableNumber || ''}
                    aria-invalid={fieldErrors.table ? 'true' : undefined}
                    onChange={(e) => {
                      setLocalTableNumber(e.target.value);
                      clearFieldError('table');
                    }}
                    style={{ 
                      padding: '8px 10px', 
                      fontSize: '0.85rem', 
                      borderColor: occupiedTables.includes(String(localTableNumber)) ? 'var(--danger)' : 'var(--border-color)' 
                    }}
                    required
                    disabled={!shopOpen}
                  >
                    <option value="">-- Seleccionar Mesa --</option>
                    {Array.from({ length: shopConfig?.totalTables || 12 }, (_, i) => i + 1).map(num => {
                      const isOccupied = occupiedTables.includes(String(num));
                      return (
                        <option key={num} value={num} disabled={isOccupied}>
                          Mesa {num} {isOccupied ? '(Ocupada)' : ''}
                        </option>
                      );
                    })}
                  </select>
                )}
                {occupiedTables.includes(String(localTableNumber || tableNumber)) && (
                  <span style={{ color: 'var(--danger)', fontSize: '0.8rem', fontWeight: 'bold', display: 'block', marginTop: '4px' }}>
                    Esta mesa tiene un pedido activo. Debe ser liberada por el mesero antes de volver a pedir.
                  </span>
                )}
              </div>
            )}

            {orderType === 'Delivery' && (
              <>
                <div className="form-group">
                  <label htmlFor={FIELD_IDS.address} style={{ fontSize: '0.8rem' }}>Dirección de entrega</label>
                  <input
                    id={FIELD_IDS.address}
                    name="street-address"
                    type="text"
                    className="form-control"
                    placeholder="Ej. Av. Perú 345, frente al mercado"
                    autoComplete="street-address"
                    enterKeyHint="next"
                    maxLength={300}
                    value={address}
                    onChange={(e) => { setAddress(e.target.value); clearFieldError('address'); }}
                    aria-invalid={fieldErrors.address ? 'true' : undefined}
                    aria-describedby={fieldErrors.address ? `${FIELD_IDS.address}-error` : undefined}
                    style={{ padding: '8px 10px', fontSize: '0.85rem' }}
                    required
                    disabled={!shopOpen}
                  />
                  {fieldErrors.address && <small id={`${FIELD_IDS.address}-error`} className="checkout-field-error" role="alert">{fieldErrors.address}</small>}
                  {typeof navigator !== 'undefined' && 'geolocation' in navigator && (
                    <button
                      type="button"
                      className={`checkout-gps-btn ${gps ? 'is-ready' : ''}`}
                      onClick={handleLocateCustomer}
                      disabled={!shopOpen || locatingGps}
                    >
                      <Icon name={gps ? 'check' : 'pin'} size={17} />{locatingGps ? 'Obteniendo ubicación…' : gps ? 'Ubicación GPS lista para el repartidor' : 'Adjuntar mi ubicación GPS (opcional)'}
                    </button>
                  )}
                </div>

                <div className="form-group">
                  <label htmlFor="checkout-reference" style={{ fontSize: '0.8rem' }}>Referencia o nota para el repartidor (opcional)</label>
                  <input
                    id="checkout-reference"
                    name="address-reference"
                    type="text"
                    className="form-control"
                    placeholder="Ej. Portón verde, 2do piso, tocar timbre"
                    enterKeyHint="done"
                    maxLength={200}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    style={{ padding: '8px 10px', fontSize: '0.85rem' }}
                    disabled={!shopOpen}
                  />
                </div>
              </>
            )}

            {!needsTable && (
              <label className="save-customer">
                <input type="checkbox" checked={remember} disabled={isSubmitting}
                  onChange={event => {
                    setRemember(event.target.checked);
                    if (!event.target.checked) forgetCustomer();
                  }} />
                <span>Recordar mi nombre, WhatsApp{orderType === 'Delivery' ? ' y dirección' : ''} en este dispositivo durante 30 días.</span>
              </label>
            )}

            {(orderType === 'Barra' || orderType === 'Llevar') && (
              <div style={{
                background: 'rgba(52, 152, 219, 0.1)',
                border: '1px solid rgba(52, 152, 219, 0.25)',
                color: 'var(--primary-color)',
                padding: '10px',
                borderRadius: '8px',
                fontSize: '0.8rem',
                margin: '10px 0',
                textAlign: 'left'
              }}>
                <Icon name="pin" size={16} /> Recogerás tu pedido directamente en barra/caja una vez que esté listo.
              </div>
            )}

            <div className="form-group">
              <span id="payment-method-label" className="checkout-label">¿Cómo pagas?</span>
              <div className="payment-options" role="group" aria-labelledby="payment-method-label" style={{ gap: '6px', flexWrap: 'wrap' }}>
                {shownPayments.map(method => (
                  <button
                    key={method}
                    type="button"
                    className={`payment-btn ${paymentMethod === method ? 'selected' : ''}`}
                    aria-pressed={paymentMethod === method}
                    onClick={() => {
                      if (method !== paymentMethod) {
                        setPaymentMethod(method);
                        setPaymentTiming('Al llegar');
                        setOperationCode('');
                        clearFieldError('operationCode');
                      }
                    }}
                    style={{ fontSize: '0.8rem', padding: '6px', opacity: !shopOpen ? 0.5 : 1, cursor: !shopOpen ? 'not-allowed' : 'pointer' }}
                    disabled={!shopOpen}
                  >
                    <Icon name={method === 'Yape' || method === 'Plin' ? 'phone' : method === 'Efectivo' ? 'cash' : method === 'Transferencia' ? 'bank' : 'card'} size={18} /> {['Yape', 'Plin', 'Efectivo', 'Transferencia'].includes(method) ? method : 'Tarjeta'}
                  </button>
                ))}
              </div>
              {hiddenPayments.length > 0 && (
                <button type="button" className="payment-more" aria-expanded="false" onClick={() => setMorePayments(true)}>
                  Más opciones: {hiddenPayments.map(m => (['Yape', 'Plin', 'Efectivo', 'Transferencia'].includes(m) ? m : 'Tarjeta')).join(', ')}
                </button>
              )}
              {!enabledPaymentMethods.length && <p role="alert" style={{ fontSize: '0.875rem', margin: '8px 0', color: 'var(--danger)' }}>No hay métodos de pago disponibles. Intenta más tarde.</p>}
              {paymentMethod === 'Tarjeta' && <p style={{ fontSize: '0.875rem', margin: '8px 0', color: 'var(--text-light)' }}>Pago con tarjeta al recibir el pedido, mediante POS.</p>}
              {!zoneMissing && paymentMethod === 'Efectivo' && !needsTable && (() => {
                const bills = [20, 50, 100].filter(b => b > total);
                return (
                  <div style={{ marginTop: '10px' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-dark)', display: 'block' }}>¿Con cuánto pagarás? (para llevarte vuelto)</span>
                    <div className="checkout-cash-pills" role="group" aria-label="Billete para pago en efectivo">
                      <button
                        type="button"
                        className={`checkout-cash-pill ${cashBill === 'exacto' ? 'selected' : ''}`}
                        aria-pressed={cashBill === 'exacto'}
                        onClick={() => setCashBill(current => current === 'exacto' ? '' : 'exacto')}
                        disabled={!shopOpen}
                      >
                        Monto exacto
                      </button>
                      {bills.map(bill => (
                        <button
                          key={bill}
                          type="button"
                          className={`checkout-cash-pill ${String(cashBill) === String(bill) ? 'selected' : ''}`}
                          aria-pressed={String(cashBill) === String(bill)}
                          onClick={() => setCashBill(current => String(current) === String(bill) ? '' : String(bill))}
                          disabled={!shopOpen}
                        >
                          S/ {bill}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}
              {isDigitalPayment && !zoneMissing && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginTop: '10px' }}>
                  <button type="button" className={`payment-btn ${paymentTiming === 'Al llegar' ? 'selected' : ''}`} aria-pressed={paymentTiming === 'Al llegar'} onClick={() => { setPaymentTiming('Al llegar'); setOperationCode(''); clearFieldError('operationCode'); }}>
                    <Icon name="scooter" size={18} /> Pagar al llegar
                  </button>
                  <button type="button" className={`payment-btn ${paymentTiming === 'Anticipado' ? 'selected' : ''}`} aria-pressed={paymentTiming === 'Anticipado'} onClick={() => setPaymentTiming('Anticipado')}>
                    <Icon name="check" size={18} /> Pagar ahora
                  </button>
                </div>
              )}
            </div>

            {/* Cajón Interactivo para Pago Digital (Yape / Plin) */}
            {!zoneMissing && paymentTiming === 'Anticipado' && (paymentMethod === 'Yape' || paymentMethod === 'Plin') && (
              <div className="payment-drawer-card" style={{
                marginTop: '10px',
                padding: '12px 14px',
                borderRadius: '12px',
                background: paymentMethod === 'Yape'
                  ? 'linear-gradient(135deg, rgba(116, 34, 132, 0.08) 0%, rgba(116, 34, 132, 0.02) 100%)'
                  : 'linear-gradient(135deg, rgba(0, 168, 150, 0.08) 0%, rgba(0, 168, 150, 0.02) 100%)',
                border: `1.5px solid ${paymentMethod === 'Yape' ? '#742284' : '#00a896'}`,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Icon name="phone" size={20} />
                    <strong style={{ fontSize: '0.85rem', color: paymentMethod === 'Yape' ? '#742284' : '#00a896' }}>
                      Paga con {paymentMethod} a:
                    </strong>
                  </div>
                  <span style={{
                    fontSize: '0.8rem',
                    fontWeight: 'bold',
                    padding: '2px 8px',
                    borderRadius: '10px',
                    background: paymentMethod === 'Yape' ? '#742284' : '#00a896',
                    color: '#fff'
                  }}>
                    {storeName || 'Friozo Helados'} · S/ {total.toFixed(2)}
                  </span>
                </div>

                {storePhone ? (
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'var(--bg-secondary)',
                  padding: '8px 12px',
                  borderRadius: '8px',
                  border: '1px dashed var(--border-color)',
                  marginBottom: showOpCodeField ? '10px' : '0'
                }}>
                  <div>
                    <span style={{ fontSize: '0.8rem', color: 'var(--text-light)', display: 'block' }}>Número oficial:</span>
                    <strong className="allow-select" style={{ fontSize: '1.05rem', letterSpacing: '0.5px' }}>
                      {formatPhoneDisplay(storePhone)}
                    </strong>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleCopyStorePhone}
                    style={{
                      fontSize: '0.8rem',
                      padding: '6px 12px',
                      borderRadius: '8px',
                      borderColor: paymentMethod === 'Yape' ? '#742284' : '#00a896',
                      color: paymentMethod === 'Yape' ? '#742284' : '#00a896',
                      cursor: 'pointer'
                    }}
                  >
                    {copiedPhone ? '✓ ¡Copiado!' : 'Copiar número'}
                  </button>
                </div>
                ) : (
                  <p style={{ fontSize: '0.88rem', margin: '0 0 10px' }}>Te enviaremos el número para pagar apenas confirmes.</p>
                )}

                {showOpCodeField && (
                  <div>
                    <label htmlFor="operation-code" style={{ fontSize: '0.85rem', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                      N° de operación {paymentMethod}{requireOpCode ? ' (obligatorio)' : ' (opcional, acelera tu pedido)'}
                    </label>
                    <input
                      id="operation-code"
                      type="text"
                      inputMode="numeric"
                      className="form-control"
                      placeholder="Ej. 123456"
                      value={operationCode}
                      aria-invalid={!!fieldErrors.operationCode}
                      aria-describedby={fieldErrors.operationCode ? 'operation-error' : undefined}
                      onChange={(e) => { clearFieldError('operationCode'); setOperationCode(e.target.value.replace(/[^0-9A-Za-z]/g, '')); }}
                      style={{ padding: '7px 10px', fontSize: '0.82rem', fontFamily: 'monospace' }}
                      maxLength={12}
                      disabled={!shopOpen}
                      required={requireOpCode}
                    />
                    {fieldErrors.operationCode && <small className="checkout-field-error" id="operation-error" role="alert">{fieldErrors.operationCode}</small>}
                    <small>Solo el número del comprobante. Nunca compartas tu clave o PIN.</small>
                  </div>
                )}
              </div>
            )}

            {/* Campo de Cupón de Descuento */}
            <div className="form-group coupon-disclosure">
              <button type="button" className="coupon-disclosure-toggle" aria-expanded={couponExpanded} aria-controls="coupon-disclosure-content" onClick={() => setCouponExpanded(value => !value)}>
                <Icon name="ticket" size={17} /> {appliedCoupon ? `Cupón ${appliedCoupon.code} aplicado` : '¿Tienes un cupón?'} <span aria-hidden="true">{couponExpanded ? '−' : '+'}</span>
              </button>
              <div id="coupon-disclosure-content" className="coupon-disclosure-content" hidden={!couponExpanded}>
              {!appliedCoupon ? (
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    aria-label="Código de cupón"
                    type="text"
                    className="form-control"
                    placeholder="Ej. VERANO10"
                    value={couponInput}
                    onChange={(e) => { setCouponInput(e.target.value); setCouponError(''); }}
                    style={{ textTransform: 'uppercase', padding: '6px 10px', fontSize: '0.8rem', flex: 1 }}
                    disabled={!shopOpen}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleApplyCoupon}
                    style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                    disabled={!shopOpen || checkingCoupon}
                    aria-busy={checkingCoupon}
                  >
                    {checkingCoupon ? 'Comprobando…' : 'Aplicar'}
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(46, 204, 113, 0.1)', border: '1px solid rgba(46, 204, 113, 0.2)', padding: '6px 10px', borderRadius: '6px' }}>
                  <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--success)' }}>
                    <Icon name="ticket" size={16} /> {appliedCoupon.code} ({appliedCoupon.description}) aplicado
                  </span>
                  <button
                    type="button"
                    onClick={handleRemoveCoupon}
                    style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: shopOpen ? 'pointer' : 'not-allowed', fontSize: '0.8rem', fontWeight: 'bold' }}
                    disabled={!shopOpen}
                  >
                    Remover
                  </button>
                </div>
              )}
              {couponError && (
                <span style={{ color: 'var(--danger)', fontSize: '0.8rem', display: 'block', marginTop: '4px', fontWeight: 600 }}>
                  {couponError}
                </span>
              )}
              </div>
            </div>

            {/* WhatsApp redirect checkbox */}
            {!tableNumber && shopOpen && storePhone && shopConfig?.whatsappEnabled !== false && (
              <div className="whatsapp-toggle-container">
                <input
                  type="checkbox"
                  id="whatsapp-redirect-checkbox"
                  checked={sendToWhatsApp}
                  onChange={(event) => setSendToWhatsApp(event.target.checked)}
                  className="whatsapp-toggle-checkbox"
                />
                <label htmlFor="whatsapp-redirect-checkbox" className="whatsapp-toggle-label">
                  Compartir también los datos del pedido con la tienda por WhatsApp
                </label>
              </div>
            )}

            {/* Resumen */}
            <div style={{ marginTop: '10px', fontSize: '0.8rem', borderTop: '1px solid var(--border-color)', paddingTop: '8px' }}>
              <div className="cart-summary-row" style={{ marginTop: '4px' }}>
                <span>Subtotal:</span>
                <span>S/ {cartSubtotal.toFixed(2)}</span>
              </div>
              {discount > 0 && (
                <div className="cart-summary-row" style={{ marginTop: '4px', color: 'var(--success)', fontWeight: 'bold' }}>
                  <span>Descuento ({appliedCoupon?.code}):</span>
                  <span>- S/ {discount.toFixed(2)}</span>
                </div>
              )}
              {orderType === 'Delivery' && (
                <div className="cart-summary-row" style={{ marginTop: '4px' }}>
                  <span>Delivery:</span>
                  <span>{isFreeDelivery ? <strong style={{ color: 'var(--success)' }}>Gratis</strong> : zoneMissing ? 'Elige tu zona' : `S/ ${activeDeliveryFee.toFixed(2)}`}</span>
                </div>
              )}
              <div className="cart-summary-total" style={{ fontSize: '1.05rem', marginTop: '6px', paddingTop: '6px' }}>
                <span>Total:</span>
                <span style={{ color: 'var(--primary-color)' }}>{zoneMissing ? 'Por calcular' : `S/ ${total.toFixed(2)}`}</span>
              </div>
            </div>

            {submitError && (
              <div className="checkout-error" role="alert">
                <strong>No pudimos enviar tu pedido</strong>
                <p>{submitError.message} Tu carrito sigue guardado.</p>
                <div className="checkout-error-actions">
                  <button type="submit" className="btn btn-secondary" disabled={isSubmitting}>Reintentar</button>
                  {submitError.whatsappUrl && (
                    <a className="btn btn-secondary" href={submitError.whatsappUrl} target="_blank" rel="noopener noreferrer">Enviar por WhatsApp</a>
                  )}
                </div>
              </div>
            )}

            <div className="checkout-submit-bar">
            <button 
              type="submit" 
              className="btn btn-primary checkout-submit" 
              disabled={isSubmitting || !shopOpen || !paymentMethod}
              aria-busy={isSubmitting}
            >
              {!shopOpen ? (
                'Tienda cerrada por ahora'
              ) : isSubmitting ? (
                'Enviando tu pedido…'
              ) : zoneMissing ? (
                'Elegir zona de entrega'
              ) : !paymentMethod ? (
                'Confirmar pedido'
              ) : (
                `Confirmar pedido · S/ ${total.toFixed(2)}`
              )}
            </button>
            <p className="checkout-assurance">
              <Icon name="check" size={15} /> Recibirás tu código y seguimiento en vivo al instante{(paymentMethod === 'Efectivo' || paymentMethod === 'Tarjeta' || paymentTiming === 'Al llegar') ? ' · Pagas recién al recibir' : ''}.
            </p>
            </div>
          </form>
        </div>

      </div>
    </div>
  );
}
