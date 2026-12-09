BEGIN;

CREATE TABLE public.friozo_layout_versions (
 id uuid PRIMARY KEY,
 value jsonb NOT NULL,
 restored_from uuid REFERENCES public.friozo_layout_versions(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 created_by uuid NOT NULL
);
CREATE TABLE public.friozo_layout_drafts (
 actor uuid PRIMARY KEY,
 value jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.friozo_layout_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friozo_layout_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.friozo_layout_versions,public.friozo_layout_drafts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.friozo_layout_versions,public.friozo_layout_drafts TO service_role;

CREATE OR REPLACE FUNCTION public.friozo_is_public_key(name text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT name IN (
    'store_name', 'store_logo', 'store_title', 'store_favicon', 'store_phone',
    'store_instagram', 'store_facebook', 'whatsapp_contact_message', 'shop_open',
    'catalog_order', 'flavors', 'toppings', 'bases', 'packs', 'popsicles',
    'testimonials', 'delivery_fee', 'free_delivery_threshold',
    'delivery_campaign_text', 'sound_enabled', 'whatsapp_greeting',
    'whatsapp_footer', 'qr_custom_url', 'recommendations', 'cart_recommended_pack',
    'liter_config', 'ticket_custom_message', 'cart_locations',
    'store_hero_image', 'meta_pixel_id', 'google_analytics_id',
    'trends_interval', 'trends_display_time', 'store_layout'
  );
$$;
CREATE POLICY "Diseño de tienda visible"
  ON public.helados_sync FOR SELECT TO anon,authenticated USING(key='store_layout');

CREATE FUNCTION public.friozo_validate_store_layout(p_value jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE sections text[]:=ARRAY['featured','benefits','delivery','catalog','builder','testimonials'];
DECLARE entry text;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'object'
  OR jsonb_typeof(p_value->'sections') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_value->'hidden') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_value->'reservations') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(p_value->'title') IS DISTINCT FROM 'string'
  OR jsonb_typeof(p_value->'description') IS DISTINCT FROM 'string'
  OR jsonb_typeof(p_value->'catalogTitle') IS DISTINCT FROM 'string'
  OR jsonb_typeof(p_value->'catalogDescription') IS DISTINCT FROM 'string'
 THEN RAISE EXCEPTION 'El diseño contiene campos inválidos.' USING ERRCODE='22023'; END IF;
 IF char_length(p_value->>'title')>72 OR char_length(p_value->>'description')>180
  OR char_length(p_value->>'catalogTitle')>70 OR char_length(p_value->>'catalogDescription')>160
  OR jsonb_array_length(p_value->'sections')<>6
  OR (SELECT count(DISTINCT item) FROM jsonb_array_elements_text(p_value->'sections') s(item))<>6
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_value) k(field) WHERE field NOT IN
    ('sections','hidden','reservations','title','description','catalogTitle','catalogDescription'))
 THEN RAISE EXCEPTION 'Revisa el contenido y las secciones de la tienda.' USING ERRCODE='22023'; END IF;
 FOR entry IN SELECT jsonb_array_elements_text(p_value->'sections') LOOP
   IF entry IS NULL OR NOT(entry=ANY(sections)) THEN RAISE EXCEPTION 'Sección desconocida.' USING ERRCODE='22023'; END IF;
 END LOOP;
 FOR entry IN SELECT jsonb_array_elements_text(p_value->'hidden') LOOP
   IF entry IS NULL OR NOT(entry=ANY(sections)) OR entry='catalog' THEN
     RAISE EXCEPTION 'La carta siempre debe mantenerse visible.' USING ERRCODE='22023';
   END IF;
 END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.friozo_validate_store_layout(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.friozo_guard_public_layout()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM public.friozo_validate_store_layout(NEW.value);
 RETURN NEW;
END;
$$;
ALTER FUNCTION public.friozo_guard_public_layout() SECURITY DEFINER;
REVOKE ALL ON FUNCTION public.friozo_guard_public_layout() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER friozo_guard_public_layout BEFORE INSERT OR UPDATE OF value ON public.helados_sync
FOR EACH ROW WHEN (NEW.key='store_layout') EXECUTE FUNCTION public.friozo_guard_public_layout();

CREATE FUNCTION public.friozo_save_layout_draft(p_value jsonb,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 PERFORM public.friozo_validate_store_layout(p_value);
 INSERT INTO public.friozo_layout_drafts(actor,value) VALUES(p_actor,p_value)
 ON CONFLICT(actor) DO UPDATE SET value=excluded.value,updated_at=now();
 RETURN p_actor;
END;
$$;

CREATE FUNCTION public.friozo_publish_layout(p_id uuid,p_base uuid,p_value jsonb,p_restore uuid,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing public.friozo_layout_versions;
DECLARE head_id uuid;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_id IS NULL THEN RAISE EXCEPTION 'Identificador de publicación inválido.' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(25,1);
 IF p_restore IS NOT NULL THEN
   SELECT value INTO p_value FROM public.friozo_layout_versions WHERE id=p_restore;
   IF NOT FOUND THEN RAISE EXCEPTION 'Esa versión ya no está disponible.' USING ERRCODE='22023'; END IF;
 END IF;
 PERFORM public.friozo_validate_store_layout(p_value);
 SELECT * INTO existing FROM public.friozo_layout_versions WHERE id=p_id;
 IF FOUND THEN
   IF (existing.value,existing.restored_from,existing.created_by) IS DISTINCT FROM (p_value,p_restore,p_actor) THEN
     RAISE EXCEPTION 'El identificador corresponde a otra publicación.' USING ERRCODE='23505';
   END IF;
   RETURN p_id;
 END IF;
 SELECT id INTO head_id FROM public.friozo_layout_versions ORDER BY created_at DESC,id DESC LIMIT 1;
 IF head_id IS DISTINCT FROM p_base THEN
   RAISE EXCEPTION 'El diseño publicado cambió. Actualiza la vista antes de publicar.' USING ERRCODE='40001';
 END IF;
 INSERT INTO public.friozo_layout_versions(id,value,restored_from,created_by) VALUES(p_id,p_value,p_restore,p_actor);
 INSERT INTO public.helados_sync(key,value,updated_at) VALUES('store_layout',p_value,now())
 ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at;
 IF p_restore IS NULL THEN PERFORM public.friozo_save_layout_draft(p_value,p_actor); END IF;
 RETURN p_id;
END;
$$;
REVOKE ALL ON FUNCTION public.friozo_save_layout_draft(jsonb,uuid),public.friozo_publish_layout(uuid,uuid,jsonb,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.friozo_save_layout_draft(jsonb,uuid),public.friozo_publish_layout(uuid,uuid,jsonb,uuid,uuid)
  TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
