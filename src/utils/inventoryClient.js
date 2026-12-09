import { apiUrl, currentSession } from './apiClient.js';
import { supabase } from './supabaseClient.js';

export async function requestInventory(params = {}, body) {
  if (!supabase) throw new Error('Configura Supabase para consultar o guardar el inventario.');
  const session = await currentSession(supabase);
  if (!session?.access_token) throw new Error('Inicia sesión nuevamente.');
  const path = body ? '/api/inventory' : `/api/inventory?${new URLSearchParams(params)}`;
  const response = await fetch(apiUrl(path), {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${session.access_token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) throw new Error(payload?.error || 'El servicio de inventario no respondió.');
  return payload;
}
