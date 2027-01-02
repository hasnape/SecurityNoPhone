// Supabase Edge Function. Default disabled; the sandbox deployment replaces the
// defaultMode literal with sandbox. Live requires separate reviewed gates.
import {createCheckoutService} from './checkout-service.mjs';
import {createPayPalClient} from './paypal-orders.mjs';
const defaultMode='disabled';
const mode=Deno.env.get('SNF_CHECKOUT_MODE')||defaultMode;
const allowedOrigins=new Set(['https://securitynophone.com','https://www.securitynophone.com']);
const projectUrl=Deno.env.get('SUPABASE_URL')||'';
const serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
const anonKey=Deno.env.get('SUPABASE_ANON_KEY')||'';
const testKey=Deno.env.get('SNF_CHECKOUT_SANDBOX_TEST_SECRET')||'';
const workerKey=Deno.env.get('SNF_CHECKOUT_WORKER_SECRET')||'';
const hmacKey=mode==='live'?(Deno.env.get('SNF_CHECKOUT_LIVE_HMAC_SECRET')||''):(mode==='sandbox'?testKey:'');
const webhookId=Deno.env.get(mode==='sandbox'?'SNF_PAYPAL_SANDBOX_WEBHOOK_ID':'SNF_PAYPAL_LIVE_WEBHOOK_ID')||'';
const liveEnabled=mode==='live'&&Deno.env.get('SNF_CHECKOUT_LIVE_ENABLED')==='true'&&Deno.env.get('SNF_CHECKOUT_WORKER_READY')==='true'&&Deno.env.get('SNF_CHECKOUT_RELEASE_VALIDATED')==='true'&&!!webhookId;
const sandboxEnabled=mode==='sandbox'&&!!testKey;
function headers(req:Request){
 const origin=req.headers.get('origin')||'';
 return {'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin',
 ...(allowedOrigins.has(origin)?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'content-type,authorization,x-snf-sandbox-test','Access-Control-Allow-Methods':'POST,OPTIONS'}:{})};
}
const respond=(req:Request,body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:headers(req)});
async function matches(a:string|null,b:string){
 if(!a||!b||a.length!==b.length)return false;
 const encoder=new TextEncoder(),x=new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(a))),y=new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(b)));
 let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;
}
const permittedErrors=new Set(['checkout_disabled','checkout_paused','logistics_quote_required','stock_insufficient_before_30_days','invalid_checkout','invalid_request','unsupported_offer','invalid_quantity','invalid_offer','invalid_model','invalid_agent','invalid_contact','invalid_date','invalid_session','invalid_quote','quote_expired','invalid_quote_id','price_acceptance_required','price_changed','hold_expired','idempotency_conflict','checkout_rate_limit','unauthorized','payment_not_cancelable','payment_not_refundable','procurement_not_ready','manual_refund_required','order_missing','webhook_invalid','instrument_declined','requires_manual_quote']);
function safeErr(e:unknown){const message=e instanceof Error?e.message:'checkout_error';return permittedErrors.has(message)?message:'checkout_error';}
function statusFor(error:string){return error==='unauthorized'?403:['checkout_disabled','checkout_paused'].includes(error)?503:error==='checkout_rate_limit'?429:error==='checkout_error'?502:400;}
const db={async rpc(name:string,args:unknown){
 const result=await fetch(projectUrl+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:serviceKey,Authorization:'Bearer '+serviceKey,'Content-Type':'application/json'},body:JSON.stringify(args)});
 const data=await result.json().catch(()=>null);
 if(!result.ok){const msg=typeof data?.message==='string'?data.message:'checkout_error';throw Error(permittedErrors.has(msg)?msg:'checkout_error');}
 return data;
}};
async function fingerprint(value:string){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(hmacKey),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
}
let instance:ReturnType<typeof createCheckoutService>|null=null;
let sandboxCard:ReturnType<typeof createCheckoutService>|null=null;
function paypalClient(){return createPayPalClient({environment:mode,liveEnabled,clientId:Deno.env.get(mode==='sandbox'?'SNF_PAYPAL_SANDBOX_CLIENT_ID':'SNF_PAYPAL_LIVE_CLIENT_ID'),clientSecret:Deno.env.get(mode==='sandbox'?'SNF_PAYPAL_SANDBOX_CLIENT_SECRET':'SNF_PAYPAL_LIVE_CLIENT_SECRET'),log:(v:unknown)=>console.warn('paypal status and debug ID',v)});}
function getService(card=false){
 if(card&&mode!=='sandbox')throw Error('unauthorized');
 if(card&&sandboxCard)return sandboxCard;
 if(!card&&instance)return instance;
 const pp=paypalClient();
 const adapter=card?{...pp,createOrder:pp.createSandboxCardOrder}:pp;
 const svc=createCheckoutService({db,paypal:adapter,environment:mode,fingerprint});
 if(card)sandboxCard=svc;else instance=svc;return svc;
}
async function owner(req:Request){
 if(mode==='sandbox')return matches(req.headers.get('x-snf-sandbox-test'),testKey);
 const bearer=req.headers.get('authorization');if(!bearer?.startsWith('Bearer ')||!anonKey)return false;
 // Existing SECURITY DEFINER RPC itself verifies auth.uid() against snf_private.admins.
 // Its response is never returned, logged, or used as a permission claim beyond HTTP 200.
 const r=await fetch(projectUrl+'/rest/v1/rpc/snf_admin_snapshot',{method:'POST',headers:{apikey:anonKey,Authorization:bearer,'Content-Type':'application/json'},body:'{}'});
 return r.ok;
}
async function deliver({item,row}:{item:any,row:any}){
 // Only the verified live merchant's Formspree endpoint. No external messages in sandbox.
 if(mode!=='live'||!liveEnabled)throw Error('checkout_disabled');
 const r=await fetch('https://formspree.io/f/mbgyqblr',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
  submission_type:'paypal_checkout_alert',alert_kind:item.kind,alert_id:item.id,
  booking_reference:'PAY-'+row.id,payment_status:row.state,amount_eur:(Number(row.amount_cents)/100).toFixed(2),caution_eur:(Number(row.caution_cents)/100).toFixed(2),
  quantity:row.window_qty+row.opaque_qty,window_qty:row.window_qty,opaque_qty:row.opaque_qty,booking_start:row.event_start,booking_end:row.event_end,
  standard_parcels:row.quote?.transport?.parcels??null,ordinary_parcels:row.quote?.transport?.standardParcels??row.quote?.transport?.parcels??null,grouped_parcels:row.quote?.transport?.groupedParcels??0,grouped_formats:JSON.stringify(row.quote?.transport?.groupedFormats??[]),estimated_grouping:row.quote?.transport?.estimatedGrouping===true,transport_extra_eur:row.quote?.transport? (Number(row.quote.transport.transportExtraCents)/100).toFixed(2):null,
  nom:row.contact.name,email:row.contact.email,adresse:row.contact.address,procurement_required:row.procurement,
  message:'Alerte de réservation SecurityNoPhone : statut vérifié côté serveur, ne vaut pas expédition du matériel.'
 })});
 if(!r.ok)throw Error('merchant_alert_failed');
}
async function drain(svc:ReturnType<typeof createCheckoutService>){
 let count=0;for(let i=0;i<8;i++){const e=await svc.drainOne();if(!e.event)break;count++;}
 let reconciled=0;for(let i=0;i<8;i++){try{const r=await svc.reconcileOne();if(!r.reconciled)break;reconciled++;}catch(_){console.warn('payment reconciliation retained for retry');break;}}
 let sent=0;for(let i=0;i<8;i++){const o=await svc.outboxOne(deliver);if(!o.sent)break;sent++;}
 return {processed:count,reconciled,notifications:sent};
}
Deno.serve(async(req)=>{
 const path=new URL(req.url).pathname;
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:headers(req)});
 if(req.method!=='POST')return respond(req,{error:'method_not_allowed'},405);
 if(!(sandboxEnabled||liveEnabled)||!serviceKey||!projectUrl||!hmacKey)return respond(req,{error:'checkout_disabled'},503);
 const origin=req.headers.get('origin');
 if(origin&&!allowedOrigins.has(origin))return respond(req,{error:'origin_not_allowed'},403);
 try{
  const raw=await req.text();if(raw.length>65536)return respond(req,{error:'request_too_large'},413);
  if(path.endsWith('/webhook')){
   const configured=webhookId||(mode==='sandbox'?(await db.rpc('snf_checkout_config',{p_env:'sandbox'}))?.sandbox_webhook_id:'');
   if(!configured)return respond(req,{error:'webhook_not_configured'},503);
   const svc=getService(),result=await svc.enqueueWebhook({rawBody:raw,headers:req.headers,webhookId:configured});
   // Durable event is saved BEFORE acknowledgment; worker retries leases/outbox.
   // Attempt synchronous drain for low-latency recovery; pending events remain durable.
   try{await drain(svc);}catch(_){console.warn('verified event queued for worker');}
   return respond(req,result);
  }
  const b=JSON.parse(raw);
  if(b.action==='worker'){
   const supplied=req.headers.get('x-snf-worker');
   let ok=mode==='sandbox'&&await matches(req.headers.get('x-snf-sandbox-test'),testKey);
   if(!ok&&supplied&&/^[a-f0-9]{64}$/i.test(supplied)){
    const hex=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(supplied))),x=>x.toString(16).padStart(2,'0')).join('');
    ok=await db.rpc('snf_checkout_worker_authorized',{p_env:mode,p_digest:hex})===true;
   }
   if(!ok&&mode==='live')ok=await matches(supplied,workerKey);
   if(!ok)return respond(req,{error:'unauthorized'},403);
   return respond(req,await drain(getService()));
  }
  if(mode==='sandbox'&&!await matches(req.headers.get('x-snf-sandbox-test'),testKey))return respond(req,{error:'unauthorized'},403);
  if(b.action==='sandbox_webhook_history'){
   if(mode!=='sandbox'||!await matches(req.headers.get('x-snf-sandbox-test'),testKey))return respond(req,{error:'unauthorized'},403);
   return respond(req,await paypalClient().sandboxWebhookHistory());
  }
  if(b.action==='setup_sandbox_webhook'){
   if(mode!=='sandbox'||!await matches(req.headers.get('x-snf-sandbox-test'),testKey))return respond(req,{error:'unauthorized'},403);
   const result=await paypalClient().setupSandboxWebhook('https://djssmjjxydwdwxhukcgf.supabase.co/functions/v1/snf-checkout-sandbox/webhook');
   await db.rpc('snf_checkout_set_sandbox_webhook',{p_id:result.id});return respond(req,{configured:true,reused:result.reused});
  }
  const svc=getService(mode==='sandbox'&&b.action==='create_card_test');
  switch(b.action){
   case 'preview':return respond(req,await svc.preview(b.booking));
   case 'load_quote':return respond(req,await svc.loadQuote(b.id,b.email,b.language));
   case 'create':case 'create_card_test':
    if(b.action==='create_card_test'&&mode!=='sandbox')return respond(req,{error:'unauthorized'},403);
    return respond(req,await svc.create(b.booking,req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]||'unknown'));
   case 'capture':return respond(req,await svc.capture(b.id,b.sessionToken));
   case 'status':return respond(req,await svc.status(b.id,b.sessionToken));
   case 'cancel':return respond(req,await svc.cancel(b.id,b.sessionToken));
   case 'admin_quote':case 'admin_refund':case 'admin_promote':case 'admin_ops':
    if(!await owner(req))return respond(req,{error:'unauthorized'},403);
    if(b.action==='admin_quote')return respond(req,await svc.adminQuote(b.booking,b.extraCents,b.holdStart,b.holdEnd,b.openers,b.cancellationTerms));
    if(b.action==='admin_refund'){if(b.confirmation!=='REFUND_FULL_MERCHANT_CANCELLATION')return respond(req,{error:'refund_confirmation_required'},400);return respond(req,await svc.refund(b.id));}
    if(b.action==='admin_promote')return respond(req,await svc.promote(b.id));
    return respond(req,await svc.ops());
   default:return respond(req,{error:'invalid_request'},400);
  }
 }catch(e){const error=safeErr(e);console.warn('checkout operation result',error);return respond(req,{error},statusFor(error));}
});
