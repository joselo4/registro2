BEGIN;

CREATE TABLE public.friozo_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('congeladora','carrito')),
  serial text CHECK (char_length(serial) <= 80),
  state text NOT NULL DEFAULT 'available' CHECK (state IN ('available','assigned','maintenance')),
  location text CHECK (char_length(location) <= 160),
  custodian text CHECK (char_length(custodian) <= 120),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'assigned') = (custodian IS NOT NULL))
);

CREATE TABLE public.friozo_asset_events (
  id uuid PRIMARY KEY,
  asset_id uuid NOT NULL REFERENCES public.friozo_assets(id),
  action text NOT NULL CHECK (action IN ('assign','return','maintenance','release')),
  resulting_state text NOT NULL CHECK (resulting_state IN ('available','assigned','maintenance')),
  location text NOT NULL CHECK (char_length(btrim(location)) BETWEEN 1 AND 160),
  custodian text CHECK (char_length(custodian) <= 120),
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 240),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX friozo_asset_events_asset_idx ON public.friozo_asset_events(asset_id,created_at DESC,id);

CREATE TABLE public.friozo_event_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 10000),
  asset_id uuid UNIQUE REFERENCES public.friozo_assets(id),
  public_enabled boolean NOT NULL DEFAULT false,
  visibility_changed_by uuid,
  visibility_changed_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.friozo_event_bookings (
  id uuid PRIMARY KEY,
  resource_id uuid NOT NULL REFERENCES public.friozo_event_resources(id),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  contact_name text NOT NULL CHECK (char_length(btrim(contact_name)) BETWEEN 1 AND 120),
  contact_phone text NOT NULL CHECK (contact_phone ~ '^\+?[0-9]{7,15}$'),
  contact_key text GENERATED ALWAYS AS (right(regexp_replace(contact_phone,'[^0-9]','','g'),9)) STORED,
  guests integer NOT NULL CHECK (guests BETWEEN 1 AND 10000),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'requested' CHECK (state IN ('requested','confirmed','cancelled','completed')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '31 days')
);
CREATE INDEX friozo_event_bookings_calendar_idx ON public.friozo_event_bookings(resource_id,starts_at,ends_at)
WHERE state = 'confirmed';
CREATE INDEX friozo_public_bookings_contact_idx ON public.friozo_event_bookings (contact_key,created_at DESC) WHERE created_by IS NULL;

CREATE TABLE public.friozo_booking_events (
  id uuid PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES public.friozo_event_bookings(id),
  state text NOT NULL CHECK (state IN ('confirmed','cancelled','completed')),
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 240),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX friozo_booking_events_booking_idx ON public.friozo_booking_events(booking_id,created_at DESC,id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['friozo_assets','friozo_asset_events','friozo_event_resources','friozo_event_bookings','friozo_booking_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role',name);
    EXECUTE format('GRANT SELECT ON public.%I TO service_role',name);
  END LOOP;
END;
$$;
GRANT INSERT (id,code,name,kind,serial,location,created_by) ON public.friozo_assets TO service_role;
GRANT INSERT (id,code,name,capacity,asset_id,created_by) ON public.friozo_event_resources TO service_role;

CREATE FUNCTION public.friozo_transition_asset(
  p_id uuid,p_asset uuid,p_action text,p_location text,p_custodian text,p_note text,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous public.friozo_assets;
DECLARE recorded public.friozo_asset_events;
DECLARE next_state text;
DECLARE custodian_name text := nullif(btrim(p_custodian),'');
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_asset IS NULL OR p_action IS NULL OR p_action NOT IN ('assign','return','maintenance','release')
     OR nullif(btrim(p_location),'') IS NULL OR char_length(p_location) > 160
     OR nullif(btrim(p_note),'') IS NULL OR char_length(p_note) > 240
     OR (p_action = 'assign' AND (custodian_name IS NULL OR char_length(custodian_name) > 120))
     OR (p_action <> 'assign' AND custodian_name IS NOT NULL) THEN
    RAISE EXCEPTION 'Comprueba equipo, ubicación, responsable y motivo.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(10,hashtext(p_id::text));
  SELECT * INTO recorded FROM public.friozo_asset_events WHERE id = p_id;
  IF FOUND THEN
    IF (recorded.asset_id,recorded.action,recorded.location,recorded.custodian,recorded.note,recorded.created_by)
       IS DISTINCT FROM (p_asset,p_action,btrim(p_location),custodian_name,btrim(p_note),p_actor)
    THEN RAISE EXCEPTION 'El identificador corresponde a otro movimiento.' USING ERRCODE = '23505'; END IF;
    RETURN p_id;
  END IF;
  SELECT * INTO previous FROM public.friozo_assets WHERE id = p_asset FOR UPDATE;
  next_state := CASE
    WHEN previous.state = 'available' AND p_action = 'assign' THEN 'assigned'
    WHEN previous.state = 'available' AND p_action = 'maintenance' THEN 'maintenance'
    WHEN previous.state = 'assigned' AND p_action = 'return' THEN 'available'
    WHEN previous.state = 'maintenance' AND p_action = 'release' THEN 'available'
  END;
  IF next_state IS NULL THEN RAISE EXCEPTION 'El movimiento no corresponde al estado del equipo.' USING ERRCODE = '22023'; END IF;
  IF next_state <> 'available' AND EXISTS (
    SELECT 1 FROM public.friozo_event_resources r JOIN public.friozo_event_bookings b ON b.resource_id=r.id
    WHERE r.asset_id=p_asset AND b.state='confirmed'
      AND (p_action='maintenance' AND b.ends_at > now()
        OR p_action='assign' AND b.starts_at > now())
  ) THEN
    RAISE EXCEPTION 'El equipo tiene una reserva confirmada. Resuelve esa reserva antes de cambiar su disponibilidad.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.friozo_assets SET state=next_state,location=btrim(p_location),custodian=custodian_name WHERE id=p_asset;
  INSERT INTO public.friozo_asset_events(id,asset_id,action,resulting_state,location,custodian,note,created_by)
  VALUES (p_id,p_asset,p_action,next_state,btrim(p_location),custodian_name,btrim(p_note),p_actor);
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_create_booking(
  p_id uuid,p_resource uuid,p_title text,p_name text,p_phone text,p_guests integer,p_start timestamptz,p_end timestamptz,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE seats integer;
DECLARE published boolean;
DECLARE recorded public.friozo_event_bookings;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Acceso no permitido.' USING ERRCODE='42501';
  END IF;
  IF p_id IS NULL OR p_resource IS NULL OR nullif(btrim(p_title),'') IS NULL OR char_length(p_title) > 120
     OR nullif(btrim(p_name),'') IS NULL OR char_length(p_name) > 120 OR p_phone IS NULL OR p_phone !~ '^\+?[0-9]{7,15}$'
     OR p_guests IS NULL OR p_guests < 1 OR p_start IS NULL OR p_end IS NULL OR p_end <= p_start
     OR p_end - p_start > interval '31 days' THEN
    RAISE EXCEPTION 'Revisa las fechas, aforo, recurso y contacto.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(11,hashtext(p_id::text));
  SELECT * INTO recorded FROM public.friozo_event_bookings WHERE id = p_id;
  IF FOUND THEN
    IF (recorded.resource_id,recorded.title,recorded.contact_name,recorded.contact_phone,recorded.guests,
        recorded.starts_at,recorded.ends_at,recorded.created_by)
       IS DISTINCT FROM (p_resource,btrim(p_title),btrim(p_name),p_phone,p_guests,p_start,p_end,p_actor)
    THEN RAISE EXCEPTION 'El identificador corresponde a otra reserva.' USING ERRCODE = '23505'; END IF;
    RETURN p_id;
  END IF;
  SELECT capacity,public_enabled INTO seats,published FROM public.friozo_event_resources WHERE id = p_resource FOR SHARE;
  IF seats IS NULL OR p_guests > seats OR p_start < now() THEN
    RAISE EXCEPTION 'El recurso no tiene capacidad o la reserva ya comenzó.' USING ERRCODE = '22023';
  END IF;
  IF p_actor IS NULL THEN
    IF NOT published THEN RAISE EXCEPTION 'El recurso ya no recibe solicitudes en línea.' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(16,hashtext(right(regexp_replace(p_phone,'[^0-9]','','g'),9)));
    IF (SELECT count(*) FROM public.friozo_event_bookings
       WHERE created_by IS NULL AND contact_key=right(regexp_replace(p_phone,'[^0-9]','','g'),9)
         AND created_at>now()-interval '24 hours') >= 4 THEN
      RAISE EXCEPTION 'Alcanzaste el máximo de solicitudes por día. Contacta a la tienda si necesitas asistencia.' USING ERRCODE='22023';
    END IF;
  END IF;
  INSERT INTO public.friozo_event_bookings(id,resource_id,title,contact_name,contact_phone,guests,starts_at,ends_at,created_by)
  VALUES (p_id,p_resource,btrim(p_title),btrim(p_name),p_phone,p_guests,p_start,p_end,p_actor);
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_set_event_visibility(p_resource uuid,p_public boolean,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_public IS NULL THEN RAISE EXCEPTION 'Selecciona la visibilidad del recurso.' USING ERRCODE='22023'; END IF;
  UPDATE public.friozo_event_resources SET public_enabled=p_public,visibility_changed_by=p_actor,visibility_changed_at=now()
  WHERE id=p_resource AND public_enabled IS DISTINCT FROM p_public;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.friozo_event_resources WHERE id=p_resource) THEN
    RAISE EXCEPTION 'El recurso no existe.' USING ERRCODE='22023';
  END IF;
  RETURN p_resource;
END;
$$;

CREATE FUNCTION public.friozo_transition_booking(p_id uuid,p_booking uuid,p_state text,p_note text,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE booking public.friozo_event_bookings;
DECLARE resource public.friozo_event_resources;
DECLARE existing public.friozo_booking_events;
DECLARE asset_state text;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_booking IS NULL OR p_state IS NULL OR p_state NOT IN ('confirmed','cancelled','completed')
     OR nullif(btrim(p_note),'') IS NULL OR char_length(p_note) > 240 THEN
    RAISE EXCEPTION 'Selecciona la reserva y el estado e indica el motivo.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(12,hashtext(p_id::text));
  SELECT * INTO existing FROM public.friozo_booking_events WHERE id=p_id;
  IF FOUND THEN
    IF (existing.booking_id,existing.state,existing.note,existing.created_by)
       IS DISTINCT FROM (p_booking,p_state,btrim(p_note),p_actor)
    THEN RAISE EXCEPTION 'El identificador corresponde a otro cambio.' USING ERRCODE = '23505'; END IF;
    RETURN p_id;
  END IF;
  SELECT * INTO booking FROM public.friozo_event_bookings WHERE id=p_booking FOR UPDATE;
  IF NOT FOUND OR NOT (
    booking.state='requested' AND p_state IN ('confirmed','cancelled')
    OR booking.state='confirmed' AND p_state IN ('cancelled','completed')
  ) THEN RAISE EXCEPTION 'El cambio no corresponde al estado de la reserva.' USING ERRCODE = '22023'; END IF;
  IF p_state = 'completed' AND booking.ends_at > now() THEN
    RAISE EXCEPTION 'La reserva todavía no terminó.' USING ERRCODE = '22023';
  END IF;
  IF p_state = 'confirmed' THEN
    IF booking.starts_at < now() THEN RAISE EXCEPTION 'La hora de inicio ya pasó.' USING ERRCODE = '22023'; END IF;
    SELECT * INTO resource FROM public.friozo_event_resources WHERE id=booking.resource_id FOR UPDATE;
    IF resource.asset_id IS NOT NULL THEN
      SELECT state INTO asset_state FROM public.friozo_assets WHERE id=resource.asset_id FOR UPDATE;
      IF asset_state IS DISTINCT FROM 'available' THEN
        RAISE EXCEPTION 'El equipo vinculado aún no está disponible.' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM public.friozo_event_bookings
               WHERE resource_id=resource.id AND state='confirmed' AND starts_at < booking.ends_at AND ends_at > booking.starts_at) THEN
      RAISE EXCEPTION 'El recurso ya está reservado durante ese horario.' USING ERRCODE = '22023';
    END IF;
  END IF;
  UPDATE public.friozo_event_bookings SET state=p_state WHERE id=p_booking;
  INSERT INTO public.friozo_booking_events(id,booking_id,state,note,created_by)
  VALUES (p_id,p_booking,p_state,btrim(p_note),p_actor);
  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION
  public.friozo_transition_asset(uuid,uuid,text,text,text,text,uuid),
  public.friozo_create_booking(uuid,uuid,text,text,text,integer,timestamptz,timestamptz,uuid),
  public.friozo_set_event_visibility(uuid,boolean,uuid),
  public.friozo_transition_booking(uuid,uuid,text,text,uuid)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
  public.friozo_transition_asset(uuid,uuid,text,text,text,text,uuid),
  public.friozo_create_booking(uuid,uuid,text,text,text,integer,timestamptz,timestamptz,uuid),
  public.friozo_set_event_visibility(uuid,boolean,uuid),
  public.friozo_transition_booking(uuid,uuid,text,text,uuid)
TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
