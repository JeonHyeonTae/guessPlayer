// Manual roster edits, shared by the game, the admin page and the admin API.
// Plain JavaScript so the Vercel function can import it without a build step.

// Game IDs store positions in this list, so only ever append to it.
export const TEAM_CODES = ['삼성', 'KT', 'KIA', 'LG', '두산', 'SSG', '롯데', 'NC', '한화', '키움', '고양', '상무', '울산']
export const POSITIONS = ['투수', '포수', '내야수', '외야수', '감독', '코치']
/** KBO IDs are far below this; players registered without one are numbered from here. */
export const MANUAL_ID_START = 900000000

const text = max => value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max
const integer = (min, max) => value => Number.isInteger(value) && value >= min && value <= max
const oneOf = values => value => values.includes(value)
const optional = check => value => value === null || check(value)

export const FIELDS = {
  name: { label: '이름', valid: text(50) },
  nameEn: { label: '영문 이름', valid: text(200) },
  team: { label: '구단', valid: oneOf(TEAM_CODES) },
  rosterLevel: { label: '소속', valid: oneOf(['REGULAR', 'FUTURES']) },
  position: { label: '포지션', valid: oneOf(POSITIONS) },
  backNo: { label: '등번호', valid: integer(0, 999) },
  throwingHand: { label: '투구', valid: oneOf(['우', '좌']) },
  battingSide: { label: '타석', valid: oneOf(['우', '좌', '양']) },
  birthYear: { label: '출생연도', valid: integer(1930, 2100) },
  height: { label: '키', valid: optional(integer(100, 250)) },
  weight: { label: '몸무게', valid: optional(integer(30, 250)) },
}

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value)
export const isComplete = edit => Object.keys(FIELDS).every(key => key in edit)

/** Returns a Korean error message, or null when every edit is usable. */
export function findOverrideError(overrides) {
  if (!isObject(overrides)) return '수정 내용의 형식이 올바르지 않습니다.'
  for (const [id, edit] of Object.entries(overrides)) {
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 0xffffffff) return `선수 ID가 올바르지 않습니다: ${id}`
    if (!isObject(edit) || Object.keys(edit).length === 0) return `수정 내용이 비어 있습니다: ${id}`
    for (const [key, value] of Object.entries(edit)) {
      if (key === 'hidden') {
        if (value !== true) return `숨김 값이 올바르지 않습니다: ${id}`
      } else if (!Object.hasOwn(FIELDS, key)) return `알 수 없는 항목입니다: ${id} ${key}`
      else if (!FIELDS[key].valid(value)) return `${FIELDS[key].label} 값이 올바르지 않습니다: ${edit.name ?? id}`
    }
  }
  return null
}

/** Edits win over the KBO roster. Incomplete edits for unknown players are ignored. */
export function applyOverrides(players, overrides) {
  const byId = new Map(players.map(player => [player.id, player]))
  for (const [key, { hidden, ...edit }] of Object.entries(overrides)) {
    const id = Number(key)
    const base = byId.get(id)
    if (hidden) byId.delete(id)
    else if (base || isComplete(edit)) byId.set(id, { ...base, id, ...edit, ...('nameEn' in edit && { nameEnSource: 'MANUAL' }) })
  }
  return [...byId.values()]
}
