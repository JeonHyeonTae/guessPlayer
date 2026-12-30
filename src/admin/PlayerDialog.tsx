import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FIELDS, findOverrideError, MANUAL_ID_START, POSITIONS, TEAM_CODES, type EditableField, type PlayerEdit } from '../../shared/overrides.js'
import { romanize, type StoredPlayer } from '../game-core'

const KEYS = Object.keys(FIELDS) as EditableField[]
const NUMBERS: EditableField[] = ['backNo', 'birthYear', 'height', 'weight']
const OPTIONS: Partial<Record<EditableField, [string, string][]>> = {
  team: TEAM_CODES.map(team => [team, team]),
  rosterLevel: [['REGULAR', '1군'], ['FUTURES', '퓨처스']],
  position: POSITIONS.map(position => [position, position]),
  throwingHand: [['우', '우투'], ['좌', '좌투']],
  battingSide: [['우', '우타'], ['좌', '좌타'], ['양', '양타']],
}
const HINTS: Partial<Record<EditableField, string>> = { nameEn: '비워두면 자동 변환', height: 'cm', weight: 'kg' }

interface Props {
  player: StoredPlayer | null
  base?: StoredPlayer
  hidden: boolean
  players: StoredPlayer[]
  onClose: () => void
  onSubmit: (id: number, edit: PlayerEdit) => void
}

export function PlayerDialog({ player, base, hidden, players, onClose, onSubmit }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [id, setId] = useState('')
  const [form, setForm] = useState(() => Object.fromEntries(KEYS.map(key =>
    [key, player ? String(player[key] ?? '') : OPTIONS[key]?.[0][0] ?? ''])) as Record<EditableField, string>)
  const [error, setError] = useState('')

  useEffect(() => { dialogRef.current?.showModal() }, [])

  function submit(event: FormEvent) {
    event.preventDefault()
    const values = Object.fromEntries(KEYS.map(key => {
      const value = form[key].trim()
      if (NUMBERS.includes(key)) return [key, value === '' ? null : Number(value)]
      return [key, key === 'nameEn' && !value ? romanize(form.name) : value]
    })) as Required<Omit<PlayerEdit, 'hidden'>>

    const playerId = player?.id ?? (id ? Number(id) : Math.max(MANUAL_ID_START, ...players.map(other => other.id + 1)))
    const duplicate = !player && players.find(other => other.id === playerId)
    const problem = duplicate ? `이미 등록된 선수 ID입니다: ${duplicate.name} (${duplicate.team})` : findOverrideError({ [playerId]: values })
    if (problem) return setError(problem)
    if (!player) {
      const same = players.find(other => other.name === values.name && other.birthYear === values.birthYear)
      if (same && !window.confirm(`이름과 출생연도가 같은 선수가 이미 있습니다: ${same.name} (${same.team}, ${same.position}). 그래도 등록할까요?`)) return
    }
    // Store only what differs from KBO, so the other fields keep updating daily.
    const edit = Object.fromEntries(Object.entries(values).filter(([key, value]) => !base || (base[key as EditableField] ?? null) !== value)) as PlayerEdit
    onSubmit(playerId, hidden ? { ...edit, hidden: true } : edit)
  }

  return (
    <dialog ref={dialogRef} onClose={onClose} aria-labelledby="player-dialog-title">
      <form onSubmit={submit}>
        <h2 id="player-dialog-title">{player ? `${player.name} 수정` : '선수 등록'}</h2>
        <div className="fields">
          {KEYS.map(key => {
            const changed = base && String(base[key] ?? '') !== form[key].trim()
            const props = { value: form[key], onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }) }
            return (
              <label key={key} className={changed ? 'changed' : undefined}>
                <span>{FIELDS[key].label}{changed && <small>KBO: {OPTIONS[key]?.find(([value]) => value === base[key])?.[1] ?? base[key] ?? '없음'}</small>}</span>
                {OPTIONS[key]
                  ? <select {...props}>{OPTIONS[key].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                  : <input {...props} type={NUMBERS.includes(key) ? 'number' : 'text'} placeholder={HINTS[key]} required={['name', 'backNo', 'birthYear'].includes(key)} autoFocus={!player && key === 'name'} />}
              </label>
            )
          })}
          {!player && (
            <label>
              <span>KBO 선수 ID</span>
              <input type="number" min="1" max={MANUAL_ID_START - 1} value={id} placeholder="모르면 비워두기" onChange={event => setId(event.target.value)} />
            </label>
          )}
        </div>
        {!player && <p className="hint">KBO 선수 페이지 주소의 playerId 숫자를 넣으면, 나중에 KBO 명단에 올라와도 중복되지 않습니다.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={() => dialogRef.current?.close()}>취소</button>
          <button className="primary">{player ? '적용' : '등록'}</button>
        </div>
      </form>
    </dialog>
  )
}
