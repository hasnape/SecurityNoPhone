(function(){
 'use strict';
 document.addEventListener('DOMContentLoaded',()=>{
  const form=document.getElementById('withdrawalForm');if(!form)return;
  const btn=document.getElementById('withdrawalSubmit'),msg=document.getElementById('withdrawalStatus'),copy=document.getElementById('withdrawalCopy');
  const t=k=>window.translations?.[document.documentElement.lang]?.[k]||window.translations?.fr?.[k]||k;
  let busy=false,sent=false,receipt='';
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(busy||sent||!form.checkValidity())return;
   const data=new FormData(form);const timestamp=new Date().toISOString();
   data.set('declaration',t('withdrawal_statement'));
   data.set('langue',document.documentElement.lang||'fr');
   data.set('heure_envoi_client',timestamp);
   busy=true;btn.disabled=true;msg.textContent=t('withdrawal_sending');
   try{
    const res=await fetch(form.action,{method:'POST',body:data,headers:{Accept:'application/json'},cache:'no-store'});
    if(!res.ok)throw Error('withdrawal_not_confirmed');
    sent=true;
    receipt=['SecurityNoPhone',t('withdrawal_statement'),t('withdrawal_last')+': '+data.get('nom'),t('withdrawal_first')+': '+data.get('prenom'),t('withdrawal_email')+': '+data.get('email'),t('withdrawal_contract')+': '+data.get('reference_contrat'),timestamp].join('\n');
    msg.textContent=t('withdrawal_sent');copy.hidden=false;
   } catch(_){msg.textContent=t('withdrawal_error');btn.disabled=false;}
   finally{busy=false;}
  });
  copy.addEventListener('click',()=>{
   if(!receipt)return;
   const url=URL.createObjectURL(new Blob([receipt],{type:'text/plain;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='SecurityNoPhone-declaration-retractation.txt';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
 });
})();
