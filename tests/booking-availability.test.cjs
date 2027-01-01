const {test}=require('node:test');const assert=require('node:assert/strict');const {readRequest,replenishmentState,onlineAvailabilityState}=require('../js/booking-availability.js');
function form(values){return {querySelector:id=>values[id]?typeof values[id]==='object'?values[id]:{value:values[id],validity:{valid:true}}:null};}
const event={'#offerType':'event_mini','#pouchModel':'avec_fenetre','#quantity':'49','#requestedDate':'2099-01-03'};
test('event holds selected day and opener',()=>assert.deepEqual(readRequest(form(event)),{p_start:'2099-01-03',p_end:'2099-01-03',p_window:49,p_opaque:0,p_openers:1}));
test('mixed model exact split',()=>assert.deepEqual(readRequest(form({...event,'#pouchModel':'mixte','#windowQty':'40'})),{p_start:'2099-01-03',p_end:'2099-01-03',p_window:40,p_opaque:9,p_openers:1}));
test('invalid dates, invalid split and purchase remain on manual quote',()=>{assert.equal(readRequest(form({...event,'#requestedDate':{value:'2099-01-03',validity:{valid:false}}})),null);assert.equal(readRequest(form({...event,'#pouchModel':'mixte','#windowQty':'49'})),null);assert.equal(readRequest(form({...event,'#offerType':'achat'})),null);});
test('long rental uses inclusive dates',()=>assert.deepEqual(readRequest(form({...event,'#offerType':'location_pro','#pouchModel':'sans_fenetre','#startDate':'2099-01-03','#endDate':'2099-01-09'})),{p_start:'2099-01-03',p_end:'2099-01-09',p_window:0,p_opaque:49,p_openers:1}));
test('public client only reads availability, never sends customer data or credentials',async()=>{
 const originalFetch=global.fetch;
 try {
  let call;
  global.fetch=async (url,options)=>{call={url,options};return {ok:true,json:async()=> 'available'}};
  require('../js/booking-public-api.js');
  const args=readRequest(form(event));
  assert.deepEqual(Object.keys(global.snfPublicAvailability),['check']);
  assert.equal(await global.snfPublicAvailability.check(args),'available');
  assert.match(call.url,/^https:\/\/[^/]+\.supabase\.co\/rest\/v1\/rpc\/snf_check_availability$/);
  assert.equal(call.options.credentials,'omit');
  assert.equal(call.options.headers.Authorization,undefined);
  assert.deepEqual(JSON.parse(call.options.body),args);
  assert.match(call.options.headers.apikey,/^sb_publishable_/);
 } finally {global.fetch=originalFetch;}
});

test('large rental with 30 days notice is a sourcing opportunity, not a confirmed stock promise',()=>{
 const values={...event,'#offerType':'location_personnalisee','#quantity':'1000','#startDate':'2027-01-31','#endDate':'2027-02-01'};
 assert.equal(replenishmentState(form(values),'2027-01-01'),'replenishment');
 assert.equal(replenishmentState(form({...values,'#startDate':'2027-01-30'}),'2027-01-01'),'lead_time');
 assert.equal(replenishmentState(form({...values,'#quantity':'100'}),'2027-01-01'),null);
 assert.equal(replenishmentState(form({...values,'#quantity':'100001'}),'2027-01-01'),'replenishment');
 assert.equal(replenishmentState(form({...values,'#offerType':'achat'}),'2027-01-01'),null);
 assert.equal(replenishmentState(form({...event,'#offerType':'event_confort','#quantity':'182','#requestedDate':'2027-01-31'}),'2027-01-01'),'replenishment');
 assert.equal(replenishmentState(form({...values,'#endDate':'2027-01-01'}),'2027-01-01'),null);
});

test('online rental stock rule: current stock suffices regardless of quantity; only insufficient stock requires J+30',()=>{
 assert.equal(onlineAvailabilityState('available',{p_start:'2027-01-03'},'2027-01-01'),'available');
 assert.equal(onlineAvailabilityState('insufficient',{p_start:'2027-01-30'},'2027-01-01'),'insufficient');
 assert.equal(onlineAvailabilityState('insufficient',{p_start:'2027-01-31'},'2027-01-01'),'replenishment');
 assert.equal(onlineAvailabilityState('manual',{p_start:'2027-01-31'},'2027-01-01'),'replenishment');
});
