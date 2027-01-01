// Server-only PayPal Orders v2 client. No secrets or alternate destination in browser.
// A trusted, persisted booking reference and quote are required by the calling service.
// Default to sandbox. The application must keep its end-to-end live enable switch off
// until stock holds, capture reconciliation and refund handling have been validated.
const SANDBOX='https://api-m.sandbox.paypal.com';
const LIVE='https://api-m.paypal.com';
export function createPayPalClient({clientId,clientSecret,environment='sandbox',liveEnabled=false,fetchImpl=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms)),log=()=>{}}) {
  if(typeof clientId!=='string'||!clientId||typeof clientSecret!=='string'||!clientSecret)throw Error('paypal_credentials_missing');
  if(!['sandbox','live'].includes(environment)||environment==='live'&&!liveEnabled)throw Error('paypal_live_disabled');
  const origin=environment==='live'?LIVE:SANDBOX;
  let cache=null;
  const credentials=()=>btoa(clientId+':'+clientSecret);
  async function send(path,options){
    let res;
    for(let i=0;i<3;i++){
      res=await fetchImpl(origin+path,options);
      if(res.status!==429)break;
      if(i<2){
        const seconds=Number(res.headers.get('Retry-After'));
        await sleep(Number.isFinite(seconds)&&seconds>0?Math.min(seconds*1000,15000):500*2**i);
      }
    }
    const body=await res.json().catch(()=>({}));
    if(!res.ok){
      log({status:res.status,debugId:body.debug_id||res.headers.get('paypal-debug-id'),name:body.name});
      const error=Error(body.details?.some(x=>x.issue==='INSTRUMENT_DECLINED')?'instrument_declined':'paypal_request_failed');
      error.status=res.status;throw error;
    }
    return body;
  }
  async function token(){
    if(cache&&Date.now()<cache.expires)return cache.value;
    const value=await send('/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+credentials(),'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials'});
    if(!value.access_token||!Number.isFinite(value.expires_in))throw Error('paypal_auth_invalid');
    cache={value:value.access_token,expires:Date.now()+Math.max(0,value.expires_in-60)*1000};
    return cache.value;
  }
  async function post(path,payload,key){
    if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{1,108}$/.test(key))throw Error('invalid_idempotency_key');
    return send(path,{method:'POST',headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json','PayPal-Request-Id':key,Prefer:'return=representation'},body:JSON.stringify(payload)});
  }
  function value(cents){if(!Number.isSafeInteger(cents)||cents<=0)throw Error('invalid_price');return (cents/100).toFixed(2)}
  function verifyOrderId(id){if(typeof id!=='string'||!/^[A-Z0-9]{10,40}$/.test(id))throw Error('invalid_order_id')}
  return {
    // Only the protected sandbox validation harness may call this method.
    // The test number is an official PayPal static test card, never user card data.
    async createSandboxCardOrder({quote,reference,idempotencyKey}){
      if(environment!=='sandbox'||!quote?.eligible||quote.currency!=='EUR')throw Error('sandbox_only');
      const reply=await post('/v2/checkout/orders',{intent:'CAPTURE',purchase_units:[{reference_id:reference,custom_id:reference,description:'SecurityNoPhone – SANDBOX only',amount:{currency_code:'EUR',value:value(quote.serviceCents)}}],
        payment_source:{card:{number:'4012888888881881',expiry:'2028-06',security_code:'146',name:'TEST SANDBOX',billing_address:{address_line_1:'1 rue de Test',admin_area_2:'Lyon',postal_code:'69000',country_code:'FR'}}}},idempotencyKey);
      verifyOrderId(reply.id);
      if(reply.status!=='COMPLETED'&&reply.status!=='APPROVED')throw Error('sandbox_card_requires_action');
      return {id:reply.id,status:reply.status,approvalUrl:'https://www.sandbox.paypal.com/checkoutnow?token='+reply.id};
    },
    async inspectOrder(orderId) {
      verifyOrderId(orderId);
      return send('/v2/checkout/orders/'+orderId,{method:'GET',headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});
    },
    async inspectRefund(refundId){
      verifyOrderId(refundId);
      return send('/v2/payments/refunds/'+refundId,{method:'GET',headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});
    },
    async refundCapture({captureId,quote,idempotencyKey}){
      verifyOrderId(captureId);
      if(!quote?.eligible||quote.currency!=='EUR')throw Error('invalid_refund');
      const reply=await post('/v2/payments/captures/'+captureId+'/refund',{amount:{currency_code:'EUR',value:value(quote.serviceCents)}},idempotencyKey);
      if(reply.amount?.currency_code!=='EUR'||reply.amount?.value!==value(quote.serviceCents)||!reply.id)throw Error('reconcile_refund');
      return {refundId:reply.id,status:reply.status,amount:reply.amount.value,currency:'EUR'};
    },
    async sandboxWebhookHistory(){
      if(environment!=='sandbox')throw Error('sandbox_only');
      const now=new Date(),start=new Date(now.getTime()-60*60*1000);
      const query=new URLSearchParams({page_size:'20',start_time:start.toISOString().replace(/\.\d{3}Z$/,'Z'),end_time:now.toISOString().replace(/\.\d{3}Z$/,'Z')});
      const data=await send('/v1/notifications/webhooks-events?'+query.toString(),{method:'GET',headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});
      return {events:(data.events||[]).map(e=>({id:e.id,type:e.event_type,status:e.status,created:e.create_time})),hasNext:(data.links||[]).some(l=>l.rel==='next')};
    },
    async setupSandboxWebhook(url){
      if(environment!=='sandbox'||url!=='https://djssmjjxydwdwxhukcgf.supabase.co/functions/v1/snf-checkout-sandbox/webhook')throw Error('sandbox_only');
      const wanted=['CHECKOUT.ORDER.APPROVED','PAYMENT.CAPTURE.COMPLETED','PAYMENT.CAPTURE.PENDING','PAYMENT.CAPTURE.DENIED','PAYMENT.CAPTURE.REFUNDED'];
      const got=await send('/v1/notifications/webhooks',{method:'GET',headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});
      const existing=got.webhooks?.filter(w=>w.url===url)||[];
      if(existing.length>1)throw Error('duplicate_webhook');
      if(existing.length===1){const have=existing[0].event_types?.map(x=>x.name)||[];if(!wanted.every(x=>have.includes(x)))throw Error('webhook_events_mismatch');return {id:existing[0].id,reused:true};}
      const created=await post('/v1/notifications/webhooks',{url,event_types:wanted.map(name=>({name}))},'SNF-SANDBOX-WEBHOOK-V1');
      if(!created.id||created.url!==url)throw Error('webhook_create_failed');
      return {id:created.id,reused:false};
    },
    async verifyWebhook({rawBody,headers,webhookId}){
      if(!webhookId||typeof rawBody!=='string'||rawBody.length>1000000) return false;
      const fields={auth_algo:headers.get('paypal-auth-algo'),cert_url:headers.get('paypal-cert-url'),
      transmission_id:headers.get('paypal-transmission-id'),transmission_sig:headers.get('paypal-transmission-sig'),
      transmission_time:headers.get('paypal-transmission-time'),webhook_id:webhookId};
      if(Object.values(fields).some(v=>typeof v!=='string'||!v)||!['SHA256withRSA','SHA256WITHRSA'].includes(fields.auth_algo))return false;
      const cert=new URL(fields.cert_url);
      if(cert.protocol!=='https:'||!['api.paypal.com','api-m.paypal.com','api.sandbox.paypal.com','api-m.sandbox.paypal.com'].includes(cert.hostname))return false;
      JSON.parse(rawBody); // Reject invalid JSON but preserve raw event bytes in envelope.
      const body=JSON.stringify(fields).slice(0,-1)+',"webhook_event":'+rawBody+'}';
      const response=await send('/v1/notifications/verify-webhook-signature',{method:'POST',headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'},body});
      return response.verification_status==='SUCCESS';
    },
    async createOrder({quote,reference,idempotencyKey,returnUrl,cancelUrl}){
      if(!quote?.eligible||quote.currency!=='EUR'||typeof reference!=='string'||!reference||reference.length>100)throw Error('ineligible_quote');
      const amount=value(quote.serviceCents);
      const experience={user_action:'PAY_NOW',shipping_preference:'NO_SHIPPING'};
      for(const [key,url] of [['return_url',returnUrl],['cancel_url',cancelUrl]]){if(url!==undefined){const u=new URL(url);if(u.origin!=='https://securitynophone.com'||u.pathname!=='/paiement-retour.html')throw Error('invalid_return_url');experience[key]=u.href;}}
      const reply=await post('/v2/checkout/orders',{intent:'CAPTURE',purchase_units:[{reference_id:reference,custom_id:reference,description:'SecurityNoPhone – Location de pochettes',amount:{currency_code:'EUR',value:amount}}],payment_source:{paypal:{experience_context:experience}}},idempotencyKey);
      verifyOrderId(reply.id);
      if(reply.status!=='CREATED'&&reply.status!=='PAYER_ACTION_REQUIRED')throw Error('unexpected_order_state');
      // Do not store or expose a payer URL until the trusted booking/amount has been persisted.
      const approvalUrl=reply.links?.find(x=>['approve','payer-action'].includes(x.rel))?.href||null;
      if(approvalUrl){const u=new URL(approvalUrl);if(u.protocol!=='https:'||!(environment==='sandbox'?['www.sandbox.paypal.com','sandbox.paypal.com']:['www.paypal.com','paypal.com']).includes(u.hostname))throw Error('invalid_approval_url');}
      return {id:reply.id,status:reply.status,approvalUrl};
    },
    async captureOrder({orderId,quote,reference,idempotencyKey}){
      verifyOrderId(orderId);
      if(!quote?.eligible||quote.currency!=='EUR')throw Error('ineligible_quote');
      const reply=await post('/v2/checkout/orders/'+orderId+'/capture',{},idempotencyKey);
      const units=reply.purchase_units;
      const captures=units?.[0]?.payments?.captures;
      if(reply.id!==orderId||units?.length!==1||units[0].reference_id!==reference||captures?.length!==1)
        throw Error('reconcile_capture');
      const c=captures[0];
      if(c.amount?.currency_code!=='EUR'||c.amount?.value!==value(quote.serviceCents)||!c.id)
        throw Error('reconcile_capture');
      // Only a completed captured payment is a successful payment. Pending/unknown
      // must be reconciled, never retried with a fresh idempotency key.
      return {orderId,captureId:c.id,status:c.status,paid:reply.status==='COMPLETED'&&c.status==='COMPLETED',amount:c.amount.value,currency:'EUR'};
    }
  };
}

