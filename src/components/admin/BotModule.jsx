import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../utils/supabaseClient';
import { apiUrl, currentSession } from '../../utils/apiClient';
import { botAdmin, fieldOptions, normalizePhrase, phraseConflicts, probeVerdict, settingsChanges, soles, splitPhrases } from '../../utils/botAdmin';
import './whatsapp.css';
import './botmodule.css';

// «Bot WhatsApp», native: the bot is managed from here like any other part of the shop.
// The bot's own panel stays only for System (updates, password, 2FA) and connection keys.
const TABS = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'respuestas', label: 'Respuestas' },
  { id: 'probar', label: 'Probar' },
  { id: 'ajustes', label: 'Ajustes' },
  { id: 'numeros', label: 'Números' },
];
const CASHIER_LOCKED = new Set(['whatsapp', 'ia', 'avisos', 'integracion', 'web']);
const READ_ONLY_GROUPS = new Set(['integracion']);
// What an owner changes week to week; everything else stays under «Todos los ajustes».
const ESSENTIALS = ['marca', 'asistente_nombre', 'nombre_dueno', 'tono', 'trato', 'emojis', 'mensaje_bienvenida', 'sobre_negocio',
  'promociones', 'aceptar_fuera_horario', 'ultimo_pedido_min', 'nota_horario', 'vender_mas', 'recordar_clientes', 'invitar_web',
  'aviso_todos_mensajes', 'tienda_nueva',
  'recordatorio_min', 'msj_recordatorio', 'seguimiento_activo', 'seguimiento_a', 'seguimiento_horas', 'seguimiento_plantilla',
  'msj_seguimiento', 'msj_seguimiento_carrito', 'msj_pedido_registrado', 'modo_ahorro',
  'palabras_derivar', 'mensaje_pausa'];
const LAUNCH_MODE_KEY = 'friozo_bot_launch_mode';
const isQuietHoursAlert = text => /no llegan mensajes de clientes|hace más de \d+\s*h que nadie escribe/i.test(String(text || ''));

// Sales-focused copy pack matching exact bot config.py keys: warm intro, effortless 2-step ordering, tracking link, and follow-up.
const SALES_COPY_PRESETS = {
  asistente_nombre: 'Frida',
  vender_mas: true,
  recordar_clientes: true,
  seguimiento_activo: true,
  seguimiento_a: 'todos',
  aviso_todos_mensajes: true,
  mensaje_bienvenida: '¡Hola! Soy {asistente}, tu asistente de *{negocio}* 🍦✨\nPreparamos helados artesanales, paletas de fruta y litros al momento con delivery rápido.\n\nPedir es súper fácil: dime qué sabor o combo se te antoja hoy, o elige una opción abajo 👇',
  sobre_negocio: 'Preséntate siempre con tu nombre en el primer mensaje de cada conversación nueva. Haz que pedir sea rapidísimo (en 2 pasos: elegir sabor/pack y dar dirección o recojo). Sugiere con calidez el combo más pedido o agregar una paleta/topping para llegar al delivery gratis, sin insistir si el cliente dice que no.',
  promociones: 'Destaca nuestros packs ahorro, litros familiares de hasta 3 sabores y el envío gratis al superar el monto mínimo. Invita a probar los sabores más pedidos del día.',
  msj_confirmar: '¡Qué buena elección! 😋 ¿Confirmas tu pedido así para empezar a prepararlo al instante? ✅',
  msj_pedido_registrado: '¡Gracias, {cliente}! 🎉 Tu pedido *{codigo}* ya está registrado:\n\n{resumen}\n\n{dueno} lo valida en minutos ({pagos}).\n📍 Sigue tu pedido en vivo aquí: {seguimiento}',
  msj_recordatorio: '¡Hola {cliente}! Soy {asistente} de *{negocio}* 🍦 Tu pedido quedó a un pasito:\n{resumen}\n¿Lo confirmamos ahora para prepararlo al instante o prefieres cambiar algún sabor? 😋',
  msj_seguimiento: '¡Hola {cliente}! 👋 Soy {asistente} de *{negocio}* 🍦\nVi que estuviste mirando nuestros helados artesanales. Si aún te provoca algo rico hoy, dime qué sabor o combo te gustaría y te lo preparamos en minutos 😋✨',
  msj_seguimiento_carrito: '¡Hola {cliente}! Soy {asistente} de *{negocio}* 🍦\nAún tenemos fresquito lo que elegiste ({productos}). ¿Te lo enviamos hoy o quieres ajustar algún sabor? Solo dime y lo alistamos al momento 😋',
  msj_estado_confirmado: '¡Listo, {cliente}! ✅ Tu pedido *{codigo}* fue confirmado y ya estamos preparándolo 🍦\n📍 Síguelo en vivo aquí: {seguimiento}',
  msj_estado_en_camino: '🛵 ¡Tu pedido *{codigo}* ya va en camino! Llega en unos minutos.\n📍 Sigue el estado en vivo aquí: {seguimiento}',
  mensaje_pausa: '¡Hola! Ahora mismo estamos descansando 🌙, pero puedes dejarme tu pedido listo y serás de los primeros en recibirlo apenas abramos ({horario}) 🍦✨',
};

function buildSalesPresetDraft(visibleGroups) {
  const fields = visibleGroups.flatMap(([, g]) => g.campos || []);
  const next = {};
  for (const field of fields) {
    if (field.secreto) continue;
    const key = String(field.nombre || '');
    const lower = `${key} ${field.etiqueta || ''}`.toLowerCase();
    if (key in SALES_COPY_PRESETS) {
      next[key] = SALES_COPY_PRESETS[key];
    } else if (/bienvenida|saludo/.test(lower) && field.tipo === 'largo') {
      next[key] = SALES_COPY_PRESETS.mensaje_bienvenida;
    } else if (/confirmar.*pedido|pregunta.*confirm/.test(lower)) {
      next[key] = SALES_COPY_PRESETS.msj_confirmar;
    } else if (/registrar.*pedido|pedido.*registrado/.test(lower)) {
      next[key] = SALES_COPY_PRESETS.msj_pedido_registrado;
    } else if (/seguimiento.*carrito|carrito.*abandon|inconclus/.test(lower) && field.tipo === 'largo') {
      next[key] = SALES_COPY_PRESETS.msj_seguimiento_carrito;
    } else if (/seguimiento.*mensaje|mensaje.*seguimiento/.test(lower) && field.tipo === 'largo') {
      next[key] = SALES_COPY_PRESETS.msj_seguimiento;
    }
  }
  return next;
}

const RANGES = [['hoy', 'Hoy'], ['7d', '7 días'], ['mes', 'Este mes'], ['mes_pasado', 'Mes pasado']];

function Notice({ notice, onClose }) {
  if (!notice) return null;
  return (
    <div className={`bot-notice ${notice.type === 'error' ? 'is-error' : ''}`} role={notice.type === 'error' ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      <button type="button" onClick={onClose} aria-label="Cerrar aviso">Cerrar</button>
    </div>
  );
}

function Setup({ error }) {
  return (
    <div className="bot-module-error" role="alert">
      <b>{error.status === 503 ? 'Falta conectar el bot' : 'No se pudo hablar con el bot'}</b>
      <p>{error.message}</p>
      {error.status === 503 && (
        <ol>
          <li>Panel del bot → Ajustes → «Integración con tu web» → <b>Generar clave</b>.</li>
          <li>Cloudflare → este proyecto → Configuración → Variables: <code>BOT_SECRET</code> (la clave) y <code>BOT_PANEL_URL</code> = <code>https://panel.pideanda.com</code>.</li>
          <li>Vuelve a implementar la web y recarga esta página.</li>
        </ol>
      )}
      {error.status === 403 && <p>Si acabas de actualizar, instala en el NAS la versión 3.9 del bot: las anteriores solo dejan ver los chats.</p>}
    </div>
  );
}

/* ───────────────────────────── Resumen ───────────────────────────── */
function Summary({ isAdmin, onOpenChats, setNotice }) {
  const [state, setState] = useState(null);
  const [today, setToday] = useState(null);
  const [menu, setMenu] = useState(null);
  const [settings, setSettings] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [launchMode, setLaunchMode] = useState(() => {
    try { return localStorage.getItem(LAUNCH_MODE_KEY) === 'true'; } catch { return false; }
  });
  const toggleLaunchMode = async (next) => {
    setLaunchMode(next);
    try { localStorage.setItem(LAUNCH_MODE_KEY, String(next)); } catch { /* sin almacenamiento */ }
    if (isAdmin && settings?.avisos?.campos?.some(f => f.nombre === 'tienda_nueva')) {
      try {
        await botAdmin('PUT', '/api/ajustes', { body: { tienda_nueva: Boolean(next) } });
        setNotice({ text: next ? 'Modo tienda nueva activado en el bot (sin alertas de 6 h sin mensajes).' : 'Modo tienda nueva desactivado en el bot.' });
        await load();
      } catch { /* fallback local ya aplicado */ }
    }
  };

  const load = useCallback(async () => {
    try {
      const [s, t, m, a] = await Promise.all([
        botAdmin('GET', '/api/estado'),
        botAdmin('GET', '/api/inicio'),
        botAdmin('GET', '/api/carta'),
        isAdmin ? botAdmin('GET', '/api/ajustes') : Promise.resolve(null),
      ]);
      setState(s); setToday(t); setMenu(m); setSettings(a); setError(null);
    } catch (err) { setError(err); }
  }, [isAdmin]);

  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const run = async (key, fn, ok) => {
    setBusy(key);
    try { await fn(); if (ok) setNotice({ text: ok }); await load(); }
    catch (err) { setNotice({ type: 'error', text: err.message }); }
    finally { setBusy(''); }
  };

  if (error) return <Setup error={error} />;
  if (!state || !today) return <p className="bot-loading" role="status">Cargando el bot…</p>;

  const webField = name => settings?.web?.campos?.find(f => f.nombre === name)?.valor;
  const allFromWeb = settings ? Boolean(webField('web_carta_activa') && webField('horario_desde_web') && webField('nombre_desde_web')) : null;
  const wa = today.whatsapp || {};
  const integ = state.integracion || {};
  const menuWeb = menu?.web || {};
  const rawProblems = [...(state.problemas || []), ...(state.alertas || []).map(a => `${a.titulo}${a.texto ? `: ${a.texto}` : ''}`)];
  const hiddenQuietAlerts = launchMode ? rawProblems.filter(isQuietHoursAlert) : [];
  const problems = launchMode ? rawProblems.filter(p => !isQuietHoursAlert(p)) : rawProblems;
  const warnings = state.advertencias || [];
  const cerrado = !state.abierto;

  return (
    <div className="bot-summary">
      <section className="bot-card bot-status" aria-label="Estado del bot">
        <div className="bot-status-row">
          <div>
            <h3>{state.bot_activo ? 'El bot está atendiendo' : 'El bot está apagado'}</h3>
            <p>{state.bot_activo ? 'Responde, toma pedidos y te avisa cuando un cliente necesita a una persona.' : 'Los mensajes llegan a Chats WhatsApp y los respondes tú.'}</p>
          </div>
          <button
            type="button" role="switch" aria-checked={Boolean(state.bot_activo)} className={`bot-switch ${state.bot_activo ? 'on' : ''}`}
            disabled={busy === 'bot'}
            onClick={() => run('bot', () => botAdmin('POST', `/api/bot/${state.bot_activo ? 'apagar' : 'encender'}`), state.bot_activo ? 'Bot apagado.' : 'Bot encendido.')}
          >
            <span className="bot-switch-knob" aria-hidden="true" />
            <span className="sr-only">Bot encendido</span>
          </button>
        </div>
        <div className="bot-status-row bot-shop">
          <div>
            <h3>{state.estado_local?.texto || (cerrado ? 'Cerrado' : 'Abierto')}</h3>
            <p>{cerrado && state.horario?.proxima ? `Abre ${state.horario.proxima}. ` : ''}{state.horario?.pausa_hasta ? `Cerrado a mano hasta ${state.horario.pausa_hasta}.` : state.horario?.abierto_hasta ? `Abierto a mano hasta ${state.horario.abierto_hasta}.` : 'Sigue el horario de la semana.'}</p>
          </div>
          <div className="bot-actions">
            {cerrado
              ? <button type="button" className="wa-btn" disabled={!!busy} onClick={() => run('shop', () => botAdmin('POST', '/api/horario/rapido', { body: { accion: 'abrir', minutos: 0 } }), 'Abierto hasta el final del día.')}>Abrir ahora</button>
              : <button type="button" className="wa-btn" disabled={!!busy} onClick={() => run('shop', () => botAdmin('POST', '/api/horario/rapido', { body: { accion: 'cerrar', minutos: 60 } }), 'Cerrado por 1 hora.')}>Cerrar 1 hora</button>}
            {(state.horario?.pausa_hasta || state.horario?.abierto_hasta) && (
              <button type="button" className="wa-btn" disabled={!!busy} onClick={() => run('shop', () => botAdmin('POST', '/api/horario/rapido', { body: { accion: 'normal' } }), 'Volvió al horario normal.')}>Volver al horario</button>
            )}
          </div>
        </div>
        {state.atencion > 0 && (
          <div className="bot-status-row bot-waiting">
            <div>
              <h3>{state.atencion === 1 ? '1 cliente espera respuesta' : `${state.atencion} clientes esperan respuesta`}</h3>
              {state.atencion_motivo && <p>{state.atencion_motivo}</p>}
            </div>
            <button type="button" className="wa-btn wa-btn-primary" onClick={onOpenChats}>Ir a los chats</button>
          </div>
        )}
      </section>

      {(problems.length > 0 || warnings.length > 0 || hiddenQuietAlerts.length > 0) && (
        <section className="bot-card" aria-label="Avisos del bot">
          <h3>Revisa esto</h3>
          <ul className="bot-list">
            {problems.map((p, i) => (
              <li key={`p${i}`} className="is-problem">
                <div className="bot-alert-row">
                  <span>{p}</span>
                  {isQuietHoursAlert(p) && (
                    <button type="button" className="wa-btn" onClick={() => toggleLaunchMode(true)}>
                      Ocultar (tienda nueva)
                    </button>
                  )}
                </div>
              </li>
            ))}
            {warnings.map((p, i) => <li key={`w${i}`}>{p}</li>)}
          </ul>
          {hiddenQuietAlerts.length > 0 && (
            <p className="bot-muted bot-alert-row">
              <span>Modo tienda nueva activo: ocultamos el aviso de 6 h sin mensajes mientras crece tu tráfico.</span>
              <button type="button" className="wa-btn" onClick={() => toggleLaunchMode(false)}>Volver a mostrar</button>
            </p>
          )}
        </section>
      )}

      <section className="bot-card" aria-label="Hoy en WhatsApp">
        <h3>Hoy en WhatsApp</h3>
        <dl className="bot-kpis">
          <div><dt>Pedidos</dt><dd>{today.hoy?.pedidos ?? 0}</dd></div>
          <div><dt>Ventas</dt><dd>{soles(today.hoy?.ventas)}</dd></div>
          <div><dt>Personas que escribieron</dt><dd>{today.hoy?.contactos ?? 0}</dd></div>
          <div><dt>Respondió el bot</dt><dd>{today.hoy?.atendido_bot_pct ?? 0}%</dd></div>
        </dl>
        <p className="bot-muted">Semana: {today.semana?.pedidos ?? 0} pedidos · {soles(today.semana?.ventas)}. Mes: {today.mes?.pedidos ?? 0} pedidos · {soles(today.mes?.ventas)}.</p>
      </section>

      <section className="bot-card" aria-label="Todo desde tu web">
        <h3>Una sola tienda: tu web manda</h3>
        <ul className="bot-checks">
          <li className={menuWeb.activa && !menuWeb.error ? 'ok' : 'warn'}>
            <b>Carta y precios</b>{' '}
            {menuWeb.activa ? (menuWeb.error ? `no se pudo leer: ${menuWeb.error}` : 'el bot usa la carta de esta web (se actualiza sola menos de un minuto después de guardar la carta).') : 'el bot usa su propia carta.'}
          </li>
          {settings && (
            <li className={allFromWeb ? 'ok' : 'warn'}>
              <b>Horario y nombre</b> {allFromWeb ? 'los mismos de esta web.' : 'el bot tiene los suyos.'}
            </li>
          )}
          <li className={integ.activa && !integ.ultimo_error ? 'ok' : 'warn'}>
            <b>Pedidos del bot</b>{' '}
            {integ.activa ? (integ.ultimo_error ? `pendientes de enviar (${integ.pendientes || 0}): ${integ.ultimo_error}` : 'llegan a Pedidos como «Por validar» y el cliente recibe cada cambio de estado.') : 'no llegan a esta web: activa la integración en el panel del bot.'}
          </li>
          <li className="ok"><b>Clientes</b> el bot reconoce a quien ya compró en esta web (sus pedidos, lo que más pide y su dirección).</li>
        </ul>
        <div className="bot-actions">
          <button type="button" className="wa-btn" disabled={!!busy} onClick={() => run('menu', () => botAdmin('POST', '/api/carta/sincronizar', { timeoutMs: 70000 }), 'El bot ya tiene la carta de la web.')}>
            {busy === 'menu' ? 'Actualizando…' : 'Actualizar carta ahora'}
          </button>
          {isAdmin && settings && !allFromWeb && (
            <button type="button" className="wa-btn wa-btn-primary" disabled={!!busy} onClick={() => run('web', () => botAdmin('PUT', '/api/ajustes', { body: { web_carta_activa: true, horario_desde_web: true, nombre_desde_web: true } }), 'Listo: carta, horario y nombre salen de esta web.')}>
              Usar carta, horario y nombre de la web
            </button>
          )}
        </div>
      </section>

      {wa.gratis !== undefined && (
        <section className="bot-card" aria-label="Mensajes de WhatsApp del mes">
          <h3>Mensajes de WhatsApp del mes</h3>
          <div className="bot-meter" role="meter" aria-valuemin={0} aria-valuemax={wa.gratis || 1} aria-valuenow={Math.min(wa.mes || 0, wa.gratis || 0)} aria-label="Mensajes usados">
            <span style={{ width: `${Math.min(100, ((wa.mes || 0) / (wa.gratis || 1)) * 100)}%` }} />
          </div>
          <p className="bot-muted">
            {wa.mes || 0} de {wa.gratis} sin costo · quedan {wa.quedan ?? 0}.
            {wa.costo_mes > 0 ? ` Llevas ${soles(wa.costo_mes)} este mes.` : ''}
            {wa.costo_proyectado > 0 ? ` Al ritmo actual: ${soles(wa.costo_proyectado)}.` : ''}
            {wa.por_pedido ? ` ${wa.por_pedido} mensajes por pedido.` : ''}
            {wa.ahorro?.activo ? ' Modo ahorro activo.' : ''}
          </p>
        </section>
      )}

      {(today.primeros_pasos || []).length > 0 && isAdmin && (
        <section className="bot-card" aria-label="Para sacarle más provecho">
          <h3>Para sacarle más provecho</h3>
          <ul className="bot-steps">
            {today.primeros_pasos.map(step => (
              <li key={step.clave}>
                <div><b>{step.titulo}</b><p>{step.detalle}</p></div>
                <button type="button" className="wa-btn" onClick={() => run('step', () => botAdmin('POST', `/api/primeros-pasos/${step.clave}/ocultar`))}>Ocultar</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="bot-muted bot-version">Bot versión {state.version || '—'}</p>
    </div>
  );
}

/* ─────────────────────────── Respuestas rápidas ─────────────────────────── */
const EMPTY_REPLY = { nombre: '', frases: '', respuesta: '', imagen_carta: false, activa: true };
const replyPath = id => `/api/respuestas/${encodeURIComponent(id)}`;

// The form opens where the reply is (or at the top for a new one), scrolls into view and
// puts the cursor in the first field, so «Editar» always shows something on a phone.
function ReplyForm({ value, busy, onChange, onSave, onCancel, onDelete }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    ref.current?.querySelector('input, textarea')?.focus({ preventScroll: true });
  }, [value.id]);
  const isNew = value.id === 'new';
  return (
    <form ref={ref} className="bot-card bot-form bot-reply-form" onSubmit={onSave}>
      <h3>{isNew ? 'Nueva respuesta' : `Editar «${value.nombre || 'respuesta'}»`}</h3>
      <label htmlFor="reply-name">Nombre</label>
      <input id="reply-name" className="form-control" value={value.nombre} maxLength={60} onChange={e => onChange({ ...value, nombre: e.target.value })} placeholder="Ej. Zonas de delivery" />
      <label htmlFor="reply-phrases">Cuando el cliente escriba</label>
      <textarea id="reply-phrases" className="form-control" rows={4} value={value.frases} onChange={e => onChange({ ...value, frases: e.target.value })} placeholder={'Una frase por línea\nhacen delivery\nzonas de delivery'} />
      <small className="bot-muted">Escribe frases completas como las escriben tus clientes. Evita palabras sueltas que también aparecen en otras preguntas.</small>
      <label htmlFor="reply-text">El bot responde</label>
      <textarea id="reply-text" className="form-control" rows={5} value={value.respuesta} onChange={e => onChange({ ...value, respuesta: e.target.value })} />
      <label className="bot-check"><input type="checkbox" checked={value.imagen_carta} onChange={e => onChange({ ...value, imagen_carta: e.target.checked })} /> Enviar también la imagen de la carta</label>
      <label className="bot-check"><input type="checkbox" checked={value.activa} onChange={e => onChange({ ...value, activa: e.target.checked })} /> Activa</label>
      <div className="bot-actions">
        <button type="submit" className="wa-btn wa-btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        <button type="button" className="wa-btn" onClick={onCancel}>Cancelar</button>
        {!isNew && <button type="button" className="wa-btn bot-danger bot-push-end" onClick={onDelete}>Borrar</button>}
      </div>
    </form>
  );
}

function QuickReplies({ setNotice }) {
  const [list, setList] = useState(null);
  const [editing, setEditing] = useState(null);   // {id|'new', ...form}
  const [query, setQuery] = useState('');
  const [test, setTest] = useState('');
  const [testResult, setTestResult] = useState(null);
  const [review, setReview] = useState(null);     // {running, done, total, issues}
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setList(await botAdmin('GET', '/api/respuestas')); setError(null); } catch (err) { setError(err); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const bodyOf = (item, over = {}) => ({ nombre: item.nombre, frases: item.frases, respuesta: item.respuesta, imagen_carta: Boolean(item.imagen_carta), activa: item.activa !== false, ...over });

  const save = async (event) => {
    event.preventDefault();
    const body = { nombre: editing.nombre.trim(), frases: splitPhrases(editing.frases), respuesta: editing.respuesta.trim(), imagen_carta: editing.imagen_carta, activa: editing.activa };
    if (!body.nombre || !body.frases.length || !body.respuesta) { setNotice({ type: 'error', text: 'Completa el nombre, al menos una frase y la respuesta.' }); return; }
    setBusy(true);
    try {
      if (editing.id === 'new') await botAdmin('POST', '/api/respuestas', { body });
      else await botAdmin('PUT', replyPath(editing.id), { body });
      setEditing(null); setReview(null); setNotice({ text: 'Respuesta guardada.' }); await load();
    } catch (err) { setNotice({ type: 'error', text: err.message }); } finally { setBusy(false); }
  };

  const toggle = async (item) => {
    try { await botAdmin('PUT', replyPath(item.id), { body: bodyOf(item, { activa: !item.activa }) }); setReview(null); await load(); }
    catch (err) { setNotice({ type: 'error', text: err.message }); }
  };

  const remove = async (item) => {
    if (!window.confirm(`¿Borrar la respuesta «${item.nombre}»?`)) return;
    try { await botAdmin('DELETE', replyPath(item.id)); setEditing(null); setReview(null); setNotice({ text: 'Respuesta borrada.' }); await load(); }
    catch (err) { setNotice({ type: 'error', text: err.message }); }
  };

  const runTest = async (event) => {
    event.preventDefault();
    if (!test.trim()) return;
    try { setTestResult(await botAdmin('POST', '/api/respuestas/probar', { body: { texto: test.trim() } })); }
    catch (err) { setNotice({ type: 'error', text: err.message }); }
  };

  // Asks the bot what it would answer to every phrase of every active reply, and adds the
  // conflicts that can be seen in the list itself. Only reads: nothing is sent or changed.
  const runReview = async () => {
    const active = (list || []).filter(r => r.activa !== false);
    const jobs = active.flatMap(reply => (reply.frases || []).map(phrase => ({ reply, phrase })));
    const issues = phraseConflicts(list);
    setReview({ running: true, done: 0, total: jobs.length, issues });
    let done = 0;
    const found = [];
    const worker = async () => {
      while (jobs.length) {
        const { reply, phrase } = jobs.shift();
        try {
          const verdict = probeVerdict(reply, phrase, await botAdmin('POST', '/api/respuestas/probar', { body: { texto: phrase } }));
          if (verdict) found.push(verdict);
        } catch { /* one failed probe does not stop the review */ }
        done += 1;
        setReview(r => ({ ...r, done }));
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setReview({ running: false, done, total: done, issues: [...found, ...issues] });
  };

  if (error) return <Setup error={error} />;
  if (!list) return <p className="bot-loading" role="status">Cargando respuestas…</p>;

  const q = normalizePhrase(query);
  const shown = q ? list.filter(item => normalizePhrase(`${item.nombre} ${(item.frases || []).join(' ')} ${item.respuesta}`).includes(q)) : list;
  const issuesFor = name => (review?.issues || []).filter(i => i.reply === name);
  const formProps = { value: editing, busy, onChange: setEditing, onSave: save, onCancel: () => setEditing(null) };

  return (
    <div className="bot-replies">
      <p className="bot-muted">Respuestas fijas para preguntas que se repiten. Se envían al instante y no gastan IA. Variables: {'{horario}'}, {'{carrito}'}, {'{negocio}'}, {'{carta}'}.</p>

      <div className="bot-replies-toolbar">
        <button type="button" className="wa-btn wa-btn-primary" onClick={() => setEditing({ id: 'new', ...EMPTY_REPLY })}>Nueva respuesta</button>
        <button type="button" className="wa-btn" disabled={review?.running} onClick={runReview}>
          {review?.running ? `Revisando ${review.done}/${review.total}…` : 'Revisar respuestas'}
        </button>
        <label htmlFor="reply-search" className="sr-only">Buscar respuesta</label>
        <input id="reply-search" type="search" className="form-control" value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar…" />
      </div>

      {review && !review.running && (
        <section className={`bot-card bot-review ${review.issues.length ? 'has-issues' : 'is-clean'}`} role="status">
          <h3>{review.issues.length ? `${review.issues.length} ${review.issues.length === 1 ? 'problema' : 'problemas'} en las respuestas` : 'Todas las frases responden lo que deben'}</h3>
          {review.issues.length > 0 && <p className="bot-muted">Corrige la frase en la respuesta marcada. Probamos {review.total} frases con el bot.</p>}
        </section>
      )}

      <form className="bot-card bot-test" onSubmit={runTest}>
        <label htmlFor="reply-test">Prueba qué respondería</label>
        <div className="bot-inline">
          <input id="reply-test" className="form-control" value={test} onChange={e => setTest(e.target.value)} placeholder="Ej. ¿hacen delivery a Talavera?" />
          <button type="submit" className="wa-btn">Probar</button>
        </div>
        {testResult && <p className="bot-test-result" role="status">{testResult.encontrada ? <><b>{testResult.nombre}:</b> {testResult.texto}</> : 'Ninguna respuesta rápida coincide: contestaría la IA.'}</p>}
      </form>

      {editing?.id === 'new' && <ReplyForm {...formProps} />}

      <ul className="bot-reply-list">
        {shown.map(item => {
          if (editing && editing.id === item.id) return <li key={item.id}><ReplyForm {...formProps} onDelete={() => remove(item)} /></li>;
          const issues = issuesFor(item.nombre);
          return (
            <li key={item.id} className={`bot-card bot-reply ${item.activa ? '' : 'is-off'} ${issues.length ? 'has-issues' : ''}`}>
              <div className="bot-reply-head">
                <button type="button" className="bot-reply-open" onClick={() => setEditing({ ...item, frases: (item.frases || []).join('\n') })} aria-label={`Editar ${item.nombre}`}>
                  <b>{item.nombre}</b>
                  <span className="bot-reply-phrases">{(item.frases || []).slice(0, 4).join(' · ')}{(item.frases || []).length > 4 ? ` · +${item.frases.length - 4}` : ''}</span>
                  <span className="bot-reply-text">{item.respuesta}</span>
                </button>
                <button
                  type="button" role="switch" aria-checked={Boolean(item.activa)} className={`bot-switch bot-switch-sm ${item.activa ? 'on' : ''}`}
                  onClick={() => toggle(item)} title={item.activa ? 'Activa: toca para pausar' : 'Pausada: toca para activar'}
                >
                  <span className="bot-switch-knob" aria-hidden="true" />
                  <span className="sr-only">{item.activa ? 'Activa' : 'Pausada'}: {item.nombre}</span>
                </button>
              </div>
              {issues.length > 0 && <ul className="bot-reply-issues">{issues.map((i, n) => <li key={n}>{i.text}</li>)}</ul>}
              <div className="bot-actions">
                <button type="button" className="wa-btn" onClick={() => setEditing({ ...item, frases: (item.frases || []).join('\n') })}>Editar</button>
              </div>
            </li>
          );
        })}
        {shown.length === 0 && <li className="bot-muted">No hay respuestas que coincidan con «{query}».</li>}
      </ul>
    </div>
  );
}

/* ─────────────────────────────── Ajustes ─────────────────────────────── */
function Settings({ isAdmin, setNotice }) {
  const [groups, setGroups] = useState(null);
  const [current, setCurrent] = useState('esencial');
  const [showAll, setShowAll] = useState(false);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const [waTemplates, setWaTemplates] = useState(null);   // approved Meta templates for late follow-ups
  const load = useCallback(async () => {
    try { setGroups(await botAdmin('GET', '/api/ajustes')); setDraft({}); setError(null); } catch (err) { setError(err); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    botAdmin('GET', '/api/wa/plantillas').then(list => setWaTemplates((list || []).filter(t => t.enviable))).catch(() => setWaTemplates([]));
  }, []);

  const visible = useMemo(() => Object.entries(groups || {}).filter(([id]) => isAdmin || !CASHIER_LOCKED.has(id)), [groups, isAdmin]);
  const changes = useMemo(() => settingsChanges(groups, draft), [groups, draft]);
  const changed = Object.keys(changes).length;

  if (error) return <Setup error={error} />;
  if (!groups) return <p className="bot-loading" role="status">Cargando ajustes…</p>;
  const essentials = {
    titulo: 'Lo esencial',
    campos: ESSENTIALS.map(name => visible.flatMap(([, g]) => g.campos || []).find(f => f.nombre === name)).filter(Boolean),
  };
  const known = current === 'esencial' || (groups[current] && visible.some(([id]) => id === current));
  const groupId = known ? current : 'esencial';
  const group = groupId === 'esencial' ? essentials : groups[groupId];
  const readOnly = READ_ONLY_GROUPS.has(groupId);

  const save = async () => {
    setBusy(true);
    try {
      const result = await botAdmin('PUT', '/api/ajustes', { body: changes });
      setGroups(result.ajustes); setDraft({});
      setNotice({ text: result.cambiados?.length ? `Guardado (${result.cambiados.length} ${result.cambiados.length === 1 ? 'cambio' : 'cambios'}).` : 'No había cambios.' });
    } catch (err) { setNotice({ type: 'error', text: err.message }); } finally { setBusy(false); }
  };

  const valueOf = field => (field.nombre in draft ? draft[field.nombre] : field.valor);
  const set = (name, value) => setDraft(d => ({ ...d, [name]: value }));

  return (
    <div className="bot-settings">
      <nav className="bot-groups" aria-label="Grupos de ajustes">
        <button type="button" className={groupId === 'esencial' ? 'active' : ''} aria-current={groupId === 'esencial' ? 'true' : undefined} onClick={() => setCurrent('esencial')}>Lo esencial</button>
        {(showAll || groupId !== 'esencial') ? visible.map(([id, g]) => (
          <button key={id} type="button" className={id === groupId ? 'active' : ''} aria-current={id === groupId ? 'true' : undefined} onClick={() => setCurrent(id)}>{g.titulo}</button>
        )) : (
          <button type="button" className="bot-groups-more" aria-expanded="false" onClick={() => setShowAll(true)}>Todos los ajustes ({visible.length} grupos)</button>
        )}
      </nav>
      <div className="bot-presets-card">
        <div>
          <b>Textos optimizados para vender más y presentar al asistente</b>
          <p>Carga en un toque una bienvenida donde el asistente se presenta, textos que facilitan pedir en 2 pasos y seguimiento para clientes que solo preguntaron. Luego revisa y pulsa «Guardar».</p>
        </div>
        <div className="bot-actions" style={{ marginTop: 0 }}>
          <button
            type="button"
            className="wa-btn wa-btn-primary"
            onClick={() => {
              const preset = buildSalesPresetDraft(visible);
              const count = Object.keys(preset).length;
              if (!count) {
                setNotice({ type: 'error', text: 'No encontramos campos editables de mensajes en esta versión del bot.' });
                return;
              }
              setDraft(d => ({ ...d, ...preset }));
              setNotice({ text: `Preparamos ${count} ajustes/textos vendedores en borrador. Revísalos y pulsa «Guardar».` });
            }}
          >
            ✨ Rellenar textos que venden
          </button>
          {isAdmin && groups?.avisos && groupId !== 'avisos' && (
            <button type="button" className="wa-btn" onClick={() => { setShowAll(true); setCurrent('avisos'); }}>
              Configurar ntfy / Avisos
            </button>
          )}
        </div>
      </div>
      <section className="bot-card bot-form" aria-label={group?.titulo}>
        <h3>{group?.titulo}</h3>
        {readOnly && <p className="bot-muted">El enlace con esta web se cambia en el panel del bot, para que nunca se corte por error desde aquí.</p>}
        {!isAdmin && <p className="bot-muted">WhatsApp, IA, avisos y conexiones los ajusta el administrador.</p>}
        {(group?.campos || []).map(field => {
          const id = `bot-set-${field.nombre}`;
          const options = fieldOptions(field.tipo);
          const disabled = readOnly || field.secreto;
          return (
            <div key={field.nombre} className="bot-field">
              {field.tipo === 'si_no' ? (
                <label className="bot-check" htmlFor={id}>
                  <input id={id} type="checkbox" disabled={disabled} checked={Boolean(valueOf(field))} onChange={e => set(field.nombre, e.target.checked)} />
                  {field.etiqueta}
                </label>
              ) : (
                <>
                  <label htmlFor={id}>{field.etiqueta}</label>
                  {field.secreto ? (
                    <p id={id} className="bot-secret">{field.configurado ? 'Configurada' : 'Sin configurar'} · se cambia en el panel del bot</p>
                  ) : field.nombre === 'seguimiento_plantilla' && waTemplates?.length ? (
                    <select id={id} className="form-control" disabled={disabled} value={String(valueOf(field) ?? '')} onChange={e => set(field.nombre, e.target.value)}>
                      <option value="">Ninguna (no escribir pasadas las 21 h)</option>
                      {waTemplates.map(t => <option key={t.nombre} value={t.nombre}>{t.nombre.replace(/_/g, ' ')} · {t.variables} dato(s)</option>)}
                      {valueOf(field) && !waTemplates.some(t => t.nombre === valueOf(field)) && <option value={valueOf(field)}>{valueOf(field)} (no aprobada)</option>}
                    </select>
                  ) : options.length ? (
                    <select id={id} className="form-control" disabled={disabled} value={String(valueOf(field) ?? '')} onChange={e => set(field.nombre, e.target.value)}>
                      {options.map(o => <option key={o} value={o}>{o === 'true' ? 'sí' : o === 'false' ? 'no' : o}</option>)}
                    </select>
                  ) : field.tipo === 'largo' ? (
                    <textarea id={id} className="form-control" rows={4} disabled={disabled} value={valueOf(field) ?? ''} onChange={e => set(field.nombre, e.target.value)} />
                  ) : (
                    <input id={id} className="form-control" type={field.tipo === 'numero' ? 'number' : 'text'} inputMode={field.tipo === 'numero' ? 'decimal' : undefined} step="any" disabled={disabled} value={valueOf(field) ?? ''} onChange={e => set(field.nombre, e.target.value)} />
                  )}
                </>
              )}
              {field.ayuda && <small>{field.ayuda}</small>}
            </div>
          );
        })}
      </section>
      <div className="bot-savebar">
        <span>{changed ? `${changed} ${changed === 1 ? 'cambio sin guardar' : 'cambios sin guardar'}` : 'Todo guardado'}</span>
        <button type="button" className="wa-btn" disabled={!changed || busy} onClick={() => setDraft({})}>Descartar</button>
        <button type="button" className="wa-btn wa-btn-primary" disabled={!changed || busy} onClick={save}>{busy ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </div>
  );
}

/* ─────────────────────────────── Números ─────────────────────────────── */
function Numbers() {
  const [range, setRange] = useState('7d');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    botAdmin('GET', '/api/estadisticas', { query: { rango: range }, timeoutMs: 40000 })
      .then(d => { if (alive) { setData(d); setError(null); } })
      .catch(err => { if (alive) setError(err); });
    return () => { alive = false; };
  }, [range]);

  return (
    <div className="bot-numbers">
      <div className="bot-groups" role="group" aria-label="Periodo">
        {RANGES.map(([id, label]) => <button key={id} type="button" className={id === range ? 'active' : ''} aria-pressed={id === range} onClick={() => setRange(id)}>{label}</button>)}
      </div>
      {error && <Setup error={error} />}
      {!data && !error && <p className="bot-loading" role="status">Calculando…</p>}
      {data && (
        <>
          <section className="bot-card">
            <h3>Ventas por WhatsApp</h3>
            <dl className="bot-kpis">
              <div><dt>Pedidos</dt><dd>{data.ventas.pedidos}</dd></div>
              <div><dt>Vendido</dt><dd>{soles(data.ventas.total)}</dd></div>
              <div><dt>Ticket promedio</dt><dd>{soles(data.ventas.ticket)}</dd></div>
              <div><dt>Cerrados por el bot</dt><dd>{data.ventas.pct_bot}%</dd></div>
            </dl>
          </section>
          <section className="bot-card">
            <h3>Conversaciones</h3>
            <dl className="bot-kpis">
              <div><dt>Personas</dt><dd>{data.contactos.unicos}</dd></div>
              <div><dt>Nuevas</dt><dd>{data.contactos.nuevos}</dd></div>
              <div><dt>Compraron</dt><dd>{data.contactos.conversion}%</dd></div>
              <div><dt>Solo con el bot</dt><dd>{data.contactos.pct_solo_bot}%</dd></div>
            </dl>
            <p className="bot-muted">
              El bot responde en {data.mensajes.respuesta_bot_seg} s (mediana){data.mensajes.respuesta_dueno_min ? `; tú, en ${data.mensajes.respuesta_dueno_min} min` : ''}.
              {data.mensajes.pico_dia ? ` Más mensajes: ${data.mensajes.pico_dia}` : ''}{data.mensajes.pico_hora !== null && data.mensajes.pico_hora !== undefined ? ` a las ${data.mensajes.pico_hora}:00.` : '.'}
              {data.bot.calificaciones ? ` Satisfacción ${data.bot.satisfaccion}/5 (${data.bot.calificaciones}).` : ''}
            </p>
          </section>
          {data.ventas.productos?.length > 0 && (
            <section className="bot-card">
              <h3>Lo más pedido por WhatsApp</h3>
              <ol className="bot-rank">
                {data.ventas.productos.slice(0, 6).map(p => <li key={p.nombre}><span>{p.nombre}</span><b>{p.cantidad}</b><span>{soles(p.importe)}</span></li>)}
              </ol>
            </section>
          )}
          {data.soporte.por_categoria?.length > 0 && (
            <section className="bot-card">
              <h3>Por qué pidieron a una persona</h3>
              <ul className="bot-list">{data.soporte.por_categoria.slice(0, 6).map(c => <li key={c.clave}>{c.nombre}: {c.n}</li>)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/* ─────────────────────────────── Probar ─────────────────────────────── */
function TryBot({ setNotice }) {
  const [log, setLog] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async (event) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    setLog(l => [...l, { from: 'cliente', text: value }]);
    setText(''); setBusy(true);
    try {
      const r = await botAdmin('POST', '/api/simulador', { body: { texto: value }, timeoutMs: 70000 });
      setLog(l => [...l, ...(r.respuestas || []).map(t => ({ from: 'bot', text: t })), ...(r.paso_a_humano ? [{ from: 'aviso', text: `Pasaría a una persona: ${r.motivo || 'pidió atención'}` }] : []), ...(r.avisos || []).map(t => ({ from: 'aviso', text: t }))]);
    } catch (err) { setNotice({ type: 'error', text: err.message }); } finally { setBusy(false); }
  };

  const reset = async () => {
    try { await botAdmin('POST', '/api/simulador/reiniciar'); setLog([]); } catch (err) { setNotice({ type: 'error', text: err.message }); }
  };

  return (
    <div className="bot-try">
      <p className="bot-muted">Escribe como si fueras un cliente. Es una prueba: no se envía nada por WhatsApp ni se crean pedidos.</p>
      <div className="bot-try-log" aria-live="polite">
        {log.length === 0 && <p className="bot-muted">Prueba con «hola, ¿qué sabores tienen?» o «quiero un litro de lúcuma a Av. Perú 345».</p>}
        {log.map((m, i) => <p key={i} className={`bot-bubble from-${m.from}`}>{m.text}</p>)}
        {busy && <p className="bot-bubble from-bot is-typing" role="status">Escribiendo…</p>}
      </div>
      <form className="bot-inline" onSubmit={send}>
        <label htmlFor="bot-try-input" className="sr-only">Mensaje de prueba</label>
        <input id="bot-try-input" className="form-control" value={text} onChange={e => setText(e.target.value)} placeholder="Escribe como cliente…" autoComplete="off" />
        <button type="submit" className="wa-btn wa-btn-primary" disabled={busy || !text.trim()}>Enviar</button>
        <button type="button" className="wa-btn" onClick={reset}>Empezar de nuevo</button>
      </form>
    </div>
  );
}

/* ─────────────────────────────── Módulo ─────────────────────────────── */
async function openBotPanel() {
  const session = await currentSession(supabase);
  if (!session?.access_token) throw new Error('Tu sesión venció. Inicia sesión nuevamente.');
  const response = await fetch(apiUrl('/api/bot-panel'), { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` }, cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) throw new Error(payload?.error || 'No se pudo abrir el panel del bot.');
  return payload.url;
}

export default function BotModule({ isAdmin = false, onOpenChats }) {
  const [tab, setTab] = useState('resumen');
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    if (!notice || notice.type === 'error') return undefined;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const advanced = async () => {
    // open the window first (pop-up blockers), then point it at the signed one-time pass
    const win = window.open('about:blank', '_blank');
    try {
      const url = await openBotPanel();
      if (win) { win.opener = null; win.location.href = url; } else window.location.href = url;
    } catch (err) {
      if (win) win.close();
      setNotice({ type: 'error', text: err.message });
    }
  };

  return (
    <section className="bot-native" aria-label="Bot de WhatsApp">
      <header className="bot-module-head">
        <div>
          <h2>Bot WhatsApp</h2>
          <p>Encendido, horario, respuestas, ajustes y números del bot, desde tu panel.</p>
        </div>
        {isAdmin && <button type="button" className="wa-btn" onClick={advanced}>Sistema del bot</button>}
      </header>
      <nav className="bot-tabs" aria-label="Secciones del bot">
        {TABS.map(t => <button key={t.id} type="button" className={tab === t.id ? 'active' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </nav>
      <Notice notice={notice} onClose={() => setNotice(null)} />
      {tab === 'resumen' && <Summary isAdmin={isAdmin} onOpenChats={onOpenChats} setNotice={setNotice} />}
      {tab === 'respuestas' && <QuickReplies setNotice={setNotice} />}
      {tab === 'ajustes' && <Settings isAdmin={isAdmin} setNotice={setNotice} />}
      {tab === 'numeros' && <Numbers />}
      {tab === 'probar' && <TryBot setNotice={setNotice} />}
    </section>
  );
}
