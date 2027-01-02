import test from 'node:test';
import assert from 'node:assert/strict';
import {createCheckoutService,standardTransport} from './checkout-service.mjs';
const TODAY='2027-01-02',NOW=Date.parse(TODAY+'T12:00:00Z');
const token='a'.repeat(64), key='11111111-1111-4111-8111-111111111111';
const id='22222222-2222-4222-8222-222222222222';
const req={offer:'event_mini',quantity:49,windowQty:49,opaqueQty:0,start:'2027-01-12',end:'2027-01-12',mode:'sans',country:'FR',postalCode:'69007',standardDelivery:true,contact:{name:'TEST',email:'test@example.com',address:'Lyon 69007'},requestKey:key,sessionToken:token,acceptedServiceCents:6900,acceptedCautionCents:1725,acceptedTermsVersion:'snf-20270102-v1'};
function harness({stock='available',captureStatus='COMPLETED',captureAmount='69.00',approvalStatus='APPROVED',expectedServiceCents=6900}={}){
 let row=null,createCount=0,captureCount=0,refundCount=0,event=null,eventDone=false,proof=true;
 const cfg={enabled:true,accept_new:true,bridge_ready:true,standard_enabled:true,standard_max_qty:1000,shipping_before:5,shipping_after:7,terms_version:'snf-20270102-v1',customer_cancellation_terms:{fr:'Sandbox terms only'}};
 const db={rpc:async(name,a)=>{
  switch(name){
   case 'snf_checkout_config':return cfg;
   case 'snf_checkout_preview_stock':return stock;
   case 'snf_checkout_get_request':return row;
   case 'snf_checkout_get':return row;
   case 'snf_checkout_logistics':return null;
   case 'snf_checkout_prepare':
    row={id:a.p_id,request_hash:a.p_hash,session_hash:a.p_session,amount_cents:a.p_quote.serviceCents,caution_cents:a.p_quote.cautionCents,quote:a.p_quote,terms_version:cfg.terms_version,state:'held',hold_expires:new Date(NOW+1800000).toISOString(),procurement:stock!=='available'};return row;
   case 'snf_checkout_transition':
    switch(a.p_action){
     case 'attach_order':Object.assign(row,{state:'order_created',order_id:a.p_data.orderId,approval_url:a.p_data.approvalUrl});break;
     case 'begin_capture':Object.assign(row,{state:'capturing',capture_started_at:new Date(NOW).toISOString()});break;
     case 'capture_complete':Object.assign(row,{state:row.procurement?'paid_procurement':'paid_stock',capture_id:a.p_data.captureId});break;
     case 'capture_pending':Object.assign(row,{state:'payment_pending',capture_id:a.p_data.captureId});break;
     case 'capture_unknown':row.state='reconcile';break;
     case 'capture_denied':row.state='cancelled';break;
     case 'begin_refund':row.state='refund_pending';row.refund_started_at=new Date(NOW).toISOString();break;
     case 'refund_complete':row.state='refunded';break;
     case 'cancel_unpaid':row.state='cancelled';break;
    }return row;
   case 'snf_checkout_event_put':if(event)return false;event={order_id:a.p_order,event_type:a.p_type,event_id:a.p_event_id,payload:a.p_payload};return true;
   case 'snf_checkout_event_claim':return eventDone?null:event;
   case 'snf_checkout_event_finish':eventDone=a.p_done;return null;
   case 'snf_checkout_outbox_claim':return null;
   default:throw Error(name);
  }
 }};
 const paypal={
  async createOrder(a){createCount++;assert.equal(a.quote.serviceCents,expectedServiceCents);assert.equal(a.reference,id);assert.equal(a.idempotencyKey,id+'-create');assert.equal(new URL(a.returnUrl).origin,'https://securitynophone.com');return {id:'TESTORDER001',approvalUrl:'https://www.sandbox.paypal.com/checkoutnow?token=TESTORDER001'}},
  async inspectOrder(){return {id:row.order_id,status:approvalStatus,purchase_units:[{reference_id:id,custom_id:id,amount:{value:'69.00',currency_code:'EUR'},payments:{captures:row?.capture_id?[{id:row.capture_id,status:captureStatus,amount:{currency_code:'EUR',value:captureAmount}}]:[]}}]}},
  async captureOrder(a){captureCount++;assert.equal(a.idempotencyKey,id+'-capture');return {captureId:'TESTCAPTURE1',status:captureStatus,paid:captureStatus==='COMPLETED',amount:captureAmount,currency:'EUR'}},
  async refundCapture(a){refundCount++;assert.equal(a.idempotencyKey,id+'-refund');return {refundId:'TESTREFUND1',status:'COMPLETED',amount:'69.00',currency:'EUR'}},
  async verifyWebhook(){return proof}
 };
 const service=createCheckoutService({db,paypal,environment:'sandbox',today:()=>TODAY,now:()=>NOW,makeId:()=>id});
 return {service,db,paypal,getRow:()=>row,counts:()=>({createCount,captureCount,refundCount}),cfg,denyProof:()=>{proof=false}};
}
test('server preview computes exact published price and separate caution',async()=>{const {service}=harness();const p=await service.preview(req);assert.equal(p.eligible,true);assert.equal(p.serviceCents,6900);assert.equal(p.cautionCents,1725)});
test('freight unknown and branding require exact quote',async()=>{const {service}=harness();for(const raw of [{...req,country:'DZ'},{...req,branding:true},{...req,notes:'special delivery'}]){assert.equal((await service.preview(raw)).reason,'logistics_quote_required');await assert.rejects(service.create(raw),/logistics_quote_required/)}});
test('client supplied amount / terms cannot alter price',async()=>{const {service,counts}=harness();await assert.rejects(service.create({...req,acceptedServiceCents:1}),/price_changed/);await assert.rejects(service.create({...req,acceptedCautionCents:0}),/price_changed/);assert.equal(counts().createCount,0)});
test('stock insufficiency at J+29 versus J+30',async()=>{const {service}=harness({stock:'insufficient'});const p=await service.preview({...req,start:'2027-01-31',end:'2027-01-31'});assert.equal(p.eligible,false);assert.equal(p.serviceCents,6900);assert.equal(p.reason,'stock_insufficient_before_30_days');const q=await service.preview({...req,start:'2027-02-01',end:'2027-02-01'});assert.equal(q.eligible,true);assert.equal(q.reason,'replenishment_30_days')});
test('duplicate create reuses durable order and rejects altered details',async()=>{const {service,counts}=harness();const a=await service.create(req);const b=await service.create(req);assert.equal(a.id,b.id);assert.equal(counts().createCount,1);await assert.rejects(service.create({...req,contact:{...req.contact,email:'other@example.com'}}),/idempotency_conflict/)});
test('wrong session token cannot capture or read',async()=>{const {service,counts}=harness();await service.create(req);await assert.rejects(service.capture(id,'f'.repeat(64)),/unauthorized/);assert.equal(counts().captureCount,0)});
test('capture not allowed before PayPal approval',async()=>{const {service,counts}=harness({approvalStatus:'PAYER_ACTION_REQUIRED'});await service.create(req);const a=await service.capture(id,token);assert.equal(a.state,'order_created');assert.equal(counts().captureCount,0)});
test('confirmed capture persists and duplicate does not recapture',async()=>{const {service,counts}=harness();await service.create(req);assert.equal((await service.capture(id,token)).state,'paid_stock');assert.equal((await service.capture(id,token)).state,'paid_stock');assert.equal(counts().captureCount,1)});
test('pending capture holds stock and is not confirmed',async()=>{const {service}=harness({captureStatus:'PENDING'});await service.create(req);assert.equal((await service.capture(id,token)).state,'payment_pending')});
test('PayPal amount mismatch before confirmation is rejected by database contract',async()=>{const {service,paypal}=harness();await service.create(req);paypal.inspectOrder=async()=>({id:'TESTORDER001',status:'APPROVED',purchase_units:[{reference_id:id,custom_id:id,amount:{value:'1.00',currency_code:'EUR'}}]});await assert.rejects(service.capture(id,token),/order_mismatch/)});
test('full refund uses stored capture and idempotent refund key',async()=>{const {service,counts}=harness();await service.create(req);await service.capture(id,token);assert.equal((await service.refund(id)).state,'refunded');assert.equal(counts().refundCount,1)});
test('unsigned webhook rejected and duplicates deduplicated',async()=>{const {service,denyProof}=harness();await service.create(req);const body=JSON.stringify({id:'WH-TEST',event_type:'CHECKOUT.ORDER.APPROVED',resource:{id:'TESTORDER001'}});const h=new Headers();const a=await service.enqueueWebhook({rawBody:body,headers:h,webhookId:'hook'});assert.equal(a.duplicate,false);const b=await service.enqueueWebhook({rawBody:body,headers:h,webhookId:'hook'});assert.equal(b.duplicate,true);await service.drainOne();assert.equal((await service.status(id,token)).state,'paid_stock');denyProof();await assert.rejects(service.enqueueWebhook({rawBody:body,headers:h,webhookId:'hook'}),/webhook_invalid/)});

test('pausing new sales leaves existing capture and idempotent status available',async()=>{const {service,cfg}=harness();await service.create(req);cfg.accept_new=false;await assert.rejects(service.preview(req),/checkout_paused/);assert.equal((await service.create(req)).id,id);assert.equal((await service.capture(id,token)).state,'paid_stock')});

const multipartConfig=cfg=>Object.assign(cfg,{standard_max_qty:100000,standard_parcel_capacity:95,standard_extra_parcel_cents:3198});
const multi=(q,offer='location_personnalisee',date='2027-03-15')=>({...req,offer,quantity:q,windowQty:q,start:date,end:date});
test('parcel transport rounds up, includes first round trip and never alters base rental',async()=>{
 const {service,cfg}=harness();multipartConfig(cfg);
 for(const [q,offer,base,caution,parcels,total] of [[49,'event_mini',6900,1725,1,6900],[95,'location_personnalisee',10900,2725,1,10900],[96,'location_personnalisee',10900,2725,2,14098],[97,'event_essentiel',10900,2725,2,14098],[182,'event_confort',18900,4725,2,22098],[303,'event_grand',29900,7475,4,39494],[484,'event_prestige',44900,11225,6,60890]]){
  const p=await service.preview(multi(q,offer));assert.equal(p.eligible,true);assert.equal(p.baseCents,base);assert.equal(p.cautionCents,caution);assert.equal(p.serviceCents,total);assert.deepEqual(p.transport,{parcels,parcelCapacity:95,extraParcelCents:3198,transportExtraCents:(parcels-1)*3198});
 }
 const p=await service.preview(multi(1000));assert.equal(p.transport.parcels,11);assert.equal(p.transport.transportExtraCents,31980);assert.equal(p.serviceCents,124868);
 assert.equal(standardTransport(95,{standard_parcel_capacity:null,standard_extra_parcel_cents:null}),null);
 assert.throws(()=>standardTransport(96,{standard_parcel_capacity:0,standard_extra_parcel_cents:3198}),/logistics_quote_required/);
});
test('multi-carton stock rules fail closed before J+30, and extra fees cannot be tampered with',async()=>{
 const {service,cfg,counts,getRow}=harness({stock:'insufficient',expectedServiceCents:22098});multipartConfig(cfg);
 const a=await service.preview(multi(182,'event_confort','2027-01-31'));assert.equal(a.eligible,false);assert.equal(a.reason,'stock_insufficient_before_30_days');
 const raw=multi(182,'event_confort','2027-02-01');const b=await service.preview(raw);assert.equal(b.eligible,true);assert.equal(b.reason,'replenishment_30_days');
 await assert.rejects(service.create({...raw,acceptedServiceCents:18900,acceptedCautionCents:4725}),/price_changed/);
 assert.equal(counts().createCount,0);await service.create({...raw,acceptedServiceCents:22098,acceptedCautionCents:4725});assert.equal(getRow().quote.transport.transportExtraCents,3198);assert.equal(counts().createCount,1);
 for(const changes of [{country:'DZ'},{branding:true},{standardDelivery:false},{postalCode:'20000'},{notes:'expédition exceptionnelle'}])assert.equal((await service.preview({...raw,...changes})).reason,'logistics_quote_required');
});

test('verified grouping chooses the lowest total shipping fee and includes the first standard allowance',()=>{
 const cfg={standard_parcel_capacity:95,standard_extra_parcel_cents:3198,standard_grouped_profiles:[
  {verified:true,capacity:190,lengthCm:60,widthCm:50,heightCm:35,weightGrams:9600,roundTripCents:4192}]};
 for(const [q,expected,parcels] of [[95,0,1],[96,994,1],[182,994,1],[190,994,1],[191,4192,2],[303,5186,2],[484,9378,3],[1000,20960,6]]){
  const p=standardTransport(q,cfg);assert.equal(p.transportExtraCents,expected,String(q));assert.equal(p.parcels,parcels,String(q));
 }
 assert.deepEqual(standardTransport(182,cfg).groupedFormats,[{capacity:190,count:1}]);
});
test('unverified, oversize, overweight, underpriced, malformed or nonmultiple profiles never reduce fees',()=>{
 const base={standard_parcel_capacity:95,standard_extra_parcel_cents:3198};
 const p={verified:true,capacity:190,lengthCm:60,widthCm:50,heightCm:35,weightGrams:9600,roundTripCents:4192};
 for(const change of [{verified:false},{heightCm:41},{weightGrams:25001},{roundTripCents:3198},{capacity:189},{lengthCm:-1},{weightGrams:"9600"}]){
  assert.deepEqual(standardTransport(182,{...base,standard_grouped_profiles:[{...p,...change}]}),standardTransport(182,base));
 }
});
test('multiple verified grouping formats are optimized and never cost above fallback',()=>{
 const cfg={standard_parcel_capacity:95,standard_extra_parcel_cents:3198,standard_grouped_profiles:[
 {verified:true,capacity:190,lengthCm:60,widthCm:50,heightCm:35,weightGrams:9600,roundTripCents:4192},
 {verified:true,capacity:380,lengthCm:60,widthCm:50,heightCm:35,weightGrams:18200,roundTripCents:5198}]};
 assert.equal(standardTransport(380,cfg).transportExtraCents,2000);
 assert.deepEqual(standardTransport(380,cfg).groupedFormats,[{capacity:380,count:1}]);
 for(let q=1;q<=100000;q+=31){
  const p=standardTransport(q,cfg);assert.ok(p.transportExtraCents<=standardTransport(q,{...cfg,standard_grouped_profiles:[]}).transportExtraCents);
  if(p.groupedParcels)assert.ok(p.standardParcels*95+p.groupedFormats.reduce((a,f)=>a+f.capacity*f.count,0)>=q);
 }
});

test('grouped quote remains gated by J+30 and the server rejects an altered amount',async()=>{
 const {service,cfg,counts,getRow}=harness({stock:'insufficient',expectedServiceCents:19894});multipartConfig(cfg);
 cfg.standard_grouped_profiles=[{verified:true,capacity:190,lengthCm:60,widthCm:50,heightCm:35,weightGrams:9600,roundTripCents:4192}];
 const a=await service.preview(multi(182,'event_confort','2027-01-31'));assert.equal(a.eligible,false);
 const raw=multi(182,'event_confort','2027-02-01'),b=await service.preview(raw);
 assert.equal(b.eligible,true);assert.equal(b.serviceCents,19894);assert.equal(b.cautionCents,4725);assert.equal(b.transport.groupedParcels,1);
 await assert.rejects(service.create({...raw,acceptedServiceCents:18900,acceptedCautionCents:4725}),/price_changed/);
 assert.equal(counts().createCount,0);
 await service.create({...raw,acceptedServiceCents:19894,acceptedCautionCents:4725});assert.equal(getRow().quote.transport.transportExtraCents,994);assert.equal(counts().createCount,1);
 for(const changes of [{country:'DZ'},{branding:true},{standardDelivery:false},{postalCode:'20000'},{notes:'expédition exceptionnelle'}])assert.equal((await service.preview({...raw,...changes})).reason,'logistics_quote_required');
});

test('owner-approved 182-pouch estimate optimizes with conservative forfait and no capacity exaggeration',()=>{
 const cfg={standard_parcel_capacity:95,standard_extra_parcel_cents:3198,standard_grouped_profiles:[{ownerApprovedEstimate:true,verified:false,capacity:182,lengthCm:60,widthCm:50,heightCm:38,weightGrams:9300,roundTripCents:5198}]};
 assert.equal(standardTransport(95,cfg).transportExtraCents,0);
 assert.equal(standardTransport(97,cfg).transportExtraCents,2000);
 assert.equal(standardTransport(182,cfg).transportExtraCents,2000);
 assert.equal(standardTransport(183,cfg).transportExtraCents,3198);
 assert.equal(standardTransport(303,cfg).transportExtraCents,7198);
 assert.equal(standardTransport(484,cfg).transportExtraCents,12396);
 assert.equal(standardTransport(182,cfg).estimatedGrouping,true);
 for(const change of [{ownerApprovedEstimate:false},{capacity:190},{heightCm:39},{weightGrams:10000},{roundTripCents:4192}]){
  const c={...cfg,standard_grouped_profiles:[{...cfg.standard_grouped_profiles[0],...change}]};assert.equal(standardTransport(182,c).transportExtraCents,3198);
 }
});
test('estimate retains J+30 minimum and exact PayPal amount',async()=>{
 const {service,cfg,counts,getRow}=harness({stock:'insufficient',expectedServiceCents:20900});multipartConfig(cfg);
 cfg.standard_grouped_profiles=[{ownerApprovedEstimate:true,verified:false,capacity:182,lengthCm:60,widthCm:50,heightCm:38,weightGrams:9300,roundTripCents:5198}];
 assert.equal((await service.preview(multi(182,'event_confort','2027-01-31'))).eligible,false);
 const raw=multi(182,'event_confort','2027-02-01'),b=await service.preview(raw);
 assert.equal(b.serviceCents,20900);assert.equal(b.cautionCents,4725);assert.equal(b.transport.estimatedGrouping,true);
 await assert.rejects(service.create({...raw,acceptedServiceCents:18900,acceptedCautionCents:4725}),/price_changed/);assert.equal(counts().createCount,0);
 await service.create({...raw,acceptedServiceCents:20900,acceptedCautionCents:4725});assert.equal(getRow().quote.transport.transportExtraCents,2000);assert.equal(counts().createCount,1);
});
