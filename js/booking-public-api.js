/* Public, read-only availability check. No administrator or authentication endpoints. */
(function (root) {
  'use strict';
  const endpoint = 'https://djssmjjxydwdwxhukcgf.supabase.co/rest/v1/rpc/snf_check_availability';
  const publishableKey = 'sb_publishable_sqsnSH3hxCthRmZo6MXQMg_Pw_xomXq';
  async function check(args, signal) {
    const res = await fetch(endpoint, {method:'POST', headers:{apikey:publishableKey,'Content-Type':'application/json'}, body:JSON.stringify(args), signal, cache:'no-store', credentials:'omit'});
    if (!res.ok) throw new Error('availability_unavailable');
    const status = await res.json();
    return ['available','insufficient','manual'].includes(status) ? status : 'manual';
  }
  root.snfBookingConfig = Object.freeze({ origin: new URL(endpoint).origin, publishableKey });
  root.snfPublicAvailability = Object.freeze({ check });
})(typeof window !== 'undefined' ? window : globalThis);
