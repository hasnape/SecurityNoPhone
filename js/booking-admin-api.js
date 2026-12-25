/* Public configuration: publishable key, never a service-role key. */
(function (root) {
  'use strict';
  // Same public client configuration as the existing quote form.
  const {origin:url,publishableKey:key} = root.snfBookingConfig;
  const allowed = new Set(['snf_admin_snapshot','snf_set_inventory','snf_confirm_booking','snf_set_status']);
  async function request(path, body, token, signal, method = 'POST') {
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const timeout = new AbortController();
    const timer=setTimeout(()=>timeout.abort(),15000);
    let res;
    try {res = await fetch(url + path, { method, headers, body: JSON.stringify(body), signal:signal||timeout.signal, cache: 'no-store', credentials:'omit' });} finally {clearTimeout(timer);}
    const result = await res.json().catch(() => null);
    if (!res.ok) {const err=new Error(result?.message || result?.msg || 'request_failed');err.status=res.status;err.code=result?.error_code||result?.code||'';throw err;}
    return result;
  }
  root.snfBooking = Object.freeze({
    rpc: (name, args = {}, token, signal) => {if(!allowed.has(name)||!token) return Promise.reject(new Error('admin_required'));return request('/rest/v1/rpc/' + name, args, token, signal);},
    login: (email,password) => request('/auth/v1/token?grant_type=password',{email:email.trim(),password}),
    changePassword: (password,token) => {if(!token||typeof password!=='string'||password.length<12)return Promise.reject(new Error('invalid_password_change'));return request('/auth/v1/user',{password},token,undefined,'PUT');},
    logout: (token) => request('/auth/v1/logout',{},token)
  });
})(typeof window !== 'undefined' ? window : globalThis);
