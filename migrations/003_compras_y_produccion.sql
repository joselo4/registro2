BEGIN;

CREATE TABLE public.friozo_suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  ruc text CHECK (ruc ~ '^[0-9]{11}$'),
  contact text CHECK (char_length(contact) <= 160),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.friozo_purchase_orders (
  id uuid PRIMARY KEY,
  supplier_id uuid NOT NULL REFERENCES public.friozo_suppliers(id),
  warehouse_id uuid NOT NULL REFERENCES public.friozo_warehouses(id),
  reference text NOT NULL CHECK (char_length(btrim(reference)) BETWEEN 1 AND 100),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  UNIQUE (supplier_id, reference),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL))
);

CREATE TABLE public.friozo_purchase_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.friozo_purchase_orders(id),
  item_id uuid NOT NULL REFERENCES public.friozo_stock_items(id),
  ordered numeric(14,3) NOT NULL CHECK (ordered > 0),
  received numeric(14,3) NOT NULL DEFAULT 0 CHECK (received >= 0 AND received <= ordered),
  unit_cost numeric(14,4) NOT NULL CHECK (unit_cost >= 0),
  UNIQUE (purchase_id, item_id)
);

CREATE TABLE public.friozo_purchase_receipts (
  id uuid PRIMARY KEY REFERENCES public.friozo_stock_movements(id),
  line_id uuid NOT NULL REFERENCES public.friozo_purchase_lines(id),
  document text NOT NULL CHECK (char_length(btrim(document)) BETWEEN 1 AND 100),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.friozo_recipes (
  id uuid PRIMARY KEY,
  output_item_id uuid NOT NULL REFERENCES public.friozo_stock_items(id),
  version integer NOT NULL CHECK (version > 0),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  standard_yield numeric(14,3) NOT NULL CHECK (standard_yield > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (output_item_id, version)
);

CREATE TABLE public.friozo_recipe_materials (
  recipe_id uuid NOT NULL REFERENCES public.friozo_recipes(id),
  item_id uuid NOT NULL REFERENCES public.friozo_stock_items(id),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (recipe_id, item_id)
);

CREATE TABLE public.friozo_production_orders (
  id uuid PRIMARY KEY,
  recipe_id uuid NOT NULL REFERENCES public.friozo_recipes(id),
  warehouse_id uuid NOT NULL REFERENCES public.friozo_warehouses(id),
  batch_count integer NOT NULL CHECK (batch_count BETWEEN 1 AND 1000),
  state text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'completed', 'cancelled')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid,
  closed_at timestamptz,
  output_movement_id uuid UNIQUE REFERENCES public.friozo_stock_movements(id),
  actual_yield numeric(14,3) CHECK (actual_yield > 0),
  materials_cost numeric(24,6) CHECK (materials_cost >= 0),
  additional_cost numeric(16,4) CHECK (additional_cost >= 0),
  unit_cost numeric(24,6) CHECK (unit_cost >= 0),
  CHECK ((state = 'planned') = (closed_at IS NULL)),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  CHECK ((state = 'completed') = (output_movement_id IS NOT NULL))
);

CREATE TABLE public.friozo_production_consumptions (
  movement_id uuid PRIMARY KEY REFERENCES public.friozo_stock_movements(id),
  production_id uuid NOT NULL REFERENCES public.friozo_production_orders(id),
  unit_cost numeric(24,6) NOT NULL CHECK (unit_cost >= 0)
);

CREATE TABLE public.friozo_lot_costs (
  lot_id uuid PRIMARY KEY REFERENCES public.friozo_stock_lots(id),
  source_movement_id uuid UNIQUE NOT NULL REFERENCES public.friozo_stock_movements(id),
  unit_cost numeric(24,6) NOT NULL CHECK (unit_cost >= 0)
);

CREATE INDEX friozo_stock_movements_lot_idx ON public.friozo_stock_movements(lot_id);
CREATE INDEX friozo_receipts_line_idx ON public.friozo_purchase_receipts(line_id);
CREATE INDEX friozo_production_consumptions_order_idx ON public.friozo_production_consumptions(production_id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'friozo_suppliers', 'friozo_purchase_orders', 'friozo_purchase_lines', 'friozo_purchase_receipts',
    'friozo_recipes', 'friozo_recipe_materials', 'friozo_production_orders',
    'friozo_production_consumptions', 'friozo_lot_costs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role', name);
    EXECUTE format('GRANT SELECT ON public.%I TO service_role', name);
  END LOOP;
END;
$$;
GRANT INSERT ON public.friozo_suppliers TO service_role;

CREATE FUNCTION public.friozo_supply_require_actor(p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor IS NULL THEN
    RAISE EXCEPTION 'Acceso no permitido.' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.friozo_supply_require_actor(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.friozo_supply_quantity(p_item uuid, p_quantity numeric)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(p_quantity > 0 AND p_quantity <= 1000000000
    AND p_quantity = round(p_quantity, 3)
    AND EXISTS (SELECT 1 FROM public.friozo_stock_items
      WHERE id = p_item AND (unit <> 'und' OR p_quantity = trunc(p_quantity))), false);
$$;
REVOKE ALL ON FUNCTION public.friozo_supply_quantity(uuid,numeric) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.friozo_set_lot_cost(p_lot uuid, p_movement uuid, p_cost numeric, p_new_lot boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE previous_cost numeric;
BEGIN
  -- El llamador ya tiene bloqueada la fila del lote por medio del movimiento de entrada.
  SELECT unit_cost INTO previous_cost FROM public.friozo_lot_costs WHERE lot_id = p_lot;
  IF FOUND THEN
    IF p_new_lot OR previous_cost <> p_cost THEN
      RAISE EXCEPTION 'Usa un código de lote interno nuevo para registrar este costo.' USING ERRCODE = '22023';
    END IF;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.friozo_stock_movements WHERE lot_id = p_lot AND id <> p_movement) THEN
    RAISE EXCEPTION 'El lote tiene movimientos previos sin costo. Usa un código de lote interno nuevo.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.friozo_lot_costs (lot_id, source_movement_id, unit_cost) VALUES (p_lot, p_movement, p_cost);
END;
$$;
REVOKE ALL ON FUNCTION public.friozo_set_lot_cost(uuid,uuid,numeric,boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.friozo_create_purchase(
  p_id uuid, p_supplier uuid, p_warehouse uuid, p_reference text, p_lines jsonb, p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE line record;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_supplier IS NULL OR p_warehouse IS NULL OR nullif(btrim(p_reference),'') IS NULL
     OR char_length(p_reference) > 100 OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Completa proveedor, almacén, referencia y artículos.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'Registra entre 1 y 40 artículos por orden.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(3, hashtext(p_id::text));
  IF EXISTS (SELECT 1 FROM public.friozo_purchase_orders WHERE id = p_id) THEN
    IF NOT EXISTS (SELECT 1 FROM public.friozo_purchase_orders
                   WHERE id = p_id AND (supplier_id, warehouse_id, reference, created_by)
                     = (p_supplier, p_warehouse, btrim(p_reference), p_actor))
       OR (SELECT count(*) FROM public.friozo_purchase_lines WHERE purchase_id = p_id) <> jsonb_array_length(p_lines)
       OR EXISTS (
         (SELECT item_id, quantity, unit_cost FROM jsonb_to_recordset(p_lines) AS l(item_id uuid, quantity numeric, unit_cost numeric))
         EXCEPT ALL
         (SELECT item_id, ordered, unit_cost FROM public.friozo_purchase_lines WHERE purchase_id = p_id)
       ) THEN
      RAISE EXCEPTION 'El identificador corresponde a otra orden.' USING ERRCODE = '23505';
    END IF;
    RETURN p_id;
  END IF;
  INSERT INTO public.friozo_purchase_orders(id,supplier_id,warehouse_id,reference,created_by)
  VALUES (p_id,p_supplier,p_warehouse,btrim(p_reference),p_actor);
  FOR line IN SELECT * FROM jsonb_to_recordset(p_lines) AS l(item_id uuid, quantity numeric, unit_cost numeric)
  LOOP
    IF NOT public.friozo_supply_quantity(line.item_id,line.quantity) OR line.unit_cost IS NULL
       OR line.unit_cost < 0 OR line.unit_cost > 1000000 OR line.unit_cost <> round(line.unit_cost,4) THEN
      RAISE EXCEPTION 'Comprueba cantidades, unidades y costos de la orden.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.friozo_purchase_lines (purchase_id,item_id,ordered,unit_cost)
    VALUES (p_id,line.item_id,line.quantity,line.unit_cost);
  END LOOP;
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_receive_purchase(
  p_id uuid, p_line uuid, p_lot text, p_expiry date, p_quantity numeric, p_document text, p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  line public.friozo_purchase_lines;
  purchase public.friozo_purchase_orders;
  move public.friozo_stock_movements;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_line IS NULL OR nullif(btrim(p_document),'') IS NULL OR char_length(p_document) > 100 THEN
    RAISE EXCEPTION 'Indica una línea y el documento de recepción.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(9, 1);
  PERFORM pg_advisory_xact_lock(4, hashtext(p_id::text));
  SELECT * INTO line FROM public.friozo_purchase_lines WHERE id = p_line;
  IF NOT FOUND THEN RAISE EXCEPTION 'La línea de compra no existe.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO purchase FROM public.friozo_purchase_orders WHERE id = line.purchase_id FOR UPDATE;
  SELECT * INTO line FROM public.friozo_purchase_lines WHERE id = p_line FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.friozo_purchase_receipts WHERE id = p_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.friozo_purchase_receipts r
      JOIN public.friozo_stock_movements m ON m.id = r.id
      JOIN public.friozo_stock_lots lot ON lot.id = m.lot_id
      WHERE r.id = p_id AND (r.line_id,r.document,r.quantity,r.created_by,lot.code)
        = (p_line,btrim(p_document),p_quantity,p_actor,p_lot) AND lot.expires_on IS NOT DISTINCT FROM p_expiry
    ) THEN RAISE EXCEPTION 'El identificador corresponde a otra recepción.' USING ERRCODE = '23505'; END IF;
    RETURN p_id;
  END IF;
  IF purchase.cancelled_at IS NOT NULL OR NOT public.friozo_supply_quantity(line.item_id,p_quantity)
     OR line.received + p_quantity > line.ordered THEN
    RAISE EXCEPTION 'La cantidad excede el saldo pendiente o la orden está cancelada.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.friozo_stock_movements WHERE id = p_id) THEN
    RAISE EXCEPTION 'El identificador corresponde a un movimiento ya registrado.' USING ERRCODE = '23505';
  END IF;
  SELECT * INTO move FROM public.friozo_record_stock_movement(p_id,'entrada',line.item_id,p_lot,p_expiry,
     NULL,purchase.warehouse_id,p_quantity,'Compra ' || purchase.reference || ' / ' || btrim(p_document),p_actor);
  PERFORM public.friozo_set_lot_cost(move.lot_id,move.id,line.unit_cost,false);
  INSERT INTO public.friozo_purchase_receipts(id,line_id,document,quantity,created_by)
  VALUES (move.id,p_line,btrim(p_document),p_quantity,p_actor);
  UPDATE public.friozo_purchase_lines SET received = received + p_quantity WHERE id = line.id;
  RETURN move.id;
END;
$$;

CREATE FUNCTION public.friozo_cancel_purchase(p_id uuid, p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  PERFORM 1 FROM public.friozo_purchase_orders WHERE id = p_id FOR UPDATE;
  UPDATE public.friozo_purchase_orders SET cancelled_at = now(), cancelled_by = p_actor
  WHERE id = p_id AND cancelled_at IS NULL
    AND EXISTS (SELECT 1 FROM public.friozo_purchase_lines WHERE purchase_id = p_id AND received < ordered);
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.friozo_purchase_orders WHERE id = p_id AND cancelled_by = p_actor) THEN
    RAISE EXCEPTION 'Solo se puede cerrar una orden con saldo pendiente.' USING ERRCODE = '22023';
  END IF;
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_create_recipe(
  p_id uuid, p_item uuid, p_name text, p_yield numeric, p_materials jsonb, p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE material record;
DECLARE next_version integer;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR nullif(btrim(p_name),'') IS NULL OR char_length(p_name) > 120
     OR NOT public.friozo_supply_quantity(p_item,p_yield) OR jsonb_typeof(p_materials) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Completa producto, rendimiento e insumos de la receta.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_materials) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Registra entre 1 y 30 insumos por receta.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(5, hashtext(p_id::text));
  PERFORM 1 FROM public.friozo_stock_items WHERE id = p_item FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM public.friozo_recipes WHERE id = p_id) THEN
    IF NOT EXISTS (SELECT 1 FROM public.friozo_recipes
                   WHERE id = p_id AND (output_item_id,name,standard_yield,created_by)
                     = (p_item,btrim(p_name),p_yield,p_actor))
       OR (SELECT count(*) FROM public.friozo_recipe_materials WHERE recipe_id = p_id) <> jsonb_array_length(p_materials)
       OR EXISTS (
         (SELECT item_id, quantity FROM jsonb_to_recordset(p_materials) AS m(item_id uuid, quantity numeric))
         EXCEPT ALL
         (SELECT item_id, quantity FROM public.friozo_recipe_materials WHERE recipe_id = p_id)
       ) THEN RAISE EXCEPTION 'El identificador corresponde a otra receta.' USING ERRCODE = '23505'; END IF;
    RETURN p_id;
  END IF;
  SELECT coalesce(max(version),0) + 1 INTO next_version FROM public.friozo_recipes WHERE output_item_id = p_item;
  INSERT INTO public.friozo_recipes(id,output_item_id,version,name,standard_yield,created_by)
  VALUES (p_id,p_item,next_version,btrim(p_name),p_yield,p_actor);
  FOR material IN SELECT * FROM jsonb_to_recordset(p_materials) AS m(item_id uuid, quantity numeric)
  LOOP
    IF material.item_id = p_item OR NOT public.friozo_supply_quantity(material.item_id,material.quantity) THEN
      RAISE EXCEPTION 'Comprueba insumos y cantidades. El producto final no puede ser su propio insumo.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.friozo_recipe_materials (recipe_id,item_id,quantity)
    VALUES (p_id,material.item_id,material.quantity);
  END LOOP;
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_plan_production(p_id uuid,p_recipe uuid,p_warehouse uuid,p_count integer,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_count IS NULL OR p_count NOT BETWEEN 1 AND 1000 OR p_id IS NULL OR p_recipe IS NULL OR p_warehouse IS NULL THEN
    RAISE EXCEPTION 'Selecciona receta, almacén y cantidad de tandas.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(6, hashtext(p_id::text));
  INSERT INTO public.friozo_production_orders(id,recipe_id,warehouse_id,batch_count,created_by)
  VALUES (p_id,p_recipe,p_warehouse,p_count,p_actor) ON CONFLICT (id) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.friozo_production_orders
                 WHERE id = p_id AND (recipe_id,warehouse_id,batch_count,created_by)
                   = (p_recipe,p_warehouse,p_count,p_actor)) THEN
    RAISE EXCEPTION 'El identificador corresponde a otra orden de producción.' USING ERRCODE = '23505';
  END IF;
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_cancel_production(p_id uuid,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  UPDATE public.friozo_production_orders SET state = 'cancelled', closed_at = now(), closed_by = p_actor
  WHERE id = p_id AND state = 'planned';
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.friozo_production_orders WHERE id = p_id AND state = 'cancelled' AND closed_by = p_actor) THEN
    RAISE EXCEPTION 'Solo se puede cancelar una orden planificada.' USING ERRCODE = '22023';
  END IF;
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_complete_production(
  p_id uuid,p_lot text,p_expiry date,p_yield numeric,p_extra_cost numeric,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  job public.friozo_production_orders;
  formula public.friozo_recipes;
  move public.friozo_stock_movements;
  material record;
  batch_lot record;
  needed numeric;
  taken numeric;
  total_cost numeric := 0;
  unit_price numeric;
  today_lima date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_lot IS NULL OR p_lot !~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'
     OR p_extra_cost IS NULL OR p_extra_cost < 0
     OR p_extra_cost > 1000000000 OR p_extra_cost <> round(p_extra_cost,4) THEN
    RAISE EXCEPTION 'Comprueba el código de lote, vencimiento y costo adicional.' USING ERRCODE = '22023';
  END IF;
  -- Serializa procesos que pueden tocar varios lotes dentro de la misma transacción.
  PERFORM pg_advisory_xact_lock(9, 1);
  SELECT * INTO job FROM public.friozo_production_orders WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR job.state = 'cancelled' THEN
    RAISE EXCEPTION 'La orden no existe o está cancelada.' USING ERRCODE = '22023';
  END IF;
  IF job.state = 'completed' THEN
    IF (job.actual_yield,job.additional_cost,job.closed_by) IS DISTINCT FROM (p_yield,p_extra_cost,p_actor)
       OR NOT EXISTS (SELECT 1 FROM public.friozo_stock_movements m JOIN public.friozo_stock_lots lot ON lot.id = m.lot_id
                      WHERE m.id = job.output_movement_id AND lot.code = p_lot AND lot.expires_on IS NOT DISTINCT FROM p_expiry)
    THEN RAISE EXCEPTION 'La orden ya fue elaborada con otros datos.' USING ERRCODE = '23505'; END IF;
    RETURN job.id;
  END IF;
  IF p_expiry < today_lima THEN
    RAISE EXCEPTION 'El vencimiento del nuevo lote debe ser de hoy o posterior.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO formula FROM public.friozo_recipes WHERE id = job.recipe_id;
  IF NOT public.friozo_supply_quantity(formula.output_item_id,p_yield) THEN
    RAISE EXCEPTION 'Indica el rendimiento real en la unidad del artículo.' USING ERRCODE = '22023';
  END IF;
  FOR material IN SELECT item_id, quantity FROM public.friozo_recipe_materials WHERE recipe_id = formula.id ORDER BY item_id
  LOOP
    needed := material.quantity * job.batch_count;
    FOR batch_lot IN
      SELECT lot.code, cost.unit_cost, balance.quantity
      FROM public.friozo_stock_lots lot
      JOIN public.friozo_stock_balances balance ON balance.lot_id = lot.id
      JOIN public.friozo_lot_costs cost ON cost.lot_id = lot.id
      WHERE lot.item_id = material.item_id AND balance.warehouse_id = job.warehouse_id
        AND balance.quantity > 0 AND (lot.expires_on IS NULL OR lot.expires_on >= today_lima)
      ORDER BY lot.expires_on NULLS LAST, lot.code
    LOOP
      taken := least(needed,batch_lot.quantity);
      SELECT * INTO move FROM public.friozo_record_stock_movement(gen_random_uuid(),'salida',material.item_id,
        batch_lot.code,NULL,job.warehouse_id,NULL,taken,'Producción ' || job.id,p_actor);
      INSERT INTO public.friozo_production_consumptions(movement_id,production_id,unit_cost) VALUES (move.id,job.id,batch_lot.unit_cost);
      total_cost := total_cost + taken * batch_lot.unit_cost;
      needed := needed - taken;
      EXIT WHEN needed = 0;
    END LOOP;
    IF needed > 0 THEN
      RAISE EXCEPTION 'No hay existencias valorizadas y vigentes suficientes para completar la orden.' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  unit_price := round((total_cost + p_extra_cost) / p_yield, 6);
  SELECT * INTO move FROM public.friozo_record_stock_movement(gen_random_uuid(),'entrada',formula.output_item_id,
    p_lot,p_expiry,NULL,job.warehouse_id,p_yield,'Producción ' || job.id,p_actor);
  PERFORM public.friozo_set_lot_cost(move.lot_id,move.id,unit_price,true);
  UPDATE public.friozo_production_orders SET state = 'completed', closed_at = now(), closed_by = p_actor,
    output_movement_id = move.id, actual_yield = p_yield, materials_cost = round(total_cost,6),
    additional_cost = p_extra_cost, unit_cost = unit_price WHERE id = job.id;
  RETURN job.id;
END;
$$;

REVOKE ALL ON FUNCTION
  public.friozo_create_purchase(uuid,uuid,uuid,text,jsonb,uuid),
  public.friozo_receive_purchase(uuid,uuid,text,date,numeric,text,uuid),
  public.friozo_cancel_purchase(uuid,uuid),
  public.friozo_create_recipe(uuid,uuid,text,numeric,jsonb,uuid),
  public.friozo_plan_production(uuid,uuid,uuid,integer,uuid),
  public.friozo_cancel_production(uuid,uuid),
  public.friozo_complete_production(uuid,text,date,numeric,numeric,uuid)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.friozo_create_purchase(uuid,uuid,uuid,text,jsonb,uuid),
  public.friozo_receive_purchase(uuid,uuid,text,date,numeric,text,uuid),
  public.friozo_cancel_purchase(uuid,uuid),
  public.friozo_create_recipe(uuid,uuid,text,numeric,jsonb,uuid),
  public.friozo_plan_production(uuid,uuid,uuid,integer,uuid),
  public.friozo_cancel_production(uuid,uuid),
  public.friozo_complete_production(uuid,text,date,numeric,numeric,uuid)
TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
