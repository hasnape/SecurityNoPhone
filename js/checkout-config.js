// Live checkout: the server remains the final authority and can pause new sales.
window.snfCheckoutConfig=Object.freeze({
  enabled:true, // New customer checkout only.
  serviceEnabled:true, // Existing return/status/capture after a sales pause.
  adminEnabled:true, // Existing payments/refunds stay operable after pause.
  endpoint:'https://djssmjjxydwdwxhukcgf.supabase.co/functions/v1/snf-checkout'
});
