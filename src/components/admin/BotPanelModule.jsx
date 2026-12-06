import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../utils/supabaseClient';
import { apiUrl, currentSession } from '../../utils/apiClient';
import './whatsapp.css';

// «Bot WhatsApp»: the bot's full panel inside the admin, entered with a signed one-time pass.
async function requestPass() {
  const session = await currentSession(supabase);
  if (!session?.access_token) throw new Error('Tu sesión venció. Inicia sesión nuevamente.');
  const response = await fetch(apiUrl('/api/bot-panel'), { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` }, cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    const error = new Error(payload?.error || 'No se pudo abrir el bot.');
    error.status = response.status;
    throw error;
  }
  return payload;
}

export default function BotPanelModule() {
  const [target, setTarget] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const frame = useRef(null);

  const open = useCallback(async () => {
    setLoading(true);
    setError(null);
    try { setTarget(await requestPass()); } catch (err) { setError(err); setTarget(null); } finally { setLoading(false); }
  }, []);

  useEffect(() => { open(); }, [open]);

  // When the bot session ends (12 h, or "cerrar todas las sesiones"), the panel asks for a new pass.
  useEffect(() => {
    const onMessage = (event) => {
      if (!target?.origin || event.origin !== target.origin) return;
      if (event.data?.tipo === 'bot-panel-sesion-vencida') open();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [target, open]);

  return (
    <section className="bot-module" aria-label="Bot de WhatsApp">
      <header className="bot-module-head">
        <div>
          <h2>Bot WhatsApp</h2>
          <p>Panel completo del bot: chats, pedidos, carta, estadísticas y ajustes{target?.role === 'cajero' ? ' (sin Sistema ni ajustes de conexión)' : ''}.</p>
        </div>
        <div className="bot-module-actions">
          <button type="button" className="wa-btn" onClick={open} disabled={loading}>{loading ? 'Abriendo…' : 'Recargar'}</button>
          {target && !error && <a className="wa-btn" href={target.url.split('#')[0]} target="_blank" rel="noopener noreferrer">Abrir aparte</a>}
        </div>
      </header>
      {error && (
        <div className="bot-module-error" role="alert">
          <b>{error.status === 503 ? 'Falta conectar el bot' : 'No se pudo abrir el bot'}</b>
          <p>{error.message}</p>
          {error.status === 503 && (
            <ol>
              <li>Panel del bot → Ajustes → «Integración con tu web» → <b>Generar clave</b>.</li>
              <li>Cloudflare → este proyecto → Configuración → Variables: <code>BOT_SECRET</code> (la clave) y <code>BOT_PANEL_URL</code> = <code>https://panel.pideanda.com</code>.</li>
              <li>Vuelve a implementar la web y recarga esta página.</li>
            </ol>
          )}
        </div>
      )}
      {target && !error && (
        <iframe
          ref={frame}
          key={target.url}
          className="bot-module-frame"
          src={target.url}
          title="Panel del bot de WhatsApp"
          allow="clipboard-write; notifications"
          referrerPolicy="no-referrer"
        />
      )}
    </section>
  );
}
