-- Only SecurityNoPhone's private SANDBOX queue. No live job or paid service.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create table snf_checkout.worker_keys(
 environment text primary key references snf_checkout.config(environment),
 vault_id uuid not null,
 digest_hex text not null check(length(digest_hex)=64)
);
create table snf_checkout.worker_runs(
 id bigint generated always as identity primary key,
 environment text not null references snf_checkout.config(environment),
 request_id bigint not null,
 queued_at timestamptz not null default now()
);
alter table snf_checkout.worker_keys enable row level security;
alter table snf_checkout.worker_runs enable row level security;
revoke all on snf_checkout.worker_keys,snf_checkout.worker_runs from public,anon,authenticated;
grant select on snf_checkout.worker_keys,snf_checkout.worker_runs to service_role;
-- Generate the scoped worker key inside Postgres, never return it or commit it to source.
do $$
declare key text; sid uuid;
begin
 if not exists(select 1 from snf_checkout.worker_keys where environment='sandbox') then
  key:=encode(extensions.gen_random_bytes(32),'hex');
  sid:=vault.create_secret(key,'snf_checkout_sandbox_worker_key','SecurityNoPhone isolated sandbox queue worker');
  insert into snf_checkout.worker_keys(environment,vault_id,digest_hex) values('sandbox',sid,encode(extensions.digest(key,'sha256'),'hex'));
 end if;
end;$$;
create function public.snf_checkout_worker_authorized(p_env text,p_digest text)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from snf_checkout.worker_keys where environment=p_env and digest_hex=p_digest);
$$;
revoke all on function public.snf_checkout_worker_authorized(text,text) from public,anon,authenticated;
grant execute on function public.snf_checkout_worker_authorized(text,text) to service_role;
create function snf_checkout.run_worker(p_env text)
returns void language plpgsql security definer set search_path='' as $$
declare k text; request_id bigint; target text;
begin
 if p_env not in ('sandbox','live') then return;end if;
 if not exists(select 1 from snf_checkout.config where environment=p_env and enabled and bridge_ready) then return;end if;
 if not (
  exists(select 1 from snf_checkout.events where environment=p_env and (state='queued' or (state='working' and lease_until<now())))
  or exists(select 1 from snf_checkout.outbox where environment=p_env and (state='queued' or (state='working' and lease_until<now())))
  or exists(select 1 from snf_checkout.attempts where environment=p_env and reconcile_after<=now() and order_id is not null and
    (state in ('capturing','payment_pending','reconcile','refund_pending') or (state='order_created' and hold_expires>now())))
 )then return;end if;
 select v.decrypted_secret into k from snf_checkout.worker_keys w join vault.decrypted_secrets v on v.id=w.vault_id where w.environment=p_env;
 if k is null then return;end if;
 target:=case when p_env='sandbox' then 'https://djssmjjxydwdwxhukcgf.supabase.co/functions/v1/snf-checkout-sandbox' else 'https://djssmjjxydwdwxhukcgf.supabase.co/functions/v1/snf-checkout' end;
 select net.http_post(url=>target,headers=>jsonb_build_object('Content-Type','application/json','x-snf-worker',k),body=>'{"action":"worker"}'::jsonb,timeout_milliseconds=>20000) into request_id;
 insert into snf_checkout.worker_runs(environment,request_id) values(p_env,request_id);
end;$$;
revoke all on function snf_checkout.run_worker(text) from public,anon,authenticated,service_role;
-- The cron owner is the database owner. The named job is SANDBOX ONLY.
select cron.schedule('snf-checkout-sandbox-recovery','* * * * *','select snf_checkout.run_worker(''sandbox'');');
commit;
