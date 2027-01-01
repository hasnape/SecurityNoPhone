(function () {
  'use strict';
  function readRequest(form) {
    const offer = form.querySelector('#offerType')?.value;
    const model = form.querySelector('#pouchModel')?.value;
    const qty = Number(form.querySelector('#quantity')?.value);
    const event = offer?.startsWith('event_');
    const rental = event || offer?.startsWith('pro_') || ['location_personnalisee','location_particulier','location_pro'].includes(offer);
    if (!rental || !Number.isSafeInteger(qty) || qty < 1 || qty > 100000) return null;
    const first = form.querySelector(event ? '#requestedDate' : '#startDate');
    const last = event ? first : form.querySelector('#endDate');
    if (!first?.value || !last?.value || first.validity?.valid === false || last.validity?.valid === false || last.value < first.value) return null;
    let windowQty = 0, opaqueQty = 0;
    if (model === 'avec_fenetre') windowQty = qty;
    else if (model === 'sans_fenetre') opaqueQty = qty;
    else if (model === 'mixte') {
      windowQty = Number(form.querySelector('#windowQty')?.value);
      if (!Number.isSafeInteger(windowQty) || windowQty<1 || windowQty>=qty) return null;
      opaqueQty = qty-windowQty;
    } else return null;
    return {p_start:first.value,p_end:last.value,p_window:windowQty,p_opaque:opaqueQty,p_openers:1};
  }
  function replenishmentState(form, today = new Intl.DateTimeFormat('sv-SE', {
    timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit'
  }).format(new Date())) {
    const offer = form.querySelector('#offerType')?.value;
    const qty = Number(form.querySelector('#quantity')?.value);
    const event = offer?.startsWith('event_');
    const rental = event || offer?.startsWith('pro_') || ['location_personnalisee','location_particulier','location_pro'].includes(offer);
    if (!rental || !Number.isSafeInteger(qty) || qty <= 100) return null;
    const first = form.querySelector(event ? '#requestedDate' : '#startDate')?.value;
    const last = event ? first : form.querySelector('#endDate')?.value;
    if (!first || !last || last < first) return null;
    const lead = (Date.parse(first + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000;
    if (!Number.isFinite(lead)) return null;
    return lead >= 30 ? 'replenishment' : 'lead_time';
  }
  function onlineAvailabilityState(stock, args, today = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date())) {
    if (stock === 'available') return 'available';
    if (!args || !['insufficient','manual'].includes(stock)) return 'manual';
    const lead=(Date.parse(args.p_start+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000;
    return Number.isFinite(lead) && lead>=30 ? 'replenishment' : stock === 'manual' ? 'manual' : 'insufficient';
  }
  if (typeof module !== 'undefined') module.exports = {readRequest, replenishmentState, onlineAvailabilityState};
  if (typeof document === 'undefined') return;
  document.addEventListener('DOMContentLoaded', () => {
    const form = document.querySelector('#orderForm'), panel = document.querySelector('#availabilityPanel'), status = document.querySelector('#availabilityStatus');
    if (!form || !panel || !status) return;
    let timer, controller, sequence=0, state='choose';
    const render = value => {
      state=value; status.dataset.state=value;
      status.textContent=window.translations?.[document.documentElement.lang]?.['availability_'+value] || window.translations?.fr?.['availability_'+value] || 'Disponibilité à confirmer sur devis.';
    };
    function update() {
      const token=++sequence;
      clearTimeout(timer); controller?.abort();
      const large = replenishmentState(form);
      const online=window.snfCheckoutConfig?.enabled===true;
      if (large && !online) {render(large);return;}
      const args=readRequest(form);
      if (!args) {render('choose');return;}
      render('checking');
      timer=setTimeout(async()=>{
        controller=new AbortController(); const current=controller;
        const timeout=setTimeout(()=>current.abort(),6000);
        try {
          const response=await window.snfPublicAvailability.check(args,current.signal);
          if (token===sequence) render(online ? onlineAvailabilityState(response,args) : ['available','insufficient','manual'].includes(response)?response:'manual');
        } catch (_) {if(token===sequence) render('offline');}
        finally {clearTimeout(timeout);}
      },350);
    }
    const relevant = '#offerType,#quantity,#pouchModel,#windowQty,#requestedDate,#startDate,#endDate';
    for (const event of ['change','input']) form.addEventListener(event,e=>{if(e.target.matches(relevant))update();});
    window.addEventListener('hashchange',()=>setTimeout(update,0));
    // The catalogue can reapply the same fragment without dispatching hashchange.
    // Wait until order-form.js has applied its pack and recalculated the fields.
    document.addEventListener('click', event => {
      const choice=event.target.closest?.('a[href^="#"]');
      if (choice?.hash && choice.hash===window.location.hash && !event.ctrlKey && !event.metaKey && !event.shiftKey) setTimeout(update,0);
    });
    document.addEventListener('language:changed',()=>render(state));
    update();
  });
})();
