-- Additive rollout. Empty profiles keep all existing prices and active orders unchanged.
-- The merchant must verify physical carton data and a current all-in professional round-trip fee before activation.
begin;
alter table snf_checkout.config add column standard_grouped_profiles jsonb not null default '[]'::jsonb;
alter table snf_checkout.config add constraint standard_grouped_profiles_array check(jsonb_typeof(standard_grouped_profiles)='array' and jsonb_array_length(standard_grouped_profiles)<=4);
create function snf_checkout.standard_transport_fee(p_quantity integer,p_config snf_checkout.config)
returns bigint language plpgsql immutable set search_path='' as $$
declare
 cap integer:=p_config.standard_parcel_capacity;
 extra integer:=p_config.standard_extra_parcel_cents;
 n integer; i integer; j integer; prior integer; best bigint; cost bigint; estimated_profile boolean:=false; ordinary integer;
 p jsonb; k text; valid boolean; pc integer; pr integer; l integer; w integer; h integer; wg integer;
 slots integer[]:=array[1]; rates integer[]; dp bigint[]:=array[0::bigint];
begin
 if cap is null and extra is null then return 0;end if;
 if cap is null or extra is null or cap<1 or extra<0 or p_quantity is null or p_quantity not between 1 and 100000 then raise exception 'logistics_quote_required';end if;
 n:=(p_quantity-1)/cap+1; rates:=array[extra];
 for p in select value from jsonb_array_elements(p_config.standard_grouped_profiles) loop
  if jsonb_typeof(p)<>'object' then continue;end if;
  -- Owner-approved estimate derived only from the known 95-pouch reference.
  if cap=95 and p->'ownerApprovedEstimate'='true'::jsonb and p->'verified' is distinct from 'true'::jsonb and
    p->'capacity'='182'::jsonb and p->'lengthCm'='60'::jsonb and p->'widthCm'='50'::jsonb and
    p->'heightCm'='38'::jsonb and p->'weightGrams'='9300'::jsonb and p->'roundTripCents'='5198'::jsonb then
    estimated_profile:=true;continue;
  end if;
  if p->'verified' is distinct from 'true'::jsonb then continue;end if;
  valid:=true;
  foreach k in array array['capacity','roundTripCents','lengthCm','widthCm','heightCm','weightGrams'] loop
   if jsonb_typeof(p->k) is distinct from 'number' then valid:=false;exit;end if;
   if (p->>k)::numeric not between 0 and 999999 or trunc((p->>k)::numeric)<>(p->>k)::numeric then valid:=false;exit;end if;
  end loop;
  if not valid then continue;end if;
  pc:=(p->>'capacity')::numeric::int; pr:=(p->>'roundTripCents')::numeric::int;l:=(p->>'lengthCm')::numeric::int;w:=(p->>'widthCm')::numeric::int;h:=(p->>'heightCm')::numeric::int;wg:=(p->>'weightGrams')::numeric::int;
  if pc<=cap or pc>5*cap or mod(pc,cap)<>0 or pr>100000 or l not between 1 and 120 or w not between 1 and 120 or h not between 1 and 120 or l+w+h>150 or wg not between 1 and 25000 then continue;end if;
  if pr<(case when greatest(l::numeric*w*h/5000,wg::numeric/1000)<=10 then 2840 else 4192 end) then continue;end if;
  slots:=array_append(slots,pc/cap);rates:=array_append(rates,pr);
 end loop;
 if cardinality(slots)=1 then
  best:=n::bigint*extra;
  if estimated_profile then
   for i in 1..((p_quantity-1)/182+1) loop
    ordinary:=(greatest(0,p_quantity-i*182)+cap-1)/cap;
    cost:=i::bigint*5198+ordinary::bigint*extra;
    if cost<best then best:=cost;end if;
   end loop;
  end if;
  return greatest(0::bigint,best-extra);
 end if;
 for i in 1..n loop
  best:=null;
  for j in 1..cardinality(slots) loop
   prior:=greatest(0,i-slots[j])+1;
   cost:=dp[prior]+rates[j];
   if best is null or cost<best then best:=cost;end if;
  end loop;
  dp:=array_append(dp,best);
 end loop;
 return greatest(0::bigint,least((n-1)::bigint*extra,dp[n+1]-extra));
end;$$;
revoke all on function snf_checkout.standard_transport_fee(integer,snf_checkout.config) from public,anon,authenticated;
grant execute on function snf_checkout.standard_transport_fee(integer,snf_checkout.config) to service_role;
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
    snf_checkout.standard_transport_fee(p_window+p_opaque,c) then raise exception 'logistics_quote_required';end if;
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
