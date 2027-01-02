-- Private approved quote snapshots and explicit customer cancellation terms.
-- Live terms remain unset until the owner confirms the actual policy.
begin;
alter table snf_checkout.config add column customer_cancellation_terms jsonb;
alter table snf_checkout.approved_quotes add column request jsonb,add column contact jsonb,add column terms_text text;
update snf_checkout.config set customer_cancellation_terms='{"fr":"TEST SANDBOX uniquement : aucune obligation réelle.","en":"SANDBOX TEST only: no real obligations.","de":"Nur SANDBOX-TEST: keine tatsächlichen Verpflichtungen.","ar":"اختبار فقط: لا التزامات حقيقية."}'::jsonb where environment='sandbox';
create function public.snf_checkout_admin_quote_v2(p_env text,p_hash text,p_extras bigint,p_start date,p_end date,p_openers integer,p_request jsonb,p_contact jsonb,p_terms text)
returns uuid language plpgsql set search_path='' as $$
declare q uuid;
begin
 if length(p_hash)<>64 or p_extras<0 or p_start<(now() at time zone 'Europe/Paris')::date or p_end<p_start or p_end-p_start>730 or p_openers not between 1 and 10000
 or p_request is null or p_contact is null or length(btrim(p_terms)) not between 10 and 2000 then raise exception 'invalid_quote';end if;
 insert into snf_checkout.approved_quotes(environment,request_hash,extra_cents,hold_start,hold_end,openers,expires_at,request,contact,terms_text)
 values(p_env,p_hash,p_extras,p_start,p_end,p_openers,now()+interval '7 days',p_request,p_contact,p_terms) returning id into q;
 return q;
end;$$;
create or replace function public.snf_checkout_logistics(p_env text,p_hash text,p_quote_id uuid)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',id,'request_hash',request_hash,'extra_cents',extra_cents,'hold_start',hold_start,'hold_end',hold_end,'openers',openers,'expires_at',expires_at,'terms_text',terms_text)
 from snf_checkout.approved_quotes where environment=p_env and id=p_quote_id and request_hash=p_hash and expires_at>now() and consumed_by is null;
$$;
create function public.snf_checkout_quote_load(p_env text,p_id uuid,p_email text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('request',request,'contact',contact,'terms_text',terms_text,'extra_cents',extra_cents,'id',id)
 from snf_checkout.approved_quotes where environment=p_env and id=p_id and lower(contact->>'email')=lower(p_email) and expires_at>now() and consumed_by is null
 and request is not null and contact is not null and terms_text is not null;
$$;
revoke all on function public.snf_checkout_admin_quote_v2(text,text,bigint,date,date,integer,jsonb,jsonb,text),public.snf_checkout_quote_load(text,uuid,text) from public,anon,authenticated;
grant execute on function public.snf_checkout_admin_quote_v2(text,text,bigint,date,date,integer,jsonb,jsonb,text),public.snf_checkout_quote_load(text,uuid,text) to service_role;
-- Include pending stock holds in the owner view, so the calendar matches the ledger.
create or replace function public.snf_checkout_ops_snapshot(p_env text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('attempts',coalesce((select jsonb_agg(to_jsonb(t)-'session_hash'-'request_hash'-'email_hash'-'ip_hash') from (select * from snf_checkout.attempts where environment=p_env and (state in ('capturing','payment_pending','reconcile','paid_stock','paid_procurement','refund_pending','refunded') or (state in ('held','order_created') and hold_expires>now())) order by updated_at desc limit 500)t),'[]'::jsonb),
 'outbox',coalesce((select jsonb_agg(to_jsonb(o)) from snf_checkout.outbox o where o.environment=p_env and o.state<>'sent'),'[]'::jsonb));
$$;
commit;
