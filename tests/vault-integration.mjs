import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { scryptSync } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

const upstream = process.argv[2];
if (!upstream) throw new Error('Pass the built upstream checkout or image application directory');
const entry = path.resolve(upstream, 'server/dist/index.js');
const folder = await mkdtemp(path.join(tmpdir(), 'webobsidian-vault-test-'));
const data = path.join(folder, 'data');
const vault = path.join(folder, 'vault');
const picker = 'https://file.box.example';
const password = 'temporary-test-password';
const salt = 'ea345a9e2c88';
const userPasswordHash = 'scrypt$' + salt + '$' + scryptSync(password, Buffer.from(salt, 'hex'), 64).toString('hex');
const settingsFile = path.join(data, 'settings.json');

test('mounted vault stays fixed throughout settings loads, edits and file operations', async t => {
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(data);
  await mkdir(vault);
  // A stale persisted path and roots must be reconciled before startup indexing.
  await writeFile(settingsFile, JSON.stringify({
    auth: { userPasswordHash },
    vault: { path: folder, allowedRoots: [folder], deleteMode: 'trash' },
  }));
  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, [entry], {
    cwd: folder,
    env: { ...process.env, NODE_ENV: 'production', DATA_DIR: data, VAULT_PATH: vault,
      ALLOWED_ROOTS: vault, LAZYCAT_LOCK_VAULT: 'true', LAZYCAT_FILE_ORIGIN: picker,
      PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { log += bytes; });
  const exit = once(child, 'exit');
  t.after(async () => { child.kill(); await exit; });
  let ready = false;
  for (let count = 0; count < 150 && child.exitCode === null; count++) {
    ready = await fetch(origin + '/healthz').then(r => r.ok, () => false);
    if (ready) break;
    await delay(100);
  }
  assert.ok(ready, 'Server startup failed: ' + log);
  const login = await fetch(origin + '/auth/login', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  function request(route, body, method = body ? 'PUT' : 'GET', sessionCookie = cookie) {
    const headers = { 'Content-Type': 'application/json' };
    if (sessionCookie) headers.Cookie = sessionCookie;
    return fetch(origin + route, { method, headers,
      body: body ? JSON.stringify(body) : undefined });
  }

  await t.test('load repairs persisted path and roots, and tells the editor about the lock', async () => {
    const s = await (await request('/api/settings')).json();
    assert.equal(s.vault.path, vault);
    assert.deepEqual(s.vault.allowedRoots, [vault]);
    assert.equal(s.vault.locked, true);
    assert.equal(JSON.parse(await readFile(settingsFile, 'utf8')).vault.path, vault);
  });
  await t.test('settings preserve delete preferences and reject path, roots and browsing changes', async () => {
    for (const changes of [{ path: data }, { allowedRoots: [data] }, { path: '' }]) {
      assert.equal((await request('/api/settings', { vault: changes })).status, 403);
    }
    assert.equal((await request('/api/settings/browse')).status, 403);
    const edits = await request('/api/settings', { vault: { deleteMode: 'permanent' } });
    assert.equal(edits.status, 200);
    assert.equal((await edits.json()).vault.deleteMode, 'permanent');
    const saved = JSON.parse(await readFile(settingsFile, 'utf8'));
    assert.equal(saved.vault.path, vault);
    assert.deepEqual(saved.vault.allowedRoots, [vault]);
  });
  await t.test('editor can save and read a Markdown note from the configured mount', async () => {
    const note = { path: 'folder/test.md', content: '# Integration test' };
    assert.equal((await request('/api/files/content', note)).status, 200);
    assert.equal(await readFile(path.join(vault, note.path), 'utf8'), note.content);
    assert.equal((await (await request('/api/files/content?path=folder/test.md')).json()).content, note.content);
  });
  await t.test('trash uses a vault subdirectory and a trashed note can be restored', async () => {
    const settings = '/api/settings';
    assert.equal((await request(settings, { vault: { trash: '.' } })).status, 400);
    assert.equal((await request(settings, { vault: { trash: '.trash', deleteMode: 'trash' } })).status, 200);
    const note = { path: 'drafts/restore.md', content: 'Restore this draft.' };
    assert.equal((await request('/api/files/content', note)).status, 200);
    const moved = await request('/api/files?path=drafts/restore.md', undefined, 'DELETE');
    assert.equal(moved.status, 200);
    assert.equal((await moved.json()).trashed, '.trash/drafts/restore.md');
    const listing = await (await request('/api/files/trash')).json();
    assert.ok(listing.items.some(item => item.original === note.path));
    const restored = await request('/api/files/trash/restore', { path: '.trash/drafts/restore.md' }, 'POST');
    assert.equal(restored.status, 200);
    assert.equal(await readFile(path.join(vault, note.path), 'utf8'), note.content);
  });
  await t.test('public shares render anonymously, honor their password and disappear on revocation', async () => {
    const note = { path: 'shared.md', content: 'Standalone share text for the integration check.' };
    assert.equal((await request('/api/files/content', note)).status, 200);
    const created = await request('/api/shares', { path: note.path }, 'POST');
    assert.equal(created.status, 200);
    const id = (await created.json()).share.id;
    const publicApi = '/public/shares/' + id;
    const page = '/share/' + id;
    const manage = '/api/shares/' + id;

    for (const route of ['/api/files/content?path=shared.md', '/api/settings', '/api/shares']) {
      assert.equal((await fetch(origin + route)).status, 401);
    }
    const html = await fetch(origin + page);
    assert.equal(html.status, 200);
    assert.ok((await html.text()).includes(note.content));
    const visible = await fetch(origin + publicApi);
    assert.equal(visible.status, 200);
    assert.equal((await visible.json()).content, note.content);

    const password = 'share-test-only';
    assert.equal((await request(manage, { password }, 'PATCH')).status, 200);
    const locked = await fetch(origin + publicApi);
    assert.equal(locked.status, 401);
    assert.equal((await locked.json()).passwordRequired, true);
    const lockedHtml = await (await fetch(origin + page)).text();
    assert.ok(!lockedHtml.includes(note.content));
    assert.ok(lockedHtml.includes('type="password"'));
    const unlocked = await request(publicApi + '/unlock', { password }, 'POST', '');
    assert.equal(unlocked.status, 200);
    const guestCookie = unlocked.headers.get('set-cookie').split(';')[0];
    const asGuest = { headers: { Cookie: guestCookie } };
    assert.equal((await (await fetch(origin + publicApi, asGuest)).json()).content, note.content);
    assert.equal((await fetch(origin + '/api/shares', asGuest)).status, 401);

    assert.equal((await request(manage, undefined, 'DELETE')).status, 200);
    for (const route of [page, publicApi]) {
      assert.equal((await fetch(origin + route, asGuest)).status, 404);
    }
  });
  await t.test('editor allows its configured Files iframe while share pages keep upstream CSP', async () => {
    for (const route of ['/', '/graph', '/note/one.md']) {
      const policy = (await request(route)).headers.get('content-security-policy');
      assert.ok(policy.split(';').find(rule => rule.startsWith('frame-src ')).split(' ').includes(picker));
      assert.match(policy, /script-src 'self' 'nonce-[^']+'/);
    }
    for (const route of ['/share/example', '/public/shares/example']) {
      const policy = (await request(route)).headers.get('content-security-policy');
      assert.ok(!policy.includes(picker));
    }
  });
});
