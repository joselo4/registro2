BEGIN;

CREATE TABLE public.friozo_growth_rules (
  id uuid PRIMARY KEY,
  points_per_sol integer NOT NULL CHECK(points_per_sol BETWEEN 1 AND 100),
  expiry_days integer NOT NULL CHECK(expiry_days BETWEEN 1 AND 1095),
  redeem_points integer NOT NULL CHECK(redeem_points BETWEEN 1 AND 10000000),
  reward_cents integer NOT NULL CHECK(reward_cents BETWEEN 1 AND 100000),
  referral_bps integer NOT NULL CHECK(referral_bps BETWEEN 0 AND 10000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.friozo_members (
  id uuid PRIMARY KEY,
  phone_key text UNIQUE NOT NULL CHECK(phone_key ~ '^[0-9]{9}$'),
  name text NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 120),
  referral_code text UNIQUE NOT NULL CHECK(referral_code ~ '^[A-Z0-9]{16}$'),
  referrer_id uuid REFERENCES public.friozo_members(id),
  consent_reference text NOT NULL CHECK(char_length(btrim(consent_reference)) BETWEEN 1 AND 180),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  CHECK(referrer_id IS DISTINCT FROM id)
);

CREATE TABLE public.friozo_growth_earnings (
  order_id text PRIMARY KEY CHECK(order_id ~ '^(PED|FIS|ORD)-[A-Z0-9-]{3,40}$'),
  member_id uuid NOT NULL REFERENCES public.friozo_members(id),
  rule_id uuid NOT NULL REFERENCES public.friozo_growth_rules(id),
  base_cents bigint NOT NULL CHECK(base_cents>0),
  points bigint NOT NULL CHECK(points>=0),
  expires_on date NOT NULL,
  commission_cents bigint NOT NULL CHECK(commission_cents>=0),
  referrer_id uuid REFERENCES public.friozo_members(id),
  reversed_at timestamptz,
  reversed_by uuid,
  reverse_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  CHECK((reversed_at IS NULL AND reversed_by IS NULL AND reverse_note IS NULL)
      OR (reversed_at IS NOT NULL AND reversed_by IS NOT NULL AND reverse_note IS NOT NULL AND char_length(btrim(reverse_note)) BETWEEN 1 AND 180))
);
CREATE INDEX friozo_growth_earnings_member_idx ON public.friozo_growth_earnings(member_id,expires_on,order_id);
CREATE INDEX friozo_growth_earnings_referrer_idx ON public.friozo_growth_earnings(referrer_id) WHERE referrer_id IS NOT NULL;

CREATE TABLE public.friozo_growth_redemptions (
  id uuid PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES public.friozo_members(id),
  coupon_code text UNIQUE NOT NULL CHECK(coupon_code ~ '^FID-[A-Z0-9]{36}$'),
  reward_cents integer NOT NULL CHECK(reward_cents>0),
  points bigint NOT NULL CHECK(points>0),
  expires_on date NOT NULL,
  used_order text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL
);
CREATE INDEX friozo_growth_redemptions_member_idx ON public.friozo_growth_redemptions(member_id,created_at DESC,id);

CREATE TABLE public.friozo_growth_spends (
  redemption_id uuid NOT NULL REFERENCES public.friozo_growth_redemptions(id),
  order_id text NOT NULL REFERENCES public.friozo_growth_earnings(order_id),
  points bigint NOT NULL CHECK(points>0),
  PRIMARY KEY(redemption_id,order_id)
);
CREATE INDEX friozo_growth_spends_order_idx ON public.friozo_growth_spends(order_id);

CREATE TABLE public.friozo_growth_payouts (
  id uuid PRIMARY KEY,
  member_id uuid NOT NULL REFERENCES public.friozo_members(id),
  reference text UNIQUE NOT NULL CHECK(char_length(btrim(reference)) BETWEEN 1 AND 80),
  amount_cents bigint NOT NULL CHECK(amount_cents>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL
);
CREATE INDEX friozo_growth_payouts_member_idx ON public.friozo_growth_payouts(member_id,created_at DESC,id);

DO $$
DECLARE relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY['friozo_growth_rules','friozo_members','friozo_growth_earnings','friozo_growth_redemptions','friozo_growth_spends','friozo_growth_payouts'] LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',relation);
   EXECUTE format('GRANT SELECT ON public.%I TO service_role',relation);
 END LOOP;
END;
$$;
GRANT INSERT (id,points_per_sol,expiry_days,redeem_points,reward_cents,referral_bps,created_by) ON public.friozo_growth_rules TO service_role;

CREATE VIEW public.friozo_growth_member_summary WITH (security_invoker=true) AS
SELECT m.id,m.name,m.phone_key,m.referral_code,m.referrer_id,m.created_at,
       totals.points_balance, accrued.earned_cents, paid.paid_cents, accrued.earned_cents-paid.paid_cents AS commission_balance
FROM public.friozo_members m
CROSS JOIN LATERAL (
 SELECT coalesce(sum(CASE WHEN e.reversed_at IS NOT NULL THEN -s.spent
         WHEN e.expires_on >= (now() AT TIME ZONE 'America/Lima')::date THEN e.points-s.spent ELSE 0 END),0)::bigint AS points_balance
 FROM public.friozo_growth_earnings e
 CROSS JOIN LATERAL (SELECT coalesce(sum(points),0)::bigint AS spent FROM public.friozo_growth_spends WHERE order_id=e.order_id) s
 WHERE e.member_id=m.id
) totals
CROSS JOIN LATERAL (SELECT coalesce(sum(commission_cents),0)::bigint AS earned_cents FROM public.friozo_growth_earnings
  WHERE referrer_id=m.id AND reversed_at IS NULL) accrued
CROSS JOIN LATERAL (SELECT coalesce(sum(amount_cents),0)::bigint AS paid_cents FROM public.friozo_growth_payouts WHERE member_id=m.id) paid;
REVOKE ALL ON public.friozo_growth_member_summary FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.friozo_growth_member_summary TO service_role;

CREATE FUNCTION public.friozo_enroll_member(p_id uuid,p_phone text,p_name text,p_referrer text,p_consent text,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE referred uuid;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_id IS NULL OR p_phone IS NULL OR p_phone !~ '^[0-9]{9}$' OR nullif(btrim(p_name),'') IS NULL
   OR char_length(p_name)>120 OR nullif(btrim(p_consent),'') IS NULL OR char_length(p_consent)>180 THEN
   RAISE EXCEPTION 'Indica nombre, celular y referencia de consentimiento.' USING ERRCODE='22023';
 END IF;
 IF nullif(btrim(p_referrer),'') IS NOT NULL THEN
   SELECT id INTO referred FROM public.friozo_members WHERE referral_code=upper(btrim(p_referrer)) AND phone_key<>p_phone;
   IF NOT FOUND THEN RAISE EXCEPTION 'El código de referido no es válido para ese cliente.' USING ERRCODE='22023'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(20,hashtext(p_id::text));
 INSERT INTO public.friozo_members(id,phone_key,name,referral_code,referrer_id,consent_reference,created_by)
 VALUES (p_id,p_phone,btrim(p_name),upper(substr(replace(gen_random_uuid()::text,'-',''),1,16)),referred,btrim(p_consent),p_actor)
 ON CONFLICT(id) DO NOTHING;
 IF NOT EXISTS (SELECT 1 FROM public.friozo_members WHERE id=p_id
  AND (phone_key,name,referrer_id,consent_reference,created_by) IS NOT DISTINCT FROM (p_phone,btrim(p_name),referred,btrim(p_consent),p_actor))
 THEN RAISE EXCEPTION 'El identificador pertenece a otro socio.' USING ERRCODE='23505'; END IF;
 RETURN p_id;
END;
$$;

CREATE FUNCTION public.friozo_accrue_growth(p_order text,p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE order_data jsonb;
DECLARE member public.friozo_members;
DECLARE rule public.friozo_growth_rules;
DECLARE phone text;
DECLARE recognized timestamptz;
DECLARE amount bigint;
DECLARE recipient uuid;
DECLARE commission bigint := 0;
DECLARE shipping text;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_order IS NULL OR p_order !~ '^(PED|FIS|ORD)-[A-Z0-9-]{3,40}$' THEN RAISE EXCEPTION 'Código de pedido inválido.' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(21,hashtext(p_order));
 IF EXISTS(SELECT 1 FROM public.friozo_growth_earnings WHERE order_id=p_order) THEN RETURN p_order; END IF;
 SELECT value INTO order_data FROM public.helados_sync WHERE key='order_'||p_order FOR SHARE;
 IF NOT FOUND THEN
   SELECT found.item INTO order_data FROM public.helados_sync r
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.value)='array' THEN r.value ELSE '[]'::jsonb END) found(item)
   WHERE r.key='orders' AND upper(found.item->>'id')=p_order LIMIT 1;
 END IF;
 IF order_data->>'status' IS DISTINCT FROM 'Entregado' OR order_data->'paymentVerified' IS DISTINCT FROM 'true'::jsonb
     OR coalesce(order_data->>'grandTotal','') !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' THEN
   RAISE EXCEPTION 'Se necesita un pedido entregado con cobro confirmado.' USING ERRCODE='22023';
 END IF;
 phone := right(regexp_replace(coalesce(order_data#>>'{customer,phone}',''),'[^0-9]','','g'),9);
 SELECT * INTO member FROM public.friozo_members WHERE phone_key=phone;
 IF NOT FOUND THEN RAISE EXCEPTION 'El titular del pedido todavía no está inscrito.' USING ERRCODE='22023'; END IF;
 -- Todas las mutaciones del programa se ordenan para mantener saldo y comisiones coherentes.
 PERFORM pg_advisory_xact_lock(22,1);
 SELECT * INTO rule FROM public.friozo_growth_rules ORDER BY created_at DESC,id DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Configura la regla vigente del programa.' USING ERRCODE='22023'; END IF;
 BEGIN
   recognized := greatest(nullif(order_data->>'paymentVerifiedAt','')::timestamptz,
     nullif(order_data->>'deliveredAt','')::timestamptz);
 EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
   RAISE EXCEPTION 'El pedido no tiene fechas de cobro y entrega válidas.' USING ERRCODE='22023';
 END;
 IF recognized IS NULL OR recognized < member.created_at OR recognized > now() THEN
   RAISE EXCEPTION 'Se necesita una venta cobrada y entregada después de la inscripción.' USING ERRCODE='22023';
 END IF;
 shipping := coalesce(order_data->>'deliveryFee','0');
 IF shipping !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' THEN RAISE EXCEPTION 'El envío del pedido no tiene un importe válido.' USING ERRCODE='22023'; END IF;
 amount := round(((order_data->>'grandTotal')::numeric-shipping::numeric)*100);
 IF amount<=0 THEN RAISE EXCEPTION 'El pedido no tiene importe elegible.' USING ERRCODE='22023'; END IF;
 IF member.referrer_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.friozo_growth_earnings
     WHERE member_id=member.id AND reversed_at IS NULL AND referrer_id IS NOT NULL) THEN
   recipient := member.referrer_id;
   commission := round(amount::numeric*rule.referral_bps/10000);
 END IF;
 INSERT INTO public.friozo_growth_earnings(order_id,member_id,rule_id,base_cents,points,expires_on,referrer_id,commission_cents,created_by)
 VALUES (p_order,member.id,rule.id,amount,floor(amount::numeric*rule.points_per_sol/100),
   (recognized AT TIME ZONE 'America/Lima')::date+rule.expiry_days,recipient,commission,p_actor);
 RETURN p_order;
END;
$$;

CREATE FUNCTION public.friozo_reverse_growth(p_order text,p_note text,p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF nullif(btrim(p_note),'') IS NULL OR char_length(p_note)>180 THEN RAISE EXCEPTION 'Registra el motivo de la reversión.' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(21,hashtext(p_order));
 PERFORM pg_advisory_xact_lock(22,1);
 UPDATE public.friozo_growth_earnings SET reversed_at=now(),reversed_by=p_actor,reverse_note=btrim(p_note)
 WHERE order_id=p_order AND reversed_at IS NULL;
 IF NOT FOUND AND NOT EXISTS(SELECT 1 FROM public.friozo_growth_earnings WHERE order_id=p_order AND reversed_by=p_actor AND reverse_note=btrim(p_note))
 THEN RAISE EXCEPTION 'El pedido no tiene un devengo que se pueda revertir.' USING ERRCODE='22023'; END IF;
 RETURN p_order;
END;
$$;

CREATE FUNCTION public.friozo_redeem_growth(p_id uuid,p_member uuid,p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rule public.friozo_growth_rules;
DECLARE existing public.friozo_growth_redemptions;
DECLARE balance bigint;
DECLARE needed bigint;
DECLARE taken bigint;
DECLARE earning record;
DECLARE code text;
DECLARE today date := (now() AT TIME ZONE 'America/Lima')::date;
DECLARE coupon jsonb;
DECLARE existing_coupons jsonb;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_id IS NULL OR p_member IS NULL THEN RAISE EXCEPTION 'Selecciona un socio para canjear sus puntos.' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(22,1);
 SELECT * INTO existing FROM public.friozo_growth_redemptions WHERE id=p_id;
 IF FOUND THEN
   IF (existing.member_id,existing.created_by) IS DISTINCT FROM (p_member,p_actor) THEN
     RAISE EXCEPTION 'El identificador corresponde a otro canje.' USING ERRCODE='23505';
   END IF;
   RETURN existing.coupon_code;
 END IF;
 SELECT * INTO rule FROM public.friozo_growth_rules ORDER BY created_at DESC,id DESC LIMIT 1;
 SELECT points_balance INTO balance FROM public.friozo_growth_member_summary WHERE id=p_member;
 IF balance IS NULL OR rule.id IS NULL OR balance<rule.redeem_points THEN
   RAISE EXCEPTION 'El socio no tiene saldo de puntos suficiente o falta la regla vigente.' USING ERRCODE='22023';
 END IF;
 SELECT value INTO existing_coupons FROM public.helados_sync WHERE key='coupons' FOR UPDATE;
 IF FOUND AND jsonb_typeof(existing_coupons) IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'El catálogo de cupones requiere conciliación antes de emitir un canje.' USING ERRCODE='22023';
 END IF;
 -- El código se genera en servidor con entropía independiente del identificador de operación.
 code := 'FID-'||upper(replace(gen_random_uuid()::text,'-','')||substr(replace(gen_random_uuid()::text,'-',''),1,4));
 INSERT INTO public.friozo_growth_redemptions(id,member_id,coupon_code,reward_cents,points,expires_on,created_by)
 VALUES (p_id,p_member,code,rule.reward_cents,rule.redeem_points,today+30,p_actor);
 needed := rule.redeem_points;
 FOR earning IN
   SELECT e.order_id,e.points-coalesce((SELECT sum(s.points) FROM public.friozo_growth_spends s WHERE s.order_id=e.order_id),0) AS available
   FROM public.friozo_growth_earnings e WHERE e.member_id=p_member AND e.reversed_at IS NULL AND e.expires_on>=today
   ORDER BY e.expires_on,e.order_id
 LOOP
   taken := least(needed,earning.available);
   IF taken>0 THEN
     INSERT INTO public.friozo_growth_spends(redemption_id,order_id,points) VALUES (p_id,earning.order_id,taken);
     needed := needed-taken;
   END IF;
   EXIT WHEN needed=0;
 END LOOP;
 IF needed<>0 THEN RAISE EXCEPTION 'No se pudo conciliar el canje con los puntos vigentes.' USING ERRCODE='22023'; END IF;
 coupon := jsonb_build_object('code',code,'type','flat','value',rule.reward_cents::numeric/100,
   'description','Canje de puntos FRIOZO','active',true,'limit',1,'usedCount',0,'expiresOn',today+30);
 INSERT INTO public.helados_sync AS current_sync(key,value,updated_at) VALUES ('coupons',jsonb_build_array(coupon),now())
 ON CONFLICT(key) DO UPDATE SET value=(CASE WHEN jsonb_typeof(current_sync.value)='array' THEN current_sync.value ELSE '[]'::jsonb END)||excluded.value,
   updated_at=now();
 RETURN code;
END;
$$;

CREATE FUNCTION public.friozo_check_loyalty_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE redemption public.friozo_growth_redemptions;
DECLARE holder text;
DECLARE code text := upper(coalesce(NEW.value->>'couponCode',''));
BEGIN
 IF NEW.key !~ '^order_(PED|FIS|ORD)-[A-Z0-9-]{3,40}$' OR code NOT LIKE 'FID-%' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.value->>'couponCode' IS NOT DISTINCT FROM NEW.value->>'couponCode' THEN RETURN NEW; END IF;
 SELECT * INTO redemption FROM public.friozo_growth_redemptions WHERE coupon_code=code FOR UPDATE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF redemption.used_order IS NOT NULL OR redemption.expires_on<(now() AT TIME ZONE 'America/Lima')::date THEN
   RAISE EXCEPTION 'El canje está vencido o ya se utilizó.' USING ERRCODE='22023';
 END IF;
 SELECT phone_key INTO holder FROM public.friozo_members WHERE id=redemption.member_id;
 IF holder IS DISTINCT FROM right(regexp_replace(coalesce(NEW.value#>>'{customer,phone}',''),'[^0-9]','','g'),9)
   OR coalesce(NEW.value->>'discount','') !~ '^[0-9]+(\.[0-9]+)?$'
   OR coalesce(NEW.value->>'total','') !~ '^[0-9]+(\.[0-9]+)?$'
   OR round((NEW.value->>'discount')::numeric*100)<>least(round((NEW.value->>'total')::numeric*100),redemption.reward_cents) THEN
   RAISE EXCEPTION 'El canje no corresponde a los datos del titular y el importe del pedido.' USING ERRCODE='22023';
 END IF;
 UPDATE public.friozo_growth_redemptions SET used_order=substring(NEW.key FROM 7) WHERE id=redemption.id;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.friozo_check_loyalty_order() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER friozo_check_loyalty_order BEFORE INSERT OR UPDATE OF value ON public.helados_sync
FOR EACH ROW EXECUTE FUNCTION public.friozo_check_loyalty_order();

CREATE FUNCTION public.friozo_preserve_loyalty_coupons()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE legacy jsonb;
DECLARE active_rewards jsonb;
BEGIN
 IF jsonb_typeof(NEW.value) IS DISTINCT FROM 'array' THEN RETURN NEW; END IF;
 SELECT coalesce(jsonb_agg(entry ORDER BY idx),'[]'::jsonb) INTO legacy
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.value)='array' THEN NEW.value ELSE '[]'::jsonb END)
     WITH ORDINALITY AS elements(entry,idx)
 WHERE NOT EXISTS(SELECT 1 FROM public.friozo_growth_redemptions WHERE coupon_code=upper(entry->>'code'));
 SELECT coalesce(jsonb_agg(jsonb_build_object('code',coupon_code,'type','flat','value',reward_cents::numeric/100,
   'active',true,'limit',1,'usedCount',0,'description','Canje de puntos FRIOZO','expiresOn',expires_on) ORDER BY created_at),'[]'::jsonb)
 INTO active_rewards FROM public.friozo_growth_redemptions
 WHERE used_order IS NULL AND expires_on >=(now() AT TIME ZONE 'America/Lima')::date;
 NEW.value := legacy||active_rewards;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.friozo_preserve_loyalty_coupons() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER friozo_preserve_loyalty_coupons BEFORE INSERT OR UPDATE OF value ON public.helados_sync
FOR EACH ROW WHEN (NEW.key='coupons') EXECUTE FUNCTION public.friozo_preserve_loyalty_coupons();

CREATE FUNCTION public.friozo_settle_growth(p_id uuid,p_member uuid,p_amount bigint,p_reference text,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_due bigint;
BEGIN
 PERFORM public.friozo_supply_require_actor(p_actor);
 IF p_id IS NULL OR p_member IS NULL OR p_amount IS NULL OR p_amount<=0 OR nullif(btrim(p_reference),'') IS NULL OR char_length(p_reference)>80 THEN
   RAISE EXCEPTION 'Completa el importe y la referencia del pago ya realizado.' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(22,1);
 IF EXISTS(SELECT 1 FROM public.friozo_growth_payouts WHERE id=p_id) THEN
   IF NOT EXISTS(SELECT 1 FROM public.friozo_growth_payouts WHERE id=p_id AND
     (member_id,amount_cents,reference,created_by)=(p_member,p_amount,upper(btrim(p_reference)),p_actor)) THEN
     RAISE EXCEPTION 'El identificador pertenece a otro pago.' USING ERRCODE='23505';
   END IF;
   RETURN p_id;
 END IF;
 SELECT commission_balance INTO current_due FROM public.friozo_growth_member_summary WHERE id=p_member;
 IF current_due IS NULL OR current_due<p_amount THEN
   RAISE EXCEPTION 'El importe supera las comisiones pendientes.' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.friozo_growth_payouts(id,member_id,reference,amount_cents,created_by)
 VALUES (p_id,p_member,upper(btrim(p_reference)),p_amount,p_actor);
 RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.friozo_enroll_member(uuid,text,text,text,text,uuid),public.friozo_accrue_growth(text,uuid),
 public.friozo_reverse_growth(text,text,uuid),public.friozo_redeem_growth(uuid,uuid,uuid),public.friozo_settle_growth(uuid,uuid,bigint,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.friozo_enroll_member(uuid,text,text,text,text,uuid),public.friozo_accrue_growth(text,uuid),
 public.friozo_reverse_growth(text,text,uuid),public.friozo_redeem_growth(uuid,uuid,uuid),public.friozo_settle_growth(uuid,uuid,bigint,text,uuid)
 TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
