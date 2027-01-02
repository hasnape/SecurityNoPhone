-- Additive, no activation: server and SQL independently calculate the same transport fee.
-- NULL values preserve the old behavior and all existing attempts.
begin;
alter table snf_checkout.config add column standard_parcel_capacity integer check(standard_parcel_capacity between 1 and 100000);
alter table snf_checkout.config add column standard_extra_parcel_cents integer check(standard_extra_parcel_cents between 0 and 100000);
alter table snf_checkout.config add constraint standard_parcel_configuration_pair check((standard_parcel_capacity is null)=(standard_extra_parcel_cents is null));
create or replace function public.snf_checkout_prepare(p_env text,p_id uuid,p_key uuid,p_hash text,p_session text,p_email text,p_ip text,p_request jsonb,p_contact jsonb,p_quote jsonb,p_start date,p_end date,p_hold_start date,p_hold_end date,p_window integer,p_opaque integer,p_openers integer,p_quote_id uuid)
returns jsonb language plpgsql set search_path='' as $$
declare c snf_checkout.config%rowtype; r snf_checkout.attempts%rowtype; u record; a snf_checkout.approved_quotes%rowtype; w integer;o integer;n integer; shortfall boolean; today date:=(now() at time zone 'Europe/Paris')::date;
begin
 c:=snf_checkout.lock_config(p_env);
 select * into r from snf_checkout.attempts where environment=p_env and request_key=p_key for update;
 if found then
  if r.request_hash<>p_hash or r.session_hash<>p_session then raise exception 'idempotency_conflict'; end if;
  return to_jsonb(r);
 end if;
 if not c.accept_new then raise exception 'checkout_paused';end if;
 if p_start<today or p_end<p_start or p_hold_start<today or p_hold_start>p_start or p_hold_end<p_end or p_hold_end-p_hold_start>730
 or p_window not between 0 and 100000 or p_opaque not between 0 and 100000 or p_window+p_opaque<10 or p_openers not between 1 and 10000
 or (p_quote->>'serviceCents')::bigint<1 or (p_quote->>'cautionCents')::bigint<0
 or p_quote->>'currency'<>'EUR' or p_quote->>'termsVersion'<>c.terms_version then raise exception 'invalid_checkout';end if;
 -- Rate limit protects temporary physical stock holds, not commercial quantities.
 if (select count(*) from snf_checkout.attempts t where t.environment=p_env and t.created_at>now()-interval '10 minutes' and (t.email_hash=p_email or t.ip_hash=p_ip))>=5
 or (select count(*) from snf_checkout.attempts t where t.environment=p_env and t.state in ('held','order_created') and t.hold_expires>now())>=50 then raise exception 'checkout_rate_limit';end if;
 if p_quote_id is not null then
  select * into a from snf_checkout.approved_quotes where id=p_quote_id and environment=p_env for update;
  if not found or a.request_hash<>p_hash or a.expires_at<=now() or a.consumed_by is not null or
     a.extra_cents<>(p_quote->>'extrasCents')::bigint or a.hold_start<>p_hold_start or a.hold_end<>p_hold_end or a.openers<>p_openers then raise exception 'quote_expired';end if;
 else
  if not c.standard_enabled or c.standard_max_qty is null or p_window+p_opaque>c.standard_max_qty
   or p_hold_start<>p_start-c.shipping_before or p_hold_end<>p_end+c.shipping_after or p_openers<>1
   or (p_quote->>'extrasCents')::bigint is distinct from
    (case when c.standard_parcel_capacity is not null and c.standard_extra_parcel_cents is not null
      then ((p_window+p_opaque-1)/c.standard_parcel_capacity)::bigint*c.standard_extra_parcel_cents
      else 0::bigint end) then raise exception 'logistics_quote_required';end if;
 end if;
 select * into u from snf_checkout.peak(p_env,p_hold_start,p_hold_end);
 w:=case when c.verified then greatest(0,least(p_window,c.window_qty-u.window_used)) else 0 end;
 o:=case when c.verified then greatest(0,least(p_opaque,c.opaque_qty-u.opaque_used)) else 0 end;
 n:=case when c.verified then greatest(0,least(p_openers,c.openers-u.openers_used)) else 0 end;
 shortfall:=w<p_window or o<p_opaque or n<p_openers;
 if shortfall and p_start-today<30 then raise exception 'stock_insufficient_before_30_days';end if;
 insert into snf_checkout.attempts(id,environment,request_key,request_hash,session_hash,email_hash,ip_hash,request,contact,quote,event_start,event_end,hold_start,hold_end,window_qty,opaque_qty,openers,window_hold,opaque_hold,openers_hold,procurement,amount_cents,caution_cents,terms_version,state,hold_expires)
 values(p_id,p_env,p_key,p_hash,p_session,p_email,p_ip,p_request,p_contact,p_quote,p_start,p_end,p_hold_start,p_hold_end,p_window,p_opaque,p_openers,w,o,n,shortfall,(p_quote->>'serviceCents')::bigint,(p_quote->>'cautionCents')::bigint,c.terms_version,'held',now()+interval '30 minutes')
 returning * into r;
 if p_quote_id is not null then update snf_checkout.approved_quotes set consumed_by=p_id where id=p_quote_id;end if;
 return to_jsonb(r);
end;$$;
commit;
