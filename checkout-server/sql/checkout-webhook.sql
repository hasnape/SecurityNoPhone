-- Store only the not-secret subscription ID; never PayPal credentials.
begin;
alter table snf_checkout.config add column sandbox_webhook_id text;
create function public.snf_checkout_set_sandbox_webhook(p_id text)
returns void language plpgsql set search_path='' as $$
begin
 if p_id is null or p_id !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception 'invalid_webhook_id';end if;
 update snf_checkout.config set sandbox_webhook_id=p_id where environment='sandbox';
end;$$;
revoke all on function public.snf_checkout_set_sandbox_webhook(text) from public,anon,authenticated;
grant execute on function public.snf_checkout_set_sandbox_webhook(text) to service_role;
commit;
