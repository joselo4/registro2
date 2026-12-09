import { apiUrl, currentSession } from './apiClient.js';
import { supabase, supabaseProjectRef } from './supabaseClient.js';

export async function requestAdminResource(resource, params = {}, body) {
  if (!supabase) throw new Error('Configura Supabase para consultar o guardar la operación.');
  const session = await currentSession(supabase);
  if (!session?.access_token) throw new Error('Inicia sesión nuevamente.');
  const path = body ? resource : `${resource}?${new URLSearchParams(params)}`;
  const response = await fetch(apiUrl(path), {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${session.access_token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => null);
  if (payload?.step === 'migration') {
    const project = supabaseProjectRef ? `Supabase (${supabaseProjectRef})` : 'Supabase conectado a la tienda';
    throw new Error(`${payload.error} Revisa las migraciones en el proyecto ${project}.`);
  }
  if (!response.ok || !payload?.ok) throw new Error(payload?.error || 'El servicio no respondió.');
  return payload;
}

export const requestInventory = (params, body) => requestAdminResource('/api/inventory', params, body);
export const requestSupply = (params, body) => requestAdminResource('/api/supply', params, body);
export const requestAgenda = (params, body) => requestAdminResource('/api/agenda', params, body);
export const requestCredit = (params, body) => requestAdminResource('/api/credit', params, body);
export const requestPos = (params, body) => requestAdminResource('/api/pos', params, body);
export const requestGrowth = (params, body) => requestAdminResource('/api/growth', params, body);
export const requestRoutes = (params, body) => requestAdminResource('/api/routes', params, body);
export const requestLayout = (params, body) => requestAdminResource('/api/layout', params, body);
