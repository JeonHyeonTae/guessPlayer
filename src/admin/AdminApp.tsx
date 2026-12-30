import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { applyOverrides, isComplete, TEAM_CODES, type Overrides, type PlayerEdit } from '../../shared/overrides.js'
import { searchKey, type RosterData, type StoredPlayer } from '../game-core'
import { PlayerDialog } from './PlayerDialog'

interface AdminData { roster: RosterData; overrides: Overrides; sha: string }
type Row = { player: StoredPlayer; state: 'kbo' | 'edited' | 'added' | 'hidden' }
const PAGE_SIZE = 100
const STATE_LABEL = { kbo: '', edited: '수정됨', added: '직접 등록', hidden: '숨김' }

class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

async function request<T>(method: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch('/api/admin', { method, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new ApiError(0, '서버에 연결하지 못했습니다.')
  }
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload) throw new ApiError(response.status, payload?.message ?? `요청에 실패했습니다. (${response.status})`)
  return payload
}

export function AdminApp() {
  const [data, setData] = useState<AdminData | null>(null)
  const [needsLogin, setNeedsLogin] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    setError('')
    try {
      const loaded = await request<AdminData>('GET')
      // KBO can reissue an ID; drop partial edits whose player no longer exists.
      const ids = new Set(loaded.roster.players.map(player => String(player.id)))
      loaded.overrides = Object.fromEntries(Object.entries(loaded.overrides).filter(([id, edit]) => ids.has(id) || isComplete(edit)))
      setData(loaded)
      setNeedsLogin(false)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) setNeedsLogin(true)
      else setError((cause as Error).message)
    }
  }
  useEffect(() => { void load() }, [])

  if (needsLogin) return <Login onDone={load} />
  if (error) return <main className="center"><p role="alert">{error}</p><button onClick={load}>다시 시도</button></main>
  if (!data) return <main className="center"><p role="status">불러오는 중…</p></main>
  return <Roster key={data.sha} data={data} />
}

function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await request('POST', { password })
      await onDone()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="center">
      <form className="login" onSubmit={submit}>
        <h1>선수 관리</h1>
        <label>관리자 비밀번호
          <input type="password" autoComplete="current-password" autoFocus required value={password} onChange={event => setPassword(event.target.value)} />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? '확인 중…' : '로그인'}</button>
      </form>
    </main>
  )
}

function Roster({ data }: { data: AdminData }) {
  const base = useMemo(() => new Map(data.roster.players.map(player => [player.id, player])), [data])
  const [saved, setSaved] = useState(data.overrides)
  const [sha, setSha] = useState(data.sha)
  const [edits, setEdits] = useState(data.overrides)
  const [query, setQuery] = useState('')
  const [team, setTeam] = useState('')
  const [level, setLevel] = useState('')
  const [onlyEdited, setOnlyEdited] = useState(false)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [editing, setEditing] = useState<StoredPlayer | 'new' | null>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ text: string; failed?: boolean } | null>(null)

  const changes = useMemo(() => [...new Set([...Object.keys(saved), ...Object.keys(edits)])]
    .filter(id => JSON.stringify(saved[id]) !== JSON.stringify(edits[id])).length, [saved, edits])

  useEffect(() => {
    if (changes === 0) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changes])

  const rows = useMemo<Row[]>(() => {
    // Hidden players stay listed here so they can be restored.
    const visible = Object.fromEntries(Object.entries(edits).map(([id, { hidden: _, ...edit }]) => [id, edit]))
    return applyOverrides(data.roster.players, visible)
      .map((player): Row => {
        const edit = edits[player.id]
        return { player, state: edit?.hidden ? 'hidden' : !edit ? 'kbo' : base.has(player.id) ? 'edited' : 'added' }
      })
      .sort((a, b) => a.player.name.localeCompare(b.player.name, 'ko'))
  }, [data, edits, base])

  const keyword = searchKey(query)
  const filtered = rows.filter(({ player, state }) =>
    (!keyword || searchKey(player.name).includes(keyword) || searchKey(player.nameEn).includes(keyword)) &&
    (!team || player.team === team) && (!level || player.rosterLevel === level) && (!onlyEdited || state !== 'kbo'))

  function update(id: number, edit: PlayerEdit | null) {
    setNotice(null)
    setEdits(previous => {
      const { [id]: _, ...rest } = previous
      return edit && Object.keys(edit).length > 0 ? { ...rest, [id]: edit } : rest
    })
  }

  function toggleHidden({ player, state }: Row) {
    const { hidden: _, ...edit } = edits[player.id] ?? {}
    update(player.id, state === 'hidden' ? edit : { ...edit, hidden: true })
  }

  function revert({ player, state }: Row) {
    if (state === 'added' || !base.has(player.id)) {
      if (!window.confirm(`직접 등록한 ${player.name} 선수를 삭제할까요?`)) return
    }
    update(player.id, null)
  }

  async function save() {
    setSaving(true)
    setNotice(null)
    try {
      const result = await request<{ sha: string }>('PUT', { overrides: edits, sha })
      setSha(result.sha)
      setSaved(edits)
      setNotice({ text: '저장했습니다. 사이트에는 배포가 끝난 뒤 반영됩니다.' })
    } catch (cause) {
      const expired = cause instanceof ApiError && cause.status === 401
      setNotice({ failed: true, text: expired ? '로그인이 만료되었습니다. 새 탭에서 이 페이지를 열어 로그인한 뒤 다시 저장해주세요.' : (cause as Error).message })
    } finally {
      setSaving(false)
    }
  }

  async function logout() {
    if (changes > 0 && !window.confirm('저장하지 않은 변경이 사라집니다. 로그아웃할까요?')) return
    try {
      await request('DELETE')
      setSaved(edits)
      window.setTimeout(() => window.location.reload())
    } catch (cause) {
      setNotice({ failed: true, text: (cause as Error).message })
    }
  }

  return (
    <main className="roster">
      <header>
        <div>
          <h1>선수 관리</h1>
          <p>KBO 명단 기준일 {data.roster.rosterDate ?? '없음'} · 전체 {rows.length}명 · 직접 수정 {Object.keys(edits).length}명</p>
        </div>
        <div className="actions">
          <button className="primary" onClick={() => setEditing('new')}>선수 등록</button>
          <button onClick={logout}>로그아웃</button>
        </div>
      </header>

      <div className="filters">
        <input type="search" aria-label="선수 이름 검색" placeholder="선수 이름 검색" value={query} onChange={event => { setQuery(event.target.value); setLimit(PAGE_SIZE) }} />
        <select aria-label="구단" value={team} onChange={event => { setTeam(event.target.value); setLimit(PAGE_SIZE) }}>
          <option value="">전체 구단</option>
          {TEAM_CODES.map(code => <option key={code}>{code}</option>)}
        </select>
        <select aria-label="소속" value={level} onChange={event => { setLevel(event.target.value); setLimit(PAGE_SIZE) }}>
          <option value="">1군 + 퓨처스</option>
          <option value="REGULAR">1군</option>
          <option value="FUTURES">퓨처스</option>
        </select>
        <label className="check"><input type="checkbox" checked={onlyEdited} onChange={event => setOnlyEdited(event.target.checked)} />직접 수정한 선수만</label>
        <span>{filtered.length}명</span>
      </div>

      <div className="table">
        <table>
          <thead><tr>{['이름', '구단', '소속', '포지션', '등번호', '투타', '출생', '키/몸무게', '상태', ''].map((label, index) => <th key={index}>{label}</th>)}</tr></thead>
          <tbody>
            {filtered.slice(0, limit).map(row => {
              const { player, state } = row
              return (
                <tr key={player.id} className={state}>
                  <td><b>{player.name}</b><small>{player.nameEn}</small></td>
                  <td>{player.team}</td>
                  <td>{player.rosterLevel === 'REGULAR' ? '1군' : '퓨처스'}</td>
                  <td>{player.position}</td>
                  <td>{player.backNo}</td>
                  <td>{player.throwingHand}투{player.battingSide}타</td>
                  <td>{player.birthYear}</td>
                  <td>{player.height ?? '—'} / {player.weight ?? '—'}</td>
                  <td>{state !== 'kbo' && <span className="badge">{STATE_LABEL[state]}</span>}</td>
                  <td className="actions">
                    <button onClick={() => setEditing(player)}>수정</button>
                    <button onClick={() => toggleHidden(row)}>{state === 'hidden' ? '다시 표시' : '숨기기'}</button>
                    {state !== 'kbo' && <button onClick={() => revert(row)}>{base.has(player.id) ? 'KBO 정보로' : '삭제'}</button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {filtered.length === 0 && <p className="empty">조건에 맞는 선수가 없습니다.</p>}
        {filtered.length > limit && <button className="more" onClick={() => setLimit(limit + PAGE_SIZE)}>더 보기 ({filtered.length - limit}명)</button>}
      </div>

      {(changes > 0 || notice) && (
        <div className={`save-bar${notice?.failed ? ' failed' : ''}`}>
          <span role={notice?.failed ? 'alert' : 'status'}>{notice?.text ?? `저장하지 않은 변경 ${changes}건`}</span>
          {changes > 0
            ? <div className="actions">
                <button disabled={saving} onClick={() => { setEdits(saved); setNotice(null) }}>변경 취소</button>
                <button className="primary" disabled={saving} onClick={save}>{saving ? '저장 중…' : '저장'}</button>
              </div>
            : <button onClick={() => setNotice(null)}>닫기</button>}
        </div>
      )}

      {editing && (
        <PlayerDialog
          player={editing === 'new' ? null : editing}
          base={editing === 'new' ? undefined : base.get(editing.id)}
          hidden={editing !== 'new' && Boolean(edits[editing.id]?.hidden)}
          players={rows.map(({ player }) => player)}
          onClose={() => setEditing(null)}
          onSubmit={(id, edit) => { update(id, edit); setEditing(null) }}
        />
      )}
    </main>
  )
}
