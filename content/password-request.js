// LazyCat request hook. The browser asks to resume with an empty POST body.
const { method, path, host } = ctx.request;
if (!ctx.safe_uid || method !== 'POST' ||
    !['/auth/setup', '/auth/login', '/auth/change-password'].includes(path)) return;

const key = 'webobsidian.password.v1';
const resume = path === '/auth/login' && ctx.headers.get('X-LazyCat-WebObsidian-Resume') === '1';
const site = ctx.headers.get('Sec-Fetch-Site');
if (ctx.headers.get('Origin') !== 'https://' + host || (site && site !== 'same-origin')) {
  if (resume) ctx.response.send(403, 'Same-origin login required');
  return;
}

if (resume) {
  let password;
  try { password = ctx.persist.get(key); } catch { /* native login remains available */ }
  if (typeof password !== 'string' || !password) {
    ctx.response.send(204, '');
    return;
  }
  ctx.headers.del('X-LazyCat-WebObsidian-Resume');
  ctx.body.set({ password }, { content_type: 'application/json' });
  return;
}

let body;
try { body = ctx.body.getJSON(); } catch { return; }
if (!body) return;
const candidate = path === '/auth/change-password' ? body.newPassword : body.password;
if (typeof candidate !== 'string' || !candidate) return;
// A delayed manual login response must not restore the pre-change password.
let previous = null;
if (path === '/auth/login') {
  try { previous = ctx.persist.get(key) || null; } catch { return; }
}
ctx.flow.set('webobsidian.pending', { candidate, previous });
