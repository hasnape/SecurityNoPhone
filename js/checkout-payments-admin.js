(function(root){
 'use strict';
 function el(id){return document.getElementById(id)}
 function element(tag,text,cls){const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n}
 const labels={held:'En attente de paiement',order_created:'Lien de paiement créé',capturing:'Encaissement en cours',payment_pending:'Paiement en attente',reconcile:'À rapprocher avec PayPal',paid_stock:'Payé, stock réservé',paid_procurement:'Payé, réapprovisionnement nécessaire',refund_pending:'Remboursement en cours',refunded:'Remboursé'};
 const money=c=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format(Number(c)/100);
 let session=null,onRefresh=null,pending=false;
 async function call(body){if(!session)throw Error('admin_required');return root.snfCheckoutOnline.request(body,session)}
 function clear(){session=null;onRefresh=null;const panel=el('snfPaymentsPanel');if(panel)panel.hidden=true;el('snfPaymentList')?.replaceChildren();el('snfApprovedQuoteForm')?.reset();if(el('aqLink')){el('aqLink').value='';el('aqLink').hidden=true;}if(el('aqResult'))el('aqResult').textContent='';}
 function render(data){
  const list=el('snfPaymentList');if(!list)return;list.replaceChildren();
  if(!data.attempts?.length){list.append(element('p','Aucun paiement en ligne enregistré.','text-muted mb-0'));return;}
  for(const row of data.attempts){
   const item=element('article','','border rounded p-3');
   item.append(element('h3','PAY-'+row.id,'h6'),element('p',labels[row.state]||row.state,'fw-semibold mb-1'),
   element('div',row.window_qty+row.opaque_qty+' pochettes · '+row.event_start+' → '+row.event_end),
   element('div',money(row.amount_cents)+' prestation · '+money(row.caution_cents)+' caution distincte'),
   element('div',String(row.contact?.name||'')+' · '+String(row.contact?.email||''),'small'));
   if(row.state==='paid_procurement')item.append(element('p','À réapprovisionner : '+(row.window_qty-row.window_hold)+' avec fenêtre, '+(row.opaque_qty-row.opaque_hold)+' sans fenêtre, '+(row.openers-row.openers_hold)+' déverrouilleur(s).','small text-danger'));
   function action(label,fn,confirmText){
    const btn=element('button',label,'btn btn-sm btn-outline-primary mt-2 me-2');btn.type='button';
    btn.addEventListener('click',async()=>{if(pending||!root.confirm(confirmText))return;pending=true;btn.disabled=true;try{await fn();if(onRefresh)await onRefresh();}catch(e){item.append(element('p','Opération non confirmée : '+e.message,'text-danger small'));}finally{pending=false;btn.disabled=false;}});
    item.append(btn);
   }
   if(row.state==='paid_procurement')action('Matériel reçu : confirmer le stock',()=>call({action:'admin_promote',id:row.id}),'Confirmez uniquement après inventaire physique du matériel et des déverrouilleurs.');
   if(['paid_stock','paid_procurement','refund_pending'].includes(row.state))action(row.state==='refund_pending'?'Vérifier le remboursement':'Annuler et rembourser intégralement',()=>call({action:'admin_refund',id:row.id,confirmation:'REFUND_FULL_MERCHANT_CANCELLATION'}),'Confirmer le remboursement intégral de '+money(row.amount_cents)+' à la suite d’une annulation par SecurityNoPhone ?');
   list.append(item);
  }
  if(data.outbox?.length)list.append(element('p',data.outbox.length+' notification(s) à traiter ou vérifier.','text-danger small'));
 }
 async function refresh(token,callback){
  if(!(root.snfCheckoutConfig?.enabled||root.snfCheckoutConfig?.adminEnabled)||!token){clear();return [];}
  session=token;onRefresh=callback;
  try{const data=await call({action:'admin_ops'});el('snfPaymentsPanel').hidden=false;render(data);return (data.attempts||[]).filter(r=>r.reservation_id==null&&!['refunded','cancelled','expired'].includes(r.state)).map(r=>({reference:'PAY-'+r.id,event_start:r.event_start,event_end:r.event_end,hold_start:r.hold_start,hold_end:r.hold_end,window_qty:r.procurement?r.window_qty:r.window_hold,opaque_qty:r.procurement?r.opaque_qty:r.opaque_hold,openers:r.procurement?r.openers:r.openers_hold,status:'confirmed'}));}
  catch(e){el('snfPaymentsPanel').hidden=false;el('snfPaymentList').replaceChildren(element('p','Statuts de paiement indisponibles. Le stock affiché est à recontrôler avant confirmation.','text-danger'));return [];}
 }
 function setup(){
  const form=el('snfApprovedQuoteForm');if(!form)return;
  const mode=el('aqMode');mode.addEventListener('change',()=>el('aqAgentFields').hidden=mode.value!=='avec');
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(!session||pending||!form.checkValidity())return;
   const val=id=>el(id).value,n=id=>Number(val(id)),checked=id=>el(id).checked;
   const booking={offer:val('aqOffer'),quantity:n('aqWindow')+n('aqOpaque'),windowQty:n('aqWindow'),opaqueQty:n('aqOpaque'),start:val('aqStart'),end:val('aqEnd'),mode:val('aqMode'),
   agents:n('aqAgents'),agentDays:n('aqAgentDays'),agentHours:n('aqAgentHours'),zone:val('aqZone'),city:val('aqCity'),lodging:checked('aqLodging'),branding:checked('aqBranding'),standardDelivery:false,country:'',postalCode:'',notes:val('aqNotes'),contact:{name:val('aqName'),email:val('aqEmail'),address:val('aqAddress')}};
   pending=true;el('aqResult').textContent='Vérification du devis…';el('aqLink').hidden=true;
   try{const q=await call({action:'admin_quote',booking,extraCents:Math.round(n('aqExtras')*100),holdStart:val('aqHoldStart'),holdEnd:val('aqHoldEnd'),openers:n('aqOpeners'),cancellationTerms:val('aqTerms')});el('aqResult').textContent='Prix de la prestation : '+money(q.quote.serviceCents)+' ; caution distincte : '+money(q.quote.cautionCents)+'. Lien valable 7 jours, à transmettre au client après vérification. Aucun message envoyé.';el('aqLink').value='https://securitynophone.com/commande.html?quote='+encodeURIComponent(q.id)+'#'+encodeURIComponent(booking.offer);el('aqLink').hidden=false;}
   catch(e){el('aqResult').textContent='Devis non créé : '+e.message;}
   finally{pending=false;}
  });
 }
 root.snfPaymentsAdmin={refresh,clear};
 if(typeof document!=='undefined')document.addEventListener('DOMContentLoaded',setup);
})(typeof window!=='undefined'?window:globalThis);
