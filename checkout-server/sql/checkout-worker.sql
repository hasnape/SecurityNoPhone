-- Durable retry leases for orders and secure sandbox-only cron validation.
begin;
alter table snf_checkout.attempts add column refund_started_at timestamptz;
alter table snf_checkout.attempts add column reconcile_after timestamptz not null default now();
create function public.snf_checkout_reconcile_claim(p_env text)
returns jsonb language sql set search_path='' as $$
 with candidate as (select id from snf_checkout.attempts where environment=p_env and reconcile_after<=now() and order_id is not null and
  (state in ('capturing','payment_pending','reconcile','refund_pending') or (state='order_created' and hold_expires>now()))
  order by updated_at for update skip locked limit 1),
 changed as (update snf_checkout.attempts o set reconcile_after=now()+interval '2 minutes' from candidate c where o.id=c.id returning o.*)
 select to_jsonb(changed) from changed;
$$;
revoke all on function public.snf_checkout_reconcile_claim(text) from public,anon,authenticated;
grant execute on function public.snf_checkout_reconcile_claim(text) to service_role;
create or replace function public.snf_checkout_transition(p_env text,p_id uuid,p_action text,p_data jsonb default '{}'::jsonb)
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
  nstate:='capturing';r.capture_started_at:=coalesce(r.capture_started_at,now());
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
  nstate:='refund_pending';r.refund_started_at:=coalesce(r.refund_started_at,now());
 elsif p_action='refund_pending_update' then
  if r.state<>'refund_pending' or p_data->>'currency'<>'EUR' or (p_data->>'amountCents')::bigint<>r.amount_cents or p_data->>'refundId' is null then raise exception 'refund_mismatch';end if;
  if r.refund_id is not null and r.refund_id<>p_data->>'refundId' then raise exception 'refund_conflict';end if;
  r.refund_id:=p_data->>'refundId';out_kind:='reconcile';
 elsif p_action='external_refund_review' then
  if r.state not in ('paid_stock','paid_procurement','refund_pending') then return to_jsonb(r);end if;
  out_kind:='reconcile';
 elsif p_action='refund_complete' then
  if r.state='refunded' then return to_jsonb(r);end if;
  if r.state<>'refund_pending' or p_data->>'currency'<>'EUR' or (p_data->>'amountCents')::bigint<>r.amount_cents or p_data->>'refundId' is null then raise exception 'refund_mismatch';end if;
  if r.refund_id is not null and r.refund_id<>p_data->>'refundId' then raise exception 'refund_conflict';end if;
  r.refund_id:=p_data->>'refundId';nstate:='refunded';out_kind:='refunded';
  if r.reservation_id is not null then
   update snf_private.reservations set status='cancelled',updated_at=now() where id=r.reservation_id and status='confirmed';
  end if;
 else raise exception 'unknown_action';end if;
 update snf_checkout.attempts set state=nstate,order_id=r.order_id,approval_url=r.approval_url,capture_id=r.capture_id,refund_id=r.refund_id,capture_started_at=r.capture_started_at,refund_started_at=r.refund_started_at,reservation_id=r.reservation_id,window_hold=r.window_hold,opaque_hold=r.opaque_hold,openers_hold=r.openers_hold,updated_at=now() where id=r.id returning * into r;
 if out_kind is not null then insert into snf_checkout.outbox(environment,checkout_id,kind) values(p_env,p_id,out_kind) on conflict(checkout_id,kind) do nothing;end if;
 return to_jsonb(r);
end;$$;

commit;
