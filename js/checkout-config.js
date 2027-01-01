// Release switch. Keep OFF until live credential, signed webhook, worker,
// transport rules, consumer terms and actual customer journey are validated.
window.snfCheckoutConfig=Object.freeze({
  enabled:false, // New customer checkout only.
  serviceEnabled:false, // Existing return/status/capture after a sales pause.
  adminEnabled:false, // Existing payments/refunds stay operable after pause.
  endpoint:'https://djssmjjxydwdwxhukcgf.supabase.co/functions/v1/snf-checkout'
});
