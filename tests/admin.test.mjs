import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyOverrides, findOverrideError } from '../shared/overrides.js'
import * as api from '../api/admin.js'

const password = 'correct horse battery'
const full = { name: '김하나', nameEn: 'Kim Ha Na', team: 'LG', rosterLevel: 'REGULAR', position: '투수', backNo: 1, throwingHand: '우', battingSide: '양', birthYear: 2000, height: null, weight: 90 }
const send = (method, body, headers = {}) => api[method](new Request('https://nu-kya.com/api/admin', {
  method, headers: { host: 'nu-kya.com', origin: 'https://nu-kya.com', ...headers }, body: body && JSON.stringify(body),
}))

function setup(t, github = () => Response.json({ sha: 'old', content: Buffer.from('{}').toString('base64') })) {
  const calls = []
  process.env.ADMIN_PASSWORD = password
  process.env.ADMIN_GITHUB_TOKEN = 'token'
  t.mock.method(globalThis, 'fetch', async (url, init) => { calls.push({ url, ...init }); return github(url, init) })
  t.mock.method(console, 'error', () => {})
  return calls
}
const login = async () => ({ cookie: (await send('POST', { password })).headers.get('set-cookie').split(';')[0] })

test('nothing is readable or writable without a valid session', async t => {
  const calls = setup(t)
  const { cookie } = await login()
  const [name, value] = cookie.split('=')
  const [expires, signature] = value.split('.')
  for (const bad of [undefined, `${name}=`, `${name}=${expires}.`, `${name}=${Number(expires) + 1}.${signature}`, `${name}=${expires}.x${signature}`]) {
    for (const [method, body] of [['GET'], ['PUT', { overrides: {}, sha: 'old' }], ['DELETE']]) {
      assert.equal((await send(method, body, bad && { cookie: bad })).status, 401)
    }
  }
  t.mock.timers.enable({ apis: ['Date'], now: Number(expires) + 1 })
  assert.equal((await send('GET', undefined, { cookie })).status, 401)
  assert.equal(calls.length, 0)
})

test('login needs the exact password, a safe configuration and the same site', async t => {
  setup(t)
  const wrong = await send('POST', { password: 'wrong' })
  assert.equal(wrong.status, 401)
  assert.equal(wrong.headers.get('set-cookie'), null)
  assert.match((await send('POST', { password })).headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/)
  assert.equal((await send('POST', { password }, { origin: 'https://evil.example' })).status, 403)
  const session = await login()
  process.env.ADMIN_PASSWORD = 'another long password'
  assert.equal((await send('GET', undefined, session)).status, 401)
  process.env.ADMIN_PASSWORD = 'short'
  assert.equal((await send('POST', { password: 'short' })).status, 503)
  delete process.env.ADMIN_PASSWORD
  assert.equal((await send('POST', { password: 'undefined' })).status, 503)
})

test('saving validates edits, commits them and reports conflicts', async t => {
  let status = 200
  const calls = setup(t, () => Response.json({ content: { sha: 'new' } }, { status }))
  const session = await login()
  assert.equal((await send('PUT', { overrides: { 1: { team: '없는팀' } }, sha: 'old' }, session)).status, 400)
  assert.equal((await send('PUT', { overrides: {} }, session)).status, 400)
  assert.equal(calls.length, 0)

  const saved = await send('PUT', { overrides: { 1: { team: 'KT' } }, sha: 'old' }, session)
  assert.deepEqual(await saved.json(), { sha: 'new' })
  const body = JSON.parse(calls[0].body)
  assert.match(calls[0].url, /contents\/src\/data\/overrides\.json$/)
  assert.deepEqual([body.sha, body.branch], ['old', 'main'])
  assert.deepEqual(JSON.parse(Buffer.from(body.content, 'base64')), { 1: { team: 'KT' } })

  status = 409
  assert.equal((await send('PUT', { overrides: {}, sha: 'old' }, session)).status, 409)
  status = 401 // An expired GitHub token must not look like an expired login.
  assert.equal((await send('PUT', { overrides: {}, sha: 'old' }, session)).status, 502)
})

test('overrides edit, hide and add players without touching the KBO data', () => {
  const players = [{ id: 1, ...full, nameEnSource: 'KBO_OFFICIAL' }, { id: 2, ...full, name: '이두리' }]
  const result = applyOverrides(players, { 1: { team: 'KT' }, 2: { hidden: true }, 3: { team: 'LG' }, 900000000: { ...full, name: '박세찬' } })
  assert.deepEqual(result.map(({ id, name, team, nameEnSource }) => [id, name, team, nameEnSource]),
    [[1, '김하나', 'KT', 'KBO_OFFICIAL'], [900000000, '박세찬', 'LG', 'MANUAL']])
  assert.equal(players[0].team, 'LG')
})

test('invalid edits are rejected and the published ones are valid', () => {
  assert.equal(findOverrideError({ 1: full }), null)
  for (const bad of [null, [], { x: { team: 'KT' } }, { 4294967296: { team: 'KT' } }, { 1: {} }, { 1: { hidden: false } }, { 1: { constructor: 1 } },
    { 1: { backNo: '3' } }, { 1: { name: ' ' } }, { 1: { birthYear: null } }, { 1: { height: 20 } }]) assert.ok(findOverrideError(bad), JSON.stringify(bad))
  assert.equal(findOverrideError(JSON.parse(readFileSync(new URL('../src/data/overrides.json', import.meta.url), 'utf8'))), null)
})
