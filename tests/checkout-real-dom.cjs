const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const {JSDOM}=require('jsdom');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
const testId='22222222-2222-4222-8222-222222222222';
async function run(){
 for(const lang of ['fr','en','de','ar']){
  const dom=new JSDOM(read('commande.html'),{url:'https://snf-checkout-test.invalid/commande.html?quote='+testId+'#event_mini',runScripts:'outside-only'});
  const w=dom.window,d=w.document;await tick();
  d.documentElement.lang=lang;
  w.eval(read('js/translations.js'));
  for(const node of d.querySelectorAll('[data-i18n]')){const value=w.translations[lang][node.dataset.i18n];if(value&&node.tagName!=='META')node.textContent=value;}
  w.snfCheckoutConfig={enabled:true,serviceEnabled:true,adminEnabled:false,endpoint:'/__checkout-test'};
  const e=id=>d.getElementById(id);
  const fields={offerType:'event_mini',pouchModel:'avec_fenetre',quantity:'49',requestedDate:'2099-01-02',rentalMode:'sans',nom:'TEST',email:'test@example.invalid',adresse:'Lyon 69007',snfCheckoutCountry:'FR',snfCheckoutPostal:'69007'};
  for(const [id,value] of Object.entries(fields))e(id).value=value;
  e('snfCheckoutStandard').checked=true;
  const calls=[];let eligible=true,q=69,transport=null;
  w.fetch=async(_,opt)=>{
   const b=JSON.parse(opt.body);calls.push(b);
   const p={eligible,reason:eligible?'stock_available':'stock_insufficient_before_30_days',serviceCents:q*100,cautionCents:1725,currency:'EUR',termsVersion:'test',cancellationTerms:'CONDITIONS TEST',baseCents:transport?18900:6900,transport};
   if(b.action==='load_quote')return {ok:true,json:async()=>({booking:{...w.snfCheckoutOnline.readBooking(e('orderForm')),quantity:182,windowQty:182,contact:{address:'Nimes'}},preview:{...p,serviceCents:38900,cautionCents:4725,reason:'replenishment_30_days'}})};
   return {ok:true,json:async()=>p};
  };
  w.eval(read('js/checkout-online.js'));d.dispatchEvent(new w.Event('DOMContentLoaded'));
  assert.equal(e('snfCheckoutPanel').hidden,false);
  assert.equal(d.querySelector('[data-i18n="availability_note"]').textContent,w.translations[lang].availability_note);
  assert.equal(d.querySelector('[data-i18n="notice_short"]').textContent,w.translations[lang].notice_short);
  assert.equal(d.querySelector('[data-i18n="large_booking_terms"]').textContent,w.translations[lang].large_booking_terms);
  assert.notEqual(w.translations[lang].notice_short,w.translations[lang].checkout_lead_rule);
  assert.notEqual(w.translations[lang].large_booking_terms,w.translations[lang].checkout_intro);
  assert.equal(e('snfCheckoutPay').disabled,true);
  e('snfCheckoutPreview').click();await tick();
  assert.equal(calls.at(-1).action,'preview');assert.equal(e('snfCheckoutSummary').hidden,false);
  assert.equal(e('snfCheckoutAccept').checked,false);
  e('snfCheckoutAccept').checked=true;e('snfCheckoutAccept').dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(e('snfCheckoutPay').disabled,false);
  e('requestedDate').value='2099-01-03';e('requestedDate').dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(e('snfCheckoutPay').disabled,true);assert.equal(e('snfCheckoutSummary').hidden,true);
  transport={parcels:2,parcelCapacity:95,extraParcelCents:3198,transportExtraCents:3198};q=220.98;e('snfCheckoutPreview').click();await tick();assert.equal(e('snfCheckoutTransport').hidden,false);assert.match(e('snfCheckoutTransport').textContent,/31[,.]98|٣١٫٩٨/);assert.equal(e('snfCheckoutAccept').checked,false);transport=null;q=69;
  eligible=false;e('snfCheckoutPreview').click();await tick();
  assert.equal(e('snfCheckoutStatus').textContent,w.translations[lang].checkout_short_stock);
  assert.equal(e('snfCheckoutPay').disabled,true);assert.ok(d.querySelector('#orderForm [type="submit"]'));
  eligible=true;e('snfCheckoutLoadQuote').click();await tick();
  assert.equal(calls.at(-1).action,'load_quote');assert.equal(e('snfCheckoutSummary').hidden,false);
  assert.match(e('snfCheckoutService').textContent,/389|٣٨٩/);assert.match(e('snfCheckoutCaution').textContent,/47|٤٧/);
  assert.equal(e('snfCheckoutPay').disabled,true);
  assert.equal(calls.filter(x=>x.action==='create').length,0);
  dom.window.close();console.log(lang+': HTML DOM / consent / short stock / exact quote OK');
 }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
