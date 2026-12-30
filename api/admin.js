// Admin API on Vercel. Edits are committed to GitHub, which triggers a new deployment.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { findOverrideError } from '../shared/overrides.js'

const REPOSITORY = 'JeonHyeonTae/guessPlayer'
const BRANCH = 'main'
const OVERRIDES = 'src/data/overrides.json'
const COOKIE = '__Host-nukya-admin'
const SESSION_SECONDS = 8 * 60 * 60
const MIN_PASSWORD_LENGTH = 16
const MAX_BODY_LENGTH = 1_000_000

const reply = (status, body, headers = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
const cookie = (value, maxAge) => ({ 'Set-Cookie': `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict` })
const digest = value => createHash('sha256').update(String(value)).digest()
const equal = (a, b) => timingSafeEqual(digest(a), digest(b))

// Changing the password or token signs everyone out.
const sign = expires => createHmac('sha256', `${process.env.ADMIN_PASSWORD}\n${process.env.ADMIN_GITHUB_TOKEN}`).update(`admin:${expires}`).digest('base64url')

function hasSession(request) {
  const value = request.headers.get('cookie')?.split(/;\s*/).find(item => item.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
  const [expires, signature] = value?.split('.') ?? []
  return Boolean(signature) && Number(expires) > Date.now() && equal(signature, sign(expires))
}

async function github(path, init) {
  const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/contents/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.ADMIN_GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'nukya-admin',
    },
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw Object.assign(new Error(`GitHub ${response.status} for ${path}`), { status: response.status })
  return response.json()
}

async function readJson(path) {
  const file = await github(`${path}?ref=${BRANCH}`)
  return { sha: file.sha, value: JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) }
}

/** Runs the shared checks, then the handler. Login is the only call allowed without a session. */
const guarded = (handler, { login = false } = {}) => async request => {
  if ((process.env.ADMIN_PASSWORD ?? '').length < MIN_PASSWORD_LENGTH || !process.env.ADMIN_GITHUB_TOKEN) {
    return reply(503, { message: `관리자 설정이 필요합니다. ADMIN_PASSWORD(${MIN_PASSWORD_LENGTH}자 이상)와 ADMIN_GITHUB_TOKEN을 등록해주세요.` })
  }
  if (request.method !== 'GET') {
    let origin
    try { origin = new URL(request.headers.get('origin')).host } catch { /* rejected below */ }
    if (!origin || origin !== request.headers.get('host')) return reply(403, { message: '허용되지 않은 요청입니다.' })
  }
  if (!login && !hasSession(request)) return reply(401, { message: '로그인이 필요합니다.' })
  try {
    return await handler(request)
  } catch (error) {
    console.error(error)
    if (error.status === 409 || error.status === 422) return reply(409, { message: '그사이 다른 곳에서 수정되었습니다. 새로고침한 뒤 다시 수정해주세요.' })
    return reply(502, { message: 'GitHub에 연결하지 못했습니다. 토큰이 만료되지 않았는지 확인해주세요.' })
  }
}

async function readBody(request) {
  const body = await request.text()
  if (body.length > MAX_BODY_LENGTH) return null
  try { return JSON.parse(body) } catch { return null }
}

export const GET = guarded(async () => {
  const [roster, overrides] = await Promise.all([readJson('src/data/players.json'), readJson(OVERRIDES)])
  return reply(200, { roster: roster.value, overrides: overrides.value, sha: overrides.sha })
})

export const POST = guarded(async request => {
  const body = await readBody(request)
  if (typeof body?.password !== 'string' || !equal(body.password, process.env.ADMIN_PASSWORD)) {
    await new Promise(resolve => setTimeout(resolve, 1000))
    return reply(401, { message: '비밀번호가 올바르지 않습니다.' })
  }
  const expires = Date.now() + SESSION_SECONDS * 1000
  return reply(200, {}, cookie(`${expires}.${sign(expires)}`, SESSION_SECONDS))
}, { login: true })

export const PUT = guarded(async request => {
  const body = await readBody(request)
  const error = typeof body?.sha === 'string' ? findOverrideError(body.overrides) : '요청 형식이 올바르지 않습니다.'
  if (error) return reply(400, { message: error })
  const entries = Object.entries(body.overrides)
  const content = entries.length === 0 ? '{}\n' : `{\n${entries.map(([id, edit]) => `"${id}": ${JSON.stringify(edit)}`).join(',\n')}\n}\n`
  const result = await github(OVERRIDES, {
    method: 'PUT',
    body: JSON.stringify({ message: 'chore: 선수 정보 직접 수정', branch: BRANCH, sha: body.sha, content: Buffer.from(content).toString('base64') }),
  })
  return reply(200, { sha: result.content.sha })
})

export const DELETE = guarded(async () => reply(200, {}, cookie('', 0)))
