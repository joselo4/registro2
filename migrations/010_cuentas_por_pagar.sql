BEGIN;

CREATE TABLE public.friozo_supplier_invoices (
 id uuid PRIMARY KEY,
 purchase_id uuid NOT NULL REFERENCES public.friozo_purchase_orders(id),
 supplier_id uuid NOT NULL REFERENCES public.friozo_suppliers(id),
 reference text NOT NULL CHECK(char_length(btrim(reference)) BETWEEN 1 AND 80),
 issued_on date NOT NULL,
 due_on date NOT NULL CHECK(due_on>=issued_on),
 expected_cents bigint NOT NULL CHECK(expected_cents>=0),
 amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 1 AND 10000000000),
 balance_cents bigint GENERATED ALWAYS AS (amount_cents-paid_cents) STORED,
 paid_cents bigint NOT NULL DEFAULT 0 CHECK(paid_cents BETWEEN 0 AND amount_cents),
 reconciled_at timestamptz,
 reconciled_by uuid,
 discrepancy_note text CHECK(char_length(btrim(discrepancy_note)) BETWEEN 1 AND 180),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid NOT NULL,
 UNIQUE(supplier_id,reference),
 CHECK((reconciled_at IS NULL)=(reconciled_by IS NULL))
);

CREATE TABLE public.friozo_supplier_invoice_receipts (
 invoice_id uuid NOT NULL REFERENCES public.friozo_supplier_invoices(id),
 receipt_id uuid UNIQUE NOT NULL REFERENCES public.friozo_purchase_receipts(id),
 PRIMARY KEY(invoice_id,receipt_id)
);

CREATE TABLE public.friozo_supplier_payments (
 id uuid PRIMARY KEY,
 invoice_id uuid NOT NULL REFERENCES public.friozo_supplier_invoices(id),
 reference text NOT NULL CHECK(char_length(btrim(reference)) BETWEEN 1 AND 80),
 amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 1 AND 10000000000),
 method text NOT NULL CHECK(method IN ('Efectivo','Yape','Plin','Transferencia','Tarjeta','Otro')),
 paid_on date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid NOT NULL,
 UNIQUE(invoice_id,reference)
);
CREATE INDEX friozo_supplier_payments_order_idx ON public.friozo_supplier_payments(invoice_id,paid_on DESC,id);
CREATE INDEX friozo_supplier_invoices_due_idx ON public.friozo_supplier_invoices(due_on,id) WHERE balance_cents>0;

DO $$
DECLARE relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY['friozo_supplier_invoices','friozo_supplier_invoice_receipts','friozo_supplier_payments'] LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',relation);
   EXECUTE format('GRANT SELECT ON public.%I TO service_role',relation);
 END LOOP;
END;
$$;

CREATE VIEW public.friozo_unbilled_receipts WITH (security_invoker=true) AS
SELECT r.id,l.purchase_id,i.name AS item,r.document,r.quantity,l.unit_cost,r.created_at,m.lot_id
FROM public.friozo_purchase_receipts r
JOIN public.friozo_purchase_lines l ON l.id=r.line_id
JOIN public.friozo_stock_items i ON i.id=l.item_id
JOIN public.friozo_stock_movements m ON m.id=r.id
WHERE NOT EXISTS(SELECT 1 FROM public.friozo_supplier_invoice_receipts issued WHERE issued.receipt_id=r.id);
REVOKE ALL ON public.friozo_unbilled_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.friozo_unbilled_receipts TO service_role;

CREATE FUNCTION public.friozo_register_supplier_invoice(
 p_id uuid,p_purchase uuid,p_reference text,p_issued date,p_due date,p_amount bigint,p_receipts uuid[],p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE purchase public.friozo_purchase_orders;
DECLARE recorded public.friozo_supplier_invoices;
DECLARE expected bigint;
DECLARE selected integer;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_id IS NULL OR p_purchase IS NULL OR nullif(btrim(p_reference),'') IS NULL OR char_length(p_reference)>80
   OR p_issued IS NULL OR p_due IS NULL OR p_issued>(now() AT TIME ZONE 'America/Lima')::date OR p_due<p_issued
   OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 10000000000 OR p_receipts IS NULL OR cardinality(p_receipts) NOT BETWEEN 1 AND 100 THEN
   RAISE EXCEPTION 'Selecciona la compra y completa la referencia, fechas y recepciones facturadas.' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(26,hashtext(p_id::text));
 SELECT * INTO recorded FROM public.friozo_supplier_invoices WHERE id=p_id;
 IF FOUND THEN
   IF (recorded.purchase_id,recorded.reference,recorded.issued_on,recorded.due_on,recorded.amount_cents,recorded.created_by)
     IS DISTINCT FROM (p_purchase,upper(btrim(p_reference)),p_issued,p_due,p_amount,p_actor)
     OR (SELECT array_agg(receipt_id ORDER BY receipt_id) FROM public.friozo_supplier_invoice_receipts WHERE invoice_id=p_id)
          IS DISTINCT FROM (SELECT array_agg(id ORDER BY id) FROM unnest(p_receipts) id)
   THEN RAISE EXCEPTION 'El identificador corresponde a otra cuenta por pagar.' USING ERRCODE='23505'; END IF;
   RETURN p_id;
 END IF;
 SELECT * INTO purchase FROM public.friozo_purchase_orders WHERE id=p_purchase FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'La compra no existe.' USING ERRCODE='22023'; END IF;
 SELECT count(*),round(coalesce(sum(quantity*unit_cost),0)*100)::bigint INTO selected,expected
 FROM public.friozo_unbilled_receipts WHERE purchase_id=p_purchase AND id=ANY(p_receipts);
 IF selected<>cardinality(p_receipts) THEN
   RAISE EXCEPTION 'Hay recepciones repetidas, facturadas o ajenas a la compra.' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.friozo_supplier_invoices(id,purchase_id,supplier_id,reference,issued_on,due_on,expected_cents,amount_cents,
   reconciled_at,reconciled_by,created_by)
 VALUES(p_id,p_purchase,purchase.supplier_id,upper(btrim(p_reference)),p_issued,p_due,expected,p_amount,
   CASE WHEN expected=p_amount THEN now() END,CASE WHEN expected=p_amount THEN p_actor END,p_actor);
 INSERT INTO public.friozo_supplier_invoice_receipts(invoice_id,receipt_id) SELECT p_id,id FROM unnest(p_receipts) id;
 RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_approve_supplier_difference(p_id uuid,p_note text,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF nullif(btrim(p_note),'') IS NULL OR char_length(p_note)>180 THEN RAISE EXCEPTION 'Registra el motivo de la diferencia.' USING ERRCODE='22023'; END IF;
 UPDATE public.friozo_supplier_invoices SET reconciled_at=now(),reconciled_by=p_actor,discrepancy_note=btrim(p_note)
 WHERE id=p_id AND reconciled_at IS NULL;
 IF NOT FOUND AND NOT EXISTS(SELECT 1 FROM public.friozo_supplier_invoices
     WHERE id=p_id AND reconciled_by=p_actor AND discrepancy_note=btrim(p_note)) THEN
   RAISE EXCEPTION 'La diferencia ya fue revisada o el documento no existe.' USING ERRCODE='22023';
 END IF;
 RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_record_supplier_payment(
 p_id uuid,p_invoice uuid,p_reference text,p_amount bigint,p_method text,p_paid date,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE previous public.friozo_supplier_payments;
DECLARE invoice public.friozo_supplier_invoices;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_id IS NULL OR p_invoice IS NULL OR nullif(btrim(p_reference),'') IS NULL OR char_length(p_reference)>80
   OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 10000000000 OR p_method IS NULL
   OR p_method NOT IN ('Efectivo','Yape','Plin','Transferencia','Tarjeta','Otro')
   OR p_paid IS NULL OR p_paid>(now() AT TIME ZONE 'America/Lima')::date THEN
   RAISE EXCEPTION 'Completa el importe y los datos del pago.' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(27,hashtext(p_id::text));
 SELECT * INTO previous FROM public.friozo_supplier_payments WHERE id=p_id;
 IF FOUND THEN
   IF (previous.invoice_id,previous.reference,previous.amount_cents,previous.method,previous.paid_on,previous.created_by)
     IS DISTINCT FROM (p_invoice,upper(btrim(p_reference)),p_amount,p_method,p_paid,p_actor) THEN
     RAISE EXCEPTION 'El identificador corresponde a otro pago.' USING ERRCODE='23505';
   END IF;
   RETURN p_id;
 END IF;
 SELECT * INTO invoice FROM public.friozo_supplier_invoices WHERE id=p_invoice FOR UPDATE;
 IF NOT FOUND OR invoice.reconciled_at IS NULL OR p_amount>invoice.balance_cents OR p_paid<invoice.issued_on THEN
   RAISE EXCEPTION 'Revisa la conciliación, la fecha de pago y el saldo pendiente.' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.friozo_supplier_payments(id,invoice_id,reference,amount_cents,method,paid_on,created_by)
 VALUES(p_id,p_invoice,upper(btrim(p_reference)),p_amount,p_method,p_paid,p_actor);
 UPDATE public.friozo_supplier_invoices SET paid_cents=paid_cents+p_amount WHERE id=p_invoice;
 RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.friozo_register_supplier_invoice(uuid,uuid,text,date,date,bigint,uuid[],uuid),
 public.friozo_approve_supplier_difference(uuid,text,uuid),public.friozo_record_supplier_payment(uuid,uuid,text,bigint,text,date,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.friozo_register_supplier_invoice(uuid,uuid,text,date,date,bigint,uuid[],uuid),
 public.friozo_approve_supplier_difference(uuid,text,uuid),public.friozo_record_supplier_payment(uuid,uuid,text,bigint,text,date,uuid)
 TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
