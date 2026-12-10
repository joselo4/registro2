import { useEffect, useState } from 'react';
import { supabase } from '../../utils/supabaseClient';
import { apiUrl, currentSession } from '../../utils/apiClient';
import { APP_BUILD, ANDROID_VERSION_CODE, ANDROID_VERSION_NAME, fetchAppRelease } from '../../utils/appVersion';

const fmtDate = iso => (iso ? new Date(iso).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' }) : '');
const mb = bytes => `${(Number(bytes || 0) / 1048576).toFixed(1)} MB`;

async function postRelease(body, isForm) {
  const session = await currentSession(supabase);
  if (!session?.access_token) throw new Error('Tu sesión venció. Inicia sesión nuevamente.');
  const response = await fetch(apiUrl('/api/app-release'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}`, ...(isForm ? {} : { 'Content-Type': 'application/json' }) },
    body: isForm ? body : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) throw new Error(payload?.error || 'No se pudo guardar.');
  return payload;
}

// Admin → Settings: web version, and publishing the Android operators app (with history).
export default function AppReleaseManager() {
  const [state, setState] = useState({ current: null, history: [] });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const nextCode = Math.max(ANDROID_VERSION_CODE, ...state.history.map(h => h.versionCode)) + 1;

  useEffect(() => { fetchAppRelease().then(setState).catch(e => setMessage(e.message)); }, []);

  const publish = async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    form.set('required', form.get('required') ? 'true' : 'false');
    if (!form.get('file')?.size) { setMessage('Elige el archivo APK.'); return; }
    setBusy(true);
    setMessage('Subiendo el APK…');
    try {
      const next = await postRelease(form, true);
      setState(next);
      setMessage(`Versión ${next.current.versionName} publicada. Los teléfonos la verán al abrir la app.`);
      formElement.reset();
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  };

  const withdraw = async (release) => {
    if (!window.confirm(`¿Retirar la versión ${release.versionName}? Los teléfonos que aún no la instalaron ya no la verán. Quien ya la instaló necesitará una versión nueva corregida.`)) return;
    setBusy(true);
    try { setState(await postRelease({ action: 'withdraw', versionCode: release.versionCode })); setMessage('Versión retirada.'); }
    catch (error) { setMessage(error.message); } finally { setBusy(false); }
  };

  return (
    <section className="app-release">
      <h3>Actualizaciones</h3>
      <p className="app-release-line"><b>Web:</b> versión {APP_BUILD.version}{APP_BUILD.commit ? ` (${APP_BUILD.commit})` : ''} · publicada {fmtDate(APP_BUILD.date)}. Se actualiza sola al subir cambios a GitHub; cada operador ve el aviso «Actualizar». Para volver atrás: Cloudflare Pages → Implementaciones → la anterior → «Revertir».</p>
      <p className="app-release-line"><b>App Android publicada:</b> {state.current ? `${state.current.versionName} (código ${state.current.versionCode}) · ${fmtDate(state.current.publishedAt)}` : 'ninguna todavía'}{ANDROID_VERSION_NAME ? ` · este código fuente compila la ${ANDROID_VERSION_NAME} (código ${ANDROID_VERSION_CODE})` : ''}</p>
      <form className="app-release-form" onSubmit={publish}>
        <label>APK<input name="file" type="file" accept=".apk,application/vnd.android.package-archive" required /></label>
        <label>Versión<input name="versionName" placeholder="1.2" defaultValue={ANDROID_VERSION_NAME} required pattern="[0-9][0-9A-Za-z.\-]{0,19}" /></label>
        <label>Código<input name="versionCode" type="number" min={nextCode} defaultValue={nextCode} required /></label>
        <label className="wide">Qué cambió<textarea name="notes" rows={2} maxLength={600} placeholder="Ej.: chats de WhatsApp y avisos de actualización" /></label>
        <div className="app-release-actions">
          <label className="check"><input name="required" type="checkbox" /><span>Obligatoria (el aviso no se puede cerrar)</span></label>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Publicando…' : 'Publicar versión'}</button>
        </div>
      </form>
      {message && <p className="app-release-msg" role="status">{message}</p>}
      {state.history.length > 0 && (
        <ul className="app-release-history">
          {state.history.map(release => (
            <li key={release.versionCode}>
              <span><b>{release.versionName}</b> · código {release.versionCode} · {fmtDate(release.publishedAt)} · {mb(release.size)}{release.withdrawn ? ' · retirada' : ''}{state.current?.versionCode === release.versionCode ? ' · actual' : ''}</span>
              {!release.withdrawn && <button type="button" className="btn-secondary" disabled={busy} onClick={() => withdraw(release)}>Retirar</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
