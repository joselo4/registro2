BEGIN;

CREATE TABLE public.friozo_routes (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 120),
  service_on date NOT NULL,
  driver_key text NOT NULL CHECK(char_length(btrim(driver_key)) BETWEEN 1 AND 160),
  driver_email text NOT NULL CHECK(char_length(driver_email) BETWEEN 3 AND 254),
  driver_name text NOT NULL CHECK(char_length(driver_name) BETWEEN 1 AND 160),
  asset_id uuid REFERENCES public.friozo_assets(id),
  state text NOT NULL DEFAULT 'planned' CHECK(state IN ('planned','started','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL
);
CREATE INDEX friozo_routes_driver_idx ON public.friozo_routes(driver_key,service_on DESC,id);
CREATE INDEX friozo_routes_email_idx ON public.friozo_routes(driver_email,service_on DESC,id);
CREATE UNIQUE INDEX friozo_routes_active_cart_idx ON public.friozo_routes(asset_id) WHERE asset_id IS NOT NULL AND state IN ('planned','started');

CREATE TABLE public.friozo_route_stops (
  route_id uuid NOT NULL REFERENCES public.friozo_routes(id),
  position integer NOT NULL CHECK(position BETWEEN 1 AND 25),
  order_id text NOT NULL CHECK(order_id ~ '^(PED|FIS|ORD)-[A-Z0-9-]{3,40}$'),
  released_at timestamptz,
  PRIMARY KEY(route_id,position),
  UNIQUE(route_id,order_id)
);
CREATE UNIQUE INDEX friozo_active_delivery_stop_idx ON public.friozo_route_stops(order_id) WHERE released_at IS NULL;

CREATE TABLE public.friozo_route_events (
  id uuid PRIMARY KEY,
  route_id uuid NOT NULL REFERENCES public.friozo_routes(id),
  state text NOT NULL CHECK(state IN ('started','completed','cancelled')),
  note text NOT NULL CHECK(char_length(btrim(note)) BETWEEN 1 AND 180),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL
);
CREATE INDEX friozo_route_events_idx ON public.friozo_route_events(route_id,created_at DESC,id);

CREATE TABLE public.friozo_cart_map_links (
  asset_id uuid PRIMARY KEY REFERENCES public.friozo_assets(id),
  map_key text UNIQUE NOT NULL CHECK(char_length(btrim(map_key)) BETWEEN 1 AND 254),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL
);

DO $$
DECLARE relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY['friozo_routes','friozo_route_stops','friozo_route_events','friozo_cart_map_links'] LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',relation);
   EXECUTE format('GRANT SELECT ON public.%I TO service_role',relation);
 END LOOP;
END;
$$;

CREATE FUNCTION public.friozo_protect_routed_cart()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='friozo_assets' THEN
   IF NEW.state='maintenance' AND EXISTS(SELECT 1 FROM public.friozo_routes
     WHERE asset_id=NEW.id AND state IN ('planned','started')) THEN
     RAISE EXCEPTION 'Cierra o cancela la ruta antes de ingresar el carrito a mantenimiento.' USING ERRCODE='22023';
   END IF;
 ELSE
   IF NEW.state='confirmed' AND EXISTS(SELECT 1 FROM public.friozo_event_resources e JOIN public.friozo_routes r ON r.asset_id=e.asset_id
     WHERE e.id=NEW.resource_id AND r.state IN ('planned','started')
     AND NEW.starts_at<((r.service_on+1)::timestamp AT TIME ZONE 'America/Lima')
     AND NEW.ends_at>(r.service_on::timestamp AT TIME ZONE 'America/Lima')) THEN
     RAISE EXCEPTION 'El carrito está asignado a una ruta ese día.' USING ERRCODE='22023';
   END IF;
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.friozo_protect_routed_cart() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER friozo_protect_routed_cart_equipment BEFORE UPDATE OF state ON public.friozo_assets
FOR EACH ROW EXECUTE FUNCTION public.friozo_protect_routed_cart();
CREATE TRIGGER friozo_protect_routed_cart_booking BEFORE UPDATE OF state ON public.friozo_event_bookings
FOR EACH ROW EXECUTE FUNCTION public.friozo_protect_routed_cart();

CREATE FUNCTION public.friozo_delivery_snapshot(p_order text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
 (SELECT value FROM public.helados_sync WHERE key='order_'||p_order),
 (SELECT entry FROM public.helados_sync r CROSS JOIN LATERAL
   jsonb_array_elements(CASE WHEN jsonb_typeof(r.value)='array' THEN r.value ELSE '[]'::jsonb END) each(entry)
   WHERE r.key='orders' AND upper(entry->>'id')=p_order LIMIT 1));
$$;
REVOKE ALL ON FUNCTION public.friozo_delivery_snapshot(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.friozo_plan_route(
 p_id uuid,p_name text,p_on date,p_driver text,p_asset uuid,p_stops text[],p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE route public.friozo_routes;
DECLARE person jsonb;
DECLARE order_data jsonb;
DECLARE order_code text;
DECLARE number integer:=0;
DECLARE equipment public.friozo_assets;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_id IS NULL OR nullif(btrim(p_name),'') IS NULL OR char_length(p_name)>120 OR p_on IS NULL
     OR nullif(btrim(p_driver),'') IS NULL OR char_length(p_driver)>160 OR p_stops IS NULL OR cardinality(p_stops) NOT BETWEEN 1 AND 25
 THEN RAISE EXCEPTION 'Revisa la fecha, el repartidor y los pedidos de la ruta.' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(23,hashtext(p_id::text));
 SELECT * INTO route FROM public.friozo_routes WHERE id=p_id;
 IF FOUND THEN
   IF (route.name,route.service_on,route.driver_key,route.asset_id,route.created_by) IS DISTINCT FROM
      (btrim(p_name),p_on,p_driver,p_asset,p_actor)
     OR (SELECT array_agg(order_id ORDER BY position) FROM public.friozo_route_stops WHERE route_id=p_id) IS DISTINCT FROM p_stops
   THEN RAISE EXCEPTION 'El identificador corresponde a otra ruta.' USING ERRCODE='23505'; END IF;
   RETURN p_id;
 END IF;
 IF p_on<(now() AT TIME ZONE 'America/Lima')::date THEN
   RAISE EXCEPTION 'La fecha de reparto debe ser de hoy o posterior.' USING ERRCODE='22023';
 END IF;
 SELECT item INTO person FROM public.helados_sync r CROSS JOIN LATERAL
   jsonb_array_elements(CASE WHEN jsonb_typeof(r.value)='array' THEN r.value ELSE '[]'::jsonb END) staff(item)
 WHERE r.key='staff_users' AND coalesce(nullif(item->>'id',''),lower(item->>'email'))=p_driver
   AND lower(coalesce(item->>'status','Activo'))='activo' AND lower(item->>'role')='repartidor' LIMIT 1;
 IF person IS NULL OR nullif(btrim(person->>'email'),'') IS NULL THEN
   RAISE EXCEPTION 'Selecciona un repartidor activo.' USING ERRCODE='22023';
 END IF;
 IF p_asset IS NOT NULL THEN
   SELECT * INTO equipment FROM public.friozo_assets WHERE id=p_asset FOR NO KEY UPDATE;
   IF NOT FOUND OR equipment.kind<>'carrito' OR equipment.state='maintenance' THEN
     RAISE EXCEPTION 'Selecciona un carrito operativo.' USING ERRCODE='22023';
   END IF;
   IF EXISTS(SELECT 1 FROM public.friozo_event_resources e JOIN public.friozo_event_bookings b ON b.resource_id=e.id
     WHERE e.asset_id=p_asset AND b.state='confirmed'
     AND b.starts_at < ((p_on+1)::timestamp AT TIME ZONE 'America/Lima')
     AND b.ends_at > (p_on::timestamp AT TIME ZONE 'America/Lima')) THEN
     RAISE EXCEPTION 'El carrito está reservado para un evento ese día.' USING ERRCODE='22023';
   END IF;
 END IF;
 INSERT INTO public.friozo_routes(id,name,service_on,driver_key,driver_email,driver_name,asset_id,created_by)
 VALUES(p_id,btrim(p_name),p_on,p_driver,lower(btrim(person->>'email')),left(coalesce(nullif(btrim(person->>'name'),''),person->>'email'),160),p_asset,p_actor);
 FOREACH order_code IN ARRAY p_stops LOOP
   order_data:=public.friozo_delivery_snapshot(order_code);
   IF order_code IS NULL OR order_code !~ '^(PED|FIS|ORD)-[A-Z0-9-]{3,40}$' OR order_data IS NULL
      OR coalesce(order_data->>'status','') NOT IN ('Preparando','En camino','Pendiente','Listo')
      OR lower(coalesce(order_data#>>'{customer,orderType}',''))<>'delivery'
      OR NOT coalesce(order_data#>>'{assignedDriver,id}'=p_driver OR lower(order_data#>>'{assignedDriver,email}')=lower(person->>'email'),false)
   THEN RAISE EXCEPTION 'Cada parada necesita un pedido pendiente asignado al repartidor de esta ruta.' USING ERRCODE='22023'; END IF;
   number:=number+1;
   INSERT INTO public.friozo_route_stops(route_id,position,order_id) VALUES(p_id,number,order_code);
 END LOOP;
 RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_transition_route(
 p_id uuid,p_route uuid,p_state text,p_note text,p_role text,p_email text,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE route public.friozo_routes;
DECLARE existing public.friozo_route_events;
DECLARE order_data jsonb;
DECLARE stop_id text;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_id IS NULL OR p_route IS NULL OR p_state IS NULL OR p_state NOT IN ('started','completed','cancelled')
    OR nullif(btrim(p_note),'') IS NULL OR char_length(p_note)>180 OR p_role IS NULL OR p_role NOT IN ('admin','driver') THEN
   RAISE EXCEPTION 'Selecciona una transición válida e indica la referencia.' USING ERRCODE='22023';
 END IF;
 SELECT * INTO route FROM public.friozo_routes WHERE id=p_route FOR UPDATE;
 IF NOT FOUND OR (p_role<>'admin' AND (p_state='cancelled'
     OR (p_actor::text<>route.driver_key AND lower(coalesce(p_email,''))<>route.driver_email))) THEN
   RAISE EXCEPTION 'No tienes acceso a esta ruta.' USING ERRCODE='42501';
 END IF;
 PERFORM pg_advisory_xact_lock(24,hashtext(p_id::text));
 SELECT * INTO existing FROM public.friozo_route_events WHERE id=p_id;
 IF FOUND THEN
   IF (existing.route_id,existing.state,existing.note,existing.created_by) IS DISTINCT FROM
     (p_route,p_state,btrim(p_note),p_actor) THEN RAISE EXCEPTION 'El identificador corresponde a otro cambio.' USING ERRCODE='23505'; END IF;
   RETURN p_id;
 END IF;
 IF NOT((route.state='planned' AND p_state IN ('started','cancelled')) OR
        (route.state='started' AND p_state IN ('completed','cancelled'))) THEN
   RAISE EXCEPTION 'El cambio no corresponde al estado de la ruta.' USING ERRCODE='22023';
 END IF;
 IF p_state='started' AND route.service_on>(now() AT TIME ZONE 'America/Lima')::date THEN
   RAISE EXCEPTION 'Todavía no llega la fecha programada.' USING ERRCODE='22023';
 END IF;
 IF p_state<>'cancelled' THEN
   FOR stop_id IN SELECT order_id FROM public.friozo_route_stops WHERE route_id=p_route ORDER BY position LOOP
     order_data:=public.friozo_delivery_snapshot(stop_id);
     IF order_data IS NULL
       OR (p_state='completed' AND coalesce(order_data->>'status','') NOT IN ('Entregado','Cancelado'))
       OR (p_state='started' AND order_data->>'status'<>'Cancelado'
           AND NOT coalesce(order_data#>>'{assignedDriver,id}'=route.driver_key OR lower(order_data#>>'{assignedDriver,email}')=route.driver_email,false))
     THEN RAISE EXCEPTION 'Hay paradas sin resolver o reasignadas. Revisa los pedidos de la ruta.' USING ERRCODE='22023'; END IF;
   END LOOP;
 END IF;
 UPDATE public.friozo_routes SET state=p_state WHERE id=p_route;
 IF p_state IN ('completed','cancelled') THEN UPDATE public.friozo_route_stops SET released_at=now() WHERE route_id=p_route; END IF;
 INSERT INTO public.friozo_route_events(id,route_id,state,note,created_by) VALUES(p_id,p_route,p_state,btrim(p_note),p_actor);
 RETURN p_route;
END;
$$;

CREATE FUNCTION public.friozo_link_cart(p_asset uuid,p_key text,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE map_data jsonb;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF nullif(btrim(p_key),'') IS NULL OR char_length(p_key)>254 OR NOT EXISTS(
   SELECT 1 FROM public.friozo_assets WHERE id=p_asset AND kind='carrito'
 ) THEN RAISE EXCEPTION 'Selecciona un carrito físico y su registro en el mapa.' USING ERRCODE='22023'; END IF;
 SELECT value INTO map_data FROM public.helados_sync WHERE key='cart_locations';
 IF jsonb_typeof(map_data)='object' THEN map_data:=map_data->'carts'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(map_data)='array' THEN map_data ELSE '[]'::jsonb END) carts(entry)
    WHERE coalesce(nullif(entry->>'id',''),entry->>'email')=btrim(p_key)) THEN
   RAISE EXCEPTION 'La ubicación no existe en el mapa registrado de carritos.' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.friozo_cart_map_links AS current_link(asset_id,map_key,created_by) VALUES(p_asset,btrim(p_key),p_actor)
 ON CONFLICT(asset_id) DO UPDATE SET map_key=excluded.map_key,created_by=excluded.created_by,created_at=now()
 WHERE current_link.map_key IS DISTINCT FROM excluded.map_key;
 RETURN p_asset;
END;
$$;

REVOKE ALL ON FUNCTION public.friozo_plan_route(uuid,text,date,text,uuid,text[],uuid),
 public.friozo_transition_route(uuid,uuid,text,text,text,text,uuid),public.friozo_link_cart(uuid,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.friozo_plan_route(uuid,text,date,text,uuid,text[],uuid),
 public.friozo_transition_route(uuid,uuid,text,text,text,text,uuid),public.friozo_link_cart(uuid,text,uuid)
 TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
