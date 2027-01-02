-- Preparation only: creates a separate worker key and an inactive job.
-- Activate this job only after owner authorizes actual production release.
begin;
do $$
declare key text; sid uuid;
begin
 if not exists(select 1 from snf_checkout.worker_keys where environment='live') then
  key:=encode(extensions.gen_random_bytes(32),'hex');
  sid:=vault.create_secret(key,'snf_checkout_live_worker_key','SecurityNoPhone dedicated live payment worker');
  insert into snf_checkout.worker_keys(environment,vault_id,digest_hex) values('live',sid,encode(extensions.digest(key,'sha256'),'hex'));
 end if;
end;$$;
-- Runs every minute but issues a request only for a pending event/order/alert,
-- and never while the live config is disabled. No secret in the scheduled SQL.
select cron.schedule('snf-checkout-live-recovery','* * * * *','select snf_checkout.run_worker(''live'');');
select cron.alter_job(jobid,active=>false) from cron.job where jobname='snf-checkout-live-recovery';
commit;
