// Pure orchestration around the private database and PayPal Orders v2.
// Dependencies supplied by server only; browser never supplies stock, extras, or order ID.
import {quoteRental,parisToday} from './checkout-policy.mjs';
const DAY=86400000;
const O=['event_mini','event_essentiel','event_confort','event_grand','event_prestige','location_personnalisee'];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const session=/^[a-f0-9]{64}$/i;
const email=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digest=async(s)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
export const hashRequest=digest;
function day(value){if(typeof value!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value))throw Error('invalid_date');const ms=Date.parse(value+'T00:00:00Z');if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==value)throw Error('invalid_date');return ms/DAY;}
function plus(value,n){return new Date((day(value)+n)*DAY).toISOString().slice(0,10)}
function clean(v,max,required=false){if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)||required&&!v.trim())throw Error('invalid_contact');return v.trim()}
function integer(v){if(!Number.isSafeInteger(v))throw Error('invalid_request');return v;}
export function normalize(raw){
 if(!raw||typeof raw!=='object'||!O.includes(raw.offer))throw Error('unsupported_offer');
 if(raw.honeypot)throw Error('invalid_request');
 const q=integer(raw.quantity), w=integer(raw.windowQty),o=integer(raw.opaqueQty);
 if(q<10||q>100000||w<0||o<0||w+o!==q)throw Error('invalid_quantity');
 const start=raw.start,end=raw.end;day(start);day(end);
 const mode=raw.mode;if(!['sans','avec'].includes(mode))throw Error('invalid_agent');
 const contact={name:clean(raw.contact?.name,120,true),email:clean(raw.contact?.email,254,true).toLowerCase(),address:clean(raw.contact?.address,160,true)};
 if(!email.test(contact.email))throw Error('invalid_contact');
 const input={offer:raw.offer,quantity:q,windowQty:w,opaqueQty:o,start,end,mode,
  agents:mode==='avec'?integer(raw.agents):0,agentDays:mode==='avec'?integer(raw.agentDays):0,agentHours:mode==='avec'?integer(raw.agentHours):0,
  zone:mode==='avec'?clean(raw.zone,40,true):'',city:mode==='avec'?clean(raw.city,120,true):'',lodging:mode==='avec'&&raw.lodging===true,
  branding:raw.branding===true,standardDelivery:raw.standardDelivery===true,
  country:clean(raw.country||'',2).toUpperCase(),postalCode:clean(raw.postalCode||'',12),notes:clean(raw.notes||'',1000)};
 if(mode==='avec'&&!['lyon','hors_lyon'].includes(input.zone))throw Error('invalid_agent');
 return {input,contact};
}
const priceQuote=(input,extrasCents,stock,today)=>quoteRental(input,{stock,logisticsVerified:true,extrasCents},today);
function amountCents(v){if(typeof v!=='string'||!/^\d+\.\d{2}$/.test(v))throw Error('amount_invalid');const n=Number(v.replace('.',''));if(!Number.isSafeInteger(n))throw Error('amount_invalid');return n}
function equalCapture(row,order){
 if(order.id!==row.order_id||order.purchase_units?.length!==1)throw Error('order_mismatch');
 const unit=order.purchase_units[0];
 if(unit.reference_id!==row.id||unit.custom_id!==row.id||unit.amount?.currency_code!=='EUR'||amountCents(unit.amount.value)!==Number(row.amount_cents))throw Error('order_mismatch');
 const captures=unit.payments?.captures||[];
 if(captures.length>1)throw Error('multiple_captures');
 if(!captures.length)return null;
 const c=captures[0];
 if(!c.id||c.amount?.currency_code!=='EUR'||amountCents(c.amount.value)!==Number(row.amount_cents)||row.capture_id&&row.capture_id!==c.id)throw Error('capture_mismatch');
 return {captureId:c.id,status:c.status==='COMPLETED'&&order.status!=='COMPLETED'?'PENDING':c.status,amountCents:amountCents(c.amount.value),currency:c.amount.currency_code,orderId:row.order_id};
}
const completedStates=new Set(['paid_stock','paid_procurement','refund_pending','refunded']);
function output(row,now=Date.now()){
 if(!row)return {state:'not_found'};
 const state=['held','order_created'].includes(row.state)&&Date.parse(row.hold_expires)<=now?'expired':row.state;
 return {id:row.id,state,amountCents:Number(row.amount_cents),cautionCents:Number(row.caution_cents),currency:'EUR',procurement:row.procurement,holdExpires:row.hold_expires,approvalUrl:state==='order_created'?row.approval_url:undefined};
}
function fixedReturn(row,mode){return 'https://securitynophone.com/paiement-retour.html?checkout='+encodeURIComponent(row.id)+'&result='+mode;}
// Grouping is opt-in only after the merchant has verified a real packed carton
// and its all-in round-trip rate. Standard boxes remain the safe fallback.
// Group capacities use whole standard-carton equivalents; no physical packing is inferred.
function validGroupedProfiles(cfg,cap){
 const raw=cfg.standard_grouped_profiles;
 if(!Array.isArray(raw)||raw.length>4)return [];
 return raw.filter(p=>{
  if(!p||p.verified!==true||![p.capacity,p.roundTripCents,p.lengthCm,p.widthCm,p.heightCm,p.weightGrams].every(Number.isSafeInteger))return false;
  const dims=[p.lengthCm,p.widthCm,p.heightCm],vol=dims.reduce((a,b)=>a*b,1)/5000;
  if(p.capacity<=cap||p.capacity>5*cap||p.capacity%cap!==0||p.roundTripCents<0||p.roundTripCents>100000||dims.some(x=>x<1||x>120)||dims.reduce((a,b)=>a+b)>150||p.weightGrams<1||p.weightGrams>25000)return false;
  // Published no-volume Pro tariff floor (TTC round trip); verified final price may include insurance.
  return p.roundTripCents>=(Math.max(vol,p.weightGrams/1000)<=10?2840:4192);
 }).map(p=>({slots:p.capacity/cap,cost:p.roundTripCents,capacity:p.capacity})).sort((a,b)=>a.slots-b.slots||a.cost-b.cost);
}
// The owner explicitly approved estimates based on the 95-pouch reference carton.
 // This is a conservative planning profile, not a physical measurement.
function estimateGroupedPlan(quantity,cfg,cap,extra){
 if(cap!==95||!Array.isArray(cfg.standard_grouped_profiles)||cfg.standard_grouped_profiles.length>4)return null;
 const p=cfg.standard_grouped_profiles.find(x=>x?.ownerApprovedEstimate===true&&x.verified!==true&&
 x.capacity===182&&x.lengthCm===60&&x.widthCm===50&&x.heightCm===38&&x.weightGrams===9300&&x.roundTripCents===5198);
 if(!p)return null;
 const baselineCount=Math.ceil(quantity/cap),baselineCost=baselineCount*extra;
 let best={cost:baselineCost,parcels:baselineCount,ordinary:baselineCount,grouped:0};
 for(let grouped=1;grouped<=Math.ceil(quantity/p.capacity);grouped++){
  const ordinary=Math.ceil(Math.max(0,quantity-grouped*p.capacity)/cap),cost=grouped*p.roundTripCents+ordinary*extra,parcels=grouped+ordinary;
  if(cost<best.cost||(cost===best.cost&&parcels<best.parcels))best={cost,parcels,ordinary,grouped};
 }
 if(best.grouped===0||best.cost>=baselineCost)return null;
 return {parcels:best.parcels,parcelCapacity:cap,extraParcelCents:extra,transportExtraCents:Math.max(0,best.cost-extra),
  standardParcels:best.ordinary,groupedParcels:best.grouped,groupedFormats:[{capacity:p.capacity,count:best.grouped}],estimatedGrouping:true};
}
export function standardTransport(quantity,cfg){
 const cap=cfg.standard_parcel_capacity,extra=cfg.standard_extra_parcel_cents;
 if(cap==null&&extra==null)return null; // Legacy single-shipment configuration.
 if(!Number.isSafeInteger(quantity)||quantity<1||quantity>100000||!Number.isSafeInteger(cap)||cap<1||!Number.isSafeInteger(extra)||extra<0)throw Error('logistics_quote_required');
 const slots=Math.ceil(quantity/cap),baseline=(slots-1)*extra;
 if(!Number.isSafeInteger(baseline))throw Error('logistics_quote_required');
 const profiles=[{slots:1,cost:extra,capacity:cap},...validGroupedProfiles(cfg,cap)];
 if(profiles.length===1)return estimateGroupedPlan(quantity,cfg,cap,extra)??{parcels:slots,parcelCapacity:cap,extraParcelCents:extra,transportExtraCents:baseline};
 const dp=[{cost:0,count:0,profile:0,previous:0}];
 for(let n=1;n<=slots;n++){
  let best=null;
  for(let i=0;i<profiles.length;i++){
   const p=profiles[i],previous=Math.max(0,n-p.slots),prior=dp[previous],candidate={cost:prior.cost+p.cost,count:prior.count+1,profile:i,previous};
   if(!best||candidate.cost<best.cost||(candidate.cost===best.cost&&candidate.count<best.count))best=candidate;
  }
  dp[n]=best;
 }
 const selected=dp[slots],transportExtraCents=Math.max(0,selected.cost-extra);
 // Preserve exact legacy response when grouping yields no verified configuration improvement.
 if(transportExtraCents>=baseline)return {parcels:slots,parcelCapacity:cap,extraParcelCents:extra,transportExtraCents:baseline};
 const counts=Array(profiles.length).fill(0);
 for(let n=slots;n>0;n=dp[n].previous)counts[dp[n].profile]++;
 const groupedParcels=counts.slice(1).reduce((a,b)=>a+b,0);
 return {parcels:selected.count,parcelCapacity:cap,extraParcelCents:extra,transportExtraCents,standardParcels:counts[0],groupedParcels,
  groupedFormats:profiles.slice(1).map((p,i)=>({capacity:p.capacity,count:counts[i+1]})).filter(p=>p.count>0)};
}
function hasStandard(input,cfg){
 return cfg.standard_enabled===true&&Number.isInteger(cfg.standard_max_qty)&&input.quantity<=cfg.standard_max_qty&&input.standardDelivery
  &&input.country==='FR'&&/^\d{5}$/.test(input.postalCode)&&! /^(20|97|98)/.test(input.postalCode)
  &&input.mode==='sans'&&!input.branding&&!input.notes;
}
export function createCheckoutService({db,paypal,environment='sandbox',today=parisToday,makeId=()=>crypto.randomUUID(),fingerprint=async(v)=>digest(v),now=()=>Date.now()}){
 const rpc=(name,args)=>db.rpc('snf_checkout_'+name,{p_env:environment,...args});
 const transition=(id,action,data={})=>rpc('transition',{p_id:id,p_action:action,p_data:data});
 const get=async(id,order=null)=>rpc('get',{p_id:id||null,p_order:order||null});
 const config=async()=>{const c=await rpc('config',{});if(!c?.enabled||!c?.bridge_ready)throw Error('checkout_disabled');return c;};
 async function plan(raw,{skipStock=false}={}){
  const cfg=await config(),{input,contact}=normalize(raw),hash=await digest(JSON.stringify({input,contact})),date=today();
  if(!cfg.accept_new)throw Error('checkout_paused');
  // Price computed even for quote-required requests; never sent to PayPal unless logistics are known.
  const base=priceQuote(input,0,'available',date);
  if(!base.eligible)throw Error(base.reason);
  let logistics=null;
  const locale=['fr','en','de','ar'].includes(raw.language)?raw.language:'fr';
  let cancellationTerms='';
  if(raw.approvedQuoteId){
   if(!uuid.test(raw.approvedQuoteId))throw Error('invalid_quote_id');
   logistics=await rpc('logistics',{p_hash:hash,p_quote_id:raw.approvedQuoteId});
   if(!logistics)return {eligible:false,reason:'quote_expired',quote:base,input,contact,hash,cfg};
   cancellationTerms=logistics.terms_text||'';
   logistics={id:logistics.id,extras:Number(logistics.extra_cents),holdStart:logistics.hold_start,holdEnd:logistics.hold_end,openers:logistics.openers};
  }else if(hasStandard(input,cfg)){
   cancellationTerms=cfg.customer_cancellation_terms?.[locale]||'';
   const transport=standardTransport(input.quantity,cfg);
   logistics={id:null,extras:transport?.transportExtraCents??0,holdStart:plus(input.start,-cfg.shipping_before),holdEnd:plus(input.end,cfg.shipping_after),openers:1,transport};
  }
  if(!logistics||!cancellationTerms)return {eligible:false,reason:'logistics_quote_required',quote:base,input,contact,hash,cfg};
  if(day(logistics.holdStart)<day(date)||day(logistics.holdStart)>day(input.start)||day(logistics.holdEnd)<day(input.end)||day(logistics.holdEnd)-day(logistics.holdStart)>730)
   return {eligible:false,reason:'logistics_quote_required',quote:base,input,contact,hash,cfg};
  const stock=skipStock?'available':await rpc('preview_stock',{p_start:logistics.holdStart,p_end:logistics.holdEnd,p_window:input.windowQty,p_opaque:input.opaqueQty,p_openers:logistics.openers});
  const quote=priceQuote(input,logistics.extras,stock,date);
  return {eligible:quote.eligible,reason:quote.reason,quote,input,contact,hash,cfg,logistics,cancellationTerms};
 }
 async function ownerRow(id,token){
  if(!uuid.test(id||'')||!session.test(token||''))throw Error('unauthorized');
  const row=await get(id);
  if(!row||row.session_hash!==await digest(token))throw Error('unauthorized');
  return row;
 }
 async function attachOrder(row){
  if(row.state!=='held'||row.order_id)return output(row,now());
  if(Date.parse(row.hold_expires)<=now())throw Error('hold_expired');
  const order=await paypal.createOrder({quote:row.quote,reference:row.id,idempotencyKey:row.id+'-create',returnUrl:fixedReturn(row,'ok'),cancelUrl:fixedReturn(row,'cancel')});
  if(!order.approvalUrl)throw Error('approval_url_missing');
  return output(await transition(row.id,'attach_order',{orderId:order.id,approvalUrl:order.approvalUrl}),now());
 }
 async function create(raw,ip='unknown'){
  if(!uuid.test(raw.requestKey||'')||!session.test(raw.sessionToken||''))throw Error('invalid_session');
  if(raw.acceptedTermsVersion===undefined||!Number.isSafeInteger(raw.acceptedServiceCents)||!Number.isSafeInteger(raw.acceptedCautionCents))throw Error('price_acceptance_required');
  await config();
  const normalized=normalize(raw),hash=await digest(JSON.stringify(normalized)),sessionHash=await digest(raw.sessionToken);
  const existing=await rpc('get_request',{p_key:raw.requestKey});
  if(existing){
   if(existing.request_hash!==hash||existing.session_hash!==sessionHash||Number(existing.amount_cents)!==raw.acceptedServiceCents||Number(existing.caution_cents)!==raw.acceptedCautionCents||existing.terms_version!==raw.acceptedTermsVersion)throw Error('idempotency_conflict');
   return attachOrder(existing);
  }
  // Skip preview stock to allow idempotent retry; DB decides eligibility under stock lock.
  const p=await plan(raw,{skipStock:true});
  if(!p.eligible)throw Error(p.reason);
  if(p.cfg.terms_version!==raw.acceptedTermsVersion||p.quote.serviceCents!==raw.acceptedServiceCents||p.quote.cautionCents!==raw.acceptedCautionCents)throw Error('price_changed');
  const {input,contact,logistics}=p;
  const row=await rpc('prepare',{p_id:makeId(),p_key:raw.requestKey,p_hash:hash,p_session:sessionHash,p_email:await fingerprint(contact.email),p_ip:await fingerprint(ip),p_request:input,p_contact:contact,p_quote:{...p.quote,transport:logistics.transport??null,termsVersion:p.cfg.terms_version,cancellationTerms:p.cancellationTerms},p_start:input.start,p_end:input.end,p_hold_start:logistics.holdStart,p_hold_end:logistics.holdEnd,p_window:input.windowQty,p_opaque:input.opaqueQty,p_openers:logistics.openers,p_quote_id:logistics.id});
  return attachOrder(row);
 }
 async function settle(row,c){
  if(c.status==='COMPLETED')return transition(row.id,'capture_complete',c);
  if(['DENIED','DECLINED','FAILED'].includes(c.status))return transition(row.id,'capture_denied',c);
  return transition(row.id,'capture_pending',c);
 }
 async function reconcileOrCapture(row,{allowCapture=true}={}){
  if(completedStates.has(row.state)||['cancelled','expired'].includes(row.state))return row;
  if(!row.order_id)throw Error('order_missing');
  if(row.state==='held')throw Error('order_missing');
  let order,c;
  try{order=await paypal.inspectOrder(row.order_id);c=equalCapture(row,order);}
  catch(e){if(['capturing','payment_pending','reconcile'].includes(row.state))await transition(row.id,'capture_unknown');throw e;}
  if(c){
   if(row.state==='order_created')row=await transition(row.id,'begin_capture');
   return settle(row,c);
  }
  if(!allowCapture||order.status!=='APPROVED'){
   // No approval, no capture. Ambiguity leaves any in-flight hold intact.
   return row;
  }
  if(row.state==='order_created')row=await transition(row.id,'begin_capture');
  if(completedStates.has(row.state))return row;
  if(!['capturing','reconcile','payment_pending'].includes(row.state))return row;
  if(row.capture_id)return row; // a pending capture is reconciled via GET/webhooks, not recaptured.
  // Never create a fresh operation after PayPal's idempotency window or unknown clock.
  if(!row.capture_started_at||now()-Date.parse(row.capture_started_at)>3*60*60*1000){return transition(row.id,'capture_unknown');}
  try{
   const response=await paypal.captureOrder({orderId:row.order_id,quote:row.quote,reference:row.id,idempotencyKey:row.id+'-capture'});
   return await settle(row,{captureId:response.captureId,status:response.status==='COMPLETED'&&!response.paid?'PENDING':response.status,orderId:row.order_id,amountCents:amountCents(response.amount),currency:response.currency});
  }catch(e){await transition(row.id,'capture_unknown');throw e;}
 }
 async function refund(id){
  const row=await transition(id,'begin_refund');
  if(row.state==='refunded')return output(row,now());
  let r;
  if(row.refund_id){
   const f=await paypal.inspectRefund(row.refund_id);
   if(f.id!==row.refund_id||f.amount?.currency_code!=='EUR'||amountCents(f.amount.value)!==Number(row.amount_cents))throw Error('refund_mismatch');
   r={refundId:f.id,status:f.status,amount:f.amount.value,currency:f.amount.currency_code};
  }else{
   if(!row.refund_started_at||now()-Date.parse(row.refund_started_at)>3*60*60*1000)throw Error('manual_refund_required');
   r=await paypal.refundCapture({captureId:row.capture_id,quote:row.quote,idempotencyKey:row.id+'-refund'});
  }
  const data={refundId:r.refundId,amountCents:amountCents(r.amount),currency:r.currency};
  if(r.status!=='COMPLETED')return {...output(await transition(id,'refund_pending_update',data),now()),refundStatus:r.status};
  return output(await transition(id,'refund_complete',data),now());
 }
 const allowedEvents=new Set(['CHECKOUT.ORDER.APPROVED','PAYMENT.CAPTURE.COMPLETED','PAYMENT.CAPTURE.PENDING','PAYMENT.CAPTURE.DENIED','PAYMENT.CAPTURE.REFUNDED']);
 async function processEvent(e){
  let row=e.order_id?await get(null,e.order_id):null;
  if(!row&&e.payload?.resource?.captureId)row=await rpc('find_capture',{p_capture:e.payload.resource.captureId});
  if(!row)return; // other PayPal activities never change this registry.
  if(e.event_type==='PAYMENT.CAPTURE.REFUNDED'){
   // Only acknowledge the full verified refund of our own capture; external
   // partial refunds are left for operator reconciliation.
   const refundId=e.payload?.resource?.id;
   if(!refundId)return;
   if(row.state!=='refund_pending'){await transition(row.id,'external_refund_review');return;}
   const refund=await paypal.inspectRefund(refundId);
   if(refund.status==='COMPLETED'&&refund.amount?.currency_code==='EUR'&&amountCents(refund.amount.value)===Number(row.amount_cents)){
    const related=refund.links?.some(l=>l.rel==='up'&&new URL(l.href).pathname.endsWith('/'+row.capture_id));
    if(related)await transition(row.id,'refund_complete',{refundId,amountCents:Number(row.amount_cents),currency:'EUR'});
   }
   return;
  }
  await reconcileOrCapture(row,{allowCapture:e.event_type==='CHECKOUT.ORDER.APPROVED'});
 }
 return {
  async preview(raw){const p=await plan(raw);const q=p.quote;return {eligible:p.eligible,reason:p.reason,serviceCents:q.serviceCents??(Number.isSafeInteger(q.baseCents)&&Number.isSafeInteger(q.agentCents)?q.baseCents+q.agentCents+(p.logistics?.extras??0):null),cautionCents:q.cautionCents??null,baseCents:q.baseCents??null,agentCents:q.agentCents??null,transport:p.logistics?.transport??null,termsVersion:p.cfg.terms_version,cancellationTerms:p.cancellationTerms??null,currency:'EUR'};},
  create,
  async capture(id,token){const row=await ownerRow(id,token);return output(await reconcileOrCapture(row),now());},
  async status(id,token){const row=await ownerRow(id,token);return output(await reconcileOrCapture(row,{allowCapture:false}).catch(()=>row),now());},
  async cancel(id,token){const row=await ownerRow(id,token);return output(await transition(row.id,'cancel_unpaid'),now());},
  async loadQuote(id,recipientEmail,locale='fr'){
   if(!uuid.test(id||'')||typeof recipientEmail!=='string'||!email.test(recipientEmail.trim()))throw Error('invalid_quote_id');
   const row=await rpc('quote_load',{p_id:id,p_email:recipientEmail.trim().toLowerCase()});
   if(!row)throw Error('quote_expired');
   const booking={...row.request,contact:row.contact,approvedQuoteId:row.id,language:locale};
   return {booking,preview:await this.preview(booking)};
  },
  async adminQuote(raw,extras,holdStart,holdEnd,openers,terms){
   const {input,contact}=normalize(raw),d=today();
   if(!Number.isSafeInteger(extras)||extras<0||!Number.isSafeInteger(openers)||openers<1||day(holdStart)<day(d)||day(holdStart)>day(input.start)||day(holdEnd)<day(input.end)||day(holdEnd)-day(holdStart)>730)throw Error('invalid_quote');
   const q=priceQuote(input,extras,'available',d);if(!q.eligible)throw Error(q.reason);
   const cancellationTerms=clean(terms||'',2000,true);if(cancellationTerms.length<10)throw Error('invalid_quote');
   const id=await rpc('admin_quote_v2',{p_hash:await digest(JSON.stringify({input,contact})),p_extras:extras,p_start:holdStart,p_end:holdEnd,p_openers:openers,p_request:input,p_contact:contact,p_terms:cancellationTerms});
   return {id,quote:q,cancellationTerms,termsVersion:(await config()).terms_version};
  },
  refund,
  async promote(id){return output(await transition(id,'promote_procurement'),now());},
  async enqueueWebhook({rawBody,headers,webhookId}){
   if(!await paypal.verifyWebhook({rawBody,headers,webhookId}))throw Error('webhook_invalid');
   const e=JSON.parse(rawBody);
   if(typeof e.id!=='string'||!allowedEvents.has(e.event_type))return {accepted:true,ignored:true};
   const orderId=e.event_type==='CHECKOUT.ORDER.APPROVED'?e.resource?.id:e.resource?.supplementary_data?.related_ids?.order_id;
   // Persist only necessary fields, not personal payer data.
   const captureId=e.resource?.supplementary_data?.related_ids?.capture_id||(e.event_type==='PAYMENT.CAPTURE.REFUNDED'?e.resource?.links?.find(l=>l.rel==='up'&&/\/v2\/payments\/captures\/[A-Z0-9]+$/.test(l.href||''))?.href?.split('/').pop():e.resource?.id);
   const payload={resource:{id:e.resource?.id,status:e.resource?.status,amount:e.resource?.amount,captureId}};
   const inserted=await rpc('event_put',{p_event_id:e.id,p_type:e.event_type,p_order:orderId||null,p_payload:payload});
   return {accepted:true,duplicate:!inserted};
  },
  async drainOne(){
   const event=await rpc('event_claim',{});
   if(event){try{await processEvent(event);await rpc('event_finish',{p_id:event.event_id,p_done:true});}catch(e){await rpc('event_finish',{p_id:event.event_id,p_done:false});throw e;}return {event:true};}
   return {event:false};
  },
  async reconcileOne(){
   const row=await rpc('reconcile_claim',{});if(!row)return {reconciled:false};
   if(row.state==='refund_pending')await refund(row.id);
   else await reconcileOrCapture(row,{allowCapture:true});
   return {reconciled:true};
  },
  async outboxOne(deliver){
   const item=await rpc('outbox_claim',{});if(!item)return {sent:false};
   if(environment==='sandbox'){await rpc('outbox_finish',{p_id:item.id,p_done:true});return {sent:true,sandbox:true};}
   try{const row=await get(item.checkout_id);await deliver({item,row});await rpc('outbox_finish',{p_id:item.id,p_done:true});return {sent:true};}catch(e){await rpc('outbox_finish',{p_id:item.id,p_done:false});throw e;}
  },
  async ops(){return rpc('ops_snapshot',{});}
 };
}
