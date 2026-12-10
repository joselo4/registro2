import { supabase } from './supabaseClient';
import { fetchAllSyncRows } from './orderRepository.js';
import { apiUrl, currentSession, fetchOperatorOrders } from './apiClient.js';
import { PUBLIC_STORE_KEYS, PUBLIC_PRODUCT_KEYS, publicCatalogData, storefrontCatalogData, readPublicCatalog, savePublicCatalog } from './publicCatalogCache.js';
import { resolvePopsicles } from './popsicleCatalog.js';
import { canOpenModule } from './adminModules.js';

// ─── Caché en memoria para reducir egress de Supabase ───────────────────────
// Solo almacena datos por 5 minutos. Si hay un cambio en tiempo real, se invalida.
const _syncCache = { admin: null, client: null };
const _syncCacheTime = { admin: 0, client: 0 };

export const invalidateSyncCache = () => {
  _syncCache.admin = null;
  _syncCache.client = null;
  _syncCacheTime.admin = 0;
  _syncCacheTime.client = 0;
};

// Una cola por llave agrupa cambios rápidos en una sola escritura y resuelve a
// todos los consumidores que estaban esperando confirmación.
const _writeQueues = {};
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Obtiene todos los datos sincronizados desde Supabase de forma segura.
 * Si es administrador y tiene sesión activa, utiliza consultas directas protegidas por RLS.
 * Si es cliente, descarga únicamente las configuraciones públicas de la tienda.
 */
const withTimeout = (promise, ms, label) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} tardó más de ${Math.round(ms / 1000)} s.`)), ms)),
]);

// Why the last full sync failed, so the admin panel can say it.
let lastSyncError = '';
export const getLastSyncError = () => lastSyncError;

async function fetchEdgeCatalog(timeoutMs = 5000) {
  if (typeof fetch !== 'function') return null;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(apiUrl('/api/catalog'), { signal: controller?.signal });
    if (!response.ok) return null;
    const payload = await response.json();
    return payload?.ok && payload.data && typeof payload.data === 'object' ? storefrontCatalogData(payload.data) : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const fetchSyncedData = async (isAdmin = false, activeSession = null) => {
  if (!supabase) return null;

  // ─── Caching for public clients (massive scaling) ──────────────────────────
  const now = Date.now();
  if (!isAdmin && _syncCache.client && (now - _syncCacheTime.client < 30000)) {
    console.log("🔌 Retornando datos públicos de heladería desde caché...");
    return _syncCache.client;
  }



  try {
    let syncData = {};
    let isSessionAdmin = false;

    // Verificar si hay una sesión activa de Supabase Auth de forma segura
    let session = activeSession;
    if (!session) {
      try {
        session = await currentSession(supabase);
      } catch (authErr) {
        console.warn("⚠️ Supabase Sync: Error al obtener sesión en fetch:", authErr.message);
      }
    }
    if (session) {
      isSessionAdmin = true;
    }

    if (isAdmin && isSessionAdmin) {
      console.log("🔌 Solicitando datos administrativos seguros mediante consulta directa (Supabase Auth activa)...");
      // Two sources; one failing must not leave the whole panel offline.
      // Both load in parallel and each has a time limit, so a slow or stuck
      // step shows up as a reason instead of freezing the panel.
      // The order API is authorised by the server, which also covers drivers,
      // cashiers and waiters whose database policies only expose configuration.
      const [rowsResult, ordersResult] = await Promise.allSettled([
        withTimeout(fetchAllSyncRows(supabase), 15000, 'La lectura de datos de la tienda'),
        withTimeout(fetchOperatorOrders(session), 20000, 'La lista de pedidos'),
      ]);
      const rowsError = rowsResult.status === 'rejected' ? rowsResult.reason : null;
      const ordersError = ordersResult.status === 'rejected' ? ordersResult.reason : null;
      (rowsResult.value || []).forEach(row => {
        syncData[row.key] = row.value;
      });
      if (!rowsError) syncData.popsicles = resolvePopsicles(syncData.popsicles);
      const operatorOrders = ordersResult.value || null;
      if (rowsError && ordersError) throw ordersError;
      if (operatorOrders) {
        if (Array.isArray(operatorOrders.staffUsers) && operatorOrders.staffUsers.length > 0) {
          syncData.staff_users = operatorOrders.staffUsers;
        }
        if (operatorOrders.staffPermissions && typeof operatorOrders.staffPermissions === 'object') {
          syncData.staff_permissions = operatorOrders.staffPermissions;
        }
        Object.keys(syncData).filter(key => key.startsWith('order_') && !key.startsWith('order_call_')).forEach(key => { delete syncData[key]; });
        syncData.orders = operatorOrders;
        const staffPerms = syncData.staff_permissions && typeof syncData.staff_permissions === 'object' ? syncData.staff_permissions : {};
        const userCheck = { email: session.user?.email || '', role: session.user?.app_metadata?.role || '' };
        const hasBroadOrders = ['orders', 'operations', 'kds', 'table_orders', 'crm', 'surveys', 'finance', 'stats'].some(mod => canOpenModule(userCheck, mod, staffPerms));
        syncData.order_scope = (!hasBroadOrders && /repartidor/i.test(session.user?.app_metadata?.role || '')) ? 'assigned' : 'all';
        operatorOrders.forEach(order => { syncData[`order_${order.id}`] = order; });
      }
      // Otherwise the order rows readable through the database policies are kept.
      const issues = [
        rowsError && `Datos de la tienda: ${rowsError.message || 'sin respuesta'}`,
        ordersError && `Lista de pedidos: ${ordersError.message || 'sin respuesta'}`,
      ].filter(Boolean);
      if (issues.length) {
        syncData.__syncIssue = issues.join(' · ');
        console.warn('⚠️ Sincronización parcial del panel:', syncData.__syncIssue);
      }
    } else {
      // Caso de uso público (Clientes): cargar únicamente la configuración general no sensible.
      // First from the edge-cached catalog, so crowds do not reach the database;
      // the direct query remains as a fallback.
      const edgeCatalog = await fetchEdgeCatalog();
      if (edgeCatalog) {
        Object.assign(syncData, edgeCatalog);
      } else {
        let { data, error } = await supabase.from('friozo_public_catalog').select('key,value');
        if (['42P01', 'PGRST205'].includes(error?.code)) {
          ({ data, error } = await supabase.from('helados_sync').select('key,value').in('key', PUBLIC_STORE_KEYS));
        }
        if (error) throw error;
        Object.assign(syncData, storefrontCatalogData(Object.fromEntries((data || []).map(row => [row.key, row.value]))));
      }
      savePublicCatalog(syncData);
    }

    // Guardar en caché antes de retornar para optimizar solicitudes concurrentes
    if (isAdmin && isSessionAdmin) {
      _syncCache.admin = syncData;
      _syncCacheTime.admin = now;
    } else {
      _syncCache.client = syncData;
      _syncCacheTime.client = now;
    }

    return syncData;
  } catch (err) {
    console.warn("⚠️ Supabase Sync: Fetch fallido. Usando datos locales.", err.message);
    lastSyncError = err?.message || 'Sin respuesta del servidor';
    if (!isAdmin) {
      const cached = readPublicCatalog();
      if (cached) return { ...cached, __fromCache: true };
    }
    return null;
  }
};

/**
 * Guarda o actualiza un registro clave-valor de forma segura.
 * Si el usuario es administrador autenticado mediante JWT, hace un upsert directo.
 * Si es administrador mediante credenciales heredadas, usa RPC cifrado.
 * Si es una acción pública (ej: un cliente registrando un pedido), realiza un upsert directo validado por RLS.
 */
export const updateSyncedData = async (key, value, { immediate = false } = {}) => {
  if (!supabase) return false;

  // Si la llave no requiere debouncing (ej: creación de pedidos 'order_' o guardado inmediato de personal), se ejecuta inmediatamente.
  const shouldDebounce = !immediate && !key.startsWith('order_');

  if (shouldDebounce) {
    return new Promise((resolve) => {
      const queue = _writeQueues[key] || { timer: null, resolvers: [] };
      queue.resolvers.push(resolve);
      if (queue.timer) clearTimeout(queue.timer);
      queue.timer = setTimeout(async () => {
        const resolvers = [...queue.resolvers];
        delete _writeQueues[key];
        const res = await _executeUpsert(key, value);
        resolvers.forEach(done => done(res));
      }, 800); // 800ms de retraso para agrupar escrituras concurrentes
      _writeQueues[key] = queue;
    });
  } else {
    return _executeUpsert(key, value);
  }
};

const updatePublicOrder = async (key, value) => {
  const id = String(key || '').replace(/^order_/, '');
  const response = await fetch(apiUrl('/api/order'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, order: value }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || 'No se pudo guardar el pedido.');
  }
  return true;
};

const updatePublicTableCall = async (value) => {
  const response = await fetch(apiUrl('/api/table-call'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || 'No se pudo enviar el llamado.');
  }
  return true;
};

const _executeUpsert = async (key, value) => {
  try {
    let session = null;
    try {
      session = await currentSession(supabase);
    } catch (authErr) {
      console.warn("⚠️ Supabase Sync: Error al obtener sesión en upsert:", authErr.message);
    }

    // 1. Si hay una sesión activa de Supabase Auth, hacemos upsert directo
    if (session) {
      const { error } = await supabase
        .from('helados_sync')
        .upsert(
          { 
            key, 
            value, 
            updated_at: new Date().toISOString() 
          }, 
          { onConflict: 'key' }
        );
      if (error) throw error;
      return true;
    }

    // 3. Si es una acción pública (ej: un cliente registrando su pedido o encuesta)
    // El RLS de Supabase solo permitirá la operación si la clave empieza por 'order_'
    if (key.startsWith('order_call_Mesa_')) {
      return await updatePublicTableCall(value);
    }

    if (key.startsWith('order_')) {
      return await updatePublicOrder(key, value);
    }

    const { error } = await supabase
      .from('helados_sync')
      .upsert(
        { 
          key, 
          value, 
          updated_at: new Date().toISOString() 
        }, 
        { onConflict: 'key' }
      );
    if (error) throw error;
    return true;
  } catch (err) {
    console.warn(`⚠️ Supabase Sync: No se pudo guardar la clave '${key}'.`, err.message);
    return false;
  }
};

/**
 * Guarda o actualiza múltiples registros clave-valor de forma atómica.
 */
export const updateMultipleSyncedData = async (keyValuePairs) => {
  if (!supabase || !keyValuePairs || keyValuePairs.length === 0) return false;
  try {
    let session = null;
    try {
      session = await currentSession(supabase);
    } catch (authErr) {
      console.warn("⚠️ Supabase Sync: Error al obtener sesión en upsert múltiple:", authErr.message);
    }

    // 1. Si hay una sesión activa de Supabase Auth, hacemos upsert en lote directo
    if (session) {
      const rows = keyValuePairs.map(item => ({
        key: item.key,
        value: item.value,
        updated_at: new Date().toISOString()
      }));
      const { error } = await supabase
        .from('helados_sync')
        .upsert(rows, { onConflict: 'key' });
      if (error) throw error;
      return true;
    }

    // 2. Fallback público compatible con operaciones de cliente en lote (si las hubiera)
    const rows = keyValuePairs.map(item => ({
      key: item.key,
      value: item.value,
      updated_at: new Date().toISOString()
    }));
    
    const { error } = await supabase
      .from('helados_sync')
      .upsert(rows, { onConflict: 'key' });
      
    if (error) throw error;
    return true;
  } catch (err) {
    console.warn("⚠️ Supabase Sync: Error en actualización en lote.", err.message);
    return false;
  }
};

/**
 * Suscribe la aplicación a los cambios de la tabla `helados_sync` en tiempo real.
 * Ejecuta el callback onUpdateCallback(key, value) ante cada cambio remoto.
 */
export const subscribeToSync = (onUpdateCallback, isAdmin = false, tableNumber = null, onStatusCallback = null) => {
  if (!supabase) return null;

  let currentChannel = null;
  let isUnsubscribed = false;
  let reconnectTimer = null;
  let retryCount = 0;
  let refreshing = false;
  const refreshProducts = async () => {
    if (isUnsubscribed || refreshing || document.hidden) return;
    refreshing = true;
    try {
      const catalog = await fetchSyncedData();
      if (!isUnsubscribed && catalog && !catalog.__fromCache) {
        for (const key of PUBLIC_PRODUCT_KEYS) {
          if (Object.hasOwn(catalog, key)) onUpdateCallback(key, catalog[key]);
        }
      }
    } finally {
      refreshing = false;
    }
  };
  const catalogTimer = !isAdmin ? window.setInterval(refreshProducts, 90000) : null;
  if (catalogTimer !== null) document.addEventListener('visibilitychange', refreshProducts);

  const publicKeys = [
    'store_name', 
    'store_logo', 
    'store_title', 
    'store_favicon',
    'store_phone', 
    'store_instagram',
    'store_facebook',
    'whatsapp_contact_message',
    'shop_open',
    'catalog_order', 
    'flavors', 
    'toppings', 
    'bases', 
    'packs', 
    'popsicles',
    'testimonials',
    'coupons',
    'delivery_fee', 
    'free_delivery_threshold', 
    'delivery_campaign_text',
    'sound_enabled', 
    'whatsapp_greeting', 
    'whatsapp_footer', 
    'qr_custom_url', 
    'recommendations', 
    'cart_recommended_pack', 
    'liter_config',
    'ticket_custom_message',
    'cart_locations',
    'store_hero_image',
    'store_layout',
    'meta_pixel_id',
    'google_analytics_id'
  ];

  const scheduleReconnect = (reason) => {
    if (isUnsubscribed) return;
    if (reconnectTimer) return;

    retryCount++;
    const delay = Math.min(1000 * Math.pow(1.5, retryCount), 10000);
    console.warn(`⚠️ Supabase Realtime desconectado (${reason}). Reintentando conexión en ${(delay / 1000).toFixed(1)}s (intento #${retryCount})...`);

    if (onStatusCallback) onStatusCallback('reconnecting', new Error(reason));

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!isUnsubscribed) {
        connect();
      }
    }, delay);
  };

  const connect = () => {
    if (isUnsubscribed) return;

    if (currentChannel) {
      try {
        supabase.removeChannel(currentChannel);
      } catch (e) {
        console.warn("Limpieza de canal previo:", e?.message);
      }
      currentChannel = null;
    }

    try {
      const roleLabel = isAdmin ? 'admin' : 'client';
      const randId = Math.random().toString(36).substring(2, 10);
      const channelName = `helados-realtime-${roleLabel}-${randId}`;

      const channel = supabase.channel(channelName);
      currentChannel = channel;

      channel
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'helados_sync' },
          (payload) => {
            const key = payload.new?.key || payload.old?.key;
            const val = key === 'popsicles' ? resolvePopsicles(payload.new?.value) : payload.new?.value || null;
            if (key) {
              if (isAdmin) {
                invalidateSyncCache();
                onUpdateCallback(key, val);
              } else {
                const isPublicKey = publicKeys.includes(key);
                const isMyTableCall = tableNumber && key === `order_call_Mesa_${tableNumber}`;
                if (isPublicKey || isMyTableCall) {
                  invalidateSyncCache();
                  onUpdateCallback(key, PUBLIC_PRODUCT_KEYS.has(key) || key === 'cart_locations' ? publicCatalogData({ [key]: val })[key] : val);
                }
              }
            }
          }
        )
        .subscribe((status, err) => {
          if (isUnsubscribed) return;

          if (status === 'SUBSCRIBED') {
            retryCount = 0;
            console.log(`🔌 Canal Supabase Realtime (${roleLabel}) conectado exitosamente (ID: ${randId}).`);
            if (onStatusCallback) onStatusCallback('SUBSCRIBED');
          } else if (err || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.error(`❌ Error en Realtime (${roleLabel}):`, err || status);
            if (onStatusCallback) onStatusCallback(status, err);
            scheduleReconnect(status || (err ? err.message : 'Error de canal'));
          } else if (status === 'CLOSED') {
            if (!isUnsubscribed) {
              scheduleReconnect('CLOSED');
            }
          } else {
            if (onStatusCallback) onStatusCallback(status, err);
          }
        });
    } catch (err) {
      console.warn("⚠️ Supabase Realtime: Excepción en conexión:", err.message);
      scheduleReconnect(err.message);
    }
  };

  connect();

  return {
    unsubscribe: () => {
      isUnsubscribed = true;
      if (catalogTimer !== null) {
        window.clearInterval(catalogTimer);
        document.removeEventListener('visibilitychange', refreshProducts);
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (currentChannel) {
        try {
          supabase.removeChannel(currentChannel);
        } catch { /* channel already removed */ }
        currentChannel = null;
      }
    },
    get topic() {
      return currentChannel?.topic;
    }
  };
};
