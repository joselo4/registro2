import { useEffect, useState } from 'react';
import { androidUpdate, fetchAppRelease, isNativeApp, newerWebBuild } from '../../utils/appVersion';

// Web: after a deploy, offer to reload. Android app: offer the newer APK published from Settings.
export default function UpdateBanner() {
  const [web, setWeb] = useState(null);
  const [apk, setApk] = useState(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const native = isNativeApp();
    let timer;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        if (native) setApk(androidUpdate((await fetchAppRelease()).current));
        else setWeb(await newerWebBuild());
      } catch { /* offline: try again later */ }
    };
    check();
    timer = setInterval(check, native ? 30 * 60 * 1000 : 5 * 60 * 1000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, []);

  if (apk) {
    return (
      <div className={`update-banner${apk.required ? ' required' : ''}`} role="alert">
        <span><b>Nueva versión de la app: {apk.versionName}</b>{apk.notes ? ` · ${apk.notes}` : ''}</span>
        <a className="update-action" href={apk.url} target="_blank" rel="noopener noreferrer">Descargar e instalar</a>
      </div>
    );
  }
  if (web && !hidden) {
    return (
      <div className="update-banner" role="status">
        <span><b>Hay una versión nueva del panel.</b> Actualiza para usar las últimas mejoras.</span>
        <button type="button" className="update-action" onClick={() => window.location.reload()}>Actualizar</button>
        <button type="button" className="update-close" aria-label="Más tarde" onClick={() => setHidden(true)}>×</button>
      </div>
    );
  }
  return null;
}
