const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

function request(changes = {}, headerChanges = {}) {
  const app = 'webobsidian1.box.example'
  const headers = new Headers({
    'X-LazyCat-File-Picker': '1', Owner: 'owner-b', Cookie: 'box_session=fixture; webobsidian_token=app-session; wo_share_sample=share-token',
    'If-None-Match': '*', Origin: 'https://' + app, Authorization: 'test-app-token',
    ...headerChanges
  })
  let result
  const script = readFileSync(join(__dirname, '../content/lazycat-injects/file-bridge.js'), 'utf8')
  new Function('ctx', script)({
    safe_uid: 'test-user', params: { appDomain: app, boxDomain: 'box.example' },
    request: { host: app, path: '/__lazycat_file_bridge/Notes/Graph%201.png',
      raw_query: '', method: 'PUT', ...changes },
    headers: { get: key => headers.get(key), del: key => headers.delete(key), set: (key, value) => headers.set(key, value) },
    response: { send: status => { result = { status } } },
    proxy: { to: (origin, opts) => { result = { origin, ...opts, headers } } }
  })
  return result
}

test('WebDAV bridge keeps session, owner and conditional PUT on this box only', () => {
  const r = request()
  assert.equal(r.origin, 'https://file.box.example')
  assert.equal(r.path, '/files/home/Notes/Graph%201.png')
  assert.equal(r.headers.get('Owner'), 'owner-b')
  assert.equal(r.headers.get('Cookie'), 'box_session=fixture')
  assert.equal(r.headers.get('If-None-Match'), '*')
  assert.equal(r.headers.has('Authorization'), false)
  assert.equal(r.headers.has('X-LazyCat-File-Picker'), false)
})

test('bridge rejects unrelated requests before forwarding', () => {
  assert.equal(request({ method: 'POST' }).status, 405)
  assert.equal(request({ host: 'another.box.example' }).status, 403)
  assert.equal(request({}, { 'X-LazyCat-File-Picker': '' }).status, 403)
  assert.equal(request({}, { Origin: 'https://another.box.example' }).status, 403)
  assert.equal(request({ path: '/anything' }).status, 400)
  assert.equal(request({ path: '/__lazycat_file_bridge/example/%2e%2e/file' }).status, 400)
  assert.equal(request({ raw_query: 'anything=else' }).status, 400)
})
