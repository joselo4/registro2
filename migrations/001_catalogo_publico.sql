BEGIN;

-- Los campos internos permanecen en la fila administrativa. La vista es de solo lectura.
CREATE OR REPLACE FUNCTION public.friozo_public_product(value jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE jsonb_typeof(value)
    WHEN 'array' THEN coalesce((
      SELECT jsonb_agg(public.friozo_public_product(item) ORDER BY position)
      FROM jsonb_array_elements(value) WITH ORDINALITY AS entries(item, position)
    ), '[]'::jsonb)
    WHEN 'object' THEN coalesce((
      SELECT jsonb_object_agg(field, public.friozo_public_product(content))
      FROM jsonb_each(value) AS fields(field, content)
      WHERE field NOT IN ('cost', 'stock', 'lowStockThreshold', 'unitCost', 'supplier', 'supplierId')
    ), '{}'::jsonb)
    ELSE value END;
$$;

CREATE OR REPLACE FUNCTION public.friozo_is_public_key(name text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT name IN (
    'store_name', 'store_logo', 'store_title', 'store_favicon', 'store_phone',
    'store_instagram', 'store_facebook', 'whatsapp_contact_message', 'shop_open',
    'catalog_order', 'flavors', 'toppings', 'bases', 'packs', 'popsicles',
    'testimonials', 'delivery_fee', 'free_delivery_threshold',
    'delivery_campaign_text', 'sound_enabled', 'whatsapp_greeting',
    'whatsapp_footer', 'qr_custom_url', 'recommendations', 'cart_recommended_pack',
    'liter_config', 'ticket_custom_message', 'cart_locations',
    'store_hero_image', 'meta_pixel_id', 'google_analytics_id',
    'trends_interval', 'trends_display_time'
  );
$$;

CREATE OR REPLACE VIEW public.friozo_public_catalog
WITH (security_barrier = true)
AS
  SELECT key, CASE WHEN key IN ('flavors', 'toppings', 'bases', 'packs', 'popsicles', 'liter_config')
    THEN public.friozo_public_product(value) ELSE value END AS value
  FROM public.helados_sync
  WHERE public.friozo_is_public_key(key);

REVOKE ALL ON public.friozo_public_catalog FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.friozo_public_catalog TO anon, authenticated;

-- Una política restrictiva se combina con AND incluso si queda una política histórica permisiva.
CREATE POLICY "Lectura directa restringida a catálogo o personal activo"
ON public.helados_sync AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (
  (public.friozo_is_public_key(key) AND key NOT IN ('flavors', 'toppings', 'bases', 'packs', 'popsicles', 'liter_config'))
  OR public.current_app_role() IN ('administrador', 'operador', 'vendedor', 'cocina', 'repartidor', 'cajero', 'mozo')
);

-- Las escrituras del sitio público pasan por las funciones del servidor.
CREATE OR REPLACE FUNCTION public.friozo_can_write_sync_key(name text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT public.current_app_role() = 'administrador'
    OR (public.current_app_role() IN ('vendedor', 'cajero', 'mozo', 'cocina') AND name ~ '^order_call_Mesa_[1-9][0-9]{0,2}$')
    OR (public.current_app_role() = 'vendedor' AND name = 'cart_locations');
$$;

CREATE POLICY "Inserción directa sujeta al rol activo"
ON public.helados_sync AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (public.friozo_can_write_sync_key(key));
CREATE POLICY "Actualización directa sujeta al rol activo"
ON public.helados_sync AS RESTRICTIVE FOR UPDATE TO authenticated
USING (public.friozo_can_write_sync_key(key))
WITH CHECK (public.friozo_can_write_sync_key(key));
CREATE POLICY "Eliminación directa sujeta al rol administrador"
ON public.helados_sync AS RESTRICTIVE FOR DELETE TO authenticated
USING (public.current_app_role() = 'administrador');
CREATE POLICY "Escrituras directas deshabilitadas para visitantes"
ON public.helados_sync AS RESTRICTIVE FOR ALL TO anon
USING (true) WITH CHECK (false);
CREATE POLICY "Eliminación directa deshabilitada para visitantes"
ON public.helados_sync AS RESTRICTIVE FOR DELETE TO anon
USING (false);

NOTIFY pgrst, 'reload schema';
COMMIT;
