-- DO NOT APPLY DURING SANDBOX VALIDATION. Separate gated production migration.
-- Integrates checkout stock holds into the existing admin and public availability
-- logic; the live config remains disabled until independent release approval.
begin;
grant update on snf_private.inventory to service_role;
grant insert,update on snf_private.reservations to service_role;
-- Reuse the same singleton row lock and count real reservations plus unconverted
-- payment holds. For existing admin calls p_exclude excludes a reservation id.
create or replace function snf_private.peak(p_start date,p_end date,p_exclude uuid default null)
returns table(window_used bigint,opaque_used bigint,openers_used bigint)
language sql stable set search_path='' as $$
 with active as (
  select r.hold_start s,case when r.hold_end < (now() at time zone 'Europe/Paris')::date then 'infinity'::date else r.hold_end end e,r.window_qty w,r.opaque_qty o,r.openers a
  from snf_private.reservations r where r.status in ('confirmed','out') and (p_exclude is null or r.id<>p_exclude)
  union all
  select t.hold_start,case when t.hold_end < (now() at time zone 'Europe/Paris')::date then 'infinity'::date else t.hold_end end,case when t.procurement then t.window_qty else t.window_hold end,case when t.procurement then t.opaque_qty else t.opaque_hold end,case when t.procurement then t.openers else t.openers_hold end
  from snf_checkout.attempts t where t.environment='live' and t.reservation_id is null
  and (t.state in ('capturing','payment_pending','reconcile','paid_stock','paid_procurement','refund_pending')
  or (t.state in ('held','order_created') and t.hold_expires>now()))
 ), points as (select p_start d union select s from active where s between p_start and p_end),
 usage_at as (select p.d,coalesce(sum(x.w),0) w,coalesce(sum(x.o),0) o,coalesce(sum(x.a),0) a
 from points p left join active x on p.d between x.s and x.e group by p.d)
 select coalesce(max(w),0),coalesce(max(o),0),coalesce(max(a),0) from usage_at;
$$;
-- Permit incremental replenishment while protecting physical allocations; full
-- procurement obligations still count in availability for all new bookings.
create or replace function snf_private.set_inventory(p_window integer,p_opaque integer,p_openers integer)
returns void language plpgsql security definer set search_path='' as $$
declare u record;
begin
 perform snf_private.assert_admin();
 if p_window is null or p_opaque is null or p_openers is null or p_window not between 0 and 100000 or p_opaque not between 0 and 100000 or p_openers not between 0 and 10000 then raise exception 'invalid_inventory';end if;
 perform 1 from snf_private.inventory where singleton for update;
 select * into u from snf_checkout.peak('live',(now() at time zone 'Europe/Paris')::date,'infinity'::date,null,true);
 if u.window_used>p_window or u.opaque_used>p_opaque or u.openers_used>p_openers then raise exception 'insufficient_stock';end if;
 update snf_private.inventory set window_qty=p_window,opaque_qty=p_opaque,openers=p_openers,verified=true,updated_at=now() where singleton;
end;$$;
-- Existing admin cancellation must not bypass the paid order/refund state.
create or replace function snf_private.set_status(p_id uuid,p_status text)
returns void language plpgsql security definer set search_path='' as $$
declare old_status text; reserved_start date;
begin
 perform snf_private.assert_admin();
 perform 1 from snf_private.inventory where singleton for update;
 select status,hold_start into old_status,reserved_start from snf_private.reservations where id=p_id for update;
 if not found then raise exception 'booking_not_found';end if;
 if not ((old_status='confirmed' and p_status in ('out','cancelled')) or (old_status='out' and p_status='returned')) then raise exception 'invalid_transition';end if;
 if p_status='out' and reserved_start>(now() at time zone 'Europe/Paris')::date then raise exception 'dispatch_too_early';end if;
 if p_status='out' and exists(select 1 from snf_checkout.attempts where reservation_id=p_id and state in ('refund_pending','refunded','reconcile')) then raise exception 'payment_not_confirmed';end if;
 if p_status='cancelled' and exists(select 1 from snf_checkout.attempts where reservation_id=p_id and state in ('paid_stock','paid_procurement','refund_pending')) then raise exception 'refund_required';end if;
 update snf_private.reservations set status=p_status,updated_at=now() where id=p_id;
end;$$;
-- A changed cancellation policy must never silently reuse the same accepted version.
create function snf_checkout.assert_terms_version() returns trigger language plpgsql set search_path='' as $$
begin
 if new.environment='live' and new.customer_cancellation_terms is distinct from old.customer_cancellation_terms and new.terms_version=old.terms_version then raise exception 'terms_version_must_change';end if;
 return new;
end;$$;
create trigger snf_live_terms_version before update on snf_checkout.config for each row execute function snf_checkout.assert_terms_version();
revoke all on function snf_checkout.assert_terms_version() from public,anon,authenticated;
update snf_checkout.config set bridge_ready=true where environment='live';
commit;
