const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const {JSDOM}=require('jsdom');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
(async()=>{
 for(const lang of ['fr','en','de','ar']){
  const dom=new JSDOM(read('retraction.html'),{url:'https://snf-test.invalid/retraction.html',runScripts:'outside-only'});
  const w=dom.window,d=w.document;await tick();d.documentElement.lang=lang;
  w.eval(read('js/translations.js'));const e=id=>d.getElementById(id);
  const calls=[];let ok=false;
  w.fetch=async(url,opt)=>{calls.push({url,method:opt.method,data:Object.fromEntries(opt.body.entries())});return {ok};};
  w.eval(read('js/withdrawal.js'));d.dispatchEvent(new w.Event('DOMContentLoaded'));
  assert.ok(e('withdrawalForm').action.endsWith('/f/mbgyqblr'));
  assert.equal(e('withdrawalCopy').hidden,true);
  for(const [id,value] of Object.entries({withdrawalFirst:'Test',withdrawalLast:'Interne',withdrawalEmail:'test@example.invalid',withdrawalContract:'REF-TEST-ONLY'}))e(id).value=value;
  const submit=()=>e('withdrawalForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  submit();await tick();assert.equal(calls.length,1);assert.equal(e('withdrawalStatus').textContent,w.translations[lang].withdrawal_error);assert.equal(e('withdrawalCopy').hidden,true);
  ok=true;submit();await tick();assert.equal(calls.length,2);
  assert.equal(calls[1].method,'POST');assert.equal(calls[1].data.submission_type,'withdrawal');assert.equal(calls[1].data.type_de_soumission,'retractation');assert.equal(calls[1].data.reference_contrat,'REF-TEST-ONLY');assert.equal(calls[1].data.langue,lang);
  assert.equal(e('withdrawalStatus').textContent,w.translations[lang].withdrawal_sent);assert.equal(e('withdrawalCopy').hidden,false);assert.equal(e('withdrawalSubmit').disabled,true);
  submit();await tick();assert.equal(calls.length,2);
  dom.window.close();console.log(lang+': withdrawal form / failure / confirmation / duplicate prevention OK');
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
