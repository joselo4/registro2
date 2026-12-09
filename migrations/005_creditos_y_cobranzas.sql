BEGIN;

CREATE TABLE public.friozo_credit_accounts (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  phone text CHECK (phone ~ '^\+?[0-9]{7,15}$'),
  limit_cents bigint NOT NULL CHECK (limit_cents BETWEEN 0 AND 10000000000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.friozo_credit_limit_events (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.friozo_credit_accounts(id),
  previous_cents bigint NOT NULL,
  next_cents bigint NOT NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 180),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.friozo_receivables (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.friozo_credit_accounts(id),
  reference text UNIQUE NOT NULL CHECK (char_length(btrim(reference)) BETWEEN 1 AND 80),
  issued_on date NOT NULL,
  due_on date NOT NULL CHECK (due_on >= issued_on),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 10000000000),
  paid_cents bigint NOT NULL DEFAULT 0 CHECK (paid_cents BETWEEN 0 AND amount_cents),
  balance_cents bigint GENERATED ALWAYS AS (CASE WHEN voided_at IS NULL THEN amount_cents-paid_cents ELSE 0 END) STORED,
  voided_at timestamptz,
  voided_by uuid,
  void_reason text CHECK (char_length(btrim(void_reason)) BETWEEN 1 AND 180),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL AND paid_cents = 0))
);
CREATE INDEX friozo_credit_pending_idx ON public.friozo_receivables(account_id,due_on) WHERE voided_at IS NULL;

CREATE TABLE public.friozo_credit_payments (
  id uuid PRIMARY KEY,
  receivable_id uuid NOT NULL REFERENCES public.friozo_receivables(id),
  reference text NOT NULL CHECK (char_length(btrim(reference)) BETWEEN 1 AND 80),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 10000000000),
  method text NOT NULL CHECK (method IN ('Efectivo','Yape','Plin','Transferencia','Tarjeta','Otro')),
  received_on date NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (receivable_id,method,reference)
);
CREATE INDEX friozo_credit_payments_receivable_idx ON public.friozo_credit_payments(receivable_id,received_on DESC,id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['friozo_credit_accounts','friozo_credit_limit_events','friozo_receivables','friozo_credit_payments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role',name);
    EXECUTE format('GRANT SELECT ON public.%I TO service_role',name);
  END LOOP;
END;
$$;
GRANT INSERT (id,code,name,phone,limit_cents,created_by) ON public.friozo_credit_accounts TO service_role;

CREATE VIEW public.friozo_credit_balances WITH (security_invoker=true) AS
SELECT a.id,a.code,a.name,a.phone,a.limit_cents,
  coalesce(sum(r.amount_cents-r.paid_cents),0)::bigint AS outstanding_cents,
  coalesce(sum(r.amount_cents-r.paid_cents)
    FILTER (WHERE r.due_on < (now() AT TIME ZONE 'America/Lima')::date),0)::bigint AS overdue_cents
FROM public.friozo_credit_accounts a
LEFT JOIN public.friozo_receivables r ON r.account_id=a.id AND r.voided_at IS NULL AND r.amount_cents > r.paid_cents
GROUP BY a.id,a.code,a.name,a.phone,a.limit_cents;
REVOKE ALL ON public.friozo_credit_balances FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.friozo_credit_balances TO service_role;

CREATE FUNCTION public.friozo_open_receivable(
  p_id uuid,p_account uuid,p_reference text,p_issued date,p_due date,p_amount bigint,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE account_limit bigint;
DECLARE outstanding bigint;
DECLARE existing public.friozo_receivables;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_account IS NULL OR nullif(btrim(p_reference),'') IS NULL OR char_length(p_reference)>80
     OR p_issued IS NULL OR p_due IS NULL OR p_due < p_issued OR p_issued > (now() AT TIME ZONE 'America/Lima')::date
     OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 10000000000 THEN
    RAISE EXCEPTION 'Comprueba la referencia, las fechas y el importe.' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(13,hashtext(p_id::text));
  SELECT * INTO existing FROM public.friozo_receivables WHERE id=p_id;
  IF FOUND THEN
    IF (existing.account_id,existing.reference,existing.issued_on,existing.due_on,existing.amount_cents,existing.created_by)
      IS DISTINCT FROM (p_account,upper(btrim(p_reference)),p_issued,p_due,p_amount,p_actor) THEN
      RAISE EXCEPTION 'El identificador corresponde a otra deuda.' USING ERRCODE='23505';
    END IF;
    RETURN p_id;
  END IF;
  SELECT limit_cents INTO account_limit FROM public.friozo_credit_accounts WHERE id=p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta de crédito no existe.' USING ERRCODE='22023'; END IF;
  SELECT coalesce(sum(amount_cents-paid_cents),0) INTO outstanding FROM public.friozo_receivables
    WHERE account_id=p_account AND voided_at IS NULL;
  IF outstanding + p_amount > account_limit THEN RAISE EXCEPTION 'La operación excede el límite de crédito.' USING ERRCODE='22023'; END IF;
  INSERT INTO public.friozo_receivables(id,account_id,reference,issued_on,due_on,amount_cents,created_by)
  VALUES (p_id,p_account,upper(btrim(p_reference)),p_issued,p_due,p_amount,p_actor);
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_apply_credit_payment(
  p_id uuid,p_receivable uuid,p_reference text,p_amount bigint,p_method text,p_received date,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE row_debt public.friozo_receivables;
DECLARE existing public.friozo_credit_payments;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_receivable IS NULL OR nullif(btrim(p_reference),'') IS NULL OR char_length(p_reference)>80
     OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 10000000000 OR p_method IS NULL
     OR p_method NOT IN ('Efectivo','Yape','Plin','Transferencia','Tarjeta','Otro')
     OR p_received IS NULL OR p_received > (now() AT TIME ZONE 'America/Lima')::date THEN
    RAISE EXCEPTION 'Comprueba el importe, el método y la fecha del abono.' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(14,hashtext(p_id::text));
  SELECT * INTO existing FROM public.friozo_credit_payments WHERE id=p_id;
  IF FOUND THEN
    IF (existing.receivable_id,existing.reference,existing.amount_cents,existing.method,existing.received_on,existing.created_by)
      IS DISTINCT FROM (p_receivable,upper(btrim(p_reference)),p_amount,p_method,p_received,p_actor) THEN
      RAISE EXCEPTION 'El identificador corresponde a otro abono.' USING ERRCODE='23505';
    END IF;
    RETURN p_id;
  END IF;
  SELECT * INTO row_debt FROM public.friozo_receivables WHERE id=p_receivable FOR UPDATE;
  IF NOT FOUND OR row_debt.voided_at IS NOT NULL OR p_received < row_debt.issued_on
    OR p_amount > row_debt.amount_cents-row_debt.paid_cents THEN
    RAISE EXCEPTION 'La deuda no acepta ese abono o el importe supera el saldo.' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.friozo_credit_payments(id,receivable_id,reference,amount_cents,method,received_on,created_by)
  VALUES (p_id,p_receivable,upper(btrim(p_reference)),p_amount,p_method,p_received,p_actor);
  UPDATE public.friozo_receivables SET paid_cents=paid_cents+p_amount WHERE id=p_receivable;
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_change_credit_limit(p_id uuid,p_account uuid,p_limit bigint,p_note text,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior_limit bigint;
DECLARE outstanding bigint;
DECLARE existing public.friozo_credit_limit_events;
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR p_account IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 0 AND 10000000000
     OR nullif(btrim(p_note),'') IS NULL OR char_length(p_note)>180 THEN
    RAISE EXCEPTION 'Indica el nuevo límite de crédito y un motivo.' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(15,hashtext(p_id::text));
  SELECT * INTO existing FROM public.friozo_credit_limit_events WHERE id=p_id;
  IF FOUND THEN
    IF (existing.account_id,existing.next_cents,existing.reason,existing.created_by)
      IS DISTINCT FROM (p_account,p_limit,btrim(p_note),p_actor) THEN
      RAISE EXCEPTION 'El identificador corresponde a otro cambio de límite.' USING ERRCODE='23505';
    END IF;
    RETURN p_id;
  END IF;
  SELECT limit_cents INTO prior_limit FROM public.friozo_credit_accounts WHERE id=p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta de crédito no existe.' USING ERRCODE='22023'; END IF;
  SELECT coalesce(sum(amount_cents-paid_cents),0) INTO outstanding FROM public.friozo_receivables
    WHERE account_id=p_account AND voided_at IS NULL;
  IF p_limit < outstanding THEN RAISE EXCEPTION 'El nuevo límite es inferior a la deuda pendiente.' USING ERRCODE='22023'; END IF;
  UPDATE public.friozo_credit_accounts SET limit_cents=p_limit WHERE id=p_account;
  INSERT INTO public.friozo_credit_limit_events(id,account_id,previous_cents,next_cents,reason,created_by)
  VALUES (p_id,p_account,prior_limit,p_limit,btrim(p_note),p_actor);
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_void_receivable(p_id uuid,p_note text,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM public.friozo_supply_require_actor(p_actor);
  IF p_id IS NULL OR nullif(btrim(p_note),'') IS NULL OR char_length(p_note)>180 THEN
    RAISE EXCEPTION 'Indica la referencia y el motivo de anulación.' USING ERRCODE='22023';
  END IF;
  UPDATE public.friozo_receivables SET voided_at=now(),voided_by=p_actor,void_reason=btrim(p_note)
    WHERE id=p_id AND voided_at IS NULL AND paid_cents=0;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.friozo_receivables
     WHERE id=p_id AND voided_by=p_actor AND void_reason=btrim(p_note)) THEN
    RAISE EXCEPTION 'Solo se pueden anular deudas sin abonos registrados.' USING ERRCODE='22023';
  END IF;
  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.friozo_open_receivable(uuid,uuid,text,date,date,bigint,uuid),
  public.friozo_apply_credit_payment(uuid,uuid,text,bigint,text,date,uuid),
  public.friozo_change_credit_limit(uuid,uuid,bigint,text,uuid),public.friozo_void_receivable(uuid,text,uuid)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.friozo_open_receivable(uuid,uuid,text,date,date,bigint,uuid),
  public.friozo_apply_credit_payment(uuid,uuid,text,bigint,text,date,uuid),
  public.friozo_change_credit_limit(uuid,uuid,bigint,text,uuid),public.friozo_void_receivable(uuid,text,uuid)
TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
