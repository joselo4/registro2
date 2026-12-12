import { useEffect, useRef, useState } from 'react';
import { sendSupportMessage } from '../utils/supportMessaging';
import Icon from './Icon';
import { sanitizeText, sanitizePhone } from '../utils/security';

export default function LiveChatTelegramBridge() {
  const trigger = useRef(null);
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendError, setSendError] = useState('');
  const sendingRef = useRef(false);

  const close = () => {
    setIsOpen(false);
    trigger.current?.focus();
  };

  useEffect(() => {
    if (!isOpen) return;
    const dismissOutside = event => {
      if (!trigger.current?.contains(event.target) && !document.getElementById('support-chat')?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const onKey = event => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (sendingRef.current) return;

    // Sanitización defensiva de inputs (evitar inyección HTML/XSS)
    const cleanName = sanitizeText(name, 100);
    const cleanPhone = sanitizePhone(phone);
    const cleanMessage = sanitizeText(message, 1000);

    if (cleanPhone.replace(/\D/g, '').length < 7) {
      setSendError("El número de teléfono es obligatorio y debe tener al menos 7 dígitos.");
      return;
    }

    if (!cleanMessage) {
      setSendError("El mensaje no puede estar vacío.");
      return;
    }

    sendingRef.current = true;
    setSending(true);
    setSendError('');

    try {
      await sendSupportMessage({ name: cleanName, phone: cleanPhone, message: cleanMessage });
      setSent(true);
      setMessage('');
    } catch (err) {
      setSendError(err?.message || 'No pudimos conectar. Conservamos tu consulta para que puedas reintentar.');
    } finally {
      setSending(false);
      sendingRef.current = false;
    }
  };

  return (
    <>
      <style>{`
        .live-chat-bubble {
          width: 44px;
          height: 44px;
          flex: none;
          border: 0;
          border-radius: 50%;
          display: grid;
          place-items: center;
          cursor: pointer;
        }
        .live-chat-window {
          position: absolute;
          top: calc(100% + 8px);
          right: 14px;
          width: min(340px, 100vw - 28px);
          max-height: calc(100dvh - 170px - env(safe-area-inset-bottom, 0px));
          background: var(--glass-bg, rgba(255, 255, 255, 0.9));
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          border: 1px solid var(--border-color);
          border-radius: 16px;
          box-shadow: 0 10px 25px rgba(0, 0, 0, 0.15);
          z-index: 9998;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          animation: slideUpIn 0.3s cubic-bezier(0.165, 0.84, 0.44, 1);
        }
        @keyframes slideUpIn {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .live-chat-header {
          padding: 2px 6px 2px 16px;
          background: var(--fz-berry);
          color: white;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .live-chat-header h4 {
          margin: 0;
          font-size: 0.95rem;
          font-weight: 700;
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .live-chat-close {
          width: 44px;
          height: 44px;
          background: none;
          border: none;
          color: white;
          font-size: 1.2rem;
          cursor: pointer;
          opacity: 0.8;
          transition: opacity 0.2s ease;
          padding: 0;
          line-height: 1;
        }
        .live-chat-close:hover {
          opacity: 1;
        }
        .live-chat-body {
          padding: 15px;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .live-chat-welcome {
          font-size: 0.78rem;
          color: var(--text-light);
          margin: 0 0 5px 0;
          line-height: 1.4;
        }
        .live-chat-form {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .live-chat-form label {
          font-size: 0.72rem;
          font-weight: bold;
          margin-bottom: -4px;
          color: var(--text-dark);
          text-align: left;
          display: block;
        }
        .live-chat-success {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 25px 15px;
          text-align: center;
          gap: 10px;
        }
        .live-chat-success-icon {
          font-size: 3rem;
          animation: scalePop 0.4s cubic-bezier(0.16, 1, 0.3, 1);
        }
        @keyframes scalePop {
          0% { transform: scale(0.5); }
          100% { transform: scale(1); }
        }
        @media (prefers-reduced-motion: reduce) {
          .live-chat-bubble, .live-chat-window { transition: none; animation: none; }
        }
      `}</style>

      <button type="button"
        ref={trigger}
        className="live-chat-bubble"
        onClick={() => setIsOpen(!isOpen)}
        title="Consultar sobre mi pedido"
        aria-label={isOpen ? 'Cerrar chat' : 'Consultar sobre mi pedido'}
        aria-expanded={isOpen}
        aria-controls={isOpen ? "support-chat" : undefined}
      >
        <Icon name={isOpen ? 'close' : 'chat'} size={20} />
      </button>

      {/* Ventana de chat */}
      {isOpen && (
        <div className="live-chat-window" id="support-chat" role="region" aria-label="Consulta sobre tu pedido">
          <div className="live-chat-header">
            <h4>Atención por chat</h4>
            <button className="live-chat-close" aria-label="Cerrar chat" onClick={close}><Icon name="close" size={18} /></button>
          </div>
          
          {sent ? (
            <div className="live-chat-success" role="status">
              <span className="live-chat-success-icon">✅</span>
              <strong style={{ fontSize: '0.9rem', color: 'var(--text-dark)' }}>¡Mensaje Enviado!</strong>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-light)', margin: 0 }}>
                Tu consulta llegó a la tienda. Te responderemos al número que dejaste.
              </p>
              <button type="button" className="btn btn-secondary" onClick={() => setSent(false)}>Enviar otra consulta</button>
            </div>
          ) : (
            <div className="live-chat-body">
              <p className="live-chat-welcome">
                ¿Una duda antes de pedir? Escríbenos y te respondemos en minutos, sin salir de esta página.
              </p>
              
              <form className="live-chat-form" onSubmit={handleSendMessage}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="support-name">Tu nombre (opcional)</label>
                  <input
                    type="text"
                    id="support-name"
                    autoComplete="name"
                    maxLength={80}
                    disabled={sending}
                    className="form-control"
                    placeholder="Ej: Carlos"
                    style={{ fontSize: '0.8rem', padding: '6px 10px' }}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="support-phone">Tu teléfono de contacto</label>
                  <input
                    type="tel"
                    id="support-phone"
                    autoComplete="tel"
                    maxLength={20}
                    disabled={sending}
                    className="form-control"
                    placeholder="Ej: +51 987 654 321"
                    style={{ fontSize: '0.8rem', padding: '6px 10px' }}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>
                
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="support-message">Tu consulta</label>
                  <textarea
                    id="support-message"
                    maxLength={1000}
                    disabled={sending}
                    className="form-control"
                    rows="3"
                    placeholder="Escribe tu consulta aquí..."
                    style={{ fontSize: '0.8rem', padding: '6px 10px', resize: 'none' }}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    required
                  />
                </div>

                <button 
                  type="submit" 
                  className="btn btn-primary"
                  style={{ width: '100%', padding: '8px', fontSize: '0.8rem', marginTop: '5px', cursor: 'pointer' }}
                  disabled={sending}
                >
                  {sending ? 'Enviando…' : sendError ? 'Reintentar' : 'Enviar'}
                </button>
                {sending && <p role="status" className="live-chat-welcome">Esperando confirmación de entrega…</p>}
                {sendError && <div className="live-chat-feedback" role="alert">{sendError}</div>}
              </form>
            </div>
          )}
        </div>
      )}
    </>
  );
}
