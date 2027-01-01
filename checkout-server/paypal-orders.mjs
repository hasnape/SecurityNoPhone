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
    async createOrder({quote,reference,idempotencyKey}){
      if(!quote?.eligible||quote.currency!=='EUR'||typeof reference!=='string'||!reference||reference.length>100)throw Error('ineligible_quote');
      const amount=value(quote.serviceCents);
      const reply=await post('/v2/checkout/orders',{intent:'CAPTURE',purchase_units:[{reference_id:reference,custom_id:reference,description:'SecurityNoPhone – Location de pochettes',amount:{currency_code:'EUR',value:amount}}],payment_source:{paypal:{experience_context:{user_action:'PAY_NOW',shipping_preference:'NO_SHIPPING'}}}},idempotencyKey);
      verifyOrderId(reply.id);
      if(reply.status!=='CREATED'&&reply.status!=='PAYER_ACTION_REQUIRED')throw Error('unexpected_order_state');
      // Do not store or expose a payer URL until the trusted booking/amount has been persisted.
      return {id:reply.id,status:reply.status,approvalUrl:reply.links?.find(x=>['approve','payer-action'].includes(x.rel))?.href||null};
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
