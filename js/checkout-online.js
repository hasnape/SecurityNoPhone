(function(root){
 'use strict';
 const cfg=root.snfCheckoutConfig;
 const storageKey='snf-checkout-pending-v1';
 const allowedOffers=new Set(['event_mini','event_essentiel','event_confort','event_grand','event_prestige','location_personnalisee']);
 const t=(key)=>root.translations?.[document.documentElement.lang]?.[key]||root.translations?.fr?.[key]||key;
 const money=cents=>new Intl.NumberFormat(document.documentElement.lang||'fr',{style:'currency',currency:'EUR'}).format(cents/100);
 const val=(form,id)=>form.querySelector(id)?.value||'';
 const checked=(form,id)=>form.querySelector(id)?.checked===true;
 function readBooking(form){
  const offer=val(form,'#offerType'), model=val(form,'#pouchModel'),q=Number(val(form,'#quantity'));
  if(!allowedOffers.has(offer)||!Number.isSafeInteger(q)||q<10)return null;
  let w=0,o=0;
  if(model==='avec_fenetre')w=q;
  else if(model==='sans_fenetre')o=q;
  else if(model==='mixte'){w=Number(val(form,'#windowQty'));o=q-w;if(!Number.isSafeInteger(w)||w<=0||o<=0)return null;}
  else return null;
  const event=offer.startsWith('event_'),start=val(form,event?'#requestedDate':'#startDate'),end=event?start:val(form,'#endDate');
  if(!start||!end||end<start)return null;
  const mode=val(form,'[data-rental-mode]');
  const booking={offer,quantity:q,windowQty:w,opaqueQty:o,start,end,mode,
   agents:Number(val(form,'#additionalAgents')),agentDays:Number(val(form,'#agentDays')),agentHours:Number(val(form,'#agentHours')),
   zone:val(form,'#interventionZone'),city:val(form,'#interventionCity'),lodging:checked(form,'#lodgingRequired'),
   branding:checked(form,'#branding'),country:val(form,'#snfCheckoutCountry'),postalCode:val(form,'#snfCheckoutPostal'),
   standardDelivery:checked(form,'#snfCheckoutStandard'),notes:val(form,'#infos'),honeypot:val(form,'[name="_gotcha"]'),
   language:document.documentElement.lang||'fr',contact:{name:val(form,'#nom'),email:val(form,'#email'),address:val(form,'#adresse')}};
  const quoteId=val(form,'#snfCheckoutApprovedQuote');
  if(quoteId)booking.approvedQuoteId=quoteId;
  return booking;
 }
 async function request(body,token){
  const existing=['capture','status','cancel'].includes(body.action);
  const admin=body.action?.startsWith('admin_')&&!!token;
  if(!cfg?.endpoint||!(cfg.enabled||(existing&&cfg.serviceEnabled)||(admin&&cfg.adminEnabled)))throw Error('checkout_disabled');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
   const res=await fetch(cfg.endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),credentials:'omit',cache:'no-store',signal:controller.signal});
   const data=await res.json().catch(()=>({error:'checkout_error'}));
   if(!res.ok)throw Error(data.error||'checkout_error');
   return data;
  }finally{clearTimeout(timer);}
 }
 function readPending(){try{return JSON.parse(sessionStorage.getItem(storageKey)||'null')}catch{return null}}
 function writePending(obj){try{sessionStorage.setItem(storageKey,JSON.stringify(obj));return true}catch{return false}}
 async function digest(text){const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')}
 function token(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')}
 const messages={
  logistics_quote_required:'checkout_quote_required',stock_insufficient_before_30_days:'checkout_short_stock',quote_expired:'checkout_quote_required',
  invalid_contact:'checkout_fields',invalid_quantity:'checkout_fields',invalid_agent:'checkout_fields',price_changed:'checkout_price_changed',
  hold_expired:'checkout_expired',checkout_paused:'checkout_unavailable',checkout_disabled:'checkout_unavailable',checkout_rate_limit:'checkout_unavailable',
  payment_not_cancelable:'checkout_pending',unauthorized:'checkout_unavailable',checkout_error:'checkout_unavailable',idempotency_conflict:'checkout_price_changed'
 };
 const reason=code=>t(messages[code]||'checkout_unavailable');
 function bindOrder(form){
  const panel=form.querySelector('#snfCheckoutPanel');if(!panel||!cfg?.enabled)return;
  const preview=panel.querySelector('#snfCheckoutPreview'),pay=panel.querySelector('#snfCheckoutPay'),check=panel.querySelector('#snfCheckoutAccept'),box=panel.querySelector('#snfCheckoutSummary'),status=panel.querySelector('#snfCheckoutStatus');
  let result=null,booking=null,busy=false,seq=0,loadedQuote=false;
  const q=(id)=>panel.querySelector(id);
  const noticeMap={notice_short:'checkout_lead_rule',availability_note:'checkout_availability_note',large_booking_terms:'checkout_intro'};
  for(const [oldKey,newKey] of Object.entries(noticeMap)){for(const el of form.querySelectorAll(`[data-i18n="${oldKey}"]`)){el.dataset.i18n=newKey;el.textContent=t(newKey);}}
  const optional=()=>allowedOffers.has(val(form,'#offerType'));
  function update(){
   panel.hidden=!optional();if(panel.hidden)return;
   if(result?.eligible){
    q('#snfCheckoutService').textContent=money(result.serviceCents);q('#snfCheckoutCaution').textContent=money(result.cautionCents);
    const transportLine=q('#snfCheckoutTransport');
    if(transportLine){const v=result.transport;transportLine.hidden=!(v&&Number.isSafeInteger(v.parcels)&&Number.isSafeInteger(v.transportExtraCents));
      transportLine.textContent=transportLine.hidden?'':t(v.groupedParcels>0?'checkout_transport_grouped_breakdown':'checkout_transport_breakdown').replace('{base}',money(result.baseCents)).replace('{n}',v.parcels).replace('{g}',v.groupedParcels||0).replace('{extra}',money(v.transportExtraCents));}
    if(q('#snfCheckoutCancellationTerms'))q('#snfCheckoutCancellationTerms').textContent=result.cancellationTerms||'';
    if(q('#snfCheckoutBookingDetails')&&booking)q('#snfCheckoutBookingDetails').textContent=t('checkout_booking_details').replace('{q}',booking.quantity).replace('{w}',booking.windowQty).replace('{o}',booking.opaqueQty).replace('{start}',booking.start).replace('{end}',booking.end).replace('{address}',booking.contact.address);
    q('#snfCheckoutPay').textContent=t('checkout_pay').replace('{price}',money(result.serviceCents));
    status.textContent=t(result.reason==='replenishment_30_days'?'checkout_replenishment':'checkout_ready');
   }else if(result){if(Number.isSafeInteger(result.serviceCents))q('#snfCheckoutService').textContent=money(result.serviceCents);status.textContent=reason(result.reason);}
   else if(!busy)status.textContent=t('checkout_check_prompt');
   box.hidden=!result?.eligible;pay.disabled=busy||!result?.eligible||!check.checked;
   preview.disabled=busy;
  }
  function invalidate(){seq++;result=null;booking=null;loadedQuote=false;check.checked=false;status.textContent=t('checkout_check_prompt');update();}
  form.addEventListener('input',e=>{if(e.target===check)return;invalidate();});
  form.addEventListener('change',e=>{if(e.target===check){update();return;}invalidate();});
  root.addEventListener('hashchange',()=>setTimeout(invalidate,0));
  document.addEventListener('language:changed',update);
  preview.addEventListener('click',async()=>{
   if(busy)return;const b=readBooking(form);if(!b||!b.contact.name||!b.contact.email||!b.contact.address){status.textContent=t('checkout_fields');return;}
   const n=++seq;busy=true;update();status.textContent=t('checkout_checking');
   try{const p=await request({action:'preview',booking:b});if(n===seq){result=p;booking=b;check.checked=false;}}
   catch(e){if(n===seq){result={eligible:false,reason:e.message};}}
   finally{busy=false;update();}
  });
  pay.addEventListener('click',async()=>{
   if(busy||!check.checked||!result?.eligible||!booking)return;
   const b=loadedQuote?booking:readBooking(form);
   if(JSON.stringify(b)!==JSON.stringify(booking)){invalidate();status.textContent=t('checkout_price_changed');return;}
   busy=true;update();status.textContent=t('checkout_connecting');
   try{
    const fingerprint=await digest(JSON.stringify(b));
    let pending=readPending();
    if(!pending||pending.fingerprint!==fingerprint){pending={fingerprint,requestKey:crypto.randomUUID(),sessionToken:token()};}
    if(!writePending(pending))throw Error('checkout_unavailable');
    const order=await request({action:'create',booking:{...b,requestKey:pending.requestKey,sessionToken:pending.sessionToken,acceptedTermsVersion:result.termsVersion,acceptedServiceCents:result.serviceCents,acceptedCautionCents:result.cautionCents}});
    if(!order.id)throw Error('checkout_error');
    pending.id=order.id;if(!writePending(pending))throw Error('checkout_unavailable');
    if(order.state==='order_created'&&order.approvalUrl){const u=new URL(order.approvalUrl);if(u.protocol!=='https:'||!['paypal.com','www.paypal.com'].includes(u.hostname))throw Error('checkout_error');root.location.assign(u.href);return;}
    root.location.assign('paiement-retour.html?checkout='+encodeURIComponent(order.id)+'&result=ok');
   }catch(e){status.textContent=reason(e.message);busy=false;pay.disabled=false;preview.disabled=false;}
  });
  const url=new URL(root.location.href),quote=url.searchParams.get('quote');
  if(quote&&/^[a-f0-9-]{36}$/i.test(quote)){
   q('#snfCheckoutApprovedQuote').value=quote;
   if(q('#snfCheckoutQuoteLoader'))q('#snfCheckoutQuoteLoader').hidden=false;
   q('#snfCheckoutLoadQuote')?.addEventListener('click',async()=>{
    if(busy)return;const entered=val(form,'#email');if(!entered){status.textContent=t('checkout_fields');return;}
    const n=++seq;busy=true;update();status.textContent=t('checkout_checking');
    try{const loaded=await request({action:'load_quote',id:quote,email:entered,language:document.documentElement.lang||'fr'});if(n===seq){booking=loaded.booking;result=loaded.preview;loadedQuote=true;check.checked=false;}}
    catch(e){if(n===seq){result={eligible:false,reason:e.message};loadedQuote=false;}}
    finally{busy=false;update();}
   });
  }
  invalidate();
 }
 async function bindReturn(){
  const target=document.getElementById('snfCheckoutReturn');if(!target)return;
  const status=document.getElementById('snfCheckoutReturnStatus'),reference=document.getElementById('snfCheckoutReturnReference'),amount=document.getElementById('snfCheckoutReturnAmount'),caution=document.getElementById('snfCheckoutReturnCaution'),retry=document.getElementById('snfCheckoutRetry');
  let row=null,loading=false,error=null;
  const params=new URL(root.location.href).searchParams,id=params.get('checkout'),cancel=params.get('result')==='cancel';
  const pending=readPending();
  function render(){
    if(error){status.textContent=reason(error);return;}
    if(!row){status.textContent=t('checkout_pending');return;}
    reference.textContent='PAY-'+row.id;
    amount.textContent=money(row.amountCents);caution.textContent=money(row.cautionCents);
    const msg={paid_stock:'checkout_paid_stock',paid_procurement:'checkout_paid_procurement',payment_pending:'checkout_pending',capturing:'checkout_pending',reconcile:'checkout_pending',order_created:'checkout_pending',expired:'checkout_expired',cancelled:'checkout_cancelled',refund_pending:'checkout_refund_pending',refunded:'checkout_refunded'};
    status.textContent=t(msg[row.state]||'checkout_pending');
    retry.hidden=['paid_stock','paid_procurement','cancelled','expired','refunded'].includes(row.state);
    if(['cancelled','expired','refunded'].includes(row.state)){try{sessionStorage.removeItem(storageKey)}catch{}}
  }
  async function load(){
   if(loading)return;loading=true;retry.disabled=true;error=null;render();
   try{
    if(!(cfg?.enabled||cfg?.serviceEnabled)||!pending?.id||pending.id!==id||!pending.sessionToken)throw Error('unauthorized');
    const args={id,sessionToken:pending.sessionToken};
    if(cancel){row=await request({action:'status',...args});if(['held','order_created'].includes(row.state))row=await request({action:'cancel',...args});}
    else row=await request({action:'capture',...args});
   }catch(e){error=e.message;}
   finally{loading=false;retry.disabled=false;render();}
  }
  retry.addEventListener('click',load);document.addEventListener('language:changed',render);await load();
 }
 root.snfCheckoutOnline={readBooking,request};
 if(typeof document!=='undefined')document.addEventListener('DOMContentLoaded',()=>{const form=document.getElementById('orderForm');if(form)bindOrder(form);void bindReturn();});
})(typeof window!=='undefined'?window:globalThis);
