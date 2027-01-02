import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteRental} from './checkout-policy.mjs';
const date='2027-01-01';
const base={offer:'location_personnalisee',quantity:97,windowQty:87,opaqueQty:10,start:'2027-01-30',end:'2027-01-30',mode:'sans'};
const available={stock:'available',logisticsVerified:true,extrasCents:0};
const insufficient={...available,stock:'insufficient'};
test('stock sufficiency permits payment under 30 days',()=>{let q=quoteRental(base,available,date);assert.equal(q.eligible,true);assert.equal(q.serviceCents,10900);assert.equal(q.cautionCents,2725)});
test('29 days and insufficient stock: no payment',()=>{assert.equal(quoteRental(base,insufficient,date).eligible,false)});
test('30 days and insufficient stock: payment eligible',()=>{let q=quoteRental({...base,start:'2027-01-31',end:'2027-01-31'},insufficient,date);assert.equal(q.eligible,true);assert.equal(q.reason,'replenishment_30_days')});
test('quantity greater than 100 is not by itself a blocker',()=>{let q=quoteRental({...base,quantity:182,windowQty:182,opaqueQty:0},available,date);assert.equal(q.eligible,true);assert.equal(q.serviceCents,18900)});
test('large quantities allowed for procurement from 30 days',()=>{let q=quoteRental({...base,quantity:1000,windowQty:1000,opaqueQty:0,start:'2027-02-28',end:'2027-04-30'},insufficient,date);assert.equal(q.eligible,true);assert.equal(q.serviceCents,496951);assert.equal(q.cautionCents,116460)});
test('transport cost must be validated rather than charging an estimate',()=>{assert.equal(quoteRental(base,{stock:'available'},date).reason,'logistics_quote_required')});
test('Nîmes example: service and separate caution',()=>{let q=quoteRental({...base,offer:'event_confort',quantity:182,windowQty:182,opaqueQty:0,start:'2027-08-21',end:'2027-08-21',mode:'avec',agents:1,agentDays:1,agentHours:7},{...insufficient,extrasCents:10000},date);assert.equal(q.serviceCents,38900);assert.equal(q.cautionCents,4725)});
test('do not trust client amount supplied',()=>{assert.equal(quoteRental({...base,total:1,price:1},available,date).serviceCents,10900)});
test('fixed pack quantity and dates cannot be tampered with',()=>{assert.equal(quoteRental({...base,offer:'event_confort'},available,date).eligible,false);assert.equal(quoteRental({...base,start:'2027-02-30'},available,date).eligible,false)});
test('agent charge preserved and invalid days rejected',()=>{assert.equal(quoteRental({...base,mode:'avec',agents:1,agentDays:2,agentHours:7},available,date).eligible,false)});

