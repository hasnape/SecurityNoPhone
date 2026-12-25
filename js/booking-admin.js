(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 let token=null,busy=false,snapshot=null;
 const parisToday=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 let month=parisToday().slice(0,7)+'-01',selectedDay=parisToday();
 function monthDate(value,delta=0){const d=new Date(value+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+delta);return d.toISOString().slice(0,10);}
 function activeOn(r,day){return ['confirmed','out'].includes(r.status)&&r.hold_start<=day&&(r.hold_end>=day||r.hold_end<parisToday());}
 function usage(day){const active=snapshot.reservations.filter(r=>activeOn(r,day));return {active,w:active.reduce((a,r)=>a+r.window_qty,0),o:active.reduce((a,r)=>a+r.opaque_qty,0),a:active.reduce((a,r)=>a+r.openers,0)};}
 function dayDetail(day){selectedDay=day;const u=usage(day),i=snapshot.inventory,box=$('dayDetail');box.replaceChildren();box.append(textEl('strong',new Intl.DateTimeFormat('fr-FR',{dateStyle:'full',timeZone:'UTC'}).format(new Date(day+'T00:00:00Z'))));box.append(textEl('div',i.verified?`Restant : ${Math.max(0,i.window_qty-u.w)} avec fenêtre · ${Math.max(0,i.opaque_qty-u.o)} sans fenêtre · ${Math.max(0,i.openers-u.a)} déverrouilleurs`:'Inventaire non vérifié.'));for(const r of u.active)box.append(textEl('div',`${r.reference} : ${r.window_qty+r.opaque_qty} pochettes, ${r.openers} déverrouilleur(s)`));if(!u.active.length)box.append(textEl('div','Aucune immobilisation sur cette journée.'));}
 function renderCalendar(){if(!snapshot)return;const grid=$('calendarGrid');grid.replaceChildren();const d=new Date(month+'T00:00:00Z');$('calendarMonth').textContent=new Intl.DateTimeFormat('fr-FR',{month:'long',year:'numeric',timeZone:'UTC'}).format(d);for(const weekday of ['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'])grid.append(textEl('span',weekday,'snf-month-label'));for(let pad=(d.getUTCDay()+6)%7;pad>0;pad--)grid.append(textEl('span','','snf-month-empty'));const count=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();for(let n=1;n<=count;n++){const day=month.slice(0,8)+String(n).padStart(2,'0'),u=usage(day),i=snapshot.inventory;const saturated=i.verified&&((u.w>0&&u.w>=i.window_qty)||(u.o>0&&u.o>=i.opaque_qty)||(u.a>0&&u.a>=i.openers));const b=textEl('button','','snf-month-day'+(u.active.length?' occupied':'')+(saturated&&u.active.length?' saturated':''));b.type='button';b.setAttribute('aria-label',`${day}, ${u.active.length} réservations, ${u.w+u.o} pochettes immobilisées`);b.setAttribute('aria-pressed',String(day===selectedDay));b.append(textEl('strong',String(n)),textEl('small',u.active.length?`${u.w+u.o} · ${u.active.length}`:'—'));b.addEventListener('click',()=>{dayDetail(day);for(const button of grid.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button===b));});grid.append(b);}dayDetail(selectedDay);}

 const api=window.snfBooking;
 const errors={admin_required:'Ce compte n’est pas autorisé à administrer les réservations.',insufficient_stock:'Stock ou déverrouilleurs insuffisants sur cette période.',inventory_not_verified:'Confirmez d’abord l’inventaire physique.',invalid_inventory:'Inventaire invalide.',invalid_booking:'Vérifiez les dates et les quantités. La période d’immobilisation doit couvrir l’événement.',invalid_transition:'Changement de statut impossible.',dispatch_too_early:'La sortie ne peut pas précéder le début de la période d’immobilisation. Annulez puis recréez le dossier avec la date correcte avant remise.'};
 function message(text,error=false){$('adminMessage').textContent=text;$('adminMessage').className='snf-admin-message mb-3 '+(error?'text-danger':'text-success');if(error)$('adminMessage').focus({preventScroll:true});}
 function errorText(error){if(String(error.message).includes('reservations_unique_reference_idx'))return 'Cette référence existe déjà. Actualisez le planning avant toute nouvelle confirmation.';return errors[error.message] || 'Opération non confirmée. Veuillez actualiser avant de réessayer.';}
 function input(id){return $(id).value;}
 function number(id){return Number(input(id));}
 function signedOut(){token=null;snapshot=null;$('calendarGrid').replaceChildren();$('dayDetail').replaceChildren();$('adminPanel').hidden=true;$('loginSection').hidden=false;$('reservationList').replaceChildren();$('adminPassword').value='';$('inventoryForm').reset();$('reservationForm').reset();$('passwordChangeForm').reset();$('passwordChangeSection').hidden=true;$('showPasswordChange').setAttribute('aria-expanded','false');for(const id of ['statTotal','statActive','statLate','inventoryStatus'])$(id).textContent='';}
 async function rpc(name,args={}){if(!token) throw new Error('admin_required');return api.rpc(name,args,token);}
 function textEl(tag,text,className){const el=document.createElement(tag);el.textContent=text;if(className)el.className=className;return el;}
 function render(data){
  snapshot=data; renderCalendar();
  const i=data.inventory;
  const active=data.reservations.filter(r=>['confirmed','out'].includes(r.status));
  $('statTotal').textContent=i.verified?String(i.window_qty+i.opaque_qty):'À valider';
  $('statActive').textContent=String(active.length);
  $('statLate').textContent=String(active.filter(r=>r.hold_end<parisToday()).length);
  $('invWindow').value=i.verified?i.window_qty:'';$('invOpaque').value=i.verified?i.opaque_qty:'';$('invOpeners').value=i.verified?i.openers:'';
  $('inventoryConfirmed').checked=false;$('inventoryStatus').textContent=i.verified?'Inventaire validé':'Inventaire non encore confirmé';
  const list=$('reservationList');list.replaceChildren();if(!data.reservations.length){list.append(textEl('p','Aucune réservation enregistrée.','text-muted mb-0'));return;}
  const states={confirmed:'Confirmé',out:'Sorti',returned:'Restitué',cancelled:'Annulé'};
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  for(const r of data.reservations){
   const card=textEl('article','','border rounded p-3');card.append(textEl('h4',r.reference,'h6'),textEl('div',`Événement : ${r.event_start} au ${r.event_end}`),textEl('div',`Immobilisation : ${r.hold_start} au ${r.hold_end}`),textEl('div',`Avec fenêtre : ${r.window_qty} · Sans fenêtre : ${r.opaque_qty} · Déverrouilleurs : ${r.openers}`),textEl('div',states[r.status]||r.status,'fw-semibold'));
   if(['confirmed','out'].includes(r.status)&&r.hold_end<today)card.append(textEl('div','Retour à vérifier : matériel toujours immobilisé.','text-danger'));
   function button(label,status){const b=textEl('button',label,'btn btn-sm btn-outline-primary me-2 mt-2');b.type='button';b.addEventListener('click',()=>{if(!window.confirm(`${label} : ${r.reference} ?`))return;operate(async()=>{await rpc('snf_set_status',{p_id:r.id,p_status:status});await refresh();message('Statut enregistré.');});});card.append(b);}
   if(r.status==='confirmed'){button('Sorti','out');button('Annuler','cancelled');}
   if(r.status==='out')button('Restitué et contrôlé','returned');list.append(card);
  }
 }
 async function refresh(){const data=await rpc('snf_admin_snapshot');render(data);}
 async function operate(fn){if(busy)return;busy=true;const controls=Array.from(document.querySelectorAll('button:not(:disabled)'));controls.forEach(b=>b.disabled=true);try{await fn();}catch(e){if(e.status===401){signedOut();message('Session expirée. Reconnectez-vous pour continuer.',true);}else message(errorText(e),true);}finally{busy=false;controls.forEach(b=>b.disabled=false);}}
 $('loginForm').addEventListener('submit',e=>{e.preventDefault();operate(async()=>{try{const session=await api.login(input('adminEmail'),input('adminPassword'));token=session.access_token;await refresh();$('loginSection').hidden=true;$('adminPanel').hidden=false;message('Connexion sécurisée confirmée.');}catch(e){signedOut();message(e.message==='admin_required'?errors.admin_required:(e.code==='invalid_credentials'||e.message==='Invalid login credentials')?'Identifiants incorrects : vérifiez votre adresse et le mot de passe SecurityNoPhone.':'Connexion momentanément indisponible. Réessayez plus tard.',true);}finally{$('adminPassword').value='';}});});
 $('showPasswordChange').addEventListener('click',()=>{if(!token)return;const box=$('passwordChangeSection');box.hidden=!box.hidden;$('showPasswordChange').setAttribute('aria-expanded',String(!box.hidden));if(box.hidden)$('passwordChangeForm').reset();else $('changePassword').focus();});
 $('passwordChangeForm').addEventListener('submit',e=>{e.preventDefault();operate(async()=>{try{const password=input('changePassword');if(password!==input('confirmPassword')){message('Les mots de passe ne correspondent pas.',true);return;}await api.changePassword(password,token);let revoked=false;try{await api.logout(token);revoked=true;}catch{}signedOut();message(revoked?'Mot de passe modifié. Reconnectez-vous avec le nouveau mot de passe.':'Mot de passe modifié ; révocation de session non confirmée. Reconnectez-vous.',!revoked);}finally{$('passwordChangeForm').reset();}});});
 $('inventoryForm').addEventListener('submit',e=>{e.preventDefault();operate(async()=>{await rpc('snf_set_inventory',{p_window:number('invWindow'),p_opaque:number('invOpaque'),p_openers:number('invOpeners')});await refresh();message('Inventaire enregistré.');});});
 $('reservationForm').addEventListener('submit',e=>{e.preventDefault();operate(async()=>{await rpc('snf_confirm_booking',{p_reference:input('bookingRef'),p_event_start:input('eventStart'),p_event_end:input('eventEnd'),p_hold_start:input('holdStart'),p_hold_end:input('holdEnd'),p_window:number('bookWindow'),p_opaque:number('bookOpaque'),p_openers:number('bookOpeners')});$('reservationForm').reset();await refresh();message('Réservation confirmée et stock immobilisé.');});});
 $('prevMonth').addEventListener('click',()=>{month=monthDate(month,-1);selectedDay=month;renderCalendar();});
 $('nextMonth').addEventListener('click',()=>{month=monthDate(month,1);selectedDay=month;renderCalendar();});
 $('reloadAdmin').addEventListener('click',()=>operate(async()=>{await refresh();message('Planning actualisé.');}));
 $('logoutAdmin').addEventListener('click',()=>operate(async()=>{try{await api.logout(token);}finally{signedOut();message('Déconnexion locale effectuée.');}}));
})();
