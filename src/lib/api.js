const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';
localStorage.removeItem('fn_access_token');
export const getToken = () => localStorage.getItem('fn_signed_in') === 'yes' ? 'browser' : null;
export const setToken = token => token ? localStorage.setItem('fn_signed_in', 'yes') : localStorage.removeItem('fn_signed_in');
export async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}), 'X-FreshNest-Client': 'browser' };
  const response = await fetch(`${API_BASE}${path}`, { ...options, credentials: 'include', headers, body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(data?.error || `Request failed (${response.status})`); error.status = response.status; throw error; }
  if (options.method === 'POST' && ['/auth/email/verify','/auth/google','/auth/otp/verify','/auth/admin/mfa'].includes(path)) {
    if (data?.mfaChallenge) return data;
    if (data?.token) throw new Error('Update the FreshNest API to enable secure browser sign-in.');
    return { ...data, token: 'browser' };
  }
  return data;
}
