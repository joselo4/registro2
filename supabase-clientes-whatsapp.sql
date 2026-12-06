-- Ejecutar una vez en Supabase → SQL Editor (opcional, recomendado).
-- El bot de WhatsApp pregunta a la web qué sabe de cada cliente por su teléfono.
-- Los pedidos nuevos guardan «contactKey» (los últimos 9 dígitos); este paso
-- se lo pone también a los pedidos antiguos para que la búsqueda use el índice
-- y siga instantánea con miles de pedidos. No borra nada.

UPDATE public.helados_sync
SET value = jsonb_set(value::jsonb, '{contactKey}', to_jsonb(right(regexp_replace(value->'customer'->>'phone', '\D', '', 'g'), 9)))
WHERE key LIKE 'order_PED-%'
  AND (value->>'contactKey') IS NULL
  AND length(regexp_replace(coalesce(value->'customer'->>'phone', ''), '\D', '', 'g')) >= 9;

-- Índice por teléfono (ya existe si corriste supabase-cupones-e-indices.sql; no se duplica).
CREATE INDEX IF NOT EXISTS helados_sync_order_contact_idx
  ON public.helados_sync ((value->>'contactKey'), (value->>'createdAt'))
  WHERE key LIKE 'order_PED-%';

-- Resultado: cuántos pedidos ya tienen teléfono indexado.
SELECT count(*) FILTER (WHERE value->>'contactKey' IS NOT NULL) AS con_telefono, count(*) AS pedidos
FROM public.helados_sync WHERE key LIKE 'order_PED-%';
