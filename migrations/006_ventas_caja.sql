BEGIN;

CREATE TABLE public.friozo_sale_prices (
  id uuid PRIMARY KEY,
  item_id uuid NOT NULL REFERENCES public.friozo_stock_items(id),
  channel text NOT NULL CHECK (channel IN ('minorista','mayorista')),
  min_quantity numeric(14,3) NOT NULL CHECK (min_quantity > 0),
  price_cents bigint NOT NULL CHECK (price_cents BETWEEN 1 AND 10000000000),
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX friozo_sale_price_current_idx ON public.friozo_sale_prices(item_id,channel,min_quantity,created_at DESC,id DESC);

CREATE TABLE public.friozo_pos_shifts (
  id uuid PRIMARY KEY,
  warehouse_id uuid NOT NULL REFERENCES public.friozo_warehouses(id),
  opened_by uuid NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  opening_cents bigint NOT NULL CHECK (opening_cents BETWEEN 0 AND 10000000000),
  closed_by uuid,
  closed_at timestamptz,
  counted_cents bigint CHECK (counted_cents BETWEEN 0 AND 10000000000),
  expected_cents bigint CHECK (expected_cents >= 0),
  close_note text CHECK (char_length(btrim(close_note)) BETWEEN 1 AND 180),
  CHECK (
    (closed_at IS NULL AND closed_by IS NULL AND counted_cents IS NULL AND expected_cents IS NULL AND close_note IS NULL)
    OR (closed_at IS NOT NULL AND closed_by IS NOT NULL AND counted_cents IS NOT NULL AND expected_cents IS NOT NULL AND close_note IS NOT NULL)
  )
);
CREATE UNIQUE INDEX friozo_open_pos_shift_idx ON public.friozo_pos_shifts(warehouse_id) WHERE closed_at IS NULL;

CREATE TABLE public.friozo_stock_sales (
  id uuid PRIMARY KEY,
  shift_id uuid NOT NULL REFERENCES public.friozo_pos_shifts(id),
  channel text NOT NULL CHECK (channel IN ('minorista','mayorista')),
  method text NOT NULL CHECK (method IN ('Efectivo','Yape','Plin','Transferencia','Tarjeta','Crédito')),
  account_id uuid REFERENCES public.friozo_credit_accounts(id),
  receivable_id uuid UNIQUE REFERENCES public.friozo_receivables(id),
  due_on date,
  reference text NOT NULL CHECK (char_length(btrim(reference)) BETWEEN 1 AND 100),
  total_cents bigint NOT NULL CHECK (total_cents BETWEEN 1 AND 10000000000),
  cost_cents bigint NOT NULL CHECK (cost_cents >= 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((method='Crédito' AND account_id IS NOT NULL AND receivable_id IS NOT NULL AND due_on IS NOT NULL)
      OR (method<>'Crédito' AND account_id IS NULL AND receivable_id IS NULL AND due_on IS NULL))
);
CREATE INDEX friozo_stock_sales_shift_idx ON public.friozo_stock_sales(shift_id,created_at DESC,id);

CREATE TABLE public.friozo_stock_sale_lines (
  sale_id uuid NOT NULL REFERENCES public.friozo_stock_sales(id) DEFERRABLE INITIALLY DEFERRED,
  item_id uuid NOT NULL REFERENCES public.friozo_stock_items(id),
  price_id uuid NOT NULL REFERENCES public.friozo_sale_prices(id),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  price_cents bigint NOT NULL CHECK (price_cents > 0),
  total_cents bigint NOT NULL CHECK (total_cents > 0),
  cost numeric(24,6) NOT NULL CHECK (cost >= 0),
  PRIMARY KEY (sale_id,item_id)
);

CREATE TABLE public.friozo_sale_consumptions (
  movement_id uuid PRIMARY KEY REFERENCES public.friozo_stock_movements(id),
  sale_id uuid NOT NULL REFERENCES public.friozo_stock_sales(id) DEFERRABLE INITIALLY DEFERRED,
  unit_cost numeric(24,6) NOT NULL CHECK (unit_cost >= 0)
);
CREATE INDEX friozo_sale_consumptions_sale_idx ON public.friozo_sale_consumptions(sale_id);

CREATE TABLE public.friozo_pos_credit_collections (
  payment_id uuid PRIMARY KEY REFERENCES public.friozo_credit_payments(id),
  shift_id uuid NOT NULL REFERENCES public.friozo_pos_shifts(id),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX friozo_pos_credit_shift_idx ON public.friozo_pos_credit_collections(shift_id);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['friozo_sale_prices','friozo_pos_shifts','friozo_stock_sales','friozo_stock_sale_lines','friozo_sale_consumptions','friozo_pos_credit_collections'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',relation);
    EXECUTE format('GRANT SELECT ON public.%I TO service_role',relation);
  END LOOP;
END;
$$;
GRANT INSERT (id,warehouse_id,opened_by,opening_cents) ON public.friozo_pos_shifts TO service_role;

CREATE VIEW public.friozo_current_sale_prices WITH (security_invoker=true) AS
SELECT DISTINCT ON (item_id,channel,min_quantity)
 id,item_id,channel,min_quantity,price_cents,enabled,created_by,created_at
FROM public.friozo_sale_prices
ORDER BY item_id,channel,min_quantity,created_at DESC,id DESC;

CREATE VIEW public.friozo_pos_shift_summary WITH (security_invoker=true) AS
SELECT shift.*,w.code AS warehouse_code,w.name AS warehouse_name,
  totals.sold_cents,totals.cost_cents,totals.credit_cents,totals.paid_cents,
  collections.recovered_cents,
  coalesce(shift.expected_cents,shift.opening_cents+totals.cash_cents+collections.cash_cents) AS cash_expected_cents
FROM public.friozo_pos_shifts shift
JOIN public.friozo_warehouses w ON w.id=shift.warehouse_id
CROSS JOIN LATERAL (
  SELECT coalesce(sum(total_cents),0)::bigint AS sold_cents,
    coalesce(sum(cost_cents),0)::bigint AS cost_cents,
    coalesce(sum(total_cents) FILTER (WHERE method='Crédito'),0)::bigint AS credit_cents,
    coalesce(sum(total_cents) FILTER (WHERE method<>'Crédito'),0)::bigint AS paid_cents,
    coalesce(sum(total_cents) FILTER (WHERE method='Efectivo'),0)::bigint AS cash_cents
  FROM public.friozo_stock_sales WHERE shift_id=shift.id
) totals
CROSS JOIN LATERAL (
  SELECT coalesce(sum(p.amount_cents),0)::bigint AS recovered_cents,
    coalesce(sum(p.amount_cents) FILTER (WHERE p.method='Efectivo'),0)::bigint AS cash_cents
  FROM public.friozo_pos_credit_collections c JOIN public.friozo_credit_payments p ON p.id=c.payment_id
  WHERE c.shift_id=shift.id
) collections;
REVOKE ALL ON public.friozo_current_sale_prices,public.friozo_pos_shift_summary FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.friozo_current_sale_prices,public.friozo_pos_shift_summary TO service_role;

CREATE FUNCTION public.friozo_protect_pos_debt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.voided_at IS NOT NULL AND OLD.voided_at IS NULL
      AND EXISTS (SELECT 1 FROM public.friozo_stock_sales WHERE receivable_id=OLD.id) THEN
    RAISE EXCEPTION 'La deuda pertenece a una venta con salida de inventario. Su reversión requiere conciliar esa venta.'
      USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.friozo_protect_pos_debt() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER friozo_protect_pos_debt BEFORE UPDATE OF voided_at ON public.friozo_receivables
FOR EACH ROW EXECUTE FUNCTION public.friozo_protect_pos_debt();

CREATE FUNCTION public.friozo_record_sale_price(
 p_id uuid,p_item uuid,p_channel text,p_min numeric,p_price bigint,p_enabled boolean,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_id IS NULL OR p_channel IS NULL OR p_channel NOT IN ('minorista','mayorista')
    OR NOT public.friozo_supply_quantity(p_item,p_min)
    OR p_price IS NULL OR p_price NOT BETWEEN 1 AND 10000000000 OR p_enabled IS NULL
 THEN RAISE EXCEPTION 'Comprueba artículo, mínimo y tarifa.' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(19,hashtext(p_id::text));
 PERFORM 1 FROM public.friozo_stock_items WHERE id=p_item FOR NO KEY UPDATE;
 INSERT INTO public.friozo_sale_prices(id,item_id,channel,min_quantity,price_cents,enabled,created_by)
 VALUES (p_id,p_item,p_channel,p_min,p_price,p_enabled,p_actor) ON CONFLICT(id) DO NOTHING;
 IF NOT EXISTS (SELECT 1 FROM public.friozo_sale_prices WHERE id=p_id AND
   (item_id,channel,min_quantity,price_cents,enabled,created_by)=(p_item,p_channel,p_min,p_price,p_enabled,p_actor))
 THEN RAISE EXCEPTION 'El identificador corresponde a otra tarifa.' USING ERRCODE='23505'; END IF;
 RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_sell_stock(
  p_id uuid,p_shift uuid,p_channel text,p_method text,p_account uuid,p_due date,p_reference text,p_lines jsonb,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  sale public.friozo_stock_sales;
  current_shift public.friozo_pos_shifts;
  tariff public.friozo_current_sale_prices;
  line record;
  lot record;
  movement public.friozo_stock_movements;
  remaining numeric;
  taken numeric;
  row_cost numeric;
  gross bigint := 0;
  prime_cost numeric := 0;
  line_total bigint;
  debt uuid;
  lima date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_shift IS NULL OR p_channel IS NULL OR p_channel NOT IN ('minorista','mayorista')
     OR p_method IS NULL OR p_method NOT IN ('Efectivo','Yape','Plin','Transferencia','Tarjeta','Crédito')
     OR (p_method='Crédito' AND (p_account IS NULL OR p_due IS NULL))
     OR (p_method<>'Crédito' AND (p_account IS NOT NULL OR p_due IS NOT NULL))
     OR nullif(btrim(p_reference),'') IS NULL OR char_length(p_reference)>100
     OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Completa el canal, medio de pago, referencia y artículos.' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'Registra de 1 a 40 artículos.' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(17,hashtext(p_id::text));
  SELECT * INTO sale FROM public.friozo_stock_sales WHERE id=p_id;
  IF FOUND THEN
    IF (sale.shift_id,sale.channel,sale.method,sale.account_id,sale.due_on,sale.reference,sale.created_by)
       IS DISTINCT FROM (p_shift,p_channel,p_method,p_account,p_due,btrim(p_reference),p_actor)
       OR (SELECT count(*) FROM public.friozo_stock_sale_lines WHERE sale_id=p_id)<>jsonb_array_length(p_lines)
       OR EXISTS (
         (SELECT item_id,quantity FROM jsonb_to_recordset(p_lines) AS l(item_id uuid,quantity numeric))
         EXCEPT ALL
         (SELECT item_id,quantity FROM public.friozo_stock_sale_lines WHERE sale_id=p_id)
       ) THEN
      RAISE EXCEPTION 'El identificador corresponde a otra venta.' USING ERRCODE='23505';
    END IF;
    RETURN p_id;
  END IF;
  IF p_due<lima THEN RAISE EXCEPTION 'Indica un vencimiento igual o posterior a hoy.' USING ERRCODE='22023'; END IF;
  SELECT * INTO current_shift FROM public.friozo_pos_shifts WHERE id=p_shift FOR UPDATE;
  IF NOT FOUND OR current_shift.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Abre un turno de caja para registrar la venta.' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(9,1);
  FOR line IN SELECT * FROM jsonb_to_recordset(p_lines) AS l(item_id uuid,quantity numeric) ORDER BY item_id LOOP
    IF NOT public.friozo_supply_quantity(line.item_id,line.quantity) THEN
      RAISE EXCEPTION 'Revisa la cantidad o unidad del artículo.' USING ERRCODE='22023';
    END IF;
    SELECT * INTO tariff FROM public.friozo_current_sale_prices WHERE item_id=line.item_id AND channel=p_channel AND min_quantity<=line.quantity AND enabled
    ORDER BY min_quantity DESC LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Al menos un artículo no alcanza el mínimo o no tiene tarifa para el canal elegido.' USING ERRCODE='22023';
    END IF;
    remaining := line.quantity;
    row_cost := 0;
    FOR lot IN
      SELECT l.code,c.unit_cost,b.quantity
      FROM public.friozo_stock_lots l JOIN public.friozo_stock_balances b ON b.lot_id=l.id
      JOIN public.friozo_lot_costs c ON c.lot_id=l.id
      WHERE l.item_id=line.item_id AND b.warehouse_id=current_shift.warehouse_id AND b.quantity>0
        AND (l.expires_on IS NULL OR l.expires_on>=lima)
      ORDER BY l.expires_on NULLS LAST,l.code
    LOOP
      taken := least(remaining,lot.quantity);
      SELECT * INTO movement FROM public.friozo_record_stock_movement(gen_random_uuid(),'salida',line.item_id,
        lot.code,NULL,current_shift.warehouse_id,NULL,taken,'Venta '||p_id,p_actor);
      INSERT INTO public.friozo_sale_consumptions (movement_id,sale_id,unit_cost) VALUES (movement.id,p_id,lot.unit_cost);
      row_cost := row_cost + taken * lot.unit_cost;
      remaining := remaining - taken;
      EXIT WHEN remaining=0;
    END LOOP;
    IF remaining>0 THEN
      RAISE EXCEPTION 'La venta supera el stock valorizado y vigente del almacén.' USING ERRCODE='22023';
    END IF;
    line_total := round(tariff.price_cents * line.quantity)::bigint;
    IF line_total<1 THEN RAISE EXCEPTION 'Una línea debe valer al menos un céntimo.' USING ERRCODE='22023'; END IF;
    gross := gross + line_total;
    IF gross>10000000000 THEN RAISE EXCEPTION 'La venta supera el importe permitido.' USING ERRCODE='22023'; END IF;
    prime_cost := prime_cost+row_cost;
    INSERT INTO public.friozo_stock_sale_lines(sale_id,item_id,price_id,quantity,price_cents,total_cents,cost)
    VALUES (p_id,line.item_id,tariff.id,line.quantity,tariff.price_cents,line_total,round(row_cost,6));
  END LOOP;
  IF p_method='Crédito' THEN
    debt := public.friozo_open_receivable(p_id,p_account,'POS-'||upper(replace(p_id::text,'-','')),lima,p_due,gross,p_actor);
  END IF;
  INSERT INTO public.friozo_stock_sales(id,shift_id,channel,method,account_id,receivable_id,due_on,reference,total_cents,cost_cents,created_by)
  VALUES (p_id,p_shift,p_channel,p_method,p_account,debt,p_due,btrim(p_reference),gross,round(prime_cost*100)::bigint,p_actor);
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_collect_at_pos(
  p_id uuid,p_shift uuid,p_receivable uuid,p_reference text,p_amount bigint,p_method text,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE linked_shift uuid;
DECLARE current_shift public.friozo_pos_shifts;
DECLARE returned uuid;
DECLARE payment_day date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_shift IS NULL THEN RAISE EXCEPTION 'Selecciona un turno y una deuda.' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(18,hashtext(p_id::text));
  SELECT shift_id INTO linked_shift FROM public.friozo_pos_credit_collections WHERE payment_id=p_id;
  IF FOUND THEN
    IF linked_shift<>p_shift THEN RAISE EXCEPTION 'El abono pertenece a otro turno.' USING ERRCODE='23505'; END IF;
    SELECT received_on INTO payment_day FROM public.friozo_credit_payments WHERE id=p_id;
    RETURN public.friozo_apply_credit_payment(p_id,p_receivable,p_reference,p_amount,p_method,payment_day,p_actor);
  END IF;
  SELECT * INTO current_shift FROM public.friozo_pos_shifts WHERE id=p_shift FOR UPDATE;
  IF NOT FOUND OR current_shift.closed_at IS NOT NULL THEN RAISE EXCEPTION 'Abre un turno antes de cobrar.' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(14,hashtext(p_id::text));
  IF EXISTS (SELECT 1 FROM public.friozo_credit_payments WHERE id=p_id) THEN
    RAISE EXCEPTION 'El abono ya fue registrado fuera de este turno.' USING ERRCODE='23505';
  END IF;
  returned := public.friozo_apply_credit_payment(p_id,p_receivable,p_reference,p_amount,p_method,payment_day,p_actor);
  INSERT INTO public.friozo_pos_credit_collections(payment_id,shift_id,created_by) VALUES (returned,p_shift,p_actor);
  RETURN returned;
END;
$$;

CREATE FUNCTION public.friozo_close_pos(p_id uuid,p_counted bigint,p_note text,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE previous public.friozo_pos_shifts;
DECLARE target bigint;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_counted IS NULL OR p_counted NOT BETWEEN 0 AND 10000000000
     OR nullif(btrim(p_note),'') IS NULL OR char_length(p_note)>180 THEN
    RAISE EXCEPTION 'Indica el efectivo contado y el motivo o referencia del cierre.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO previous FROM public.friozo_pos_shifts WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El turno no existe.' USING ERRCODE='22023'; END IF;
  IF previous.closed_at IS NOT NULL THEN
    IF (previous.counted_cents,previous.close_note,previous.closed_by) IS DISTINCT FROM (p_counted,btrim(p_note),p_actor)
    THEN RAISE EXCEPTION 'Este turno ya fue cerrado con otros datos.' USING ERRCODE='23505'; END IF;
    RETURN p_id;
  END IF;
  SELECT cash_expected_cents INTO target FROM public.friozo_pos_shift_summary WHERE id=p_id;
  UPDATE public.friozo_pos_shifts SET closed_at=now(),closed_by=p_actor,counted_cents=p_counted,expected_cents=target,close_note=btrim(p_note)
    WHERE id=p_id;
  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.friozo_sell_stock(uuid,uuid,text,text,uuid,date,text,jsonb,uuid),
 public.friozo_collect_at_pos(uuid,uuid,uuid,text,bigint,text,uuid),public.friozo_close_pos(uuid,bigint,text,uuid),
 public.friozo_record_sale_price(uuid,uuid,text,numeric,bigint,boolean,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.friozo_sell_stock(uuid,uuid,text,text,uuid,date,text,jsonb,uuid),
 public.friozo_collect_at_pos(uuid,uuid,uuid,text,bigint,text,uuid),public.friozo_close_pos(uuid,bigint,text,uuid),
 public.friozo_record_sale_price(uuid,uuid,text,numeric,bigint,boolean,uuid)
 TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
