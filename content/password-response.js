// LazyCat response hook. Only an affirmative native result commits the request's candidate.
const { method, path } = ctx.request;
if (!ctx.safe_uid || method !== 'POST' || ctx.status !== 200 ||
    !['/auth/setup', '/auth/login', '/auth/change-password'].includes(path)) return;
const pending = ctx.flow.get('webobsidian.pending');
if (!pending) return;
try {
  const result = ctx.body.getJSON();
  if (!result || result.ok !== true) return;
  const key = 'webobsidian.password.v1';
  if (path === '/auth/login' && (ctx.persist.get(key) || null) !== pending.previous) return;
  ctx.persist.set(key, pending.candidate);
} catch { /* A storage failure must not change the native authentication result. */ }
