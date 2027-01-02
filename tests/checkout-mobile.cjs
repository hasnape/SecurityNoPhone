// Browser-only mobile integration. No network payment, real order or Formspree submission.
// Executes offline: synthetic HTTPS origin, local files, simulated gateway, no live websites.
const {chromium,devices}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const root='https://snf-checkout-test.invalid';
const source=path.resolve(__dirname,'..');
const assetRoot=process.env.SNF_TEST_ASSETS||path.join(source,'node_modules');
const ref='22222222-2222-4222-8222-222222222222';
const today=(days)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
async function run(){
 const browser=await chromium.launch({headless:true,...(process.env.SNF_TEST_BROWSER?{executablePath:process.env.SNF_TEST_BROWSER}:{})});
 try {
 for(const lang of ['fr','en','de','ar']){
  const ctx=await browser.newContext({...devices['iPhone 13'],locale:lang,serviceWorkers:'block'});
  await ctx.addInitScript(({lang})=>{localStorage.setItem('lang',lang);localStorage.setItem('cookiesAccepted','false');localStorage.setItem('snf-banner-dismissed','1');},{lang});
  let eligible=true,procurement=false,price=6900,caution=1725;const calls=[];let externalPosts=0;
  await ctx.route('**/*',async route=>{
   const u=new URL(route.request().url()),method=route.request().method();
   if(u.origin===root){
    if(u.pathname==='/js/checkout-config.js')return route.fulfill({contentType:'text/javascript',body:"window.snfCheckoutConfig={enabled:true,serviceEnabled:true,adminEnabled:false,endpoint:'/__checkout-test'};"});
    if(u.pathname==='/__checkout-test'){
     const b=route.request().postDataJSON();calls.push(b);
     const preview={eligible,reason:eligible?(procurement?'replenishment_30_days':'stock_available'):'stock_insufficient_before_30_days',serviceCents:price,cautionCents:caution,termsVersion:'test-terms',cancellationTerms:'CONDITIONS FICTIVES DE RECETTE'};
     if(b.action==='preview')return route.fulfill({json:preview});
     if(b.action==='create'){assert.equal(b.booking.acceptedServiceCents,price);assert.equal(b.booking.acceptedCautionCents,caution);return route.fulfill({json:{id:ref,state:'order_created',approvalUrl:'https://www.paypal.com/checkoutnow?token=TEST_ONLY'}});}
     if(b.action==='capture')return route.fulfill({json:{id:ref,state:procurement?'paid_procurement':'paid_stock',amountCents:price,cautionCents:caution}});
     return route.fulfill({status:400,json:{error:'unexpected_test_action'}});
    }
    const file=path.resolve(source,'.'+decodeURIComponent(u.pathname));
    if(!file.startsWith(source+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:''});
    return route.fulfill({path:file});
   }
   if(u.hostname==='www.paypal.com'&&u.searchParams.get('token')==='TEST_ONLY')return route.fulfill({status:302,headers:{location:root+'/paiement-retour.html?checkout='+ref+'&result=ok'},body:''});
   if(method==='GET'){
    const external=u.hostname==='cdn.jsdelivr.net'&&u.pathname.startsWith('/npm/bootstrap@5.3.3/')?path.join(assetRoot,'bootstrap',u.pathname.slice('/npm/bootstrap@5.3.3/'.length)):u.hostname==='unpkg.com'&&u.pathname==='/aos@2.3.1/dist/aos.js'?path.join(assetRoot,'aos','dist','aos.js'):null;
    if(external&&fs.existsSync(external))return route.fulfill({path:external});
   }
   if(method!=='GET')externalPosts++;
   return route.abort();
  });
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(root+'/commande.html#event_mini',{waitUntil:'domcontentloaded'});
  const el=id=>page.locator('#'+id);
  await el('snfCheckoutPanel').waitFor({state:'visible'});
  await page.waitForFunction(lang=>document.documentElement.lang===lang,lang);
  assert.equal(await el('snfCheckoutPay').isDisabled(),true);
  await el('offerType').selectOption('event_mini');
  await el('pouchModel').selectOption('avec_fenetre');
  await el('rentalMode').selectOption('sans');
  await el('requestedDate').fill(today(60));
  await el('nom').fill('TEST MOBILE');await el('email').fill('test@example.invalid');await el('adresse').fill('Lyon 69007');
  await el('snfCheckoutCountry').selectOption('FR');await el('snfCheckoutPostal').fill('69007');await el('snfCheckoutStandard').check();
  await el('snfCheckoutPreview').click();await el('snfCheckoutSummary').waitFor({state:'visible'});
  assert.match(await el('snfCheckoutService').innerText(),/69|٦٩/);
  assert.equal(await el('snfCheckoutPay').isDisabled(),true);
  await el('snfCheckoutAccept').check();assert.equal(await el('snfCheckoutPay').isDisabled(),false);
  // Field changes must discard accepted amounts and re-disable payment.
  await el('requestedDate').fill(today(61));assert.equal(await el('snfCheckoutPay').isDisabled(),true);
  eligible=false;await el('snfCheckoutPreview').click();await page.waitForFunction(()=>!document.getElementById('snfCheckoutPreview').disabled);
  assert.equal(await el('snfCheckoutSummary').isHidden(),true);
  assert.equal(await el('snfCheckoutPay').isDisabled(),true);
  assert.ok(await page.locator('#orderForm [type=submit]').count());
  // Test 182 pouches and procurement route; simulated provider only.
  eligible=true;procurement=true;price=18900;caution=4725;
  await el('offerType').selectOption('event_confort');await el('pouchModel').selectOption('avec_fenetre');await el('rentalMode').selectOption('sans');await el('requestedDate').fill(today(60));
  await el('snfCheckoutPreview').click();await el('snfCheckoutSummary').waitFor({state:'visible'});
  assert.match(await el('snfCheckoutService').innerText(),/189|١٨٩/);
  const scope=await el('snfCheckoutPanel').evaluate(e=>{const r=e.getBoundingClientRect();return {width:r.width,viewport:document.documentElement.clientWidth};});
  assert.ok(scope.width<=scope.viewport+1,'checkout panel must fit mobile viewport');
  if(process.env.SNF_TEST_SCREENSHOTS){await el('snfCheckoutPanel').screenshot({path:path.join(process.env.SNF_TEST_SCREENSHOTS,'checkout-'+lang+'.png')});}
  await el('snfCheckoutAccept').check();await el('snfCheckoutPay').click();
  await page.waitForURL(/paiement-retour\.html\?checkout=/);
  await page.waitForFunction(()=>document.getElementById('snfCheckoutReturnReference')?.textContent?.startsWith('PAY-'));
  assert.equal(calls.filter(x=>x.action==='create').length,1);assert.equal(calls.filter(x=>x.action==='capture').length,1);
  assert.equal(externalPosts,0,'no external POST should occur');
  assert.deepEqual(errors,[],'no unhandled page errors');
  console.log(lang+': mobile panel, price, stock fallback, consent, simulated redirect and return OK');
  await ctx.close();
 }
 } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
