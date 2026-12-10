BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE OR REPLACE FUNCTION public.friozo_public_cart_locations(location jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'updatedAt', CASE WHEN location->>'updatedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.+Z-]{1,35}$' THEN location->>'updatedAt' END,
    'carts', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'label', CASE WHEN strpos(cart->>'label','@') = 0 THEN coalesce(nullif(left(btrim(cart->>'label'),80),''), 'Carrito') ELSE 'Carrito' END,
        'active', true,
        'lat', (cart->>'lat')::numeric,
        'lng', (cart->>'lng')::numeric,
        'updatedAt', CASE WHEN coalesce(cart->>'updatedAt',cart->>'lastUpdated') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.+Z-]{1,35}$'
          THEN coalesce(cart->>'updatedAt',cart->>'lastUpdated') END
      ) ORDER BY position)
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(location->'carts') = 'array' THEN location->'carts' ELSE '[]'::jsonb END)
        WITH ORDINALITY AS entries(cart,position)
      WHERE cart->'active' = 'true'::jsonb
        AND CASE WHEN cart->>'lat' ~ '^-?[0-9]{1,3}(\.[0-9]{1,32})?$' THEN (cart->>'lat')::numeric BETWEEN -90 AND 90 ELSE false END
        AND CASE WHEN cart->>'lng' ~ '^-?[0-9]{1,3}(\.[0-9]{1,32})?$' THEN (cart->>'lng')::numeric BETWEEN -180 AND 180 ELSE false END
    ), '[]'::jsonb)
  );
$$;

CREATE OR REPLACE VIEW public.friozo_public_catalog WITH (security_barrier = true) AS
  SELECT key, CASE
    WHEN key IN ('flavors', 'toppings', 'bases', 'packs', 'popsicles', 'liter_config') THEN public.friozo_public_product(value)
    WHEN key = 'cart_locations' THEN public.friozo_public_cart_locations(value)
    ELSE value END AS value
  FROM public.helados_sync WHERE public.friozo_is_public_key(key);

DROP POLICY IF EXISTS "Mapa privado para personal activo" ON public.helados_sync;
CREATE POLICY "Mapa privado para personal activo"
ON public.helados_sync AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (
  key <> 'cart_locations'
  OR public.current_app_role() IN ('administrador', 'operador', 'vendedor', 'cocina', 'repartidor', 'cajero', 'mozo')
);

NOTIFY pgrst, 'reload schema';
COMMIT;
