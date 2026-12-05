/* global __APP_BUILD__, __ANDROID_VERSION_CODE__, __ANDROID_VERSION_NAME__ */
import { Capacitor } from '@capacitor/core';
import { apiUrl } from './apiClient.js';

// Values stamped by vite.config.js at build time.
export const APP_BUILD = typeof __APP_BUILD__ === 'object' && __APP_BUILD__ ? __APP_BUILD__ : { id: 'dev', version: '0.0.0', commit: '', date: '' };
export const ANDROID_VERSION_CODE = typeof __ANDROID_VERSION_CODE__ === 'number' ? __ANDROID_VERSION_CODE__ : 0;
export const ANDROID_VERSION_NAME = typeof __ANDROID_VERSION_NAME__ === 'string' ? __ANDROID_VERSION_NAME__ : '';

export const isNativeApp = () => {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
};

// Web: a newer deploy exists when /version.json names a different build.
export async function newerWebBuild(fetcher = fetch, current = APP_BUILD) {
  if (!current?.id || current.id === 'dev') return null;
  const response = await fetcher(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!response.ok) return null;
  const latest = await response.json().catch(() => null);
  return latest?.id && latest.id !== current.id ? latest : null;
}

// Android: the published release is newer than the code this APK was built with.
export function androidUpdate(release, installedCode = ANDROID_VERSION_CODE) {
  if (!release?.versionCode || !release.url || !installedCode) return null;
  return release.versionCode > installedCode ? release : null;
}

export async function fetchAppRelease(fetcher = fetch) {
  const response = await fetcher(apiUrl('/api/app-release'), { cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) throw new Error(payload?.error || 'No se pudo consultar la versión de la app.');
  return payload;
}
