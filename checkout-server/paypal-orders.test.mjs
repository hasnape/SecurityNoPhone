import test from 'node:test';
import assert from 'node:assert/strict';
import {createPayPalClient} from './paypal-orders.mjs';
const quote={eligible:true,serviceCents:38900,currency:'EUR'};
const id='ABCDEF123456789';
const res=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
function mock(captureStatus='COMPLETED',amount='389.00'){
 const calls=[];
 const fetchImpl=async(url,options)=>{
   calls.push({url,options});
   if(url.endsWith('/token'))return res({access_token:'sandbox-only-test',expires_in:3600});
   if(url.endsWith('/capture'))return res({id,status:captureStatus,purchase_units:[{reference_id:'SNF-test',payments:{captures:[{id:'CAPTURE-test',status:captureStatus,amount:{currency_code:'EUR',value:amount}}]}}]});
   return res({id,status:'CREATED',links:[{rel:'approve',href:'https://www.sandbox.paypal.com/checkoutnow?token=test'}]},201);
 };
 return {calls,client:createPayPalClient({clientId:'sandbox_test',clientSecret:'sandbox_test_only',fetchImpl})};
}
test('create/capture uses sandbox, server quote and distinct durable idempotency keys',async()=>{
 const {calls,client}=mock(); await client.createOrder({quote,reference:'SNF-test',idempotencyKey:'create-booking-1'});
 const p=await client.captureOrder({orderId:id,quote,reference:'SNF-test',idempotencyKey:'capture-booking-1'});
 assert.equal(p.paid,true);assert.equal(calls.length,3);assert.ok(calls.every(c=>c.url.startsWith('https://api-m.sandbox.paypal.com/')));
 assert.equal(JSON.parse(calls[1].options.body).purchase_units[0].amount.value,'389.00'); assert.equal(calls[1].options.headers['PayPal-Request-Id'],'create-booking-1');assert.equal(calls[2].options.headers['PayPal-Request-Id'],'capture-booking-1');
});
test('pending is never paid',async()=>{let {client}=mock('PENDING');assert.equal((await client.captureOrder({orderId:id,quote,reference:'SNF-test',idempotencyKey:'capture-2'})).paid,false)});
test('unexpected captured amount requires reconciliation',async()=>{let {client}=mock('COMPLETED','3.89');await assert.rejects(client.captureOrder({orderId:id,quote,reference:'SNF-test',idempotencyKey:'capture-3'}),/reconcile_capture/)});
test('live is disabled without explicit environment switch',()=>assert.throws(()=>createPayPalClient({clientId:'test',clientSecret:'test',environment:'live'}),/live_disabled/));
test('ineligible quote cannot create an order',async()=>{let {client,calls}=mock();await assert.rejects(client.createOrder({quote:{...quote,eligible:false},reference:'SNF-test',idempotencyKey:'create-2'}),/ineligible_quote/);assert.equal(calls.length,0)});
