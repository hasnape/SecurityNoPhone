-- SecurityNoPhone dedicated project. Additive private checkout registry.
-- All RPCs restricted to service_role. Live defaults fail closed.
begin;
create schema if not exists snf_checkout;
revoke all on schema snf_checkout from public,anon,authenticated;
grant usage on schema snf_checkout to service_role;
create table snf_checkout.config (
 environment text primary key check(environment in ('sandbox','live')),
 enabled boolean not null default false,
 bridge_ready boolean not null default false,
 standard_enabled boolean not null default false,
 standard_max_qty integer check(standard_max_qty between 10 and 100000),
 shipping_before integer not null default 5 check(shipping_before between 0 and 30),
 shipping_after integer not null default 7 check(shipping_after between 2 and 30),
 terms_version text not null default 'snf-20270102-v1',
 verified boolean not null default false,
 window_qty integer not null default 0 check(window_qty>=0),
 opaque_qty integer not null default 0 check(opaque_qty>=0),
 openers integer not null default 0 check(openers>=0)
);
-- Synthetic stock only. Live stock is NEVER initialized here.
insert into snf_checkout.config(environment,enabled,bridge_ready,standard_enabled,standard_max_qty,verified,window_qty,opaque_qty,openers)
values('sandbox',true,true,true,1000,true,90,10,2),('live',false,false,false,null,false,0,0,0);
create table snf_checkout.approved_quotes(
 id uuid primary key default gen_random_uuid(),
 environment text not null references snf_checkout.config(environment),
 request_hash text not null check(length(request_hash)=64),
 extra_cents bigint not null check(extra_cents>=0),
 hold_start date not null, hold_end date not null check(hold_end>=hold_start),
 openers integer not null check(openers between 1 and 10000),
 expires_at timestamptz not null,
 consumed_by uuid,
 created_at timestamptz not null default now()
);
create table snf_checkout.attempts (
 id uuid primary key,
 environment text not null references snf_checkout.config(environment),
 request_key uuid not null,
 request_hash text not null check(length(request_hash)=64),
 session_hash text not null check(length(session_hash)=64),
 email_hash text not null check(length(email_hash)=64),
 ip_hash text not null check(length(ip_hash)=64),
 request jsonb not null, contact jsonb not null, quote jsonb not null,
 event_start date not null, event_end date not null,
 hold_start date not null, hold_end date not null,
 window_qty integer not null check(window_qty between 0 and 100000),
 opaque_qty integer not null check(opaque_qty between 0 and 100000),
 openers integer not null check(openers between 1 and 10000),
 window_hold integer not null check(window_hold between 0 and window_qty),
 opaque_hold integer not null check(opaque_hold between 0 and opaque_qty),
 openers_hold integer not null check(openers_hold between 0 and openers),
 procurement boolean not null,
 amount_cents bigint not null check(amount_cents>0),
 caution_cents bigint not null check(caution_cents>=0),
 terms_version text not null,
 state text not null check(state in ('held','order_created','capturing','payment_pending','reconcile','paid_stock','paid_procurement','expired','cancelled','refund_pending','refunded')),
 hold_expires timestamptz not null,
 order_id text, approval_url text, capture_id text, refund_id text,
 reservation_id uuid,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check(hold_start<=event_start and event_start<=event_end and event_end<=hold_end and hold_end-hold_start<=730),
 unique(environment,request_key),unique(environment,order_id),unique(environment,capture_id),unique(environment,refund_id)
);
create index snf_checkout_active_idx on snf_checkout.attempts(environment,hold_start,hold_end,state);
create index snf_checkout_email_idx on snf_checkout.attempts(environment,email_hash,created_at);
create table snf_checkout.events(
 environment text not null references snf_checkout.config(environment),
 event_id text not null, event_type text not null, order_id text,
 payload jsonb not null, state text not null default 'queued' check(state in ('queued','working','done')),
 lease_until timestamptz, created_at timestamptz not null default now(), primary key(environment,event_id)
);
create table snf_checkout.outbox(
 id uuid primary key default gen_random_uuid(),environment text not null,
 checkout_id uuid not null references snf_checkout.attempts(id),
 kind text not null check(kind in ('paid','reconcile','refunded','procurement')),
 state text not null default 'queued' check(state in ('queued','working','sent')),
 lease_until timestamptz, attempts integer not null default 0,
 created_at timestamptz not null default now(), unique(checkout_id,kind)
);
alter table snf_checkout.config enable row level security;
alter table snf_checkout.approved_quotes enable row level security;
alter table snf_checkout.attempts enable row level security;
alter table snf_checkout.events enable row level security;
alter table snf_checkout.outbox enable row level security;
revoke all on all tables in schema snf_checkout from public,anon,authenticated;
grant select,insert,update on all tables in schema snf_checkout to service_role;
-- The private registry exposes no customer data to anon/authenticated.
-- Count each existing real reservation exactly once, plus unconverted checkout holds.
create function snf_checkout.peak(p_env text,p_start date,p_end date,p_exclude uuid default null,p_physical_only boolean default false)
returns table(window_used bigint,opaque_used bigint,openers_used bigint)
language sql stable set search_path='' as $$
 with active as (
  select r.hold_start s,case when r.hold_end < (now() at time zone 'Europe/Paris')::date then 'infinity'::date else r.hold_end end e,r.window_qty w,r.opaque_qty o,r.openers a
  from snf_private.reservations r where p_env='live' and r.status in ('confirmed','out')
  union all
  select t.hold_start,case when t.hold_end < (now() at time zone 'Europe/Paris')::date then 'infinity'::date else t.hold_end end,
  case when t.procurement and not p_physical_only then t.window_qty else t.window_hold end,
  case when t.procurement and not p_physical_only then t.opaque_qty else t.opaque_hold end,
  case when t.procurement and not p_physical_only then t.openers else t.openers_hold end
  from snf_checkout.attempts t where t.environment=p_env and t.reservation_id is null
  and (p_exclude is null or t.id<>p_exclude)
  and (t.state in ('capturing','payment_pending','reconcile','paid_stock','paid_procurement','refund_pending')
  or (t.state in ('held','order_created') and t.hold_expires>now()))
 ), points as (select p_start d union select s from active where s between p_start and p_end),
 usage_at as (select p.d,coalesce(sum(x.w),0) w,coalesce(sum(x.o),0) o,coalesce(sum(x.a),0) a
 from points p left join active x on p.d between x.s and x.e group by p.d)
 select coalesce(max(w),0),coalesce(max(o),0),coalesce(max(a),0) from usage_at;
$$;
-- Both payment and existing admin must take the same real inventory row lock.
create function snf_checkout.lock_config(p_env text)
returns snf_checkout.config language plpgsql set search_path='' as $$
declare c snf_checkout.config%rowtype; i snf_private.inventory%rowtype;
begin
 select * into c from snf_checkout.config where environment=p_env for update;
 if not found or not c.enabled or not c.bridge_ready then raise exception 'checkout_disabled'; end if;
 if p_env='live' then
  select * into i from snf_private.inventory where singleton for update;
  if not found then raise exception 'inventory_missing'; end if;
  c.window_qty:=i.window_qty;c.opaque_qty:=i.opaque_qty;c.openers:=i.openers;c.verified:=i.verified;
 end if;
 return c;
end;$$;
create function public.snf_checkout_config(p_env text)
returns jsonb language sql stable set search_path='' as $$
 select to_jsonb(c)-'window_qty'-'opaque_qty'-'openers' from snf_checkout.config c where environment=p_env;
$$;
-- Trusted logistics set only by server for automatic standard transport (configured
-- by owner), or by a server-created, unexpired exact quote. No invented freight.
create function public.snf_checkout_logistics(p_env text,p_hash text,p_quote_id uuid)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',id,'request_hash',request_hash,'extra_cents',extra_cents,'hold_start',hold_start,'hold_end',hold_end,'openers',openers,'expires_at',expires_at)
 from snf_checkout.approved_quotes where environment=p_env and id=p_quote_id and request_hash=p_hash and expires_at>now() and consumed_by is null;
$$;
create function public.snf_checkout_prepare(p_env text,p_id uuid,p_key uuid,p_hash text,p_session text,p_email text,p_ip text,p_request jsonb,p_contact jsonb,p_quote jsonb,p_start date,p_end date,p_hold_start date,p_hold_end date,p_window integer,p_opaque integer,p_openers integer,p_quote_id uuid)
returns jsonb language plpgsql set search_path='' as $$
declare c snf_checkout.config%rowtype; r snf_checkout.attempts%rowtype; u record; a snf_checkout.approved_quotes%rowtype; w integer;o integer;n integer; shortfall boolean; today date:=(now() at time zone 'Europe/Paris')::date;
begin
 c:=snf_checkout.lock_config(p_env);
 select * into r from snf_checkout.attempts where environment=p_env and request_key=p_key for update;
 if found then
  if r.request_hash<>p_hash or r.session_hash<>p_session then raise exception 'idempotency_conflict'; end if;
  return to_jsonb(r);
 end if;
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
   or (p_quote->>'extrasCents')::bigint<>0 then raise exception 'logistics_quote_required';end if;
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
create function public.snf_checkout_preview_stock(p_env text,p_start date,p_end date,p_window integer,p_opaque integer,p_openers integer)
returns text language plpgsql stable set search_path='' as $$
declare c snf_checkout.config%rowtype;i snf_private.inventory%rowtype;u record;
begin
 select * into c from snf_checkout.config where environment=p_env;
 if not found or not c.enabled or not c.bridge_ready then return 'manual';end if;
 if p_env='live' then
  select * into i from snf_private.inventory where singleton;
  if not found then return 'manual';end if;
  c.window_qty:=i.window_qty;c.opaque_qty:=i.opaque_qty;c.openers:=i.openers;c.verified:=i.verified;
 end if;
 if not c.verified then return 'manual';end if;
 select * into u from snf_checkout.peak(p_env,p_start,p_end);
 if u.window_used+p_window>c.window_qty or u.opaque_used+p_opaque>c.opaque_qty or u.openers_used+p_openers>c.openers then return 'insufficient';end if;
 return 'available';
end;$$;
create function public.snf_checkout_admin_quote(p_env text,p_hash text,p_extras bigint,p_start date,p_end date,p_openers integer)
returns uuid language plpgsql set search_path='' as $$
declare q uuid;
begin
 if length(p_hash)<>64 or p_extras<0 or p_start<(now() at time zone 'Europe/Paris')::date or p_end<p_start or p_end-p_start>730 or p_openers not between 1 and 10000 then raise exception 'invalid_quote';end if;
 insert into snf_checkout.approved_quotes(environment,request_hash,extra_cents,hold_start,hold_end,openers,expires_at)
 values(p_env,p_hash,p_extras,p_start,p_end,p_openers,now()+interval '7 days') returning id into q;
 return q;
end;$$;
create function public.snf_checkout_get(p_env text,p_id uuid default null,p_order text default null)
returns jsonb language sql stable set search_path='' as $$
 select to_jsonb(t) from snf_checkout.attempts t where t.environment=p_env and ((p_id is not null and t.id=p_id) or (p_order is not null and t.order_id=p_order)) limit 1
$$;
-- Service-role-only finite state machine. A capture in an unknown state never
-- releases stock or creates a new PayPal idempotency key.
create function public.snf_checkout_transition(p_env text,p_id uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare c snf_checkout.config%rowtype;r snf_checkout.attempts%rowtype; nstate text; rid uuid; out_kind text; u record;
begin
 c:=snf_checkout.lock_config(p_env);
 select * into r from snf_checkout.attempts where environment=p_env and id=p_id for update;
 if not found then raise exception 'checkout_not_found';end if;
 nstate:=r.state;
 if p_action='attach_order' then
  if r.order_id is not null then
   if r.order_id<>p_data->>'orderId' then raise exception 'order_conflict';end if;
   return to_jsonb(r);
  end if;
  if r.state<>'held' or r.hold_expires<=now() then raise exception 'hold_expired';end if;
  if p_data->>'orderId' is null or p_data->>'approvalUrl' is null then raise exception 'order_invalid';end if;
  r.order_id:=p_data->>'orderId';r.approval_url:=p_data->>'approvalUrl';nstate:='order_created';
 elsif p_action='begin_capture' then
  if r.state in ('paid_stock','paid_procurement','refunded') then return to_jsonb(r);end if;
  if r.state in ('capturing','payment_pending','reconcile') then return to_jsonb(r);end if;
  if r.state<>'order_created' or r.order_id is null or r.hold_expires<=now() then raise exception 'hold_expired';end if;
  nstate:='capturing';
 elsif p_action='capture_pending' then
  if r.state not in ('capturing','payment_pending','reconcile') then raise exception 'invalid_transition';end if;
  if p_data->>'captureId' is not null then
   if r.capture_id is not null and r.capture_id<>p_data->>'captureId' then raise exception 'capture_conflict';end if;
   r.capture_id:=p_data->>'captureId';
  end if;
  nstate:='payment_pending';out_kind:='reconcile';
 elsif p_action='capture_unknown' then
  if r.state in ('paid_stock','paid_procurement','refunded') then return to_jsonb(r);end if;
  if r.state not in ('capturing','payment_pending','reconcile') then raise exception 'invalid_transition';end if;
  nstate:='reconcile';out_kind:='reconcile';
 elsif p_action='capture_denied' then
  if r.state not in ('capturing','payment_pending','reconcile') then raise exception 'invalid_transition';end if;
  nstate:='cancelled';
 elsif p_action='capture_complete' then
  if r.state in ('paid_stock','paid_procurement','refunded','refund_pending') then
   if r.capture_id<>p_data->>'captureId' then raise exception 'capture_conflict';end if;
   return to_jsonb(r);
  end if;
  if r.state not in ('capturing','payment_pending','reconcile') then raise exception 'invalid_transition';end if;
  if p_data->>'orderId'<>r.order_id or p_data->>'currency'<>'EUR' or (p_data->>'amountCents')::bigint<>r.amount_cents or p_data->>'captureId' is null or (r.capture_id is not null and r.capture_id<>p_data->>'captureId') then raise exception 'capture_mismatch';end if;
  r.capture_id:=p_data->>'captureId';
  if r.procurement then nstate:='paid_procurement';out_kind:='procurement';
  else
   nstate:='paid_stock';out_kind:='paid';
   if p_env='live' then
    insert into snf_private.reservations(reference,event_start,event_end,hold_start,hold_end,window_qty,opaque_qty,openers,status)
    values('PAY-'||r.id::text,r.event_start,r.event_end,r.hold_start,r.hold_end,r.window_qty,r.opaque_qty,r.openers,'confirmed')
    returning id into rid;
    r.reservation_id:=rid;
   end if;
  end if;
 elsif p_action='promote_procurement' then
  if r.state='paid_stock' then return to_jsonb(r);end if;
  if r.state<>'paid_procurement' or not c.verified then raise exception 'procurement_not_ready';end if;
  select * into u from snf_checkout.peak(p_env,r.hold_start,r.hold_end,r.id);
  if u.window_used+r.window_qty>c.window_qty or u.opaque_used+r.opaque_qty>c.opaque_qty or u.openers_used+r.openers>c.openers then raise exception 'procurement_not_ready';end if;
  r.window_hold:=r.window_qty;r.opaque_hold:=r.opaque_qty;r.openers_hold:=r.openers;
  nstate:='paid_stock';out_kind:='paid';
  if p_env='live' then
   insert into snf_private.reservations(reference,event_start,event_end,hold_start,hold_end,window_qty,opaque_qty,openers,status)
    values('PAY-'||r.id::text,r.event_start,r.event_end,r.hold_start,r.hold_end,r.window_qty,r.opaque_qty,r.openers,'confirmed')
    returning id into rid;
   r.reservation_id:=rid;
  end if;
 elsif p_action='cancel_unpaid' then
  if r.state in ('cancelled','expired') then return to_jsonb(r);end if;
  if r.state not in ('held','order_created') then raise exception 'payment_not_cancelable';end if;
  nstate:='cancelled';
 elsif p_action='begin_refund' then
  if r.state in ('refund_pending','refunded') then return to_jsonb(r);end if;
  if r.state not in ('paid_stock','paid_procurement') or r.capture_id is null then raise exception 'payment_not_refundable';end if;
  if r.reservation_id is not null and not exists(select 1 from snf_private.reservations x where x.id=r.reservation_id and x.status='confirmed') then raise exception 'manual_refund_required';end if;
  nstate:='refund_pending';
 elsif p_action='refund_complete' then
  if r.state='refunded' then return to_jsonb(r);end if;
  if r.state<>'refund_pending' or p_data->>'currency'<>'EUR' or (p_data->>'amountCents')::bigint<>r.amount_cents or p_data->>'refundId' is null then raise exception 'refund_mismatch';end if;
  r.refund_id:=p_data->>'refundId';nstate:='refunded';out_kind:='refunded';
  if r.reservation_id is not null then
   update snf_private.reservations set status='cancelled',updated_at=now() where id=r.reservation_id and status='confirmed';
  end if;
 else raise exception 'unknown_action';end if;
 update snf_checkout.attempts set state=nstate,order_id=r.order_id,approval_url=r.approval_url,capture_id=r.capture_id,refund_id=r.refund_id,reservation_id=r.reservation_id,window_hold=r.window_hold,opaque_hold=r.opaque_hold,openers_hold=r.openers_hold,updated_at=now() where id=r.id returning * into r;
 if out_kind is not null then insert into snf_checkout.outbox(environment,checkout_id,kind) values(p_env,p_id,out_kind) on conflict(checkout_id,kind) do nothing;end if;
 return to_jsonb(r);
end;$$;
-- Webhooks: store only verified events, dedupe before processing. Lease enables a
-- retry after crash without marking a payment as paid twice.
create function public.snf_checkout_event_put(p_env text,p_event_id text,p_type text,p_order text,p_payload jsonb)
returns boolean language plpgsql set search_path='' as $$
begin
 insert into snf_checkout.events(environment,event_id,event_type,order_id,payload) values(p_env,p_event_id,p_type,p_order,p_payload) on conflict do nothing;
 return found;
end;$$;
create function public.snf_checkout_event_claim(p_env text)
returns jsonb language sql set search_path='' as $$
 with candidate as (select environment,event_id from snf_checkout.events where environment=p_env and (state='queued' or (state='working' and lease_until<now())) order by created_at for update skip locked limit 1),
 changed as (update snf_checkout.events e set state='working',lease_until=now()+interval '2 minutes' from candidate c where e.environment=c.environment and e.event_id=c.event_id returning e.*)
 select to_jsonb(changed) from changed;
$$;
create function public.snf_checkout_event_finish(p_env text,p_id text,p_done boolean)
returns void language sql set search_path='' as $$
 update snf_checkout.events set state=case when p_done then 'done' else 'working' end,lease_until=case when p_done then null else now()+interval '5 minutes' end where environment=p_env and event_id=p_id;
$$;
create function public.snf_checkout_outbox_claim(p_env text)
returns jsonb language sql set search_path='' as $$
 with candidate as (select id from snf_checkout.outbox where environment=p_env and (state='queued' or (state='working' and lease_until<now())) order by created_at for update skip locked limit 1),
 changed as (update snf_checkout.outbox o set state='working',lease_until=now()+interval '5 minutes',attempts=attempts+1 from candidate c where o.id=c.id returning o.*)
 select to_jsonb(changed) from changed;
$$;
create function public.snf_checkout_outbox_finish(p_env text,p_id uuid,p_done boolean)
returns void language sql set search_path='' as $$
 update snf_checkout.outbox set state=case when p_done then 'sent' else 'working' end,lease_until=case when p_done then null else now()+interval '15 minutes' end where environment=p_env and id=p_id;
$$;
-- Read-only operations queue for owner alerts; service role only.
create function public.snf_checkout_ops_snapshot(p_env text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('attempts',coalesce((select jsonb_agg(to_jsonb(t) - 'session_hash' - 'request_hash' - 'email_hash' - 'ip_hash') from snf_checkout.attempts t where t.environment=p_env and t.state in ('capturing','payment_pending','reconcile','paid_stock','paid_procurement','refund_pending','refunded')),'[]'::jsonb),
 'outbox',coalesce((select jsonb_agg(to_jsonb(o)) from snf_checkout.outbox o where o.environment=p_env and o.state<>'sent'),'[]'::jsonb));
$$;
-- Explicitly revoke public EXECUTE on every new RPC (Postgres default is PUBLIC).
do $$
declare f record;
begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'snf_checkout_%'
 loop execute format('revoke all on function %s from public,anon,authenticated',f.sig);execute format('grant execute on function %s to service_role',f.sig);end loop;
end$$;
revoke all on all functions in schema snf_checkout from public,anon,authenticated;
grant execute on all functions in schema snf_checkout to service_role;
-- Read only existing private inventory/reservations; live insert/update allowed
-- by service_role only for captured/cancelled confirmed bookings.
grant usage on schema snf_private to service_role;
grant select on snf_private.inventory,snf_private.reservations to service_role;
-- Live write grants intentionally deferred to separately reviewed live_bridge.sql.
commit;
