// SecurityNoPhone: server-side policy. No caller-supplied total or stock status.
// Inputs stock and logistics are supplied ONLY by trusted server checks.
const PACKS = Object.freeze({event_mini:[49,6900],event_essentiel:[97,10900],event_confort:[182,18900],event_grand:[303,29900],event_prestige:[484,44900]});
const DAY_MS=86400000;
function isoDay(value) {
  if(typeof value !== 'string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const ms=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value?ms/DAY_MS:null;
}
export function parisToday(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
function depositCents(q) {
  return 150*Math.min(q,49)+140*Math.max(0,Math.min(q,99)-49)+125*Math.max(0,Math.min(q,299)-99)+110*Math.max(0,q-299);
}
export function quoteRental(input, trusted, today = parisToday()) {
  const fail=(reason)=>({eligible:false,reason});
  const q=input.quantity, start=isoDay(input.start), end=isoDay(input.end), now=isoDay(today);
  if(!Number.isSafeInteger(q)||q<10||start===null||end===null||now===null||start<now||end<start)return fail('invalid_request');
  // Technical database/integration limits are sent to manual review, not a commercial quantity ceiling.
  if(q>100000||end-start>730)return fail('requires_manual_quote');
  const pack=PACKS[input.offer], custom=input.offer==='location_personnalisee';
  if(!custom&&(!pack||pack[0]!==q||start!==end))return fail('invalid_offer');
  if(!Number.isSafeInteger(input.windowQty)||!Number.isSafeInteger(input.opaqueQty)||
     input.windowQty<0||input.opaqueQty<0||input.windowQty+input.opaqueQty!==q)return fail('invalid_model');
  const days=end-start+1, lead=start-now;
  const baseDay=pack?pack[1]:(Object.values(PACKS).find(([max])=>q<=max)?.[1] ?? (44900+(q-484)*93));
  const pct=100+40*Math.min(2,days-1)+20*Math.max(0,Math.min(4,days-3))+5*Math.max(0,days-7);
  const baseCents=Math.round(baseDay*pct/100);
  const cautionCents=days===1&&q<=484?Math.round(baseCents/4):depositCents(q);
  const mode=input.mode;
  if(mode!=='sans'&&mode!=='avec')return fail('invalid_agent');
  let agentCents=0;
  if(mode==='avec'){
    if(!Number.isInteger(input.agents)||input.agents<1||input.agents>20||
       !Number.isInteger(input.agentDays)||input.agentDays<1||input.agentDays>Math.min(days,365)||
       !Number.isInteger(input.agentHours)||input.agentHours<1||input.agentHours>7)return fail('invalid_agent');
    agentCents=input.agents*input.agentDays*10000;
  }
  if(trusted?.stock!=='available'&&lead<30)return {...fail('stock_insufficient_before_30_days'),lead,baseCents,agentCents,cautionCents};
  // This is an OR, not a quantity threshold. Procurement requests never consume fictitious inventory.
  const reason=trusted?.stock==='available'?'stock_available':'replenishment_30_days';
  // Delivery, agent travel and branding can be unpriced in the existing form. A trusted
  // fixed logistics amount must exist before charging (zero for verified included delivery).
  if(trusted?.logisticsVerified!==true||!Number.isSafeInteger(trusted.extrasCents)||trusted.extrasCents<0)
    return {...fail('logistics_quote_required'),eligibilityReason:reason,lead,baseCents,agentCents,cautionCents};
  const serviceCents=baseCents+agentCents+trusted.extrasCents;
  if(!Number.isSafeInteger(serviceCents)||serviceCents<=0)return fail('invalid_price');
  return {eligible:true,reason,lead,days,baseCents,agentCents,cautionCents,extrasCents:trusted.extrasCents,serviceCents,currency:'EUR'};
}

