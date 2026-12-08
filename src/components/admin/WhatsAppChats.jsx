import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { botChats, botMediaUrl, hasPhone, newSendId, phoneLabel, waitingForReply } from '../../utils/botChats';
import Icon from '../Icon';
import './whatsapp.css';

const FILTERS = [['todos', 'Todos'], ['espera', 'Te esperan'], ['bot', 'Bot'], ['tu', 'Atendidos por ti']];
const AUTHOR = { bot: 'Bot', dueno: 'Equipo', sistema: '' };
const ORDER_STATE = { nuevo: 'por validar', confirmado: 'en preparación', pagado: 'pagado', en_camino: 'en camino', entregado: 'entregado', cancelado: 'cancelado' };

function timeLabel(ts) {
  if (!ts) return '';
  const date = new Date(ts * 1000);
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('es-PE', { day: 'numeric', month: 'short' });
}

function useVisiblePolling(callback, ms, deps) {
  useEffect(() => {
    let timer;
    const tick = () => { if (document.visibilityState === 'visible') callback(); timer = setTimeout(tick, ms); };
    timer = setTimeout(tick, ms);
    const onVisible = () => { if (document.visibilityState === 'visible') callback(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

function Media({ message }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    botMediaUrl(message.media_id).then(u => { objectUrl = u; if (alive) setUrl(u); else URL.revokeObjectURL(u); }).catch(() => alive && setFailed(true));
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [message.media_id]);
  if (failed) return <span className="wa-file">📎 Archivo no disponible</span>;
  if (!url) return <span className="wa-file">Cargando archivo…</span>;
  if (message.tipo === 'image') return <a href={url} target="_blank" rel="noopener noreferrer"><img className="wa-img" src={url} alt="Imagen del cliente" /></a>;
  if (message.tipo === 'audio') return <audio controls preload="none" src={url} />;
  return <a className="wa-file" href={url} download="archivo-cliente" rel="noopener noreferrer">📎 Descargar archivo</a>;
}

function Bubble({ message }) {
  const failed = String(message.estado || '').startsWith('failed');
  const mark = failed ? ' · no enviado' : message.estado === 'read' ? ' · leído' : message.estado === 'delivered' ? ' · entregado' : '';
  // Why WhatsApp refused it, as the bot recorded it («failed: 131058: …»), so nobody has to guess.
  const reason = failed ? String(message.estado).replace(/^failed:?\s*/, '').trim() : '';
  return (
    <div className={`wa-bubble wa-${message.autor}${failed ? ' wa-failed' : ''}`}>
      {message.media_id && message.autor === 'cliente' && <Media message={message} />}
      {message.texto && (() => {
        // The bot stores its WhatsApp menu as «…\n[menú: Ver la carta]»: show it as the button the customer saw
        const menu = /\n?\[menú: ([^\]]{1,40})\]\s*$/.exec(message.texto);
        const body = menu ? message.texto.slice(0, menu.index) : message.texto;
        return (
          <>
            {body && <p>{body}</p>}
            {menu && <span className="wa-menu-chip">Botón enviado: {menu[1]}</span>}
          </>
        );
      })()}
      {message.autor !== 'sistema' && (
        <span className="wa-meta">{AUTHOR[message.autor] ? `${AUTHOR[message.autor]} · ` : ''}{timeLabel(message.ts)}{mark}</span>
      )}
      {reason && <span className="wa-fail-reason">Motivo: {reason}</span>}
    </div>
  );
}

// Writing first (a new number, or a chat whose 24 h window closed) needs a template approved by Meta.
const fillTemplate = (text, values) => String(text || '').replace(/\{\{(\d+)\}\}/g, (m, n) => values[Number(n) - 1]?.trim() || m);

function TemplateComposer({ fixedNumber = '', onSent, onCancel }) {
  const [templates, setTemplates] = useState(null);
  const [error, setError] = useState('');
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [values, setValues] = useState([]);
  const [handler, setHandler] = useState('humano');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (refresh = false) => {
    try {
      const data = await botChats('waTemplates', { params: refresh ? { refresh: '1' } : {} });
      const usable = (Array.isArray(data) ? data : []).filter(t => t.enviable);
      setTemplates(usable);
      setError('');
      setName(current => current || usable[0]?.nombre || '');
    } catch (err) { setError(err.message); setTemplates([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const template = (templates || []).find(t => t.nombre === name);
  useEffect(() => { setValues(Array.from({ length: template?.variables || 0 }, () => '')); }, [template?.nombre, template?.variables]);

  const submit = async (event) => {
    event.preventDefault();
    if (!template || busy) return;
    if (!fixedNumber && String(number).replace(/\D/g, '').length < 9) { setError('Escribe el número: 9 dígitos del celular o con código de país.'); return; }
    if (values.some(v => !v.trim())) { setError('Completa todos los datos del mensaje.'); return; }
    setBusy(true);
    try {
      const body = { plantilla: template.nombre, parametros: values };
      const data = fixedNumber
        ? await botChats('sendTemplate', { params: { wa: fixedNumber }, body, timeoutMs: 45000 })
        : await botChats('newChat', { body: { ...body, numero: number, atiende: handler }, timeoutMs: 45000 });
      setError('');
      onSent?.(fixedNumber || data?.wa_id);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <form className="wa-template" onSubmit={submit}>
      <p className="wa-template-note">
        {fixedNumber
          ? 'Pasaron más de 24 h desde su último mensaje: WhatsApp solo deja escribirle con una plantilla aprobada por Meta.'
          : 'Para escribir primero a un número, WhatsApp exige una plantilla aprobada por Meta.'}
        {' '}Cada plantilla enviada tiene costo en Meta. Cuando el cliente responda, el chat sigue normal.
      </p>
      {!fixedNumber && (
        <label>Número
          <input type="tel" inputMode="tel" autoComplete="off" value={number} onChange={e => setNumber(e.target.value)} placeholder="987 654 321" />
        </label>
      )}
      {templates === null && <p className="wa-template-note">Cargando plantillas…</p>}
      {templates?.length === 0 && !error && (
        <p className="wa-template-note">
          No tienes plantillas aprobadas. Créalas en Meta → WhatsApp Manager → Plantillas de mensajes (tipo Marketing o Utilidad, solo texto).
          Suelen aprobarse en minutos. <button type="button" className="wa-link" onClick={() => load(true)}>Volver a buscar</button>
        </p>
      )}
      {templates?.length > 0 && (
        <>
          <label>Plantilla
            <select value={name} onChange={e => setName(e.target.value)}>
              {templates.map(t => <option key={t.nombre} value={t.nombre}>{t.nombre.replace(/_/g, ' ')}</option>)}
            </select>
          </label>
          {values.map((value, i) => (
            <label key={i}>Dato {i + 1}
              <input value={value} maxLength={200} onChange={e => setValues(v => v.map((x, j) => (j === i ? e.target.value : x)))} placeholder={i === 0 ? 'Ej. nombre del cliente' : ''} />
            </label>
          ))}
          {template && <p className="wa-template-preview">{template.encabezado ? <b>{template.encabezado}<br /></b> : null}{fillTemplate(template.texto, values)}</p>}
          {!fixedNumber && (
            <label>Cuando responda
              <select value={handler} onChange={e => setHandler(e.target.value)}>
                <option value="humano">Lo atiendo yo</option>
                <option value="bot">Lo atiende el bot</option>
              </select>
            </label>
          )}
        </>
      )}
      {error && <p className="wa-error" role="alert">{error}</p>}
      <div className="wa-compose-actions">
        {onCancel && <button type="button" className="wa-btn" onClick={onCancel}>Cancelar</button>}
        <button type="submit" className="wa-send" disabled={!template || busy}>{busy ? 'Enviando…' : 'Enviar plantilla'}</button>
      </div>
    </form>
  );
}

export default function WhatsAppChats({ initialChat = '', onAttention, onOpenOrder, isAdmin = false }) {
  const [chats, setChats] = useState([]);
  const [listError, setListError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('todos');
  const [openId, setOpenId] = useState(initialChat);
  const [chat, setChat] = useState(null);
  const [chatError, setChatError] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [composing, setComposing] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const endRef = useRef(null);
  const lastCount = useRef(0);

  const loadList = useCallback(async () => {
    try {
      const data = await botChats('list', { params: { q: search } });
      setChats(Array.isArray(data) ? data : []);
      setListError('');
      onAttention?.((Array.isArray(data) ? data : []).filter(waitingForReply).length);
    } catch (error) { setListError(error.message); }
  }, [search, onAttention]);

  const loadChat = useCallback(async (id = openId) => {
    if (!id) return;
    try {
      const data = await botChats('chat', { params: { wa: id, ultimos: 80 } });
      setChat(data);
      setChatError('');
    } catch (error) { setChatError(error.message); }
  }, [openId]);

  useEffect(() => { const t = setTimeout(loadList, search ? 300 : 0); return () => clearTimeout(t); }, [loadList, search]);
  useEffect(() => { setChat(null); setDraft(''); setTemplateOpen(false); setToolsOpen(false); if (openId) loadChat(openId); }, [openId, loadChat]);
  useEffect(() => { if (toolsOpen) setNoteDraft(chat?.nota || ''); }, [toolsOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  useVisiblePolling(loadList, 8000, [loadList]);
  useVisiblePolling(() => loadChat(), 5000, [loadChat]);
  useEffect(() => { if (initialChat) setOpenId(initialChat); }, [initialChat]);

  useEffect(() => {
    const count = chat?.mensajes?.length || 0;
    if (count !== lastCount.current) { lastCount.current = count; endRef.current?.scrollIntoView({ block: 'end' }); }
  }, [chat]);

  const visible = useMemo(() => chats.filter(c => (
    filter === 'todos' ? true : filter === 'espera' ? waitingForReply(c) : filter === 'bot' ? c.modo === 'bot' : c.modo === 'humano' && !waitingForReply(c)
  )), [chats, filter]);
  const waiting = chats.filter(waitingForReply).length;

  const act = async (label, op, body) => {
    setBusy(label);
    try {
      await botChats(op, { params: { wa: openId }, body });
      setNotice('');
      await Promise.all([loadChat(), loadList()]);
    } catch (error) { setNotice(error.message); } finally { setBusy(''); }
  };

  const deleteChat = async () => {
    if (!window.confirm('¿Eliminar este chat y sus mensajes? Los pedidos y las estadísticas se conservan. No se puede deshacer.')) return;
    setBusy('delete');
    try {
      await botChats('delete', { params: { wa: openId }, body: {} });
      setOpenId('');
      setNotice('');
      await loadList();
    } catch (error) { setNotice(error.message); } finally { setBusy(''); }
  };

  const send = async (event) => {
    event?.preventDefault();
    const texto = draft.trim();
    if (!texto || busy) return;
    setBusy('send');
    try {
      await botChats('send', { params: { wa: openId }, body: { texto, id_envio: newSendId() } });
      setDraft('');
      setNotice('');
      await loadChat();
    } catch (error) { setNotice(error.message); } finally { setBusy(''); }
  };

  const suggest = async () => {
    setBusy('suggest');
    try {
      const data = await botChats('suggest', { params: { wa: openId }, body: {}, timeoutMs: 75000 });
      // Never wipe what the operator already typed: the suggestion goes after it.
      if (data?.texto) setDraft(current => (current.trim() ? `${current.trimEnd()}\n\n${data.texto}` : data.texto));
    } catch (error) { setNotice(error.message); } finally { setBusy(''); }
  };

  const sendTracking = async (webId) => {
    if (!webId || !openId || busy) return;
    setBusy(`track-${webId}`);
    try {
      const url = `https://www.pideanda.com/?track=${encodeURIComponent(webId)}`;
      const texto = `¡Hola! 🍦 Aquí puedes ver el estado de tu pedido *${webId}* en tiempo real:\n${url}`;
      await botChats('send', { params: { wa: openId }, body: { texto, id_envio: newSendId() } });
      setNotice('');
      await loadChat();
    } catch (error) { setNotice(error.message); } finally { setBusy(''); }
  };

  const windowClosed = chat && !chat.ventana_abierta;

  return (
    <section className={`wa-panel${openId || composing ? ' wa-has-chat' : ''}`} aria-label="Chats de WhatsApp">
      <aside className="wa-list">
        <header className="wa-list-head">
          <div className="wa-list-title">
            <h2><Icon name="chat" /> WhatsApp {waiting > 0 && <span className="wa-count" aria-label={`${waiting} esperan respuesta`}>{waiting}</span>}</h2>
            <button type="button" className="wa-btn wa-new" onClick={() => { setComposing(true); setOpenId(''); }}>Nuevo chat</button>
          </div>
          <label className="wa-search">
            <Icon name="search" size={16} />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar nombre, número o texto" aria-label="Buscar chats" />
          </label>
          <div className="wa-filters" role="tablist" aria-label="Filtrar chats">
            {FILTERS.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={filter === id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>
                {label}{id === 'espera' && waiting ? ` (${waiting})` : ''}
              </button>
            ))}
          </div>
        </header>
        {listError && <p className="wa-error" role="alert">{listError}</p>}
        <ul className="wa-items">
          {visible.map(c => (
            <li key={c.wa_id}>
              <button type="button" className={`wa-item${c.wa_id === openId ? ' active' : ''}`} onClick={() => { setComposing(false); setOpenId(c.wa_id); }}>
                <span className="wa-avatar" aria-hidden="true">{(c.nombre || '?').trim().charAt(0).toUpperCase() || '?'}</span>
                <span className="wa-item-body">
                  <span className="wa-item-top">
                    <b>{c.nombre || phoneLabel(c.wa_id)}</b>
                    <small>{timeLabel(c.ultimo_mensaje)}</small>
                  </span>
                  <span className="wa-item-text">{c.ultimo_texto || '—'}</span>
                  <span className="wa-tags">
                    {waitingForReply(c) && <span className="wa-tag wait">Te espera: {c.motivo}</span>}
                    {c.modo === 'bot' && <span className="wa-tag">Bot</span>}
                    {c.no_leidos > 0 && <span className="wa-tag unread">{c.no_leidos} nuevo{c.no_leidos > 1 ? 's' : ''}</span>}
                    {c.items_en_curso > 0 && <span className="wa-tag">Armando pedido</span>}
                  </span>
                </span>
              </button>
            </li>
          ))}
          {!visible.length && !listError && <li className="wa-empty">{chats.length ? 'Nada en este filtro.' : 'Cargando chats…'}</li>}
        </ul>
      </aside>

      <div className="wa-chat">
        {!openId && composing && (
          <div className="wa-new-chat">
            <header className="wa-chat-head">
              <button type="button" className="wa-back" onClick={() => setComposing(false)} aria-label="Volver a la lista">←</button>
              <div className="wa-who"><b>Nuevo chat</b><small>Escribir a un número que no te ha escrito</small></div>
            </header>
            <TemplateComposer onCancel={() => setComposing(false)} onSent={(wa) => { setComposing(false); loadList(); if (wa) setOpenId(wa); }} />
          </div>
        )}
        {!openId && !composing && <div className="wa-placeholder"><Icon name="chat" size={36} /><p>Elige un chat para leerlo y responder, o toca «Nuevo chat» para escribir a un número.</p></div>}
        {openId && (
          <>
            <header className="wa-chat-head">
              <button type="button" className="wa-back" onClick={() => setOpenId('')} aria-label="Volver a la lista">←</button>
              <div className="wa-who">
                <b>{chat?.nombre || phoneLabel(openId)}</b>
                {(chat?.nombre || chat?.total_gastado) ? <small>{chat?.nombre ? phoneLabel(openId) : ''}{chat?.nombre && chat?.total_gastado ? ' · ' : ''}{chat?.total_gastado ? `compró S/ ${Number(chat.total_gastado).toFixed(2)}` : ''}</small> : null}
              </div>
              <div className="wa-actions">
                {chat?.modo === 'bot'
                  ? <button type="button" className="wa-btn" disabled={!!busy} onClick={() => act('mode', 'mode', { modo: 'humano' })}>Atender yo</button>
                  : <button type="button" className="wa-btn" disabled={!!busy} onClick={() => act('mode', 'mode', { modo: 'bot' })}>Devolver al bot</button>}
                {waitingForReply(chat) && <button type="button" className="wa-btn" disabled={!!busy} onClick={() => act('attended', 'attended', {})}>Atendido</button>}
                {hasPhone(openId) && <a className="wa-btn" href={`tel:+${openId}`}>Llamar</a>}
                <button type="button" className="wa-btn" aria-expanded={toolsOpen} aria-controls="wa-tools" onClick={() => setToolsOpen(v => !v)}>Más ▾</button>
              </div>
            </header>
            {toolsOpen && chat && (
              <div id="wa-tools" className="wa-tools">
                <div className="wa-tools-row">
                  <button type="button" className="wa-btn" disabled={!!busy} onClick={async () => { await act('unread', 'unread', {}); setToolsOpen(false); setOpenId(''); }}>Marcar no leído</button>
                  {chat.pedido_en_curso && <button type="button" className="wa-btn" disabled={!!busy} onClick={() => act('clearOrder', 'clearOrder', {})}>Vaciar pedido en curso</button>}
                  {chat.silencio_hasta > 0 && <button type="button" className="wa-btn" disabled={!!busy} onClick={() => act('unpause', 'unpause', {})}>Quitar pausa</button>}
                  <button type="button" className="wa-btn" disabled={!!busy} onClick={() => {
                    if (chat.bloqueado || window.confirm('¿Bloquear este número? El bot no le responderá ni te avisará; sus mensajes se guardan.')) act('block', 'block', { valor: !chat.bloqueado });
                  }}>{chat.bloqueado ? 'Desbloquear' : 'Bloquear'}</button>
                  {isAdmin && <button type="button" className="wa-btn wa-danger" disabled={!!busy} onClick={deleteChat}>Eliminar chat</button>}
                </div>
                <label className="wa-note">Nota interna (solo la ve el equipo)
                  <textarea rows={2} maxLength={500} value={noteDraft} onChange={e => setNoteDraft(e.target.value)} placeholder="Ej. prefiere pagar con Yape, vive en el 3er piso" />
                </label>
                <div className="wa-compose-actions">
                  <button type="button" className="wa-btn" disabled={!!busy || noteDraft === (chat.nota || '')} onClick={() => act('note', 'note', { nota: noteDraft })}>Guardar nota</button>
                </div>
              </div>
            )}
            {chat?.nota && !toolsOpen && <p className="wa-status">📝 {chat.nota}</p>}
            {chat?.bloqueado && <p className="wa-status wait">Número bloqueado: el bot no le responde.</p>}
            {chat?.modo === 'humano' && (
              <p className={`wa-status${waitingForReply(chat) ? ' wait' : ''}`}>
                {waitingForReply(chat) ? `Te espera: ${chat.motivo}. El bot no responde en este chat.` : 'Lo atiende el equipo: el bot no responde en este chat.'}
              </p>
            )}
            {chatError && <p className="wa-error" role="alert">{chatError}</p>}
            <div className="wa-messages" aria-live="polite">
              {(chat?.mensajes || []).map(m => <Bubble key={m.id} message={m} />)}
              <div ref={endRef} />
            </div>
            {chat?.pedidos?.length > 0 && (
              <div className="wa-orders">
                {chat.pedidos.slice(0, 3).map(p => (
                  <span key={p.id} style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                    <button type="button" className="wa-order" onClick={() => p.web_id && onOpenOrder?.(p.web_id)} disabled={!p.web_id}>
                      #{p.id}{p.web_id ? ` · ${p.web_id}` : ''} · S/ {Number(p.total).toFixed(2)} · {ORDER_STATE[p.estado] || p.estado}
                    </button>
                    {p.web_id && !windowClosed && (
                      <button
                        type="button"
                        className="wa-order"
                        disabled={!!busy}
                        title="Enviar enlace de seguimiento en vivo al cliente"
                        onClick={() => sendTracking(p.web_id)}
                      >
                        {busy === `track-${p.web_id}` ? 'Enviando…' : '📍 Seguimiento'}
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
            {notice && <p className="wa-error" role="alert">{notice}</p>}
            {windowClosed
              ? (templateOpen
                ? <TemplateComposer fixedNumber={openId} onCancel={() => setTemplateOpen(false)} onSent={() => { setTemplateOpen(false); loadChat(); loadList(); }} />
                : (
                  <div className="wa-closed">
                    <span>Pasaron más de 24 h desde su último mensaje: solo puedes escribirle con una plantilla aprobada por Meta, o llamarlo.</span>
                    <button type="button" className="wa-btn" onClick={() => setTemplateOpen(true)}>Escribir con plantilla</button>
                  </div>
                ))
              : (
                <form className="wa-compose" onSubmit={send}>
                  <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={2} placeholder="Escribe tu respuesta…" aria-label="Mensaje para el cliente"
                    onKeyDown={e => {
                      // On phones Enter is a new line (the Send button sends); on a keyboard Enter sends, Shift+Enter adds a line.
                      const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
                      if (e.key === 'Enter' && !e.shiftKey && !touch && !e.nativeEvent.isComposing) send(e);
                    }} />
                  <div className="wa-compose-actions">
                    <button type="button" className="wa-btn" disabled={!!busy} onClick={suggest}>{busy === 'suggest' ? 'Pensando…' : 'Sugerir'}</button>
                    <button type="submit" className="wa-send" disabled={!draft.trim() || !!busy}>{busy === 'send' ? 'Enviando…' : 'Enviar'}</button>
                  </div>
                </form>
              )}
          </>
        )}
      </div>
    </section>
  );
}
