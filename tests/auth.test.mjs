// WEBOBSIDIAN_SOURCE=/path/to/built/patched/upstream node --test tests/auth.test.mjs
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

const origin = 'https://webobsidian.test';
const resumeHeader = 'X-LazyCat-WebObsidian-Resume';
const passwordKey = 'webobsidian.password.v1';

test('LazyCat forwards and remembers only verified native credentials', async () => {
  const hook = async (phase) => new Function('ctx', await readFile(
    new URL('../content/password-' + phase + '.js', import.meta.url), 'utf8'));
  const request = await hook('request');
  const response = await hook('response');
  const persist = new Map();
  function context(route, body, headers = {}) {
    const fields = new Headers({ Origin: origin, 'Sec-Fetch-Site': 'same-origin', ...headers });
    return {
      request: { path: route, method: 'POST', host: new URL(origin).host },
      headers: { get: (key) => fields.get(key), del: (key) => fields.delete(key) },
      safe_uid: 'test', persist, flow: new Map(), status: 200,
      body: { getJSON: () => body, set: (next) => { body = next; } },
      response: { send(status) { this.status = status; } },
    };
  }
  function finish(ctx, status, body) {
    ctx.status = status;
    ctx.body.getJSON = () => body;
    response(ctx);
  }
  for (const [route, body, expected] of [
    ['/auth/setup', { password: 'my setup password' }, 'my setup password'],
    ['/auth/login', { password: 'my login password' }, 'my login password'],
    ['/auth/change-password', { currentPassword: 'old', newPassword: 'changed' }, 'changed'],
  ]) {
    const ctx = context(route, body);
    const before = persist.get(passwordKey);
    request(ctx);
    assert.equal(persist.get(passwordKey), before);
    finish(ctx, 401, { ok: true });
    finish(ctx, 200, { ok: false });
    assert.equal(persist.get(passwordKey), before);
    finish(ctx, 200, { ok: true });
    assert.equal(persist.get(passwordKey), expected);
  }
  for (const ctx of [
    context('/share/private', { password: 'share' }),
    context('/auth/login', { password: 'foreign' }, { Origin: 'https://other.test' }),
    Object.assign(context('/auth/setup', { password: 'anon' }), { safe_uid: '' }),
  ]) {
    request(ctx);
    finish(ctx, 200, { ok: true });
    assert.equal(persist.get(passwordKey), 'changed');
  }
  for (const route of ['/share/test', '/api/files/raw', '/auth/change-password']) {
    const ctx = context(route, {}, { [resumeHeader]: '1' });
    request(ctx);
    assert.deepEqual(ctx.body.getJSON(), {});
  }
  const foreign = context('/auth/login', {}, { [resumeHeader]: '1', Origin: 'https://other.test' });
  request(foreign);
  assert.equal(foreign.response.status, 403);
  assert.deepEqual(foreign.body.getJSON(), {});
  const saved = context('/auth/login', {}, { [resumeHeader]: '1' });
  request(saved);
  assert.deepEqual(saved.body.getJSON(), { password: 'changed' });
  assert.equal(saved.flow.size, 0);
  const delayed = context('/auth/login', { password: 'changed' });
  request(delayed);
  const rotation = context('/auth/change-password', { currentPassword: 'changed', newPassword: 'updated' });
  request(rotation);
  finish(rotation, 200, { ok: true });
  finish(delayed, 200, { ok: true });
  assert.equal(persist.get(passwordKey), 'updated');
  persist.clear();
  const fresh = context('/auth/login', {}, { [resumeHeader]: '1' });
  request(fresh);
  assert.equal(fresh.response.status, 204);
});

test('fresh server requires setup, serializes concurrent credentials and persists the winner',
  { skip: !process.env.WEBOBSIDIAN_SOURCE }, async (t) => {
    const source = path.resolve(process.env.WEBOBSIDIAN_SOURCE);
    const data = await mkdtemp(path.join(tmpdir(), 'webobsidian-auth-test-'));
    t.after(() => rm(data, { recursive: true, force: true }));
    const allocator = createServer().listen(0, '127.0.0.1');
    await once(allocator, 'listening');
    const { port } = allocator.address();
    await new Promise((resolve) => allocator.close(resolve));
    const base = 'http://127.0.0.1:' + port;
    let proc;
    async function stop() {
      if (proc && proc.exitCode === null && proc.signalCode === null) {
        const ended = once(proc, 'exit');
        proc.kill();
        await ended;
      }
    }
    t.after(stop);
    async function start() {
      proc = spawn(process.execPath, ['server/dist/index.js'], {
        cwd: source, stdio: 'ignore',
        env: { ...process.env, HOST: '127.0.0.1', PORT: String(port),
          WEBOBSIDIAN_PASSWORD: '', VAULT_PATH: path.join(data, 'vault'), DATA_DIR: path.join(data, 'db') },
      });
      for (let i = 0; i < 200; i++) {
        if (proc.exitCode !== null) throw Error('Server exited during startup: ' + proc.exitCode);
        if (await fetch(base + '/healthz').then(r => r.ok).catch(() => false)) return;
        await delay(50);
      }
      throw Error('Health check timed out');
    }
    function post(route, body, cookie = '') {
      return fetch(base + '/auth/' + route, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
    }
    await start();
    assert.equal((await (await fetch(base + '/auth/status')).json()).passwordSet, false);
    assert.equal((await post('login', { password: '123456' })).status, 401);
    assert.equal((await post('setup', { password: 'short' })).status, 400);
    const passwords = ['first candidate', 'second candidate'];
    const setup = await Promise.all(passwords.map(password => post('setup', { password })));
    assert.deepEqual(setup.map(r => r.status).sort(), [200, 409]);
    const i = setup.findIndex(r => r.ok);
    const cookie = setup[i].headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(base + '/auth/me', { headers: { Cookie: cookie } })).status, 200);
    assert.equal((await post('login', { password: passwords[1-i] })).status, 401);
    const changes = ['changed password one', 'changed password two'];
    const rotations = await Promise.all(changes.map(newPassword =>
      post('change-password', { currentPassword: passwords[i], newPassword }, cookie)));
    assert.deepEqual(rotations.map(r => r.status).sort(), [200, 401]);
    const winner = changes[rotations.findIndex(r => r.ok)];
    await stop();
    await start();
    assert.equal((await (await fetch(base + '/auth/status')).json()).passwordSet, true);
    assert.equal((await post('login', { password: passwords[i] })).status, 401);
    assert.equal((await post('login', { password: winner })).status, 200);
    const settings = await readFile(path.join(data, 'db/settings.json'), 'utf8');
    assert.ok(!settings.includes(winner));
    assert.match(JSON.parse(settings).auth.userPasswordHash, /^scrypt\$/);
  });
