BEGIN;

CREATE TABLE public.friozo_warehouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL
);

CREATE TABLE public.friozo_stock_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text UNIQUE NOT NULL CHECK (sku ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  unit text NOT NULL CHECK (unit IN ('und', 'kg', 'l')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL
);

CREATE TABLE public.friozo_stock_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.friozo_stock_items(id),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  expires_on date,
  UNIQUE (item_id, code)
);

CREATE TABLE public.friozo_stock_balances (
  warehouse_id uuid NOT NULL REFERENCES public.friozo_warehouses(id),
  lot_id uuid NOT NULL REFERENCES public.friozo_stock_lots(id),
  quantity numeric(14,3) NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (warehouse_id, lot_id)
);

CREATE TABLE public.friozo_stock_movements (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('entrada', 'salida', 'traslado', 'merma')),
  lot_id uuid NOT NULL REFERENCES public.friozo_stock_lots(id),
  source_id uuid REFERENCES public.friozo_warehouses(id),
  destination_id uuid REFERENCES public.friozo_warehouses(id),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 240),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (kind = 'entrada' AND source_id IS NULL AND destination_id IS NOT NULL)
    OR (kind IN ('salida', 'merma') AND source_id IS NOT NULL AND destination_id IS NULL)
    OR (kind = 'traslado' AND source_id IS NOT NULL AND destination_id IS NOT NULL AND source_id <> destination_id)
  )
);

CREATE INDEX friozo_stock_source_idx ON public.friozo_stock_movements(source_id, created_at DESC, id);
CREATE INDEX friozo_stock_destination_idx ON public.friozo_stock_movements(destination_id, created_at DESC, id);

ALTER TABLE public.friozo_warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friozo_stock_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friozo_stock_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friozo_stock_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friozo_stock_movements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.friozo_warehouses, public.friozo_stock_items, public.friozo_stock_lots,
  public.friozo_stock_balances, public.friozo_stock_movements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.friozo_warehouses, public.friozo_stock_items TO service_role;
GRANT SELECT ON public.friozo_stock_lots, public.friozo_stock_balances, public.friozo_stock_movements TO service_role;

CREATE VIEW public.friozo_stock_availability WITH (security_invoker = true) AS
SELECT balance.warehouse_id, balance.lot_id, balance.quantity,
       lot.code, lot.expires_on, item.sku, item.name, item.unit
FROM public.friozo_stock_balances balance
JOIN public.friozo_stock_lots lot ON lot.id = balance.lot_id
JOIN public.friozo_stock_items item ON item.id = lot.item_id;

REVOKE ALL ON public.friozo_stock_availability FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.friozo_stock_availability TO service_role;

CREATE FUNCTION public.friozo_record_stock_movement(
  p_id uuid, p_kind text, p_item uuid, p_lot text, p_expiry date,
  p_source uuid, p_destination uuid, p_quantity numeric, p_reason text, p_actor uuid
)
RETURNS public.friozo_stock_movements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  lot public.friozo_stock_lots;
  recorded public.friozo_stock_movements;
  today_lima date := (now() AT TIME ZONE 'America/Lima')::date;
  item_unit text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Acceso no permitido.' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_actor IS NULL OR p_item IS NULL OR p_lot IS NULL
     OR p_quantity IS NULL OR p_quantity <= 0 OR p_quantity > 1000000000
     OR p_quantity <> round(p_quantity, 3) OR p_reason IS NULL
     OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 240
     OR p_kind NOT IN ('entrada', 'salida', 'traslado', 'merma') OR p_kind IS NULL
     OR (p_kind = 'entrada' AND (p_source IS NOT NULL OR p_destination IS NULL))
     OR (p_kind IN ('salida', 'merma') AND (p_source IS NULL OR p_destination IS NOT NULL))
     OR (p_kind = 'traslado' AND (p_source IS NULL OR p_destination IS NULL OR p_source = p_destination)) THEN
    RAISE EXCEPTION 'Datos del movimiento inválidos.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(1, hashtext(p_id::text));
  SELECT * INTO recorded FROM public.friozo_stock_movements WHERE id = p_id;
  IF FOUND THEN
    SELECT * INTO lot FROM public.friozo_stock_lots WHERE id = recorded.lot_id;
    IF (recorded.kind, lot.item_id, lot.code, recorded.source_id, recorded.destination_id,
        recorded.quantity, recorded.reason, recorded.created_by)
       IS DISTINCT FROM (p_kind, p_item, p_lot, p_source, p_destination, p_quantity, btrim(p_reason), p_actor)
       OR (p_kind = 'entrada' AND lot.expires_on IS DISTINCT FROM p_expiry) THEN
      RAISE EXCEPTION 'El identificador ya pertenece a otro movimiento.' USING ERRCODE = '23505';
    END IF;
    RETURN recorded;
  END IF;

  SELECT unit INTO item_unit FROM public.friozo_stock_items WHERE id = p_item;
  IF item_unit IS NULL OR (item_unit = 'und' AND p_quantity <> trunc(p_quantity)) THEN
    RAISE EXCEPTION 'Compruebe el artículo y la unidad de medida.' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'entrada' THEN
    INSERT INTO public.friozo_stock_lots(item_id, code, expires_on)
    VALUES (p_item, p_lot, p_expiry)
    ON CONFLICT (item_id, code) DO NOTHING;
  END IF;
  SELECT * INTO lot FROM public.friozo_stock_lots
  WHERE item_id = p_item AND code = p_lot FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El lote no está registrado.' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'entrada' AND lot.expires_on IS DISTINCT FROM p_expiry THEN
    RAISE EXCEPTION 'El lote ya tiene otra fecha de vencimiento.' USING ERRCODE = '22023';
  END IF;
  IF p_kind IN ('salida', 'traslado') AND lot.expires_on < today_lima THEN
    RAISE EXCEPTION 'El lote está vencido. Registre una merma para retirarlo.' USING ERRCODE = '22023';
  END IF;

  IF p_source IS NOT NULL THEN
    UPDATE public.friozo_stock_balances SET quantity = quantity - p_quantity
    WHERE warehouse_id = p_source AND lot_id = lot.id AND quantity >= p_quantity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Existencias insuficientes en el almacén de origen.' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_destination IS NOT NULL THEN
    INSERT INTO public.friozo_stock_balances AS balance(warehouse_id, lot_id, quantity)
    VALUES (p_destination, lot.id, p_quantity)
    ON CONFLICT (warehouse_id, lot_id)
    DO UPDATE SET quantity = balance.quantity + excluded.quantity;
  END IF;

  INSERT INTO public.friozo_stock_movements(id, kind, lot_id, source_id, destination_id, quantity, reason, created_by)
  VALUES (p_id, p_kind, lot.id, p_source, p_destination, p_quantity, btrim(p_reason), p_actor)
  RETURNING * INTO recorded;
  RETURN recorded;
END;
$$;

REVOKE ALL ON FUNCTION public.friozo_record_stock_movement(uuid, text, uuid, text, date, uuid, uuid, numeric, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.friozo_record_stock_movement(uuid, text, uuid, text, date, uuid, uuid, numeric, text, uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
