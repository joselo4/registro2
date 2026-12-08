import { useState, useEffect } from 'react';
import { supabase } from '../../utils/supabaseClient';
import { escapeHTML } from '../../utils/security';
import { uploadToR2, compressToWebP } from '../../utils/r2Client';
import { updateMultipleSyncedData } from '../../utils/supabaseSync';
import { DEFAULT_SMS_TEMPLATES, ORDER_STATUSES, normalizeSmsTemplates } from '../../utils/orderMessaging';
import PaymentMethodsSettings from './PaymentMethodsSettings';
import PromotionEditor from './PromotionEditor';
import { DEFAULT_PROMOTION, DEFAULT_POPUP_PROMOTION, DEFAULT_WEB_PROMOTION, normalizePromotion, validatePromotion } from '../../utils/promotion';
import { sendDailySalesReportToTelegram } from '../../utils/telegramDailyReport';
import { mergeOrders, orderStatusLabel } from '../../utils/orderLifecycle';
import { STATUS_LIMIT_MINUTES, attentionLimits } from '../../utils/orderAttention';
import { isGoogleMeasurementId } from '../../utils/commerceAnalytics';
import { normalizeZones } from '../../utils/deliveryZones';

// Zones with their own delivery fee. Empty list = the single fee above for everyone.
function DeliveryZonesEditor({ zones, onChange }) {
  const list = Array.isArray(zones) ? zones : [];
  const update = (index, patch) => onChange(list.map((zone, i) => (i === index ? { ...zone, ...patch } : zone)));
  return (
    <fieldset className="delivery-zones">
      <legend>Zonas de delivery</legend>
      <p>Si las usas, el cliente elige su zona al pagar y se cobra su precio. El bot de WhatsApp usa las mismas zonas y reconoce los otros nombres que pongas (barrios, calles conocidas).</p>
      {list.map((zone, index) => (
        <div className="delivery-zone-row" key={index}>
          <label>Zona<input className="form-control" value={zone.name || ''} maxLength={60} placeholder="Ej. Centro" onChange={e => update(index, { name: e.target.value })} /></label>
          <label>Precio (S/)<input className="form-control" type="number" min="0" step="0.50" value={zone.fee ?? ''} onChange={e => update(index, { fee: e.target.value })} /></label>
          <label className="delivery-zone-aliases">Otros nombres<input className="form-control" value={Array.isArray(zone.aliases) ? zone.aliases.join(', ') : (zone.aliases || '')} placeholder="Ej. plaza de armas, jr. Ayacucho" onChange={e => update(index, { aliases: e.target.value })} /></label>
          <button type="button" className="admin-action-btn" onClick={() => onChange(list.filter((_, i) => i !== index))}>Quitar</button>
        </div>
      ))}
      <button type="button" className="admin-action-btn" onClick={() => onChange([...list, { name: '', fee: '', aliases: [] }])}>Agregar zona</button>
    </fieldset>
  );
}
import SettingsOverview from './SettingsOverview';

const sanitizeUrlToHTTPS = (url) => {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (trimmed.toLowerCase().startsWith('http://')) {
    return 'https://' + trimmed.slice(7);
  }
  return trimmed;
};

export default function SettingsManager({
  storeName, onChangeStoreName,
  storeLogo, onChangeStoreLogo,
  storePhone, onChangeStorePhone,
  salesGoal, onChangeSalesGoal,
  freeDeliveryThreshold, onChangeFreeDeliveryThreshold,
  deliveryCampaignText, onChangeDeliveryCampaignText,
  soundEnabled, onToggleSoundEnabled,
  shopOpen, onToggleShopOpen,
  isCloudSynced,
  whatsappGreeting, onChangeWhatsappGreeting,
  whatsappFooter, onChangeWhatsappFooter,
  qrCustomUrl, onChangeQrCustomUrl,
  ticketCustomMessage, onUpdateTicketCustomMessage,
  catalogOrder, onUpdateCatalogOrder,
  literConfig, onUpdateLiterConfig,
  coupons, onUpdateCoupons,
  logs, addLog, currentUser, onLogout,
  flavors, onUpdateFlavors,
  toppings, onUpdateToppings,
  bases, onUpdateBases,
  packs, onUpdatePacks,
  orders, onUpdateOrders,
  expenses, onUpdateExpenses,
  cashShifts = [], onUpdateCashShifts,
  deliveryFee, onChangeDeliveryFee,
  recommendations, onUpdateRecommendations,
  cartRecommendedPack, onUpdateCartRecommendedPack,
  staffUsers, onUpdateStaffUsers,
  storeTitle, onChangeStoreTitle,
  storeFavicon, onChangeStoreFavicon,
  storeInstagram, onChangeStoreInstagram,
  storeFacebook, onChangeStoreFacebook,
  whatsappContactMessage, onChangeWhatsappContactMessage,
  trendsInterval, onChangeTrendsInterval,
  trendsDisplayTime, onChangeTrendsDisplayTime,
  shopConfig, onChangeShopConfig,
  staffPermissions, onUpdateStaffPermissions,
  cartLocations, onUpdateCartLocations,
  testimonials, onUpdateTestimonials,
  storeHeroImage, onChangeStoreHeroImage,
  metaPixelId, onChangeMetaPixelId,
  googleAnalyticsId, onChangeGoogleAnalyticsId,
  onOpenAnalytics
}) {
  // --- Estados Locales para Ajustes (Evita lags en el dashboard completo al escribir) ---
  const [localStoreName, setLocalStoreName] = useState(storeName);
  const [localStoreLogo, setLocalStoreLogo] = useState(storeLogo);
  const [localStoreTitle, setLocalStoreTitle] = useState(storeTitle || '');
  const [localStoreFavicon, setLocalStoreFavicon] = useState(storeFavicon || '🍦');
  const [localStorePhone, setLocalStorePhone] = useState(storePhone);
  const [localStoreInstagram, setLocalStoreInstagram] = useState(storeInstagram || 'https://www.instagram.com/');
  const [localStoreFacebook, setLocalStoreFacebook] = useState(storeFacebook || 'https://www.facebook.com/');
  const [localWhatsappContactMessage, setLocalWhatsappContactMessage] = useState(whatsappContactMessage || '¡Hola! Me gustaría hacer una consulta. 🍦');
  const [localSalesGoal, setLocalSalesGoal] = useState(salesGoal);
  const [localDeliveryFee, setLocalDeliveryFee] = useState(deliveryFee);
  const [localFreeDeliveryThreshold, setLocalFreeDeliveryThreshold] = useState(freeDeliveryThreshold);
  const [localDeliveryCampaignText, setLocalDeliveryCampaignText] = useState(deliveryCampaignText);
  const [localWhatsappGreeting, setLocalWhatsappGreeting] = useState(whatsappGreeting);
  const [localWhatsappFooter, setLocalWhatsappFooter] = useState(whatsappFooter);
  const [localQrCustomUrl, setLocalQrCustomUrl] = useState(qrCustomUrl);
  const [localTicketCustomMessage, setLocalTicketCustomMessage] = useState(ticketCustomMessage || '');
  const [localCatalogOrder, setLocalCatalogOrder] = useState(() => {
    const order = catalogOrder || ['popsicles', 'classic', 'liter', 'packs'];
    return order.includes('popsicles') ? order : ['popsicles', ...order];
  });
  const [localTrendsInterval, setLocalTrendsInterval] = useState(trendsInterval || 25);
  const [localTrendsDisplayTime, setLocalTrendsDisplayTime] = useState(trendsDisplayTime || 6);
  const [localShopConfig, setLocalShopConfig] = useState(() => shopConfig || {
    open: true,
    useHours: false,
    freeDeliveryEnabled: true,
    smsNotificationsEnabled: false,
    smsTemplates: DEFAULT_SMS_TEMPLATES,
    locationTrackingEnabled: true,
    locationUnavailableMessage: 'Nuestros carritos saldran pronto a la calle. Mientras tanto, puedes pedir por delivery y recibir tus helados en casa.',
    locationUnavailableButtonText: 'Ver carta y pedir delivery',
    hours: {
      monday: { enabled: true, open: '09:00', close: '22:00' },
      tuesday: { enabled: true, open: '09:00', close: '22:00' },
      wednesday: { enabled: true, open: '09:00', close: '22:00' },
      thursday: { enabled: true, open: '09:00', close: '22:00' },
      friday: { enabled: true, open: '09:00', close: '22:00' },
      saturday: { enabled: true, open: '09:00', close: '22:00' },
      sunday: { enabled: true, open: '09:00', close: '22:00' }
    }
  });

  const [localTestimonials, setLocalTestimonials] = useState(() => testimonials || []);
  useEffect(() => {
    if (testimonials) setLocalTestimonials(testimonials);
  }, [testimonials]);

  const [localStoreHeroImage, setLocalStoreHeroImage] = useState(storeHeroImage || '');
  const [localMetaPixelId, setLocalMetaPixelId] = useState(metaPixelId || '');
  const [localGoogleAnalyticsId, setLocalGoogleAnalyticsId] = useState(googleAnalyticsId || '');

  const [localLiterActive, setLocalLiterActive] = useState(literConfig?.active !== false);
  const [localLiterPrice, setLocalLiterPrice] = useState(literConfig?.price || 15.0);
  const [localLiterMaxFlavors, setLocalLiterMaxFlavors] = useState(literConfig?.maxFlavors || 3);
  const [localLiterImage, setLocalLiterImage] = useState(literConfig?.image || '');

  const [newCoupon, setNewCoupon] = useState({ code: '', type: 'percentage', value: 10, limit: 100, active: true });
  const [editingCouponCode, setEditingCouponCode] = useState(null);
  const [editCouponData, setEditCouponData] = useState(null);
  const [qrTableNumber, setQrTableNumber] = useState('1');

  const getBaseQrUrl = () => {
    if (qrCustomUrl && qrCustomUrl.trim()) {
      let base = qrCustomUrl.trim();
      if (!/^https?:\/\//i.test(base)) {
        base = `https://${base}`;
      }
      return base;
    }
    return `${window.location.origin}${window.location.pathname}`;
  };

  const getTableQrUrl = (tableNum) => {
    const base = getBaseQrUrl();
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}mesa=${tableNum}`;
  };
  const [logSearchQuery, setLogSearchQuery] = useState('');
  const [logsLimit, setLogsLimit] = useState(20);
  const [showSQLScript, setShowSQLScript] = useState(false);
  const [telegramTestStatus, setTelegramTestStatus] = useState({ loading: false, success: null, error: null });

  const [uploadingState, setUploadingState] = useState({
    logo: false,
    liter: false,
    favicon: false,
    heroImage: false
  });

  // --- Sincronizar estados locales con los globales cuando cambien externamente ---
  useEffect(() => { setLocalStoreName(storeName); }, [storeName]);
  useEffect(() => { setLocalStoreLogo(storeLogo); }, [storeLogo]);
  useEffect(() => { setLocalStoreTitle(storeTitle || ''); }, [storeTitle]);
  useEffect(() => { setLocalStoreFavicon(storeFavicon || '🍦'); }, [storeFavicon]);
  useEffect(() => { setLocalStoreInstagram(storeInstagram || 'https://www.instagram.com/'); }, [storeInstagram]);
  useEffect(() => { setLocalStoreFacebook(storeFacebook || 'https://www.facebook.com/'); }, [storeFacebook]);
  useEffect(() => { setLocalWhatsappContactMessage(whatsappContactMessage || '¡Hola! Me gustaría hacer una consulta. 🍦'); }, [whatsappContactMessage]);
  useEffect(() => { setLocalStorePhone(storePhone); }, [storePhone]);
  useEffect(() => { setLocalSalesGoal(salesGoal); }, [salesGoal]);
  useEffect(() => { setLocalDeliveryFee(deliveryFee); }, [deliveryFee]);
  useEffect(() => { setLocalFreeDeliveryThreshold(freeDeliveryThreshold); }, [freeDeliveryThreshold]);
  useEffect(() => { setLocalDeliveryCampaignText(deliveryCampaignText); }, [deliveryCampaignText]);
  useEffect(() => { setLocalWhatsappGreeting(whatsappGreeting); }, [whatsappGreeting]);
  useEffect(() => { setLocalWhatsappFooter(whatsappFooter); }, [whatsappFooter]);
  useEffect(() => { setLocalQrCustomUrl(qrCustomUrl); }, [qrCustomUrl]);
  useEffect(() => { setLocalTicketCustomMessage(ticketCustomMessage || ''); }, [ticketCustomMessage]);
  useEffect(() => {
    const order = catalogOrder || ['popsicles', 'classic', 'liter', 'packs'];
    setLocalCatalogOrder(order.includes('popsicles') ? order : ['popsicles', ...order]);
  }, [catalogOrder]);
  useEffect(() => { setLocalTrendsInterval(trendsInterval || 25); }, [trendsInterval]);
  useEffect(() => { setLocalTrendsDisplayTime(trendsDisplayTime || 6); }, [trendsDisplayTime]);
  useEffect(() => { setLocalStoreHeroImage(storeHeroImage || ''); }, [storeHeroImage]);
  useEffect(() => { setLocalMetaPixelId(metaPixelId || ''); }, [metaPixelId]);
  useEffect(() => { setLocalGoogleAnalyticsId(googleAnalyticsId || ''); }, [googleAnalyticsId]);
  useEffect(() => {
    if (shopConfig) {
      setLocalShopConfig(prev => ({
        ...prev,
        ...shopConfig,
        smsTemplates: normalizeSmsTemplates(shopConfig.smsTemplates)
      }));
    }
  }, [shopConfig]);

  useEffect(() => {
    if (literConfig) {
      setLocalLiterActive(literConfig.active !== false);
      setLocalLiterPrice(literConfig.price || 15.0);
      setLocalLiterMaxFlavors(literConfig.maxFlavors || 3);
      setLocalLiterImage(literConfig.image || '');
    }
  }, [literConfig]);

  const handleSaveSettings = () => {
    if ([localShopConfig.tableOrdersEnabled, localShopConfig.barOrdersEnabled, localShopConfig.deliveryOrdersEnabled].every(value => value === false)) {
      alert('Activa al menos un canal de venta: mesas, barra o delivery.');
      return;
    }
    if (localGoogleAnalyticsId.trim() && !isGoogleMeasurementId(localGoogleAnalyticsId)) {
      alert('El ID de Google Analytics debe tener el formato G- seguido de letras y números.');
      return;
    }
    const promotion = normalizePromotion(localShopConfig.promotion);
    const promotionError = validatePromotion({ ...DEFAULT_PROMOTION, ...localShopConfig.promotion });
    if (promotionError) { alert(promotionError); return; }
    // Sanitizar URLs para evitar enlaces HTTP inseguros (mixed content) en HTTPS
    const sanitizedLogo = localStoreLogo.toLowerCase().startsWith('http') ? sanitizeUrlToHTTPS(localStoreLogo) : localStoreLogo.trim();
    const sanitizedFavicon = localStoreFavicon.toLowerCase().startsWith('http') ? sanitizeUrlToHTTPS(localStoreFavicon) : localStoreFavicon.trim();
    const sanitizedInstagram = localStoreInstagram.toLowerCase().startsWith('http') ? sanitizeUrlToHTTPS(localStoreInstagram) : localStoreInstagram.trim();
    const sanitizedFacebook = localStoreFacebook.toLowerCase().startsWith('http') ? sanitizeUrlToHTTPS(localStoreFacebook) : localStoreFacebook.trim();
    const sanitizedQrUrl = sanitizeUrlToHTTPS(localQrCustomUrl);
    const sanitizedLiterImage = sanitizeUrlToHTTPS(localLiterImage);

    onChangeStoreName(localStoreName);
    onChangeStoreLogo(sanitizedLogo);
    if (onChangeStoreTitle) onChangeStoreTitle(localStoreTitle);
    if (onChangeStoreFavicon) onChangeStoreFavicon(sanitizedFavicon);
    if (onChangeStoreInstagram) onChangeStoreInstagram(sanitizedInstagram);
    if (onChangeStoreFacebook) onChangeStoreFacebook(sanitizedFacebook);
    onChangeStorePhone(localStorePhone);
    if (onChangeWhatsappContactMessage) onChangeWhatsappContactMessage(localWhatsappContactMessage);
    if (onChangeStoreHeroImage) onChangeStoreHeroImage(localStoreHeroImage);
    if (onChangeMetaPixelId) onChangeMetaPixelId(localMetaPixelId);
    if (onChangeGoogleAnalyticsId) onChangeGoogleAnalyticsId(localGoogleAnalyticsId.trim().toUpperCase());
    onChangeSalesGoal(parseFloat(localSalesGoal) || 0);
    if (onChangeDeliveryFee) onChangeDeliveryFee(parseFloat(localDeliveryFee) || 0);
    onChangeFreeDeliveryThreshold(parseFloat(localFreeDeliveryThreshold) || 0);
    onChangeDeliveryCampaignText(localDeliveryCampaignText);
    onChangeWhatsappGreeting(localWhatsappGreeting);
    onChangeWhatsappFooter(localWhatsappFooter);
    onChangeQrCustomUrl(sanitizedQrUrl);
    onUpdateTicketCustomMessage(localTicketCustomMessage.trim().slice(0, 240));

    onUpdateLiterConfig({
      active: !!localLiterActive,
      price: parseFloat(localLiterPrice) || 15.0,
      maxFlavors: parseInt(localLiterMaxFlavors, 10) || 3,
      image: sanitizedLiterImage
    });

    if (onUpdateCatalogOrder) {
      onUpdateCatalogOrder(localCatalogOrder);
    }
    if (onUpdateTestimonials) {
      onUpdateTestimonials(localTestimonials);
    }
    if (onChangeTrendsInterval) onChangeTrendsInterval(parseInt(localTrendsInterval, 10) || 25);
    if (onChangeTrendsDisplayTime) onChangeTrendsDisplayTime(parseInt(localTrendsDisplayTime, 10) || 6);
    if (onChangeShopConfig) {
      onChangeShopConfig({
        ...localShopConfig,
        promotion,
        attentionLimits: attentionLimits(localShopConfig.attentionLimits),
        deliveryZones: normalizeZones(localShopConfig.deliveryZones),
        smsTemplates: normalizeSmsTemplates(localShopConfig.smsTemplates)
      });
    }
    
    addLog(`Ajustes de heladería guardados en la nube por ${currentUser?.name || 'Administrador'}.`);
    alert("¡Ajustes de heladería guardados y sincronizados correctamente en la nube!");
  };

  const handleAddCouponSubmit = (e) => {
    e.preventDefault();
    if (!newCoupon.code.trim()) return;

    const formattedCode = newCoupon.code.toUpperCase().trim();

    if (coupons.some(c => c.code === formattedCode)) {
      alert("Ya existe un cupón con este código.");
      return;
    }

    const added = {
      code: formattedCode,
      type: newCoupon.type,
      value: newCoupon.type === 'free_delivery' ? 0 : parseFloat(newCoupon.value) || 0,
      limit: parseInt(newCoupon.limit, 10) || 0,
      usedCount: 0,
      active: newCoupon.active !== false,
      description: newCoupon.type === 'free_delivery' 
        ? 'Envío gratis' 
        : (newCoupon.type === 'percentage' 
            ? `${newCoupon.value}% de descuento` 
            : `S/ ${parseFloat(newCoupon.value).toFixed(2)} de descuento`)
    };

    onUpdateCoupons([...coupons, added]);
    setNewCoupon({ code: '', type: 'percentage', value: 10, limit: 100, active: true });
    addLog(`Cupón creado: ${added.code} (${added.description}) por ${currentUser?.name}.`);
  };

  const handleEditCouponClick = (coupon) => {
    setEditingCouponCode(coupon.code);
    setEditCouponData({ 
      ...coupon,
      limit: coupon.limit || 0
    });
  };

  const handleSaveCouponEdit = (e) => {
    e.preventDefault();
    if (!editCouponData.code.trim()) return;

    const formattedCode = editCouponData.code.toUpperCase().trim();

    if (formattedCode !== editingCouponCode && coupons.some(c => c.code === formattedCode)) {
      alert("Ya existe otro cupón con este código.");
      return;
    }

    const updatedValue = editCouponData.type === 'free_delivery' ? 0 : parseFloat(editCouponData.value) || 0;
    const updatedDescription = editCouponData.type === 'free_delivery' 
      ? 'Envío gratis' 
      : (editCouponData.type === 'percentage' 
          ? `${updatedValue}% de descuento` 
          : `S/ ${updatedValue.toFixed(2)} de descuento`);

    const updatedCoupons = coupons.map(c => {
      if (c.code === editingCouponCode) {
        return {
          ...c,
          code: formattedCode,
          type: editCouponData.type,
          value: updatedValue,
          limit: parseInt(editCouponData.limit, 10) || 0,
          active: editCouponData.active !== false,
          description: updatedDescription
        };
      }
      return c;
    });

    onUpdateCoupons(updatedCoupons);
    setEditingCouponCode(null);
    setEditCouponData(null);
    addLog(`Cupón editado: ${editingCouponCode} -> ${formattedCode} por ${currentUser?.name}.`);
  };

  const handleToggleCouponActive = (couponCode) => {
    const updatedCoupons = coupons.map(c => {
      if (c.code === couponCode) {
        const nextState = !c.active;
        addLog(`Cupón ${couponCode} ${nextState ? 'activado' : 'desactivado'} por ${currentUser?.name || 'Administrador'}.`);
        return { ...c, active: nextState };
      }
      return c;
    });
    onUpdateCoupons(updatedCoupons);
  };

  const handlePrintQR = () => {
    const qrLink = getTableQrUrl(qrTableNumber);
    const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(qrLink)}`;
    const printWindow = window.open('', '_blank', 'width=600,height=600');
    if (!printWindow) return;
    printWindow.document.write(`
      <html>
        <head>
          <title>MESA ${escapeHTML(qrTableNumber)} - ${escapeHTML(storeName)}</title>
          <style>
            body {
              font-family: Arial, sans-serif;
              text-align: center;
              padding: 40px;
              color: #222;
            }
            .container {
              border: 4px dashed #ff4081;
              padding: 30px;
              border-radius: 20px;
              max-width: 400px;
              margin: 0 auto;
            }
            h1 {
              font-size: 2.5rem;
              margin-bottom: 5px;
              color: #ff4081;
            }
            h2 {
              font-size: 1.5rem;
              margin-top: 0;
              color: #555;
            }
            img {
              margin: 20px 0;
              width: 250px;
              height: 250px;
            }
            p {
              font-size: 1rem;
              font-weight: bold;
              color: #666;
            }
          </style>
        </head>
        <body onload="window.print(); window.close();">
          <div class="container">
            <h1>${escapeHTML(storeName)}</h1>
            <h2>🍽️ MESA ${escapeHTML(qrTableNumber)}</h2>
            <img src="${escapeHTML(qrImageUrl)}" alt="Código QR Mesa ${escapeHTML(qrTableNumber)}" />
            <p>Escanea este código para ver nuestra carta digital y realizar tu pedido desde tu celular 📱</p>
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const handleToggleTableCategory = (category, checked) => {
    setLocalShopConfig(prev => {
      const currentCategories = prev.tableCatalogCategories || ['popsicles', 'classic', 'liter', 'packs'];
      let updatedCategories;
      if (checked) {
        if (!currentCategories.includes(category)) {
          updatedCategories = [...currentCategories, category];
        } else {
          updatedCategories = currentCategories;
        }
      } else {
        updatedCategories = currentCategories.filter(c => c !== category);
        if (updatedCategories.length === 0) {
          alert("Debes seleccionar al menos una categoría visible.");
          return prev;
        }
      }
      return {
        ...prev,
        tableCatalogCategories: updatedCategories
      };
    });
  };

  const handleDefaultCustomizerChange = (field, value) => {
    setLocalShopConfig(prev => ({
      ...prev,
      defaultCustomizer: {
        ...(prev?.defaultCustomizer || {
          baseId: 'cono',
          flavorId: 'lucuma',
          toppingId: 'chispas',
          syrupId: 'fresa_sauce'
        }),
        [field]: value
      }
    }));
  };

  const handleImageUpload = async (file, type, targetSetter) => {
    if (!file) return;
    setUploadingState(prev => ({ ...prev, [type]: true }));
    try {
      const url = await uploadToR2(file, type);
      targetSetter(url);
      alert("📸 Imagen subida y optimizada a WebP correctamente.");
    } catch (err) {
      console.error("Error al subir imagen a R2:", err);
      alert(`❌ Error al subir imagen a Cloudflare R2: ${err.message || err}`);
    } finally {
      setUploadingState(prev => ({ ...prev, [type]: false }));
    }
  };

  const handleTestTelegramConnection = async () => {
    setTelegramTestStatus({ loading: true, success: null, error: null });
    try {
      let headers = { 'Content-Type': 'application/json' };
      if (supabase) {
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData?.session?.access_token;
        if (accessToken) {
          headers['Authorization'] = `Bearer ${accessToken}`;
        }
      }

      const testMsg = `🔔 *¡Conexión Exitosa!*\n\nTu bot de Telegram ha sido correctamente configurado para la heladería *${localStoreName || storeName}*.\n\nRecibirás una notificación por este canal cada vez que se realice un nuevo pedido. 🎉`;
      const response = await fetch('/api/telegram', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: testMsg,
          parse_mode: 'Markdown',
          kind: 'test'
        })
      });

      const responseText = await response.text().catch(() => '');
      let resData = {};
      try {
        resData = responseText ? JSON.parse(responseText) : {};
      } catch {
        resData = {};
      }
      if (response.ok && resData.ok !== false) {
        setTelegramTestStatus({ loading: false, success: true, error: null });
        addLog("Notificación de prueba enviada con éxito a Telegram.");
      } else {
        const isCloudflareHtmlError =
          responseText.toLowerCase().includes('<!doctype html') ||
          responseText.toLowerCase().includes('cloudflare') ||
          responseText.toLowerCase().includes('bad gateway');
        const fallbackError = isCloudflareHtmlError
          ? `Cloudflare devolvio ${response.status} antes de completar la funcion. Revisa el deployment y los logs de Pages Functions.`
          : responseText || `Error al conectar con Telegram API. HTTP ${response.status}`;

        throw new Error(resData.error || fallbackError);
      }
    } catch (err) {
      setTelegramTestStatus({ 
        loading: false, 
        success: false, 
        error: `Fallo al enviar mensaje: ${err.message || err}` 
      });
      addLog(`Error probando bot de Telegram: ${err.message || err}`);
    }
  };

  const [sendingManualTelegramReport, setSendingManualTelegramReport] = useState(false);

  const handleSendTelegramSummaryNow = async () => {
    setSendingManualTelegramReport(true);
    try {
      const res = await sendDailySalesReportToTelegram({
        orders: orders || [],
        storeName: localStoreName || storeName || 'Friozo'
      });
      if (res.success) {
        alert("¡Reporte diario de ventas enviado con éxito a Telegram! 🚀");
        if (addLog) addLog(`Reporte manual de ventas enviado a Telegram por ${currentUser?.name || 'Administrador'}.`);
      } else {
        alert(`Error al enviar reporte a Telegram: ${res.error || 'Respuesta no exitosa'}`);
      }
    } catch (e) {
      alert(`Error al enviar reporte: ${e.message || e}`);
    } finally {
      setSendingManualTelegramReport(false);
    }
  };

  const handleExportAuditoryLog = () => {
    const header = `=== REPORTE DE BITÁCORA DE AUDITORÍA - ${storeName.toUpperCase()} ===\nGenerado: ${new Date().toLocaleString('es-PE')}\n\n`;
    const logsText = logs.map(l => `[${l.time}] ${l.text}`).join('\n');
    const blob = new Blob([header + logsText], { type: 'text/plain;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.setAttribute('download', `auditoria_${storeName.toLowerCase().replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.txt`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportBackup = () => {
    try {
      const backupData = {
        version: '1.0',
        timestamp: new Date().toISOString(),
        storeName,
        storeLogo,
        storeTitle,
        storeFavicon,
        storeInstagram,
        storeFacebook,
        whatsappContactMessage,
        flavors,
        toppings,
        bases,
        packs,
        orders,
        expenses,
        cashShifts,
        deliveryFee,
        shopOpen,
        freeDeliveryThreshold,
        deliveryCampaignText,
        storePhone,
        salesGoal,
        whatsappGreeting,
        whatsappFooter,
        qrCustomUrl,
        recommendations,
        cartRecommendedPack,
        staffUsers,
        cartLocations,
        literConfig,
        ticketCustomMessage,
        catalogOrder,
        coupons,
        shopConfig,
        staffPermissions,
        trendsInterval,
        trendsDisplayTime
      };

      const jsonString = JSON.stringify(backupData, null, 2);
      const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
      const downloadLink = document.createElement('a');
      downloadLink.href = URL.createObjectURL(blob);
      const filename = `backup_heladeria_${new Date().toISOString().slice(0, 10)}.json`;
      downloadLink.setAttribute('download', filename);
      document.body.appendChild(downloadLink);
      downloadLink.click();
      document.body.removeChild(downloadLink);

      addLog(`Copia de seguridad de la base de datos descargada por ${currentUser?.name}.`);
      alert("Copia de seguridad exportada con éxito en tu computadora.");
    } catch (err) {
      alert("Error al exportar copia de seguridad: " + err.message);
    }
  };

  const handleImportBackup = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = JSON.parse(event.target.result);
        
        if (!data || typeof data !== 'object') {
          throw new Error("El archivo no contiene un formato de copia de seguridad válido.");
        }

        if (window.confirm("¿Deseas restaurar esta copia? Los registros del archivo se fusionarán con los actuales; no se eliminarán pedidos, gastos ni cierres posteriores.")) {
          const mergeById = (current, restored) => {
            const map = new Map((Array.isArray(current) ? current : []).map(item => [item?.id, item]));
            (Array.isArray(restored) ? restored : []).forEach(item => { if (item?.id) map.set(item.id, item); });
            return [...map.values()];
          };

          // Guardar primero los registros operativos. Si falla la nube, no se aplica una restauración parcial.
          if (data.orders && onUpdateOrders && !await onUpdateOrders(mergeOrders(orders, data.orders))) {
            throw new Error('No se pudieron restaurar todos los pedidos. Revisa el aviso antes de continuar.');
          }
          if (data.expenses && onUpdateExpenses && !await onUpdateExpenses(mergeById(expenses, data.expenses))) {
            throw new Error('No se pudieron restaurar los gastos.');
          }
          if (data.cashShifts && onUpdateCashShifts && !await onUpdateCashShifts(mergeById(cashShifts, data.cashShifts))) {
            throw new Error('No se pudieron restaurar los cierres de caja.');
          }

          // 1. Actualizar los estados del padre mediante callbacks
          if (data.storeName && onChangeStoreName) onChangeStoreName(data.storeName);
          if (data.storeLogo && onChangeStoreLogo) onChangeStoreLogo(data.storeLogo);
          if (data.storeTitle && onChangeStoreTitle) onChangeStoreTitle(data.storeTitle);
          if (data.storeFavicon && onChangeStoreFavicon) onChangeStoreFavicon(data.storeFavicon);
          if (data.storeInstagram && onChangeStoreInstagram) onChangeStoreInstagram(data.storeInstagram);
          if (data.storeFacebook && onChangeStoreFacebook) onChangeStoreFacebook(data.storeFacebook);
          if (data.flavors && onUpdateFlavors) onUpdateFlavors(data.flavors);
          if (data.toppings && onUpdateToppings) onUpdateToppings(data.toppings);
          if (data.bases && onUpdateBases) onUpdateBases(data.bases);
          if (data.packs && onUpdatePacks) onUpdatePacks(data.packs);
          if (data.deliveryFee !== undefined && onChangeDeliveryFee) onChangeDeliveryFee(parseFloat(data.deliveryFee));
          if (data.shopOpen !== undefined && onToggleShopOpen) onToggleShopOpen(data.shopOpen);
          if (data.freeDeliveryThreshold !== undefined && onChangeFreeDeliveryThreshold) onChangeFreeDeliveryThreshold(parseFloat(data.freeDeliveryThreshold));
          if (data.deliveryCampaignText !== undefined && onChangeDeliveryCampaignText) onChangeDeliveryCampaignText(data.deliveryCampaignText);
          if (data.storePhone !== undefined && onChangeStorePhone) onChangeStorePhone(data.storePhone);
          if (data.whatsappContactMessage !== undefined && onChangeWhatsappContactMessage) onChangeWhatsappContactMessage(data.whatsappContactMessage);
          if (data.salesGoal !== undefined && onChangeSalesGoal) onChangeSalesGoal(parseFloat(data.salesGoal));
          if (data.whatsappGreeting !== undefined && onChangeWhatsappGreeting) onChangeWhatsappGreeting(data.whatsappGreeting);
          if (data.whatsappFooter !== undefined && onChangeWhatsappFooter) onChangeWhatsappFooter(data.whatsappFooter);
          if (data.qrCustomUrl !== undefined && onChangeQrCustomUrl) onChangeQrCustomUrl(data.qrCustomUrl);
          if (data.literConfig && onUpdateLiterConfig) onUpdateLiterConfig(data.literConfig);
          if (data.ticketCustomMessage && onUpdateTicketCustomMessage) onUpdateTicketCustomMessage(data.ticketCustomMessage);
          if (data.catalogOrder && onUpdateCatalogOrder) onUpdateCatalogOrder(data.catalogOrder);
          if (data.recommendations && onUpdateRecommendations) onUpdateRecommendations(data.recommendations);
          if (data.cartRecommendedPack && onUpdateCartRecommendedPack) onUpdateCartRecommendedPack(data.cartRecommendedPack);
          if (data.staffUsers && onUpdateStaffUsers) onUpdateStaffUsers(data.staffUsers);
          if (data.cartLocations && onUpdateCartLocations) onUpdateCartLocations(data.cartLocations);
          if (data.coupons && onUpdateCoupons) onUpdateCoupons(data.coupons);
          if (data.shopConfig && onChangeShopConfig) onChangeShopConfig(data.shopConfig);
          if (data.staffPermissions && onUpdateStaffPermissions) onUpdateStaffPermissions(data.staffPermissions);
          if (data.trendsInterval !== undefined && onChangeTrendsInterval) onChangeTrendsInterval(parseInt(data.trendsInterval, 10));
          if (data.trendsDisplayTime !== undefined && onChangeTrendsDisplayTime) onChangeTrendsDisplayTime(parseInt(data.trendsDisplayTime, 10));

          // 2. Actualizar estados locales de SettingsManager para que los formularios reflejen los nuevos valores al instante
          if (data.storeName !== undefined) setLocalStoreName(data.storeName);
          if (data.storeLogo !== undefined) setLocalStoreLogo(data.storeLogo);
          if (data.storeTitle !== undefined) setLocalStoreTitle(data.storeTitle);
          if (data.storeFavicon !== undefined) setLocalStoreFavicon(data.storeFavicon);
          if (data.storePhone !== undefined) setLocalStorePhone(data.storePhone);
          if (data.storeInstagram !== undefined) setLocalStoreInstagram(data.storeInstagram);
          if (data.storeFacebook !== undefined) setLocalStoreFacebook(data.storeFacebook);
          if (data.whatsappContactMessage !== undefined) setLocalWhatsappContactMessage(data.whatsappContactMessage);
          if (data.salesGoal !== undefined) setLocalSalesGoal(data.salesGoal);
          if (data.deliveryFee !== undefined) setLocalDeliveryFee(data.deliveryFee);
          if (data.freeDeliveryThreshold !== undefined) setLocalFreeDeliveryThreshold(data.freeDeliveryThreshold);
          if (data.deliveryCampaignText !== undefined) setLocalDeliveryCampaignText(data.deliveryCampaignText);
          if (data.whatsappGreeting !== undefined) setLocalWhatsappGreeting(data.whatsappGreeting);
          if (data.whatsappFooter !== undefined) setLocalWhatsappFooter(data.whatsappFooter);
          if (data.qrCustomUrl !== undefined) setLocalQrCustomUrl(data.qrCustomUrl);
          if (data.ticketCustomMessage !== undefined) setLocalTicketCustomMessage(data.ticketCustomMessage);
          if (data.catalogOrder !== undefined) setLocalCatalogOrder(data.catalogOrder);
          if (data.trendsInterval !== undefined) setLocalTrendsInterval(data.trendsInterval);
          if (data.trendsDisplayTime !== undefined) setLocalTrendsDisplayTime(data.trendsDisplayTime);
          if (data.shopConfig !== undefined) setLocalShopConfig(data.shopConfig);

          // 3. Sincronizar en lote a Supabase
          if (supabase) {
            const keysToSync = [];
            const addKey = (key, val) => {
              if (val !== undefined) {
                keysToSync.push({ key, value: val });
              }
            };
            addKey('store_name', data.storeName);
            addKey('store_logo', data.storeLogo);
            addKey('store_title', data.storeTitle);
            addKey('store_favicon', data.storeFavicon);
            addKey('store_instagram', data.storeInstagram);
            addKey('store_facebook', data.storeFacebook);
            addKey('flavors', data.flavors);
            addKey('toppings', data.toppings);
            addKey('bases', data.bases);
            addKey('packs', data.packs);
            // Pedidos, gastos y cierres ya se guardaron fusionados mediante sus callbacks.
            addKey('delivery_fee', data.deliveryFee);
            if (data.shopConfig) {
              addKey('shop_open', data.shopConfig);
            } else {
              addKey('shop_open', data.shopOpen);
            }
            addKey('coupons', data.coupons);
            addKey('free_delivery_threshold', data.freeDeliveryThreshold);
            addKey('delivery_campaign_text', data.deliveryCampaignText);
            addKey('store_phone', data.storePhone);
            addKey('whatsapp_contact_message', data.whatsappContactMessage);
            addKey('sales_goal', data.salesGoal);
            addKey('whatsapp_greeting', data.whatsappGreeting);
            addKey('whatsapp_footer', data.whatsappFooter);
            addKey('qr_custom_url', data.qrCustomUrl);
            addKey('liter_config', data.literConfig);
            addKey('ticket_custom_message', data.ticketCustomMessage);
            addKey('catalog_order', data.catalogOrder);
            addKey('recommendations', data.recommendations);
            addKey('cart_recommended_pack', data.cartRecommendedPack);
            addKey('staff_users', data.staffUsers);
            addKey('cart_locations', data.cartLocations);
            addKey('staff_permissions', data.staffPermissions);
            addKey('trends_interval', data.trendsInterval);
            addKey('trends_display_time', data.trendsDisplayTime);

            if (keysToSync.length && !await updateMultipleSyncedData(keysToSync)) {
              throw new Error('No se pudieron sincronizar los ajustes de la copia con la nube.');
            }
          }

          addLog(`Base de datos restaurada desde copia de seguridad por ${currentUser?.name}.`);
          alert("¡Copia de seguridad fusionada con éxito y sincronizada con la nube!");
        }
      } catch (err) {
        alert("Error al importar copia de seguridad: " + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="settings-dashboard">
      <SettingsOverview config={localShopConfig} onChangeChannel={(key, checked) => setLocalShopConfig(previous => ({ ...previous, [key]: checked }))} onSave={handleSaveSettings} onOpenAnalytics={onOpenAnalytics} />

      <div id="settings-payments" className="settings-detail-section">
      <PaymentMethodsSettings
        value={localShopConfig.paymentMethods}
        onChange={paymentMethods => setLocalShopConfig(previous => ({ ...previous, paymentMethods }))}
        onSave={async () => {
          const nextConfig = { ...shopConfig, paymentMethods: localShopConfig.paymentMethods || {} };
          if (!await updateMultipleSyncedData([{ key: 'shop_open', value: nextConfig }])) throw new Error('No se pudo guardar.');
          onChangeShopConfig?.(nextConfig);
          addLog?.('Métodos de pago actualizados por ' + (currentUser?.name || 'Administrador'));
        }}
      />
      </div>
      <div id="settings-promotions" className="settings-detail-section">
      <PromotionEditor
        popupValue={localShopConfig.popupPromotion || (localShopConfig.promotion ? {
          ...localShopConfig.promotion,
          enabled: localShopConfig.promotion.showWelcome ?? localShopConfig.promotion.enabled ?? false
        } : undefined)}
        webValue={localShopConfig.webPromotion || (localShopConfig.promotion ? {
          ...localShopConfig.promotion,
          enabled: false
        } : undefined)}
        onPopupChange={patch => setLocalShopConfig(prev => ({
          ...prev,
          popupPromotion: {
            ...DEFAULT_POPUP_PROMOTION,
            ...(prev.popupPromotion || (prev.promotion ? {
              ...prev.promotion,
              enabled: prev.promotion.showWelcome ?? prev.promotion.enabled ?? false
            } : {})),
            ...patch
          }
        }))}
        onWebChange={patch => setLocalShopConfig(prev => ({
          ...prev,
          webPromotion: {
            ...DEFAULT_WEB_PROMOTION,
            ...(prev.webPromotion || (prev.promotion ? { ...prev.promotion, enabled: false } : {})),
            ...patch
          }
        }))}
        onUpload={async (file, onUploaded) => {
          if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10000000) throw new Error('Elige una imagen JPG, PNG o WebP de hasta 10 MB.');
          const blob = await compressToWebP(file, 900, 0.8);
          if (blob.size > 280000) throw new Error('Esta imagen es muy pesada. Elige una imagen más pequeña.');
          const image = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
            reader.readAsDataURL(blob);
          });
          onUploaded(image);
        }}
        onSave={async () => {
          const popupDraft = {
            ...DEFAULT_POPUP_PROMOTION,
            ...(localShopConfig.popupPromotion || (localShopConfig.promotion ? {
              ...localShopConfig.promotion,
              enabled: localShopConfig.promotion.showWelcome ?? localShopConfig.promotion.enabled ?? false
            } : {}))
          };
          const webDraft = {
            ...DEFAULT_WEB_PROMOTION,
            ...(localShopConfig.webPromotion || (localShopConfig.promotion ? { ...localShopConfig.promotion, enabled: false } : {}))
          };

          const popupError = validatePromotion(popupDraft);
          if (popupError) throw new Error(`[Pop-up emergente] ${popupError}`);
          const webError = validatePromotion(webDraft);
          if (webError) throw new Error(`[Banner en la web] ${webError}`);

          const popupPromotion = normalizePromotion(popupDraft, DEFAULT_POPUP_PROMOTION);
          const webPromotion = normalizePromotion(webDraft, DEFAULT_WEB_PROMOTION);

          const nextConfig = {
            ...shopConfig,
            popupPromotion,
            webPromotion,
            promotion: { ...webPromotion, showWelcome: popupPromotion.enabled }
          };

          const saved = await updateMultipleSyncedData([{ key: 'shop_open', value: nextConfig }]);
          if (!saved) throw new Error('No se pudo guardar en la nube. Revisa tu conexión y tu sesión de administrador.');
          setLocalShopConfig(prev => ({
            ...prev,
            popupPromotion,
            webPromotion,
            promotion: nextConfig.promotion
          }));
          onChangeShopConfig?.(nextConfig);
          addLog(`Promociones guardadas (Pop-up: ${popupPromotion.enabled ? 'Activado' : 'Desactivado'}, Web: ${webPromotion.enabled ? 'Activado' : 'Desactivado'}) por ${currentUser?.name || 'Administrador'}.`);
        }}
      />
      </div>
      
      <div className="glass settings-detail-section" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '15px' }}>
        
        {/* Nombre, Título, Logo y Favicon del Local */}
        <div className="admin-split" style={{ display: 'grid', gap: '15px', borderBottom: '1px solid var(--border-color)', paddingBottom: '15px' }}>
          <div className="form-group">
            <label htmlFor="store-name-input">Nombre de la Heladería / Sitio Web</label>
            <input
              id="store-name-input"
              name="store-name"
              type="text"
              className="form-control"
              value={localStoreName}
              onChange={(e) => setLocalStoreName(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label htmlFor="store-logo-input">Emoji o Imagen Logotipo</label>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                id="store-logo-input"
                name="store-logo"
                type="text"
                className="form-control"
                placeholder="Emoji o URL"
                value={localStoreLogo}
                onChange={(e) => setLocalStoreLogo(e.target.value)}
                style={{ flex: 1 }}
              />
              <label 
                htmlFor="logo-image-upload" 
                className="btn btn-secondary" 
                style={{ 
                  padding: '8px 12px', 
                  fontSize: '0.8rem', 
                  cursor: 'pointer', 
                  margin: 0, 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center',
                  gap: '4px',
                  whiteSpace: 'nowrap'
                }}
              >
                📁 {uploadingState.logo ? 'Subiendo...' : 'Subir'}
              </label>
              <input 
                type="file" 
                accept="image/*" 
                style={{ display: 'none' }} 
                id="logo-image-upload" 
                onChange={(e) => handleImageUpload(e.target.files[0], 'logo', setLocalStoreLogo)} 
                disabled={uploadingState.logo}
              />
            </div>
          </div>

          <div className="form-group" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="store-title-input">Título de la Página (SEO - Recomendado min 50 caracteres)</label>
            <input
              id="store-title-input"
              name="store-title"
              type="text"
              className="form-control"
              placeholder="Ej: Friozo - Helados artesanales y delivery"
              value={localStoreTitle}
              onChange={(e) => setLocalStoreTitle(e.target.value)}
            />
            <span style={{ fontSize: '0.7rem', color: localStoreTitle.length >= 50 ? 'var(--success)' : 'var(--danger)', fontWeight: 600 }}>
              Longitud actual: {localStoreTitle.length} caracteres {localStoreTitle.length < 50 && "(Demasiado corto para SEO)"}
            </span>
          </div>

          <div className="form-group" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="store-favicon-input" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>🎨 Ícono de la Web / Favicon de Pestaña</span>
              {localStoreLogo && (
                <button
                  type="button"
                  onClick={() => setLocalStoreFavicon(localStoreLogo)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--primary-color)',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                    padding: 0
                  }}
                >
                  🖼️ Usar Mi Logotipo como Ícono
                </button>
              )}
            </label>

            {/* Vista Previa en Vivo de la Pestaña del Navegador */}
            <div style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              padding: '8px 14px',
              marginBottom: '10px',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              width: 'fit-content',
              maxWidth: '100%',
              fontSize: '0.82rem',
              boxShadow: '0 2px 6px rgba(0,0,0,0.04)'
            }}>
              <span style={{ fontSize: '0.7rem', color: 'var(--text-light)', fontWeight: 600 }}>
                Vista previa en navegador:
              </span>
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                background: 'var(--bg-primary, #fff)',
                border: '1px solid var(--border-color)',
                padding: '4px 10px',
                borderRadius: '8px 8px 0 0',
                borderBottom: '2px solid var(--primary-color)'
              }}>
                {localStoreFavicon && (localStoreFavicon.startsWith('http') || localStoreFavicon.startsWith('/') || localStoreFavicon.startsWith('data:')) ? (
                  <img
                    src={localStoreFavicon}
                    alt="Favicon"
                    style={{ width: '16px', height: '16px', objectFit: 'contain', borderRadius: '3px' }}
                    onError={(e) => { e.target.style.display = 'none'; }}
                  />
                ) : (
                  <span style={{ fontSize: '1rem', lineHeight: 1 }}>{localStoreFavicon || '🍦'}</span>
                )}
                <span style={{ fontWeight: 600, color: 'var(--text-dark)', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.76rem' }}>
                  {localStoreTitle || localStoreName || 'Friozo - Heladería'}
                </span>
                <span style={{ color: 'var(--text-light)', fontSize: '0.7rem', marginLeft: '4px' }}>✕</span>
              </div>
            </div>

            {/* Selector Rápido de Emojis */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', fontWeight: 600 }}>
                Atajos de íconos:
              </span>
              {['🍦', '🍨', '🍧', '🍓', '🍫', '🥤', '🧇', '🧁', '⭐', '❄️'].map(emoji => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setLocalStoreFavicon(emoji)}
                  style={{
                    background: localStoreFavicon === emoji ? 'var(--primary-color)' : 'var(--bg-secondary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '3px 8px',
                    fontSize: '1rem',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                  title={`Usar emoji ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                id="store-favicon-input"
                name="store-favicon"
                type="text"
                className="form-control"
                placeholder="Ej: 🍦 o enlace de imagen https://..."
                value={localStoreFavicon}
                onChange={(e) => setLocalStoreFavicon(e.target.value)}
                style={{ flex: 1 }}
              />
              <label 
                htmlFor="favicon-image-upload" 
                className="btn btn-secondary" 
                style={{ 
                  padding: '8px 12px', 
                  fontSize: '0.8rem', 
                  cursor: 'pointer', 
                  margin: 0, 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center',
                  gap: '4px',
                  whiteSpace: 'nowrap'
                }}
              >
                📁 {uploadingState.favicon ? 'Subiendo...' : 'Subir Ícono'}
              </label>
              <input 
                type="file" 
                accept="image/*" 
                style={{ display: 'none' }} 
                id="favicon-image-upload" 
                onChange={(e) => handleImageUpload(e.target.files[0], 'favicon', setLocalStoreFavicon)} 
                disabled={uploadingState.favicon}
              />
            </div>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>
              Elige un emoji, sube una imagen personalizada (PNG, WebP, SVG) o pega una URL para que aparezca en la pestaña del navegador y al guardar en pantalla de inicio.
            </span>
          </div>

          <div className="form-group" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="store-hero-price-input">Precio destacado del inicio (opcional)</label>
            <input
              id="store-hero-price-input"
              name="store-hero-price"
              type="text"
              className="form-control"
              maxLength={40}
              placeholder="Ej. Desde S/ 1.50 · Si lo dejas vacío se calcula con el helado más barato"
              value={localShopConfig.heroPriceText || ''}
              onChange={(e) => setLocalShopConfig(prev => ({ ...prev, heroPriceText: e.target.value.slice(0, 40) }))}
            />
            <span style={{ fontSize: '0.72rem', color: 'var(--text-light)' }}>Aparece bajo los botones del inicio, junto a "placer sin vueltas".</span>
          </div>

          <div className="form-group" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="store-hero-image-input">Imagen del Banner Catálogo (Hero) - Opcional</label>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                id="store-hero-image-input"
                name="store-hero-image"
                type="text"
                className="form-control"
                placeholder="Enlace de imagen https://..."
                value={localStoreHeroImage}
                onChange={(e) => setLocalStoreHeroImage(e.target.value)}
                style={{ flex: 1 }}
              />
              <label 
                htmlFor="hero-image-upload" 
                className="btn btn-secondary" 
                style={{ 
                  padding: '8px 12px', 
                  fontSize: '0.8rem', 
                  cursor: 'pointer', 
                  margin: 0, 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center',
                  gap: '4px',
                  whiteSpace: 'nowrap'
                }}
              >
                📁 {uploadingState.heroImage ? 'Subiendo...' : 'Subir'}
              </label>
              <input 
                type="file" 
                accept="image/*" 
                style={{ display: 'none' }} 
                id="hero-image-upload" 
                onChange={(e) => handleImageUpload(e.target.files[0], 'heroImage', setLocalStoreHeroImage)} 
                disabled={uploadingState.heroImage}
              />
            </div>
            {localStoreHeroImage && (
              <div style={{ marginTop: '8px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                <img 
                  src={localStoreHeroImage} 
                  alt="Vista previa Hero" 
                  style={{ maxHeight: '80px', borderRadius: '6px', border: '1px solid var(--border-color)' }}
                />
                <button 
                  type="button" 
                  className="btn btn-secondary" 
                  style={{ padding: '4px 8px', fontSize: '0.75rem', color: 'var(--danger)', borderColor: 'var(--danger)' }}
                  onClick={() => setLocalStoreHeroImage('')}
                >
                  Quitar Imagen
                </button>
              </div>
            )}
            <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>
              Si configuras una imagen, se mostrará en el banner superior del catálogo público. Si la dejas vacía, se usará el cono animado por defecto.
            </span>
          </div>

          <div className="form-group" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="store-instagram-input">📸 Enlace de Instagram</label>
            <input
              id="store-instagram-input"
              name="store-instagram"
              type="text"
              className="form-control"
              placeholder="Ej: https://www.instagram.com/tu_heladeria"
              value={localStoreInstagram}
              onChange={(e) => setLocalStoreInstagram(e.target.value)}
            />
          </div>

          <div className="form-group" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="store-facebook-input">📘 Enlace de Facebook</label>
            <input
              id="store-facebook-input"
              name="store-facebook"
              type="text"
              className="form-control"
              placeholder="Ej: https://www.facebook.com/tu_heladeria"
              value={localStoreFacebook}
              onChange={(e) => setLocalStoreFacebook(e.target.value)}
            />
          </div>
        </div>

        {/* Teléfono de WhatsApp */}
        <div>
          <label htmlFor="store-phone-input" style={{ fontSize: '0.85rem', fontWeight: 600, display: 'block', marginBottom: '5px' }}>
            📞 Número de Celular (Llamadas y WhatsApp)
          </label>
          <input 
            id="store-phone-input"
            name="store-phone"
            type="text" 
            className="form-control" 
            value={localStorePhone} 
            onChange={(e) => setLocalStorePhone(e.target.value)} 
          />
          <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>
            Número de teléfono para el desvío de pedidos e interacciones del cliente.
          </span>
        </div>

        {/* Mensaje de Consulta de WhatsApp */}
        <div>
          <label htmlFor="store-whatsapp-contact-message-input" style={{ fontSize: '0.85rem', fontWeight: 600, display: 'block', marginBottom: '5px' }}>
            💬 Mensaje Predeterminado de Consulta de WhatsApp
          </label>
          <input 
            id="store-whatsapp-contact-message-input"
            name="store-whatsapp-contact-message"
            type="text" 
            className="form-control" 
            placeholder="Ej: ¡Hola! Me gustaría hacer una consulta. 🍦"
            value={localWhatsappContactMessage} 
            onChange={(e) => setLocalWhatsappContactMessage(e.target.value)} 
          />
          <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>
            El mensaje que se rellenará automáticamente cuando un cliente haga clic en el botón de WhatsApp del pie de página.
          </span>
        </div>

        {/* Meta de Ventas del día */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
          <div>
            <label htmlFor="sales-goal-input" style={{ display: 'block', cursor: 'pointer' }}>
              <strong>🎯 Meta Diaria de Ventas (S/.)</strong>
            </label>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Objetivo de ingresos diario.</span>
          </div>
          <input
            id="sales-goal-input"
            name="sales-goal"
            type="number"
            step="10.00"
            style={{ width: '80px', padding: '6px' }}
            className="form-control"
            value={localSalesGoal}
            onChange={(e) => setLocalSalesGoal(e.target.value)}
          />
        </div>

        {/* Costo de envio */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
          <div>
            <label htmlFor="delivery-fee-input" style={{ display: 'block', cursor: 'pointer' }}>
              <strong>Costo de envio si no aplica gratis (S/.)</strong>
            </label>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Monto que se cobra cuando el pedido no llega al minimo o no tiene cupon.</span>
          </div>
          <input
            id="delivery-fee-input"
            name="delivery-fee"
            type="number"
            step="0.50"
            min="0"
            style={{ width: '90px', padding: '6px' }}
            className="form-control"
            value={localDeliveryFee}
            onChange={(e) => setLocalDeliveryFee(e.target.value)}
          />
        </div>

        {/* Zonas de delivery: la tienda web y el bot de WhatsApp cobran igual */}
        <DeliveryZonesEditor
          zones={localShopConfig.deliveryZones || []}
          onChange={(deliveryZones) => setLocalShopConfig(prev => ({ ...prev, deliveryZones }))}
        />

        {/* Delivery gratis */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
          <div>
            <strong style={{ display: 'block' }}>Delivery gratis por monto minimo</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Activa o desactiva la promoción automática de envío gratis.</span>
          </div>
          <label className="toggle-switch" htmlFor="free-delivery-enabled-input">
            <input
              id="free-delivery-enabled-input"
              type="checkbox"
              checked={localShopConfig.freeDeliveryEnabled !== false}
              onChange={(e) => setLocalShopConfig(prev => ({ ...prev, freeDeliveryEnabled: e.target.checked }))}
            />
            <span className="slider"></span>
          </label>
        </div>

        {/* WhatsApp Toggle por defecto */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
          <div>
            <strong style={{ display: 'block' }}>Redirigir a WhatsApp por defecto</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Si está activo, el checkbox del carrito para enviar mensaje por WhatsApp estará marcado.</span>
          </div>
          <label className="toggle-switch" htmlFor="whatsapp-enabled-input">
            <input
              id="whatsapp-enabled-input"
              type="checkbox"
              checked={localShopConfig.defaultWhatsAppEnabled === true}
              onChange={(e) => setLocalShopConfig(prev => ({ ...prev, defaultWhatsAppEnabled: e.target.checked }))}
            />
            <span className="slider"></span>
          </label>
        </div>

        {/* Toggle: Enviar comanda a WhatsApp al confirmar pedido */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
          <div>
            <strong style={{ display: 'block' }}>📲 Enviar comanda a WhatsApp al confirmar pedido</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Al confirmar un pedido, abre automáticamente WhatsApp para notificar al equipo.</span>
          </div>
          <label className="toggle-switch" htmlFor="whatsapp-order-enabled-input">
            <input
              id="whatsapp-order-enabled-input"
              type="checkbox"
              checked={localShopConfig.whatsappEnabled !== false}
              onChange={(e) => setLocalShopConfig(prev => ({ ...prev, whatsappEnabled: e.target.checked }))}
            />
            <span className="slider"></span>
          </label>
        </div>

        {/* Toggle: Mostrar campo N° de Operación en pagos digitales */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
          <div>
            <strong style={{ display: 'block' }}>🔢 Solicitar N° de Operación en pagos digitales (Yape/Plin)</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Muestra el campo para ingresar el número de operación en pagos previos.</span>
          </div>
          <label className="toggle-switch" htmlFor="show-operation-code-field-input">
            <input
              id="show-operation-code-field-input"
              type="checkbox"
              checked={localShopConfig.showOperationCodeField !== false}
              onChange={(e) => setLocalShopConfig(prev => ({ ...prev, showOperationCodeField: e.target.checked, requireOperationCode: e.target.checked ? (prev.requireOperationCode || false) : false }))}
            />
            <span className="slider"></span>
          </label>
        </div>

        {/* Toggle: Hacer obligatorio N° de Operación (solo si showOperationCodeField es true) */}
        {localShopConfig.showOperationCodeField !== false && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
            <div>
              <strong style={{ display: 'block' }}>⚠️ Hacer obligatorio el N° de Operación</strong>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Si está activado, el cliente no podrá confirmar sin ingresar el código.</span>
            </div>
            <label className="toggle-switch" htmlFor="require-operation-code-input">
              <input
                id="require-operation-code-input"
                type="checkbox"
                checked={localShopConfig.requireOperationCode === true}
                onChange={(e) => setLocalShopConfig(prev => ({ ...prev, requireOperationCode: e.target.checked }))}
              />
              <span className="slider"></span>
            </label>
          </div>
        )}

        {/* Envío Gratis */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
          <div>
            <label htmlFor="free-delivery-threshold-input" style={{ display: 'block', cursor: 'pointer' }}>
              <strong>Monto Envío Gratis Mínimo (S/.)</strong>
            </label>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Monto necesario para delivery gratuito.</span>
          </div>
          <input
            id="free-delivery-threshold-input"
            name="free-delivery-threshold"
            type="number"
            step="1.00"
            style={{ width: '80px', padding: '6px' }}
            className="form-control"
            value={localFreeDeliveryThreshold}
            onChange={(e) => setLocalFreeDeliveryThreshold(e.target.value)}
          />
        </div>

        {/* Mensaje de Campaña */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
          <div>
            <label htmlFor="delivery-campaign-text-input" style={{ display: 'block', cursor: 'pointer' }}>
              <strong>Mensaje de Campaña de Delivery</strong>
            </label>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Texto secundario del banner para promociones y campañas de envío.</span>
          </div>
          <textarea
            id="delivery-campaign-text-input"
            name="delivery-campaign-text"
            className="form-control"
            rows={2}
            style={{ width: '100%', fontSize: '0.8rem', resize: 'vertical' }}
            value={localDeliveryCampaignText}
            onChange={(e) => setLocalDeliveryCampaignText(e.target.value)}
          />
          <div style={{ marginTop: '8px', padding: '10px', background: 'linear-gradient(135deg, rgba(46, 204, 113, 0.15) 0%, rgba(52, 152, 219, 0.1) 100%)', border: `1px solid ${localShopConfig.freeDeliveryEnabled !== false ? 'var(--success)' : 'var(--danger)'}`, borderRadius: '6px', textAlign: 'center' }}>
            <span style={{ fontSize: '0.9rem', fontWeight: 'bold', display: 'block' }}>
              {localShopConfig.freeDeliveryEnabled !== false
                ? `Delivery GRATIS por compras desde S/ ${parseFloat(localFreeDeliveryThreshold || 0).toFixed(2)}`
                : `Delivery gratis desactivado. Envio: S/ ${parseFloat(localDeliveryFee || 0).toFixed(2)}`}
            </span>
            {localDeliveryCampaignText && <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginTop: '2px', marginBottom: 0 }}>{localDeliveryCampaignText}</p>}
          </div>
        </div>

        {/* Alerta Sonora */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
          <div>
            <label htmlFor="sound-enabled-input" style={{ display: 'block', cursor: 'pointer' }}>
              <strong>Alerta Sonora de Pedidos</strong>
            </label>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>Campanada para notificar pedidos.</span>
            <button 
              type="button" 
              style={{ 
                padding: '4px 10px', 
                fontSize: '0.7rem', 
                marginTop: '6px', 
                cursor: 'pointer', 
                background: 'rgba(229, 142, 38, 0.1)', 
                color: 'var(--warning)', 
                border: '1px solid rgba(229, 142, 38, 0.3)', 
                borderRadius: '6px', 
                display: 'inline-flex', 
                alignItems: 'center', 
                gap: '4px',
                fontWeight: '600',
                transition: 'all 0.2s ease'
              }}
              onClick={() => {
                try {
                  const AudioContext = window.AudioContext || window.webkitAudioContext;
                  if (AudioContext) {
                    const ctx = new AudioContext();
                    const osc1 = ctx.createOscillator();
                    const osc2 = ctx.createOscillator();
                    const gain = ctx.createGain();
                    
                    osc1.type = 'sine';
                    osc1.frequency.setValueAtTime(523.25, ctx.currentTime);
                    osc1.frequency.exponentialRampToValueAtTime(783.99, ctx.currentTime + 0.15);
                    
                    osc2.type = 'triangle';
                    osc2.frequency.setValueAtTime(783.99, ctx.currentTime);
                    osc2.frequency.exponentialRampToValueAtTime(1046.50, ctx.currentTime + 0.15);
                    
                    gain.gain.setValueAtTime(0.2, ctx.currentTime);
                    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.8);
                    
                    osc1.connect(gain);
                    osc2.connect(gain);
                    gain.connect(ctx.destination);
                    
                    osc1.start();
                    osc2.start();
                    osc1.stop(ctx.currentTime + 0.8);
                    osc2.stop(ctx.currentTime + 0.8);
                  }
                } catch (e) {
                  console.warn("Audio preview blocked:", e);
                }
              }}
            >
              🔔 Probar Sonido
            </button>
          </div>
          <label className="toggle-switch" htmlFor="sound-enabled-input">
            <input id="sound-enabled-input" name="sound-enabled" type="checkbox" checked={soundEnabled} onChange={onToggleSoundEnabled} />
            <span className="slider"></span>
          </label>
        </div>

        {/* Minutos antes de que un pedido se considere demorado en cada estado */}
        <fieldset className="attention-limits-settings">
          <legend>⏱️ Avisos de pedidos demorados</legend>
          <p>Minutos que un pedido puede estar en cada estado antes de que el panel te avise.</p>
          <div className="attention-limits-grid">
            {Object.entries(STATUS_LIMIT_MINUTES).map(([status, fallback]) => (
              <label key={status}>
                <span>{orderStatusLabel(status)}</span>
                <input
                  type="number"
                  min="1"
                  max="240"
                  inputMode="numeric"
                  className="form-control"
                  value={localShopConfig.attentionLimits?.[status] ?? fallback}
                  onChange={(e) => {
                    const value = e.target.value;
                    setLocalShopConfig(prev => ({ ...prev, attentionLimits: { ...(prev.attentionLimits || {}), [status]: value === '' ? '' : Number(value) } }));
                  }}
                />
              </label>
            ))}
          </div>
        </fieldset>

        {/* Estado de Heladería Manual */}
        <div id="settings-operations" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
          <div>
            <label htmlFor="shop-open-manual-input" style={{ display: 'block', cursor: 'pointer', fontWeight: 'bold' }}>
              🟢 Estado Manual de la Heladería
            </label>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block' }}>
              Permite forzar el cierre o la apertura de la tienda de forma inmediata, ignorando los horarios.
            </span>
          </div>
          <label className="toggle-switch" htmlFor="shop-open-manual-input">
            <input 
              id="shop-open-manual-input" 
              type="checkbox" 
              checked={localShopConfig.open} 
              onChange={(e) => setLocalShopConfig(prev => ({ ...prev, open: e.target.checked }))} 
            />
            <span className="slider"></span>
          </label>
        </div>

        {/* Horarios de Atención Automáticos */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', borderBottom: '1px solid var(--border-color)', paddingBottom: '15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong style={{ display: 'block' }}>🕒 Horario de Atención Automático</strong>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block', marginTop: '2px' }}>
                Desactiva el carrito y bloquea pedidos fuera del rango de hora establecido.
              </span>
            </div>
            <label className="toggle-switch" htmlFor="shop-hours-enabled-input">
              <input 
                id="shop-hours-enabled-input" 
                type="checkbox" 
                checked={localShopConfig.useHours} 
                onChange={(e) => setLocalShopConfig(prev => ({ ...prev, useHours: e.target.checked }))} 
              />
              <span className="slider"></span>
            </label>
          </div>

          {localShopConfig.useHours && (
            <div style={{ 
              background: 'var(--bg-secondary)', 
              padding: '12px', 
              borderRadius: '8px', 
              border: '1px solid var(--border-color)',
              marginTop: '5px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--primary-color)' }}>
                Configuración por día:
              </span>
              
              {['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(day => {
                const dayLabels = {
                  monday: 'Lunes',
                  tuesday: 'Martes',
                  wednesday: 'Miércoles',
                  thursday: 'Jueves',
                  friday: 'Viernes',
                  saturday: 'Sábado',
                  sunday: 'Domingo'
                };
                const dayConfig = localShopConfig.hours?.[day] || { enabled: true, open: '09:00', close: '22:00' };

                return (
                  <div key={day} style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'space-between', 
                    gap: '10px',
                    paddingBottom: '8px',
                    borderBottom: day !== 'sunday' ? '1px dashed var(--border-color)' : 'none'
                  }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0, cursor: 'pointer', fontSize: '0.8rem', fontWeight: 'bold', width: '90px' }}>
                      <input 
                        type="checkbox" 
                        checked={dayConfig.enabled} 
                        onChange={(e) => {
                          const updatedHours = { ...localShopConfig.hours };
                          updatedHours[day] = { ...dayConfig, enabled: e.target.checked };
                          setLocalShopConfig(prev => ({ ...prev, hours: updatedHours }));
                        }}
                      />
                      {dayLabels[day]}
                    </label>

                    {dayConfig.enabled ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <input 
                          type="time" 
                          className="form-control" 
                          style={{ padding: '2px 6px', fontSize: '0.75rem', width: '90px' }}
                          value={dayConfig.open}
                          onChange={(e) => {
                            const updatedHours = { ...localShopConfig.hours };
                            updatedHours[day] = { ...dayConfig, open: e.target.value };
                            setLocalShopConfig(prev => ({ ...prev, hours: updatedHours }));
                          }}
                        />
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>a</span>
                        <input 
                          type="time" 
                          className="form-control" 
                          style={{ padding: '2px 6px', fontSize: '0.75rem', width: '90px' }}
                          value={dayConfig.close}
                          onChange={(e) => {
                            const updatedHours = { ...localShopConfig.hours };
                            updatedHours[day] = { ...dayConfig, close: e.target.value };
                            setLocalShopConfig(prev => ({ ...prev, hours: updatedHours }));
                          }}
                        />
                      </div>
                    ) : (
                      <span style={{ fontSize: '0.75rem', color: 'var(--danger)', fontWeight: 'bold' }}> Cerrado todo el día</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Ajustes complementarios de la operación en tienda */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '15px' }}>
          <div>
            <strong style={{ display: 'block' }}>Operación en tienda</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>Configura la capacidad del salón y el trabajo del personal.</span>
          </div>
          {localShopConfig.tableOrdersEnabled !== false && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', paddingLeft: '15px', borderLeft: '3px solid var(--primary-color)' }}>
              <div>
                <strong style={{ display: 'block', fontSize: '0.85rem' }}>Cantidad de Mesas Activas</strong>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>
                  Define el número total de mesas habilitadas en tu negocio.
                </span>
              </div>
              <input aria-label="Cantidad de mesas activas"
                type="number"
                className="form-control"
                style={{ fontSize: '0.8rem', padding: '6px', maxWidth: '80px', textAlign: 'center' }}
                value={localShopConfig.totalTables || 12}
                onChange={(e) => {
                  const val = Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1));
                  setLocalShopConfig(prev => ({ ...prev, totalTables: val }));
                }}
                min="1"
                max="100"
              />
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong style={{ display: 'block' }}>🤵 Tomador de pedidos en tienda</strong>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block', marginTop: '2px' }}>
                Habilita al personal para abrir pedidos de mesa o barra desde el monitor y el punto de venta.
              </span>
            </div>
            <label className="toggle-switch" htmlFor="shop-waiter-taker-enabled-input">
              <input 
                id="shop-waiter-taker-enabled-input" 
                type="checkbox" 
                checked={localShopConfig.waiterTakerEnabled !== false} 
                onChange={(e) => setLocalShopConfig(prev => ({ ...prev, waiterTakerEnabled: e.target.checked }))} 
              />
              <span className="slider"></span>
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong style={{ display: 'block' }}>Ubicación de carritos en vivo</strong>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block', marginTop: '2px' }}>
                Muestra u oculta la pestaña de mapa en la web y permite que vendedores compartan su ubicación.
              </span>
            </div>
            <label className="toggle-switch" htmlFor="shop-location-tracking-enabled-input">
              <input 
                id="shop-location-tracking-enabled-input" 
                type="checkbox" 
                checked={localShopConfig.locationTrackingEnabled !== false} 
                onChange={(e) => setLocalShopConfig(prev => ({ ...prev, locationTrackingEnabled: e.target.checked }))} 
              />
              <span className="slider"></span>
            </label>
          </div>
          <div className="form-group">
            <label>Mensaje si no hay carritos en calle</label>
            <textarea aria-label="Mensaje si no hay carritos en calle"
              className="form-control"
              rows="3"
              value={localShopConfig.locationUnavailableMessage || ''}
              onChange={(e) => setLocalShopConfig(prev => ({ ...prev, locationUnavailableMessage: e.target.value }))}
              placeholder="Nuestros carritos saldran pronto a la calle. Puedes pedir por delivery."
            />
          </div>

          <div className="form-group">
            <label>Texto del boton de venta</label>
            <input aria-label="Texto del boton de venta"
              className="form-control"
              value={localShopConfig.locationUnavailableButtonText || ''}
              onChange={(e) => setLocalShopConfig(prev => ({ ...prev, locationUnavailableButtonText: e.target.value }))}
              placeholder="Ver carta y pedir delivery"
            />
          </div>
        </div>

        {/* Ajustes de Tendencias en Vivo (Prueba Social FOMO) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
          <div>
            <strong>🔥 Ajustes de Tendencias en Vivo (Prueba Social)</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', display: 'block', marginTop: '2px' }}>
              Controla la frecuencia y el tiempo de exhibición de las alertas flotantes del catálogo.
            </span>
          </div>
          <div className="admin-split" style={{ display: 'grid', gap: '15px' }}>
            <div className="form-group">
              <label htmlFor="trends-interval-input" style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Frecuencia de Actualización (segundos)</label>
              <input
                id="trends-interval-input"
                type="number"
                min="10"
                max="120"
                className="form-control"
                style={{ fontSize: '0.8rem', padding: '6px' }}
                value={localTrendsInterval}
                onChange={(e) => setLocalTrendsInterval(parseInt(e.target.value, 10) || 25)}
              />
              <span style={{ fontSize: '0.65rem', color: 'var(--text-light)' }}>Cada cuántos segundos se busca un nuevo pedido.</span>
            </div>
            <div className="form-group">
              <label htmlFor="trends-display-time-input" style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Duración Alerta (segundos)</label>
              <input
                id="trends-display-time-input"
                type="number"
                min="3"
                max="20"
                className="form-control"
                style={{ fontSize: '0.8rem', padding: '6px' }}
                value={localTrendsDisplayTime}
                onChange={(e) => setLocalTrendsDisplayTime(parseInt(e.target.value, 10) || 6)}
              />
              <span style={{ fontSize: '0.65rem', color: 'var(--text-light)' }}>Duración visible de la alerta antes de ocultarse.</span>
            </div>
          </div>
        </div>

        {/* SMS de estados */}
        <div className="glass" style={{ padding: '15px', background: 'rgba(46, 204, 113, 0.03)', borderRadius: '8px', marginBottom: '15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '10px' }}>
            <div>
              <strong style={{ display: 'block', fontSize: '0.9rem' }}>SMS al cliente por cambio de estado</strong>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>
                Abre la app SMS del teléfono del operador con el mensaje listo para enviar en pedidos web (los pedidos hechos por el bot de WhatsApp se avisan solos por WhatsApp).
              </span>
            </div>
            <label className="toggle-switch" htmlFor="sms-notifications-enabled-input">
              <input
                id="sms-notifications-enabled-input"
                type="checkbox"
                checked={localShopConfig.smsNotificationsEnabled === true}
                onChange={(e) => setLocalShopConfig(prev => ({ ...prev, smsNotificationsEnabled: e.target.checked }))}
              />
              <span className="slider"></span>
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: '10px' }}>
            {ORDER_STATUSES.map(status => {
              const templates = normalizeSmsTemplates(localShopConfig.smsTemplates);
              return (
                <div key={status} className="form-group" style={{ marginBottom: 0 }}>
                  <label style={{ fontSize: '0.75rem', fontWeight: 700 }}>{orderStatusLabel(status)}</label>
                  <textarea aria-label={`Mensaje SMS para el estado ${orderStatusLabel(status)}`}
                    className="form-control"
                    rows="3"
                    style={{ fontSize: '0.75rem', resize: 'vertical' }}
                    value={templates[status]}
                    onChange={(e) => setLocalShopConfig(prev => ({
                      ...prev,
                      smsTemplates: {
                        ...normalizeSmsTemplates(prev.smsTemplates),
                        [status]: e.target.value
                      }
                    }))}
                  />
                </div>
              );
            })}
          </div>
          <p style={{ fontSize: '0.7rem', color: 'var(--text-light)', marginTop: '10px', marginBottom: 0 }}>
            Variables disponibles: {'{cliente}'}, {'{pedido}'}, {'{estado}'}, {'{tienda}'}, {'{total}'}, {'{direccion}'}, {'{repartidor}'}, {'{telefono_repartidor}'}, {'{seguimiento}'}.
          </p>
        </div>

        {/* Telegram Bot */}
        <div className="glass" style={{ padding: '15px', background: 'rgba(0, 136, 204, 0.03)', borderRadius: '8px', marginBottom: '15px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}>
            ✈️ Notificaciones en tiempo real (Telegram Bot)
          </strong>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginTop: '4px', marginBottom: '0' }}>
            Esta integración ahora usa una Pages Function. El token y el chat ID se cargan como variables de entorno en Cloudflare, no en el navegador.
          </p>
          <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleTestTelegramConnection}
              disabled={telegramTestStatus.loading}
              style={{ fontSize: '0.78rem', padding: '7px 12px', borderColor: '#0088cc', color: 'var(--info)' }}
            >
              {telegramTestStatus.loading ? 'Probando...' : 'Probar notificación'}
            </button>
            {telegramTestStatus.success && (
              <span style={{ color: 'var(--success)', fontSize: '0.75rem', fontWeight: 700 }}>
                Notificacion enviada correctamente.
              </span>
            )}
            {telegramTestStatus.error && (
              <span style={{ color: 'var(--danger)', fontSize: '0.75rem', fontWeight: 700 }}>
                {telegramTestStatus.error}
              </span>
            )}
          </div>
        </div>

        {/* 🛠️ MÓDULOS Y HERRAMIENTAS OPERATIVAS */}
        <div className="glass" style={{ padding: '18px', background: 'rgba(243, 156, 18, 0.03)', borderRadius: '8px', marginBottom: '15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1rem', color: 'var(--text-dark)' }}>
              🛠️ Módulos y Herramientas Operativas
            </strong>
            <span style={{ fontSize: '0.72rem', background: 'rgba(243, 156, 18, 0.15)', color: 'var(--warning)', padding: '2px 8px', borderRadius: '12px', fontWeight: 'bold' }}>
              Personalizable
            </span>
          </div>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginTop: '2px', marginBottom: '15px' }}>
            Activa o desactiva de manera individual cada utilidad según las necesidades del negocio.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* KDS Cocina */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(0,0,0,0.05)', paddingBottom: '10px' }}>
              <div>
                <strong style={{ fontSize: '0.85rem', display: 'block' }}>👨‍🍳 Pantalla de Preparación</strong>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-light)' }}>
                  Semáforo por tiempo (&lt;5m verde, 5-10m amarillo, &gt;10m rojo) y avisos sonoros de nuevos pedidos.
                </span>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={localShopConfig.kdsEnabled !== false}
                  onChange={(e) => setLocalShopConfig(prev => ({ ...prev, kdsEnabled: e.target.checked }))}
                />
                <span className="slider"></span>
              </label>
            </div>

            {/* Arqueo Caja Chica */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(0,0,0,0.05)', paddingBottom: '10px' }}>
              <div>
                <strong style={{ fontSize: '0.85rem', display: 'block' }}>💵 Arqueo y Cierre Z de Caja Chica</strong>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-light)' }}>
                  Apertura con fondo inicial, registro de egresos menores, conteo ciego de billetes/monedas y Cierre Z.
                </span>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={localShopConfig.cashRegisterEnabled !== false}
                  onChange={(e) => setLocalShopConfig(prev => ({ ...prev, cashRegisterEnabled: e.target.checked }))}
                />
                <span className="slider"></span>
              </label>
            </div>

            {/* Cierre y Liquidación de Carritos */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(0,0,0,0.05)', paddingBottom: '10px' }}>
              <div>
                <strong style={{ fontSize: '0.85rem', display: 'block' }}>🍦 Liquidación Diaria de Carritos (Carga vs Retorno)</strong>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-light)' }}>
                  Control de stock entregado en la mañana vs no vendido devuelto, cuadre de dinero a rendir y botón "Sin Stock".
                </span>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={localShopConfig.cartSettlementEnabled !== false}
                  onChange={(e) => setLocalShopConfig(prev => ({ ...prev, cartSettlementEnabled: e.target.checked }))}
                />
                <span className="slider"></span>
              </label>
            </div>

            {/* Modo Comandero Exprés */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(0,0,0,0.05)', paddingBottom: '10px' }}>
              <div>
                <strong style={{ fontSize: '0.85rem', display: 'block' }}>⚡ Modo Comandero Exprés para Mozos</strong>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-light)' }}>
                  Acceso rápido de 1 toque a los productos más pedidos en salón para agilizar la atención de mesas.
                </span>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={localShopConfig.expressWaiterEnabled !== false}
                  onChange={(e) => setLocalShopConfig(prev => ({ ...prev, expressWaiterEnabled: e.target.checked }))}
                />
                <span className="slider"></span>
              </label>
            </div>

            {/* División de Cuenta (Split Bill) */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(0,0,0,0.05)', paddingBottom: '10px' }}>
              <div>
                <strong style={{ fontSize: '0.85rem', display: 'block' }}>🧮 Calculadora de División de Cuenta (Split Bill)</strong>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-light)' }}>
                  Permite dividir el ticket de una mesa entre 2 a 6 comensales automáticamente con 1 clic.
                </span>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={localShopConfig.splitBillEnabled !== false}
                  onChange={(e) => setLocalShopConfig(prev => ({ ...prev, splitBillEnabled: e.target.checked }))}
                />
                <span className="slider"></span>
              </label>
            </div>

            {/* Impresión Térmica ESC/POS */}
            <div style={{ borderBottom: '1px solid rgba(0,0,0,0.05)', paddingBottom: '12px', background: 'color-mix(in srgb, var(--bg-secondary) 55%, transparent)', borderRadius: '10px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                <div>
                  <strong style={{ fontSize: '0.85rem', display: 'block' }}>🧾 Impresión Térmica ESC/POS (58mm / 80mm)</strong>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-light)' }}>
                    Tickets compactos para cocina, despacho de delivery y tiras de Cierre Z.
                  </span>
                </div>
                <label className="toggle-switch">
                  <input
                    type="checkbox"
                    checked={localShopConfig.escposPrintEnabled !== false}
                    onChange={(e) => setLocalShopConfig(prev => ({ ...prev, escposPrintEnabled: e.target.checked }))}
                  />
                  <span className="slider"></span>
                </label>
              </div>
              {localShopConfig.escposPrintEnabled !== false && (
                <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px dashed rgba(0,0,0,0.12)' }}>
                  <label htmlFor="escpos-store-message" style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '5px' }}>
                    Mensaje personalizado de la tienda
                  </label>
                  <textarea
                    id="escpos-store-message"
                    className="form-control"
                    rows="3"
                    maxLength="240"
                    value={localTicketCustomMessage}
                    onChange={(event) => setLocalTicketCustomMessage(event.target.value)}
                    placeholder="Ej: ¡Gracias por tu compra! Síguenos en redes y vuelve pronto."
                    style={{ width: '100%', resize: 'vertical', fontSize: '0.8rem' }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', marginTop: '5px', fontSize: '0.68rem', color: 'var(--text-light)' }}>
                    <span>Se imprimirá al pie de la comanda y del ticket de delivery.</span>
                    <span>{localTicketCustomMessage.length}/240</span>
                  </div>
                  {localTicketCustomMessage.trim() && (
                    <div style={{ marginTop: '8px', padding: '8px', border: '1px dashed #64748b', background: '#fff', color: '#111', textAlign: 'center', fontFamily: 'monospace', fontSize: '0.72rem', whiteSpace: 'pre-wrap' }}>
                      {localTicketCustomMessage.trim()}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Bitácora de Auditoría */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(0,0,0,0.05)', paddingBottom: '10px' }}>
              <div>
                <strong style={{ fontSize: '0.85rem', display: 'block' }}>🛡️ Registro y Auditoría de Operaciones</strong>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-light)' }}>
                  Historial inmutable de cancelaciones, arqueos, liquidaciones y cambios de personal.
                </span>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={localShopConfig.auditLogEnabled !== false}
                  onChange={(e) => setLocalShopConfig(prev => ({ ...prev, auditLogEnabled: e.target.checked }))}
                />
                <span className="slider"></span>
              </label>
            </div>

            {/* Reporte Nocturno Automático a Telegram */}
            <div style={{ background: 'rgba(0, 136, 204, 0.04)', padding: '12px', borderRadius: '8px', border: '1px solid rgba(0, 136, 204, 0.2)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <div>
                  <strong style={{ fontSize: '0.85rem', color: 'var(--info)', display: 'block' }}>
                    🌙 Reporte Nocturno Automático de Ventas a Telegram
                  </strong>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-light)' }}>
                    Envía el cuadre del día (total vendido, métodos de pago, pedidos y ticket promedio) a la hora configurada.
                  </span>
                </div>
                <label className="toggle-switch">
                  <input
                    type="checkbox"
                    checked={localShopConfig.telegramDailyReportEnabled === true}
                    onChange={(e) => setLocalShopConfig(prev => ({ ...prev, telegramDailyReportEnabled: e.target.checked }))}
                  />
                  <span className="slider"></span>
                </label>
              </div>

              {localShopConfig.telegramDailyReportEnabled && (
                <div style={{ display: 'flex', gap: '15px', alignItems: 'center', marginTop: '10px', flexWrap: 'wrap' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ fontSize: '0.75rem', fontWeight: 600 }}>Hora de Envío Automático (Hora Perú):</label>
                    <input aria-label="Hora de Envío Automático (Hora Perú)"
                      type="time"
                      className="form-control"
                      style={{ fontSize: '0.8rem', padding: '4px 8px', width: '130px' }}
                      value={localShopConfig.telegramDailyReportHour || '22:00'}
                      onChange={(e) => setLocalShopConfig(prev => ({ ...prev, telegramDailyReportHour: e.target.value }))}
                    />
                  </div>
                  <div style={{ alignSelf: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={handleSendTelegramSummaryNow}
                      disabled={sendingManualTelegramReport}
                      style={{
                        background: '#0088cc',
                        color: '#fff',
                        fontSize: '0.75rem',
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        cursor: 'pointer',
                        fontWeight: 600
                      }}
                    >
                      {sendingManualTelegramReport ? '⏳ Enviando...' : '🚀 Enviar Resumen de Ventas Ahora'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Estado Sincronización */}
        <div className="glass" style={{ padding: '15px', background: 'rgba(255, 107, 129, 0.02)', borderRadius: '8px', marginBottom: '15px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}>
            🔌 Estado de la Base de Datos en la Nube
          </strong>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginTop: '4px', marginBottom: '10px' }}>
            Verifica el estado de sincronización en tiempo real de tu tienda con la base de datos de Supabase.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
            {isCloudSynced ? (
              <span style={{
                backgroundColor: 'rgba(46, 204, 113, 0.15)',
                color: 'var(--success)',
                padding: '4px 10px',
                borderRadius: '12px',
                fontSize: '0.75rem',
                fontWeight: 'bold',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}>
                🟢 Sincronizado (Supabase Activo)
              </span>
            ) : (
              <span style={{
                backgroundColor: 'rgba(241, 196, 15, 0.15)',
                color: 'var(--secondary-color)',
                padding: '4px 10px',
                borderRadius: '12px',
                fontSize: '0.75rem',
                fontWeight: 'bold',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}>
                🟡 Modo Local (LocalStorage)
              </span>
            )}
            
            <button
              type="button"
              className="admin-action-btn"
              style={{ fontSize: '0.7rem', padding: '3px 8px' }}
              onClick={() => {
                window.location.reload();
              }}
            >
              🔄 Recargar y Sincronizar
            </button>
          </div>

          <button 
            type="button" 
            onClick={() => setShowSQLScript(!showSQLScript)}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--primary-color)',
              fontSize: '0.75rem',
              fontWeight: 'bold',
              cursor: 'pointer',
              padding: 0,
              textAlign: 'left',
              display: 'block'
            }}
          >
            {showSQLScript ? '🔼 Ocultar instrucciones SQL' : '🔽 Ver instrucciones SQL para activar Supabase'}
          </button>

          {showSQLScript && (
            <div style={{
              marginTop: '10px',
              padding: '10px',
              background: 'var(--bg-primary)',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              fontSize: '0.7rem',
              color: 'var(--text-dark)',
              maxHeight: '150px',
              overflowY: 'auto'
            }}>
              <p style={{ marginBottom: '8px', fontWeight: 600 }}>Copia y ejecuta este script en el editor SQL de tu consola de Supabase:</p>
              <pre style={{
                background: 'rgba(0,0,0,0.05)',
                padding: '8px',
                borderRadius: '4px',
                overflowX: 'auto',
                fontFamily: 'monospace',
                whiteSpace: 'pre-wrap'
              }}>
{`-- 1. Crear la tabla de sincronización si no existe
create table if not exists public.helados_sync (
  key text primary key,
  value jsonb not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 2. Habilitar réplica completa para soporte en tiempo real
alter table public.helados_sync replica identity full;

-- 3. Habilitar la seguridad RLS
alter table public.helados_sync enable row level security;`}
              </pre>
            </div>
          )}
        </div>

        {/* QR Tables Consolidated */}
        <div className="glass" style={{ padding: '20px', background: 'rgba(229, 142, 38, 0.02)', borderRadius: '8px', marginBottom: '15px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.95rem', marginBottom: '4px' }}>
            📱 Códigos QR para Clientes en Tienda
          </strong>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginBottom: '15px' }}>
            Genera, imprime y personaliza los códigos QR para que los clientes escaneen desde sus mesas y accedan al catálogo digital.
          </p>

          {/* Enlace Base Personalizado */}
          <div style={{ marginBottom: '20px', borderBottom: '1px dashed var(--border-color)', paddingBottom: '15px' }}>
            <label style={{ fontSize: '0.8rem', fontWeight: 'bold', display: 'block', marginBottom: '5px' }}>
              🔗 Enlace base personalizado para el Código QR
            </label>
            <input aria-label="🔗 Enlace base personalizado para el Código QR" 
              type="text" 
              className="form-control" 
              placeholder={`Por defecto: ${window.location.origin + window.location.pathname}`}
              value={localQrCustomUrl || ''} 
              onChange={(e) => setLocalQrCustomUrl(e.target.value)} 
              style={{ fontSize: '0.8rem', padding: '8px' }}
            />
            <small style={{ color: 'var(--text-light)', fontSize: '0.65rem', marginTop: '4px', display: 'block' }}>
              Se utiliza para generar tanto el QR general del local como los códigos QR específicos de cada mesa.
            </small>
          </div>

          {/* Cuadrícula de Generadores: QR General y QR por Mesas */}
          <div className="qr-consolidated-grid" style={{ marginBottom: '20px' }}>
            <style>{`
              .qr-consolidated-grid {
                display: grid;
                grid-template-columns: 1fr 1.2fr;
                gap: 20px;
              }
              @media (max-width: 600px) {
                .qr-consolidated-grid {
                  grid-template-columns: 1fr;
                }
                .qr-col-general {
                  border-right: none !important;
                  border-bottom: 1px solid var(--border-color);
                  padding-right: 0 !important;
                  padding-bottom: 20px;
                }
              }
            `}</style>

            {/* Columna A: Código QR General */}
            <div style={{ borderRight: '1px solid var(--border-color)', paddingRight: '15px' }} className="qr-col-general">
              <strong style={{ fontSize: '0.85rem', display: 'block', marginBottom: '8px', color: 'var(--primary-color)' }}>
                📍 Código QR General (Sin Mesa)
              </strong>
              <p style={{ fontSize: '0.7rem', color: 'var(--text-light)', marginBottom: '12px' }}>
                Ideal para volantes, mostradores o publicidad general. Carga el catálogo vacío para llevar o delivery.
              </p>
              
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                <div style={{ background: 'white', padding: '8px', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'inline-flex' }}>
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=130x130&data=${encodeURIComponent(qrCustomUrl || (window.location.origin + window.location.pathname))}`}
                    alt="Código QR General"
                    width="120"
                    height="120"
                    style={{ width: '120px', height: '120px', display: 'block' }}
                  />
                </div>
                <div style={{ width: '100%', textAlign: 'center' }}>
                  <code style={{ fontSize: '0.7rem', color: 'var(--text-light)', display: 'block', wordBreak: 'break-all', marginBottom: '8px' }}>
                    {qrCustomUrl || (window.location.origin + window.location.pathname)}
                  </code>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '6px 12px', fontSize: '0.75rem', width: '100%' }}
                    onClick={() => {
                      const targetQr = qrCustomUrl || (window.location.origin + window.location.pathname);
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
                            <title>Imprimir QR de Heladería</title>
                            <style>
                              body { font-family: 'Outfit', sans-serif; text-align: center; padding: 40px; }
                              .card { border: 3px solid #ff6b81; border-radius: 20px; padding: 30px; display: inline-block; max-width: 400px; }
                              h1 { color: #ff6b81; margin-bottom: 5px; }
                              p { color: #666; margin-bottom: 20px; }
                            </style>
                          </head>
                          <body>
                            <div class="card">
                              <h1>🍦 ¡Pide desde tu Celular!</h1>
                              <p>Escanea este código QR para ver la carta digital, armar tu helado personalizado y pedir al instante.</p>
                              <img id="qr-img" src="https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(targetQr)}" width="250" height="250" />
                              <h2 style="color: #e58e26; margin-top: 20px;">${storeName}</h2>
                            </div>
                          </body>
                        </html>
                      `);
                      doc.close();

                      const img = doc.getElementById('qr-img');
                      if (img) {
                        img.onload = () => {
                          printFrame.contentWindow.focus();
                          printFrame.contentWindow.print();
                          setTimeout(() => { document.body.removeChild(printFrame); }, 1000);
                        };
                      }
                    }}
                  >
                    🖨️ Imprimir QR General
                  </button>
                </div>
              </div>
            </div>

            {/* Columna B: Generador de QR por Mesas (Habilitado solo si tableOrdersEnabled !== false) */}
            <div className="qr-col-mesas">
              {localShopConfig.tableOrdersEnabled !== false ? (
                <>
                  <strong style={{ fontSize: '0.85rem', display: 'block', marginBottom: '8px', color: 'var(--primary-color)' }}>
                    🍽️ Generador de Código QR para Mesas
                  </strong>
                  <p style={{ fontSize: '0.7rem', color: 'var(--text-light)', marginBottom: '12px' }}>
                    Introduce un número de mesa para generar su enlace y código QR específico.
                  </p>
                  
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', marginBottom: '10px' }}>
                    <div className="form-group" style={{ flex: '0 0 90px' }}>
                      <label style={{ fontSize: '0.7rem', fontWeight: 'bold' }}>N° Mesa:</label>
                      <input aria-label="N° Mesa"
                        type="number"
                        min="1"
                        max="100"
                        className="form-control"
                        style={{ fontSize: '0.8rem', padding: '5px 8px', marginTop: '2px' }}
                        value={qrTableNumber}
                        onChange={(e) => setQrTableNumber(e.target.value)}
                      />
                    </div>
                    <div style={{ flex: 1 }}>
                      <span style={{ fontSize: '0.65rem', display: 'block', color: 'var(--text-light)' }}>Enlace generado:</span>
                      <code style={{ fontSize: '0.65rem', wordBreak: 'break-all', display: 'block', padding: '4px 6px', background: 'var(--bg-secondary)', borderRadius: '4px', border: '1px solid var(--border-color)', marginTop: '2px', maxHeight: '35px', overflowY: 'auto' }}>
                        {getTableQrUrl(qrTableNumber)}
                      </code>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '15px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
                    <div style={{ background: 'white', padding: '6px', borderRadius: '8px', border: '1px solid #ddd', display: 'inline-flex' }}>
                      <img 
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(getTableQrUrl(qrTableNumber))}`} 
                        alt={`QR Mesa ${qrTableNumber}`}
                        style={{ width: '120px', height: '120px', display: 'block' }}
                      />
                    </div>
                    
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, minWidth: '150px' }}>
                      <button 
                        type="button" 
                        className="btn btn-primary" 
                        style={{ padding: '8px 12px', fontSize: '0.75rem', display: 'flex', gap: '4px', justifyContent: 'center', alignItems: 'center' }}
                        onClick={handlePrintQR}
                      >
                        🖨️ Imprimir Tarjeta Mesa {qrTableNumber}
                      </button>
                      <a 
                        href={`https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=${encodeURIComponent(getTableQrUrl(qrTableNumber))}`}
                        target="_blank"
                        rel="noreferrer"
                        download={`qr_mesa_${qrTableNumber}.png`}
                        className="btn btn-secondary"
                        style={{ padding: '8px 12px', fontSize: '0.75rem', textAlign: 'center', textDecoration: 'none', display: 'block' }}
                      >
                        📥 Descargar QR Mesa {qrTableNumber}
                      </a>
                    </div>
                  </div>
                </>
              ) : (
                <div style={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-secondary)', borderRadius: '8px', padding: '20px', border: '1px dashed var(--border-color)', textAlign: 'center' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', fontStyle: 'italic' }}>
                    Activa el Módulo de Pedidos en Mesa arriba para habilitar el generador de códigos QR por mesa.
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Categorías Visibles al Escanear QR en Mesa */}
          {localShopConfig.tableOrdersEnabled !== false && (
            <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '15px', marginTop: '10px' }}>
              <strong style={{ display: 'block', fontSize: '0.85rem', marginBottom: '8px', color: 'var(--primary-color)' }}>
                📋 Productos/Secciones en la Carta QR de Mesas
              </strong>
              <p style={{ fontSize: '0.7rem', color: 'var(--text-light)', marginBottom: '10px' }}>
                Selecciona qué categorías del menú estarán visibles cuando los clientes escaneen los códigos QR de las mesas:
              </p>
              
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingLeft: '10px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.75rem', cursor: 'pointer', fontWeight: 500 }}>
                  <input
                    type="checkbox"
                    checked={(localShopConfig.tableCatalogCategories || ['popsicles', 'classic', 'liter', 'packs']).includes('popsicles')}
                    onChange={(e) => handleToggleTableCategory('popsicles', e.target.checked)}
                    style={{ width: '15px', height: '15px' }}
                  />
                  <span>🍭 Paletas Artesanales</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.75rem', cursor: 'pointer', fontWeight: 500 }}>
                  <input
                    type="checkbox"
                    checked={(localShopConfig.tableCatalogCategories || ['popsicles', 'classic', 'liter', 'packs']).includes('classic')}
                    onChange={(e) => handleToggleTableCategory('classic', e.target.checked)}
                    style={{ width: '15px', height: '15px' }}
                  />
                  <span>🍦 Helados Simples / Sabores (Clásicos)</span>
                </label>
                
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.75rem', cursor: 'pointer', fontWeight: 500 }}>
                  <input
                    type="checkbox"
                    checked={(localShopConfig.tableCatalogCategories || ['popsicles', 'classic', 'liter', 'packs']).includes('liter')}
                    onChange={(e) => handleToggleTableCategory('liter', e.target.checked)}
                    style={{ width: '15px', height: '15px' }}
                  />
                  <span>🏺 Potes de Litro (Helado Familiar de 1L)</span>
                </label>
                
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.75rem', cursor: 'pointer', fontWeight: 500 }}>
                  <input
                    type="checkbox"
                    checked={(localShopConfig.tableCatalogCategories || ['popsicles', 'classic', 'liter', 'packs']).includes('packs')}
                    onChange={(e) => handleToggleTableCategory('packs', e.target.checked)}
                    style={{ width: '15px', height: '15px' }}
                  />
                  <span>🎁 Packs & Combos Promocionales</span>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* WhatsApp Customization */}
        <div className="glass" style={{ padding: '15px', background: 'rgba(52, 152, 219, 0.02)', borderRadius: '8px', marginBottom: '15px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}>
            📝 Personalización del Mensaje de WhatsApp
          </strong>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginTop: '4px', marginBottom: '12px' }}>
            Personaliza el saludo inicial y la despedida de los mensajes que envían los clientes por WhatsApp al confirmar su pedido.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div className="form-group">
              <label style={{ fontSize: '0.75rem', fontWeight: 600 }}>Texto de Saludo (Cabecera):</label>
              <textarea aria-label="Texto de Saludo (Cabecera)"
                className="form-control"
                rows="2"
                style={{ fontSize: '0.8rem', padding: '6px', resize: 'vertical', width: '100%', fontFamily: 'inherit' }}
                value={localWhatsappGreeting}
                onChange={(e) => setLocalWhatsappGreeting(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label style={{ fontSize: '0.75rem', fontWeight: 600 }}>Texto de Despedida (Pie de página):</label>
              <input aria-label="Texto de Despedida (Pie de página)"
                type="text"
                className="form-control"
                style={{ fontSize: '0.8rem', padding: '6px', width: '100%' }}
                value={localWhatsappFooter}
                onChange={(e) => setLocalWhatsappFooter(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Coupons */}
        {/* Coupons */}
        <div className="glass" style={{ padding: '15px', borderRadius: '8px', marginBottom: '15px' }}>
          <strong style={{ display: 'block', fontSize: '0.95rem', marginBottom: '8px' }}>🎫 Gestión de Cupones de Descuento</strong>
          
          <form onSubmit={handleAddCouponSubmit} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '15px', background: 'rgba(0,0,0,0.02)', padding: '10px', borderRadius: '6px', alignItems: 'center' }}>
            <input
              type="text"
              aria-label="Código del cupón" placeholder="CÓDIGO"
              className="form-control"
              style={{ flex: '1 1 120px', textTransform: 'uppercase', fontSize: '0.8rem', padding: '6px' }}
              value={newCoupon.code}
              onChange={(e) => setNewCoupon({ ...newCoupon, code: e.target.value.toUpperCase() })}
              required
            />
            <select aria-label="Tipo de descuento"
              className="form-control"
              style={{ flex: '1 1 120px', fontSize: '0.8rem', padding: '6px' }}
              value={newCoupon.type}
              onChange={(e) => setNewCoupon({ ...newCoupon, type: e.target.value })}
            >
              <option value="percentage">Porcentaje (%)</option>
              <option value="flat">Monto Fijo (S/.)</option>
              <option value="free_delivery">Envío Gratis</option>
            </select>
            {newCoupon.type !== 'free_delivery' && (
              <input
                type="number"
                aria-label="Valor del descuento" placeholder="Valor"
                className="form-control"
                style={{ width: '80px', fontSize: '0.8rem', padding: '6px' }}
                value={newCoupon.value}
                onChange={(e) => setNewCoupon({ ...newCoupon, value: parseFloat(e.target.value) || 0 })}
                required
              />
            )}
            <input
              type="number"
              aria-label="Límite de canjes, 0 es ilimitado" placeholder="Límite canjes (0 = ilimitado)"
              className="form-control"
              style={{ width: '130px', fontSize: '0.8rem', padding: '6px' }}
              value={newCoupon.limit || ''}
              onChange={(e) => setNewCoupon({ ...newCoupon, limit: parseInt(e.target.value, 10) || 0 })}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.75rem', margin: 0 }}>
              <input
                type="checkbox"
                checked={newCoupon.active !== false}
                onChange={(e) => setNewCoupon({ ...newCoupon, active: e.target.checked })}
              />
              Activo
            </label>
            <button type="submit" className="btn btn-primary" style={{ padding: '6px 12px', fontSize: '0.75rem' }}>
              ➕ Añadir
            </button>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {!coupons || coupons.length === 0 ? (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-light)' }}>No hay cupones registrados.</span>
            ) : (
              coupons.map(coupon => {
                const isEditing = editingCouponCode === coupon.code;
                return (
                  <div key={coupon.code} style={{ 
                    borderBottom: '1px dashed var(--border-color)', 
                    paddingBottom: '8px', 
                    fontSize: '0.8rem',
                    background: isEditing ? 'rgba(0,0,0,0.01)' : 'transparent',
                    padding: isEditing ? '8px' : '0 0 8px 0',
                    borderRadius: isEditing ? '4px' : '0'
                  }}>
                    {isEditing ? (
                      <form onSubmit={handleSaveCouponEdit} style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                        <input
                          type="text"
                          className="form-control"
                          style={{ width: '110px', fontSize: '0.75rem', padding: '4px', textTransform: 'uppercase' }}
                          value={editCouponData.code}
                          onChange={(e) => setEditCouponData({ ...editCouponData, code: e.target.value.toUpperCase() })}
                          required
                        />
                        <select
                          className="form-control"
                          style={{ width: '110px', fontSize: '0.75rem', padding: '4px' }}
                          value={editCouponData.type}
                          onChange={(e) => setEditCouponData({ ...editCouponData, type: e.target.value })}
                        >
                          <option value="percentage">Porcentaje (%)</option>
                          <option value="flat">Monto Fijo (S/.)</option>
                          <option value="free_delivery">Envío Gratis</option>
                        </select>
                        {editCouponData.type !== 'free_delivery' && (
                          <input
                            type="number"
                            className="form-control"
                            style={{ width: '65px', fontSize: '0.75rem', padding: '4px' }}
                            value={editCouponData.value}
                            onChange={(e) => setEditCouponData({ ...editCouponData, value: parseFloat(e.target.value) || 0 })}
                            required
                          />
                        )}
                        <input
                          type="number"
                          placeholder="Límite"
                          className="form-control"
                          style={{ width: '75px', fontSize: '0.75rem', padding: '4px' }}
                          value={editCouponData.limit || ''}
                          onChange={(e) => setEditCouponData({ ...editCouponData, limit: parseInt(e.target.value, 10) || 0 })}
                        />
                        <label style={{ display: 'flex', alignItems: 'center', gap: '3px', fontSize: '0.75rem', margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={editCouponData.active !== false}
                            onChange={(e) => setEditCouponData({ ...editCouponData, active: e.target.checked })}
                          />
                          Activo
                        </label>
                        <div style={{ display: 'flex', gap: '4px' }}>
                          <button type="submit" className="btn btn-primary" style={{ padding: '2px 6px', fontSize: '0.7rem' }} title="Guardar">💾</button>
                          <button type="button" className="btn btn-secondary" style={{ padding: '2px 6px', fontSize: '0.7rem' }} onClick={() => { setEditingCouponCode(null); setEditCouponData(null); }} title="Cancelar">❌</button>
                        </div>
                      </form>
                    ) : (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <strong style={{ color: coupon.active ? 'var(--primary-color)' : 'var(--text-light)', textDecoration: coupon.active ? 'none' : 'line-through' }}>
                            {coupon.code}
                          </strong>
                          <span style={{ color: 'var(--text-light)', marginLeft: '10px' }}>
                            {coupon.type === 'percentage' && `${coupon.value}% de desc.`}
                            {coupon.type === 'flat' && `S/ ${coupon.value.toFixed(2)} de desc.`}
                            {coupon.type === 'free_delivery' && 'Envío Gratis'}
                          </span>
                          <span style={{ 
                            fontSize: '0.7rem', 
                            marginLeft: '10px', 
                            padding: '1px 5px', 
                            borderRadius: '4px', 
                            background: 'var(--bg-secondary)', 
                            color: 'var(--text-light)',
                            fontWeight: '600'
                          }}>
                            Canjes: {coupon.usedCount || 0} / {coupon.limit > 0 ? coupon.limit : '∞'}
                          </span>
                          <span 
                            onClick={() => handleToggleCouponActive(coupon.code)}
                            style={{ 
                              fontSize: '0.68rem', 
                              marginLeft: '10px', 
                              padding: '1px 6px', 
                              borderRadius: '12px', 
                              background: coupon.active ? 'rgba(46,204,113,0.1)' : 'rgba(231,76,60,0.1)', 
                              color: coupon.active ? 'var(--success)' : 'var(--danger)',
                              cursor: 'pointer',
                              fontWeight: 'bold',
                              userSelect: 'none'
                            }}
                            title="Haz clic para activar/desactivar"
                          >
                            {coupon.active ? '🟢 Activo' : '🔴 Inactivo'}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                          <button
                            type="button"
                            onClick={() => handleEditCouponClick(coupon)}
                            style={{ background: 'none', border: 'none', color: 'var(--primary-color)', cursor: 'pointer', fontSize: '0.85rem' }}
                            title="Editar cupón"
                          >
                            ✏️
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateCoupons(coupons.filter(c => c.code !== coupon.code));
                              addLog(`Cupón eliminado: ${coupon.code}.`);
                            }}
                            style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', fontSize: '0.85rem' }}
                            title="Eliminar cupón"
                          >
                            🗑️
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>



        {/* Métricas y Píxeles de Tracking */}
        <div id="settings-tracking" className="glass" style={{ padding: '15px', borderRadius: '8px', marginBottom: '15px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem', marginBottom: '8px' }}>
            📊 Métricas y Píxeles de Tracking (SEO/Marketing)
          </strong>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginBottom: '12px' }}>
            Con un ID de GA4 se registran vistas de productos, artículos agregados, inicio del checkout, compras confirmadas y métricas LCP, INP y CLS. No se envían datos del cliente en estos eventos.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div className="form-group">
              <label htmlFor="meta-pixel-id-input" style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Meta Pixel ID (Facebook)</label>
              <input
                id="meta-pixel-id-input"
                type="text"
                className="form-control"
                placeholder="Ej: 123456789012345"
                style={{ fontSize: '0.8rem', padding: '6px 10px' }}
                value={localMetaPixelId}
                onChange={(e) => setLocalMetaPixelId(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label htmlFor="google-analytics-id-input" style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Google Analytics ID (G-XXXXXX)</label>
              <input
                id="google-analytics-id-input"
                type="text"
                className="form-control"
                placeholder="Ej: G-ABC123XYZ"
                style={{ fontSize: '0.8rem', padding: '6px 10px' }}
                value={localGoogleAnalyticsId}
                onChange={(e) => setLocalGoogleAnalyticsId(e.target.value)}
              />
              <small style={{ display: 'block', marginTop: '5px', color: 'var(--text-light)' }}>
                {isGoogleMeasurementId(localGoogleAnalyticsId) ? 'Medición lista para activarse al guardar.' : 'Ingresa un ID G- válido para activar el embudo y las métricas web.'}
              </small>
              <button type="button" className="settings-analytics-link" onClick={onOpenAnalytics}>Abrir panel de conversiones GA4 →</button>
            </div>
          </div>
        </div>

        {/* Cloudflare R2 */}
        <div className="glass" style={{ padding: '15px', borderRadius: '8px', marginBottom: '15px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem', marginBottom: '4px' }}>
            📸 Almacenamiento Cloudflare R2
          </strong>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginBottom: '0' }}>
            La subida de imágenes ahora se resuelve del lado del servidor. Configura las claves de R2 como variables de entorno en Cloudflare Pages.
          </p>
        </div>

        {/* 1 Liter Configuration */}
        <div className="glass" style={{ padding: '15px', borderRadius: '8px', marginBottom: '15px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem', marginBottom: '4px' }}>
            🏺 Configuración del Helado de 1 Litro (Familiar)
          </strong>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginBottom: '12px' }}>
            Habilita la venta de potes de litro y define sus parámetros de personalización y fotografía.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 'bold' }}>Activar Venta de Litro en la Tienda</span>
              <label className="toggle-switch" style={{ transform: 'scale(0.8)' }}>
                <input 
                  type="checkbox" 
                  checked={localLiterActive} 
                  onChange={(e) => setLocalLiterActive(e.target.checked)} 
                />
                <span className="slider"></span>
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
              <div className="form-group">
                <label style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Precio Base S/.</label>
                <input aria-label="Precio Base S/."
                  type="number"
                  step="0.50"
                  className="form-control"
                  style={{ fontSize: '0.8rem', padding: '6px 10px' }}
                  value={localLiterPrice}
                  onChange={(e) => setLocalLiterPrice(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Máx. Sabores por Pote</label>
                <input aria-label="Máx. Sabores por Pote"
                  type="number"
                  min="1"
                  max="5"
                  className="form-control"
                  style={{ fontSize: '0.8rem', padding: '6px 10px' }}
                  value={localLiterMaxFlavors}
                  onChange={(e) => setLocalLiterMaxFlavors(e.target.value)}
                />
              </div>
            </div>

            <div className="form-group">
              <label style={{ fontSize: '0.75rem', fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>
                Fotografía de Presentación (Litro)
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                {localLiterImage ? (
                  <img 
                    src={localLiterImage} 
                    alt="Pote Litro" 
                    width="40"
                    height="40"
                    style={{ width: '40px', height: '40px', objectFit: 'contain', border: '1px solid var(--border-color)', borderRadius: '6px' }} 
                  />
                ) : (
                  <span style={{ fontSize: '2rem' }}>🏺</span>
                )}
                
                <div style={{ flex: 1 }}>
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    id="liter-image-upload"
                    onChange={(e) => handleImageUpload(e.target.files[0], 'liter', setLocalLiterImage)}
                  />
                  <label 
                    htmlFor="liter-image-upload" 
                    className="btn btn-secondary" 
                    style={{ padding: '6px 10px', fontSize: '0.75rem', display: 'inline-block', cursor: 'pointer', textAlign: 'center' }}
                  >
                    {uploadingState.liter ? '⏳ Subiendo...' : '📷 Subir Foto R2'}
                  </label>
                  {localLiterImage && (
                    <button 
                       type="button" 
                       className="btn btn-secondary" 
                       style={{ padding: '6px 10px', fontSize: '0.75rem', color: 'var(--danger)', borderColor: 'var(--danger)', marginLeft: '6px' }}
                       onClick={() => setLocalLiterImage('')}
                     >
                       Quitar
                     </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Default Customizer Configuration */}
        <div className="glass" style={{ padding: '15px', borderRadius: '8px', marginBottom: '15px' }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem', marginBottom: '4px' }}>
            🍦 Configuración por Defecto de "Arma tu Combinación"
          </strong>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginBottom: '12px' }}>
            Define qué ingredientes (envase, sabor, topping y jarabe) aparecen seleccionados automáticamente cuando el cliente abre el personalizador.
          </p>
          
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
            <div className="form-group">
              <label htmlFor="default-base-select" style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Envase Inicial</label>
              <select
                id="default-base-select"
                className="form-control"
                style={{ fontSize: '0.8rem', padding: '6px 10px', width: '100%' }}
                value={localShopConfig?.defaultCustomizer?.baseId || 'cono'}
                onChange={(e) => handleDefaultCustomizerChange('baseId', e.target.value)}
              >
                {(bases || []).map(b => (
                  <option key={b.id} value={b.id}>{b.name} {b.active === false ? '(Inactivo)' : ''}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="default-flavor-select" style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Sabor de Bola Inicial</label>
              <select
                id="default-flavor-select"
                className="form-control"
                style={{ fontSize: '0.8rem', padding: '6px 10px', width: '100%' }}
                value={localShopConfig?.defaultCustomizer?.flavorId || 'lucuma'}
                onChange={(e) => handleDefaultCustomizerChange('flavorId', e.target.value)}
              >
                {(flavors || []).map(f => (
                  <option key={f.id} value={f.id}>{f.name} {f.active === false ? '(Inactivo)' : ''}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="default-topping-select" style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Topping Sólido Inicial</label>
              <select
                id="default-topping-select"
                className="form-control"
                style={{ fontSize: '0.8rem', padding: '6px 10px', width: '100%' }}
                value={localShopConfig?.defaultCustomizer?.toppingId || 'chispas'}
                onChange={(e) => handleDefaultCustomizerChange('toppingId', e.target.value)}
              >
                <option value="none">Ninguno (Sin Topping)</option>
                {(toppings || []).filter(t => t.category === 'solido').map(t => (
                  <option key={t.id} value={t.id}>{t.name} {t.active === false ? '(Inactivo)' : ''}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="default-syrup-select" style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Salsa/Jarabe Inicial</label>
              <select
                id="default-syrup-select"
                className="form-control"
                style={{ fontSize: '0.8rem', padding: '6px 10px', width: '100%' }}
                value={localShopConfig?.defaultCustomizer?.syrupId || 'fresa_sauce'}
                onChange={(e) => handleDefaultCustomizerChange('syrupId', e.target.value)}
              >
                <option value="none">Ninguno (Sin Jarabe)</option>
                {(toppings || []).filter(t => t.category === 'liquido').map(t => (
                  <option key={t.id} value={t.id}>{t.name} {t.active === false ? '(Inactivo)' : ''}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Logs */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
            <strong style={{ fontSize: '0.9rem' }}>📜 Bitácora de Operaciones Recientes (Auditoría)</strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <input 
                type="text" 
                className="form-control" 
                aria-label="Buscar en la bitácora" placeholder="🔍 Buscar..." 
                style={{ width: '100px', fontSize: '0.7rem', padding: '3px 8px', height: '24px' }} 
                value={logSearchQuery} 
                onChange={(e) => setLogSearchQuery(e.target.value)} 
              />
              <select aria-label="Cantidad de registros"
                className="form-control" 
                style={{ width: '70px', fontSize: '0.7rem', padding: '2px 5px', height: '24px', cursor: 'pointer' }}
                value={logsLimit}
                onChange={(e) => setLogsLimit(e.target.value === 'all' ? 'all' : parseInt(e.target.value))}
              >
                <option value={20}>20 últ.</option>
                <option value={50}>50 últ.</option>
                <option value="all">Todo</option>
              </select>
              <button 
                type="button" 
                className="btn btn-secondary" 
                style={{ padding: '2px 8px', fontSize: '0.7rem', height: '24px' }} 
                onClick={handleExportAuditoryLog}
              >
                📥 Exportar
              </button>
            </div>
          </div>
          <div style={{
            background: 'rgba(0,0,0,0.03)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '10px',
            maxHeight: '120px',
            overflowY: 'auto',
            fontFamily: 'monospace',
            fontSize: '0.75rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px'
          }}>
            {(() => {
              const filtered = logs.filter(l => 
                l.text.toLowerCase().includes(logSearchQuery.toLowerCase()) || 
                l.time.includes(logSearchQuery)
              );
              const sliced = logsLimit === 'all' ? filtered : filtered.slice(0, logsLimit);
              if (sliced.length === 0) {
                return <span style={{ color: 'var(--text-light)', fontSize: '0.75rem', fontStyle: 'italic' }}>Sin operaciones coincidentes.</span>;
              }
              return sliced.map((log, idx) => (
                <div key={idx} style={{ borderBottom: '1px dashed rgba(0,0,0,0.05)', paddingBottom: '2px' }}>
                  <span style={{ color: 'var(--primary-color)', marginRight: '5px' }}>[{log.time}]</span>
                  <span>{log.text}</span>
                </div>
              ));
            })()}
          </div>
        </div>

        {/* Backups */}
        <div className="glass" style={{ padding: '20px', marginBottom: '10px' }}>
          <h4 style={{ marginBottom: '10px' }}>📦 Respaldo de Base de Datos</h4>
          <p style={{ color: 'var(--text-light)', fontSize: '0.8rem', marginBottom: '15px' }}>
            Exporta toda la configuración de la tienda a un archivo JSON local, o restáurala en cualquier momento.
          </p>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button 
              type="button" 
              className="btn btn-secondary" 
              onClick={handleExportBackup} 
              style={{ fontSize: '0.85rem', padding: '10px 18px' }}
            >
              📥 Descargar Copia
            </button>
            <input 
              type="file" 
              accept=".json" 
              id="import-backup-file-input" 
              style={{ display: 'none' }} 
              onChange={handleImportBackup} 
            />
            <label 
              htmlFor="import-backup-file-input" 
              className="btn btn-primary" 
              style={{ fontSize: '0.85rem', padding: '10px 18px', cursor: 'pointer', margin: 0 }}
            >
              📤 Subir Copia
            </label>
          </div>
        </div>

        {/* Testimonials Management */}
        <div className="glass" style={{ padding: '20px', borderRadius: '8px', marginBottom: '15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '10px' }}>
            <strong style={{ fontSize: '0.95rem' }}>💬 Gestión de Testimonios y Reseñas</strong>
            <button 
              type="button" 
              className="btn btn-primary" 
              style={{ padding: '6px 12px', fontSize: '0.75rem', margin: 0 }}
              onClick={() => {
                const colors = ['#ff4757', '#e58e26', '#2ecc71', '#9b59b6', '#3498db', '#f1c40f'];
                const randomColor = colors[Math.floor(Math.random() * colors.length)];
                setLocalTestimonials([
                  ...localTestimonials,
                  {
                    id: Date.now(),
                    name: 'Nuevo Cliente',
                    initials: 'NC',
                    text: 'El servicio es excelente y los helados son sumamente cremosos.',
                    rating: 5,
                    color: randomColor
                  }
                ]);
              }}
            >
              ➕ Añadir Testimonio
            </button>
          </div>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginTop: '4px', marginBottom: '15px' }}>
            Personaliza los testimonios que verán tus clientes al final del catálogo para aumentar las ventas (social proof).
          </p>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {!localTestimonials || localTestimonials.length === 0 ? (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-light)', fontStyle: 'italic' }}>No hay testimonios registrados. No se mostrará esta sección en la tienda.</span>
            ) : (
              localTestimonials.map((t, idx) => (
                <div key={t.id || idx} style={{ 
                  background: 'rgba(0,0,0,0.02)', 
                  padding: '12px', 
                  borderRadius: '8px', 
                  border: '1px solid var(--border-color)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <div style={{ flex: '1 1 150px' }}>
                      <label style={{ fontSize: '0.7rem', fontWeight: 'bold', display: 'block', marginBottom: '3px' }}>Nombre del Cliente</label>
                      <input aria-label="Nombre del Cliente"
                        type="text"
                        className="form-control"
                        style={{ fontSize: '0.8rem', padding: '5px' }}
                        value={t.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          const newT = [...localTestimonials];
                          newT[idx] = {
                            ...t,
                            name: val,
                            initials: val ? val.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase() : 'U'
                          };
                          setLocalTestimonials(newT);
                        }}
                        required
                      />
                    </div>
                    
                    <div style={{ width: '110px' }}>
                      <label style={{ fontSize: '0.7rem', fontWeight: 'bold', display: 'block', marginBottom: '3px' }}>Puntuación</label>
                      <select aria-label="Puntuación"
                        className="form-control"
                        style={{ fontSize: '0.8rem', padding: '4px', cursor: 'pointer', height: '30px' }}
                        value={t.rating || 5}
                        onChange={(e) => {
                          const newT = [...localTestimonials];
                          newT[idx] = { ...t, rating: parseInt(e.target.value) || 5 };
                          setLocalTestimonials(newT);
                        }}
                      >
                        <option value={5}>⭐⭐⭐⭐⭐</option>
                        <option value={4}>⭐⭐⭐⭐</option>
                        <option value={3}>⭐⭐⭐</option>
                        <option value={2}>⭐⭐</option>
                        <option value={1}>⭐</option>
                      </select>
                    </div>

                    <div style={{ width: '70px' }}>
                      <label style={{ fontSize: '0.7rem', fontWeight: 'bold', display: 'block', marginBottom: '3px' }}>Fondo Avatar</label>
                      <input aria-label="Fondo Avatar"
                        type="color"
                        className="form-control"
                        style={{ padding: '2px', height: '30px', cursor: 'pointer' }}
                        value={t.color && t.color.startsWith('#') ? t.color : '#ff4757'}
                        onChange={(e) => {
                          const newT = [...localTestimonials];
                          newT[idx] = { ...t, color: e.target.value };
                          setLocalTestimonials(newT);
                        }}
                      />
                    </div>

                    <div style={{ display: 'flex', alignSelf: 'flex-end', marginLeft: 'auto' }}>
                      <button 
                        type="button" 
                        className="btn" 
                        style={{ padding: '6px 10px', fontSize: '0.75rem', background: 'var(--danger)', color: 'var(--bg-secondary)', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                        onClick={() => {
                          setLocalTestimonials(localTestimonials.filter((_, i) => i !== idx));
                        }}
                      >
                        🗑️ Eliminar
                      </button>
                    </div>
                  </div>
                  
                  <div>
                    <label style={{ fontSize: '0.7rem', fontWeight: 'bold', display: 'block', marginBottom: '3px' }}>Comentario o Reseña</label>
                    <textarea aria-label="Comentario o Reseña"
                      className="form-control"
                      rows="2"
                      style={{ fontSize: '0.8rem', padding: '6px', resize: 'vertical', width: '100%', fontFamily: 'inherit' }}
                      value={t.text}
                      onChange={(e) => {
                        const newT = [...localTestimonials];
                        newT[idx] = { ...t, text: e.target.value };
                        setLocalTestimonials(newT);
                      }}
                      required
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Catalog Ordering */}
        <div className="glass" style={{ padding: '20px', borderRadius: '8px', background: 'rgba(229, 142, 38, 0.02)', marginBottom: '15px' }}>
          <strong>🗂️ Prioridad y Orden de Secciones en la Carta</strong>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginTop: '4px', marginBottom: '15px' }}>
            Usa los botones para reorganizar cómo se muestran las categorías en el catálogo principal en tiempo real.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {localCatalogOrder.map((section, idx) => {
              const label = section === 'popsicles'
                ? '🍭 Paletas Artesanales'
                : section === 'liter'
                ? '🏺 Helado Familiar de 1 Litro' 
                : section === 'classic' 
                ? '🍦 Helados Simples / Sabores' 
                : '🎁 Packs & Combos Promocionales';
              return (
                <div key={section} style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'var(--bg-primary)',
                  padding: '10px 15px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)'
                }}>
                  <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>{label}</span>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="admin-action-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      disabled={idx === 0}
                      onClick={() => {
                        const newOrder = [...localCatalogOrder];
                        const temp = newOrder[idx];
                        newOrder[idx] = newOrder[idx - 1];
                        newOrder[idx - 1] = temp;
                        setLocalCatalogOrder(newOrder);
                      }}
                    >
                      ⬆️
                    </button>
                    <button
                      type="button"
                      className="admin-action-btn"
                      style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                      disabled={idx === localCatalogOrder.length - 1}
                      onClick={() => {
                        const newOrder = [...localCatalogOrder];
                        const temp = newOrder[idx];
                        newOrder[idx] = newOrder[idx + 1];
                        newOrder[idx + 1] = temp;
                        setLocalCatalogOrder(newOrder);
                      }}
                    >
                      ⬇️
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Buttons */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" onClick={onLogout} style={{ color: 'var(--danger)', borderColor: 'var(--danger)', fontSize: '0.8rem', padding: '6px 12px' }}>
            🚪 Cerrar Sesión ({currentUser?.name})
          </button>
          <button className="btn btn-primary" onClick={handleSaveSettings} style={{ padding: '8px 20px', fontSize: '0.85rem', cursor: 'pointer' }}>
            💾 Guardar Ajustes de Heladería
          </button>
        </div>

      </div>
    </div>
  );
}
