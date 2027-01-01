-- Rollback-only integration test against isolated SANDBOX data.
-- Do not run with an enabled live config or actual user contact details.
begin;
set local role service_role;
do $$
declare today date:=(now() at time zone 'Europe/Paris')::date;
 q jsonb:='{"serviceCents":6900,"cautionCents":1725,"currency":"EUR","extrasCents":0,"termsVersion":"snf-20270102-v1"}';
 bigq jsonb:='{"serviceCents":18900,"cautionCents":4725,"currency":"EUR","extrasCents":0,"termsVersion":"snf-20270102-v1"}';
 id1 uuid:=gen_random_uuid();key1 uuid:=gen_random_uuid();id2 uuid:=gen_random_uuid();key2 uuid:=gen_random_uuid();id3 uuid:=gen_random_uuid();key3 uuid:=gen_random_uuid();r jsonb;x jsonb;
 contact jsonb:='{"name":"TEST ONLY","email":"test@example.com","address":"TEST"}'; req jsonb:='{"offer":"event_mini"}';
 before_count bigint; after_count bigint;
begin
 select count(*) into before_count from snf_private.reservations;
 if (public.snf_checkout_config('live')->>'enabled')::boolean then raise exception 'live_not_disabled';end if;
 begin
  perform public.snf_checkout_prepare('live',gen_random_uuid(),gen_random_uuid(),repeat('a',64),repeat('b',64),repeat('c',64),repeat('d',64),req,contact,q,today+10,today+10,today+5,today+17,49,0,1,null);
  raise exception 'expected_live_disabled';
 exception when others then if sqlerrm<>'checkout_disabled' then raise;end if;end;
 r:=public.snf_checkout_prepare('sandbox',id1,key1,repeat('a',64),repeat('b',64),repeat('c',64),repeat('d',64),req,contact,q,today+10,today+10,today+5,today+17,49,0,1,null);
 if r->>'state'<>'held' or (r->>'procurement')::boolean or (r->>'window_hold')::int<>49 then raise exception 'stock_hold_failed';end if;
 x:=public.snf_checkout_prepare('sandbox',id1,key1,repeat('a',64),repeat('b',64),repeat('c',64),repeat('d',64),req,contact,q,today+10,today+10,today+5,today+17,49,0,1,null);
 if x->>'id'<>r->>'id' then raise exception 'idempotency_failed';end if;
 begin
  perform public.snf_checkout_prepare('sandbox',id1,key1,repeat('f',64),repeat('b',64),repeat('c',64),repeat('d',64),req,contact,q,today+10,today+10,today+5,today+17,49,0,1,null);
  raise exception 'expected_idempotency_conflict';
 exception when others then if sqlerrm<>'idempotency_conflict' then raise;end if;end;
 begin
  perform public.snf_checkout_prepare('sandbox',id2,key2,repeat('f',64),repeat('b',64),repeat('e',64),repeat('e',64),req,contact,q,today+10,today+10,today+5,today+17,49,0,1,null);
  raise exception 'expected_concurrent_shortfall';
 exception when others then if sqlerrm<>'stock_insufficient_before_30_days' then raise;end if;end;
 begin
  perform public.snf_checkout_prepare('sandbox',id3,key3,repeat('f',64),repeat('b',64),repeat('e',64),repeat('e',64),req,contact,bigq,today+29,today+29,today+24,today+36,182,0,1,null);
  raise exception 'expected_j29_shortfall';
 exception when others then if sqlerrm<>'stock_insufficient_before_30_days' then raise;end if;end;
 r:=public.snf_checkout_transition('sandbox',id1,'attach_order','{"orderId":"TESTORDER00001","approvalUrl":"https://www.sandbox.paypal.com/checkoutnow?token=TESTORDER00001"}');
 if r->>'state'<>'order_created' then raise exception 'order_failed';end if;
 r:=public.snf_checkout_transition('sandbox',id1,'begin_capture','{}');
 if r->>'state'<>'capturing' then raise exception 'capture_begin_failed';end if;
 r:=public.snf_checkout_transition('sandbox',id1,'capture_pending','{"captureId":"TESTCAPTURE0001"}');
 if r->>'state'<>'payment_pending' then raise exception 'pending_failed';end if;
 begin
  perform public.snf_checkout_transition('sandbox',id1,'capture_complete','{"orderId":"TESTORDER00001","captureId":"TESTCAPTURE0001","currency":"EUR","amountCents":1}');
  raise exception 'expected_mismatch';
 exception when others then if sqlerrm<>'capture_mismatch' then raise;end if;end;
 r:=public.snf_checkout_transition('sandbox',id1,'capture_complete','{"orderId":"TESTORDER00001","captureId":"TESTCAPTURE0001","currency":"EUR","amountCents":6900}');
 if r->>'state'<>'paid_stock' then raise exception 'capture_complete_failed';end if;
 r:=public.snf_checkout_transition('sandbox',id1,'capture_complete','{"orderId":"TESTORDER00001","captureId":"TESTCAPTURE0001","currency":"EUR","amountCents":6900}');
 if (select count(*) from snf_checkout.outbox where checkout_id=id1 and kind='paid')<>1 then raise exception 'duplicate_notification';end if;
 r:=public.snf_checkout_transition('sandbox',id1,'begin_refund','{}');
 if r->>'state'<>'refund_pending' then raise exception 'refund_begin_failed';end if;
 r:=public.snf_checkout_transition('sandbox',id1,'refund_complete','{"refundId":"TESTREFUND0001","currency":"EUR","amountCents":6900}');
 if r->>'state'<>'refunded' then raise exception 'refund_failed';end if;
 if public.snf_checkout_preview_stock('sandbox',today+5,today+17,49,0,1)<>'available' then raise exception 'stock_not_released';end if;
 r:=public.snf_checkout_prepare('sandbox',id3,key3,repeat('f',64),repeat('b',64),repeat('e',64),repeat('e',64),req,contact,bigq,today+30,today+30,today+25,today+37,182,0,1,null);
 if not (r->>'procurement')::boolean then raise exception 'j30_procurement_failed';end if;
 if (r->>'window_hold')::int<>90 then raise exception 'procurement_allocation_wrong';end if;
 r:=public.snf_checkout_transition('sandbox',id3,'attach_order','{"orderId":"TESTORDER00003","approvalUrl":"https://www.sandbox.paypal.com/checkoutnow?token=TESTORDER00003"}');
 r:=public.snf_checkout_transition('sandbox',id3,'begin_capture','{}');
 r:=public.snf_checkout_transition('sandbox',id3,'capture_complete','{"orderId":"TESTORDER00003","captureId":"TESTCAPTURE0003","currency":"EUR","amountCents":18900}');
 if r->>'state'<>'paid_procurement' then raise exception 'paid_procurement_failed';end if;
 begin
  perform public.snf_checkout_transition('sandbox',id3,'promote_procurement','{}');
  raise exception 'expected_procurement_not_ready';
 exception when others then if sqlerrm<>'procurement_not_ready' then raise;end if;end;
 update snf_checkout.config set window_qty=182 where environment='sandbox';
 r:=public.snf_checkout_transition('sandbox',id3,'promote_procurement','{}');
 if r->>'state'<>'paid_stock' or (r->>'window_hold')::int<>182 then raise exception 'promotion_failed';end if;
 r:=public.snf_checkout_transition('sandbox',id3,'begin_refund','{}');
 r:=public.snf_checkout_transition('sandbox',id3,'refund_complete','{"refundId":"TESTREFUND0003","currency":"EUR","amountCents":18900}');
 if not public.snf_checkout_event_put('sandbox','TEST-EVENT-1','PAYMENT.CAPTURE.COMPLETED','TESTORDER00001','{}') then raise exception 'event_put_failed';end if;
 if public.snf_checkout_event_put('sandbox','TEST-EVENT-1','PAYMENT.CAPTURE.COMPLETED','TESTORDER00001','{}') then raise exception 'event_dedup_failed';end if;
 x:=public.snf_checkout_event_claim('sandbox');
 if x->>'event_id'<>'TEST-EVENT-1' then raise exception 'event_claim_failed';end if;
 perform public.snf_checkout_event_finish('sandbox','TEST-EVENT-1',true);
 if public.snf_checkout_event_claim('sandbox') is not null then raise exception 'event_finish_failed';end if;
 select count(*) into after_count from snf_private.reservations;
 if before_count<>after_count then raise exception 'production_reservations_changed';end if;
end $$;
reset role;
rollback;
