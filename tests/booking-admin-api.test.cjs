const {test}=require('node:test');
const assert=require('node:assert/strict');
test('admin client uses shared public config, requires token, limits RPCs and never persists a credential',async ()=>{
 const oldFetch=global.fetch;
 try{
  require('../js/booking-public-api.js');require('../js/booking-admin-api.js');
  const api=global.snfBooking;let calls=[];
  global.fetch=async (url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({ok:true})}};
  await assert.rejects(api.rpc('snf_admin_snapshot'),/admin_required/);
  await assert.rejects(api.rpc('arbitrary_rpc',{},'test-token'),/admin_required/);
  assert.equal(calls.length,0);
  await api.rpc('snf_admin_snapshot',{},'test-token');
  assert.match(calls[0].url,/\/rest\/v1\/rpc\/snf_admin_snapshot$/);
  assert.equal(calls[0].options.headers.Authorization,'Bearer test-token');
  assert.match(calls[0].options.headers.apikey,/^sb_publishable_/);
  assert.equal(calls[0].options.credentials,'omit');
  await api.login(' test@example.invalid ','invalid-test-password');
  assert.deepEqual(JSON.parse(calls[1].options.body),{email:'test@example.invalid',password:'invalid-test-password'});
  await assert.rejects(api.changePassword('short','test-token'),/invalid_password_change/);
  await assert.rejects(api.changePassword('test-password-12',null),/invalid_password_change/);
  await api.changePassword('test-password-12','test-token');
  assert.match(calls[2].url,/\/auth\/v1\/user$/);assert.equal(calls[2].options.method,'PUT');assert.equal(calls[2].options.headers.Authorization,'Bearer test-token');assert.deepEqual(JSON.parse(calls[2].options.body),{password:'test-password-12'});
  global.fetch=async()=>({ok:false,status:400,json:async()=>({error_code:'invalid_credentials',message:'Invalid login credentials'})});
  await assert.rejects(api.login('test@example.invalid','invalid-test-password'),e=>e.code==='invalid_credentials'&&e.status===400);
 }finally{global.fetch=oldFetch;}
});
