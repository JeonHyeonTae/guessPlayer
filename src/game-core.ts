// Game rules and roster queries. Everything runs in the browser: there is no game server.
import { TEAM_CODES } from '../shared/overrides.js'

export { TEAM_CODES }

export type Mode = 'REGULAR' | 'ALL'
export type Status = 'MATCH' | 'MISMATCH' | 'UP' | 'DOWN'

// Korean fields remain canonical filter keys; English names are additive.
export interface PlayerName { name: string; nameEn?: string | null; nameEnSource?: string | null }
export interface Player extends PlayerName { id: number; team: string; position: string; birthYear: number }
export interface RosterPlayer extends PlayerName { team: string; position: string; rosterLevel: 'REGULAR' | 'FUTURES' }
export interface PickedPlayer extends Player { backNo: number; throwingHand: string; battingSide: string; height: number | null; weight: number | null }
export interface Guess { picked: PickedPlayer; compare: Record<'team' | 'backNo' | 'position' | 'throwingHand' | 'battingSide' | 'birthYear' | 'height' | 'weight', { status: Status }>; isCorrect: boolean }
export interface GameState { mode: Mode; includeStaff: boolean; teams: string[]; rosterDate: string | null; playerCount: number }
export interface GameStart extends GameState { gameId: string }

export type StoredPlayer = PickedPlayer & RosterPlayer
export interface RosterData { rosterDate: string | null; teamRanks: string[]; players: StoredPlayer[] }

const SEARCH_LIMIT = 10
const GAME_ID_BYTES = 9

export const isStaff = (position: string) => position === '감독' || position === '코치'
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

function teamOrder(data: RosterData) {
  return (a: string, b: string) => {
    const rank = (team: string) => { const index = data.teamRanks.indexOf(team); return index < 0 ? Infinity : index }
    const [rankA, rankB] = [rank(a), rank(b)]
    return rankA === rankB ? compareText(a, b) : rankA - rankB
  }
}

function pool(data: RosterData, mode: Mode, includeStaff: boolean, teams?: string[]) {
  return data.players.filter(player =>
    (mode === 'ALL' || player.rosterLevel === 'REGULAR') &&
    (includeStaff || !isStaff(player.position)) &&
    (!teams || teams.includes(player.team)))
}

export function listTeams(data: RosterData, mode: Mode) {
  return [...new Set(pool(data, mode, true).map(player => player.team))].sort(teamOrder(data))
}

export function listPlayers(data: RosterData, mode: Mode, includeStaff: boolean): RosterPlayer[] {
  const byTeam = teamOrder(data)
  return pool(data, mode, includeStaff).sort((a, b) => byTeam(a.team, b.team) || compareText(a.name, b.name))
}

export function searchKey(text: string | null | undefined) {
  return (text ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

export function searchPlayers(data: RosterData, query: string, mode: Mode, includeStaff: boolean, teams: string[]): Player[] {
  const keyword = searchKey(query)
  if (!keyword) return []
  return pool(data, mode, includeStaff, teams)
    .filter(player => [player.name, player.nameEn, romanize(player.name)].some(name => searchKey(name).includes(keyword)))
    .sort((a, b) => compareText(a.name, b.name))
    .slice(0, SEARCH_LIMIT)
}

interface GameSetup { mode: Mode; includeStaff: boolean; teams: string[]; answerId: number }

// The ID carries the whole game, so reloads and copied links keep working without storage.
// The mask only keeps the answer from being readable at a glance; it is not a secret.
const mask = (salt: number, index: number) => (salt * 31 + index * 73 + 90) & 255
const checksum = (bytes: ArrayLike<number>) => {
  let sum = 17
  for (let index = 0; index < GAME_ID_BYTES - 1; index++) sum = (sum * 31 + bytes[index]) & 255
  return sum
}

export function encodeGameId({ mode, includeStaff, teams, answerId }: GameSetup, salt = Math.floor(Math.random() * 256)) {
  const teamBits = teams.reduce((bits, team) => {
    const index = TEAM_CODES.indexOf(team)
    if (index < 0) throw new Error(`Unknown team: ${team}`)
    return bits | (1 << index)
  }, 0)
  const bytes = [salt, (mode === 'ALL' ? 1 : 0) | (includeStaff ? 2 : 0), teamBits >>> 8, teamBits & 255,
    answerId >>> 24, (answerId >>> 16) & 255, (answerId >>> 8) & 255, answerId & 255]
  bytes.push(checksum(bytes))
  return btoa(String.fromCharCode(...bytes.map((byte, index) => index ? byte ^ mask(salt, index) : byte)))
    .replaceAll('+', '-').replaceAll('/', '_')
}

export function decodeGameId(gameId: string): GameSetup {
  if (!/^[\w-]{12}$/.test(gameId)) throw new Error('Invalid game ID')
  const masked = atob(gameId.replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = Array.from(masked, (char, index) => index ? char.charCodeAt(0) ^ mask(masked.charCodeAt(0), index) : char.charCodeAt(0))
  if (bytes[GAME_ID_BYTES - 1] !== checksum(bytes)) throw new Error('Invalid game ID')
  const teamBits = bytes[2] << 8 | bytes[3]
  return {
    mode: bytes[1] & 1 ? 'ALL' : 'REGULAR',
    includeStaff: Boolean(bytes[1] & 2),
    teams: TEAM_CODES.filter((_, index) => teamBits & (1 << index)),
    answerId: ((bytes[4] << 24) | (bytes[5] << 16) | (bytes[6] << 8) | bytes[7]) >>> 0,
  }
}

function findPlayer(data: RosterData, id: number) {
  const player = data.players.find(candidate => candidate.id === id)
  if (!player) throw new Error('Player not found')
  return player
}

export function gameState(data: RosterData, gameId: string): GameState {
  const { mode, includeStaff, teams, answerId } = decodeGameId(gameId)
  findPlayer(data, answerId)
  return { mode, includeStaff, teams, rosterDate: data.rosterDate, playerCount: pool(data, mode, includeStaff, teams).length }
}

export function createGame(data: RosterData, mode: Mode, includeStaff: boolean, teams: string[]): GameStart {
  const candidates = pool(data, mode, includeStaff, teams)
  if (candidates.length === 0) throw new Error('No players available')
  const answer = candidates[Math.floor(Math.random() * candidates.length)]
  const gameId = encodeGameId({ mode, includeStaff, teams, answerId: answer.id })
  return { gameId, ...gameState(data, gameId), teams }
}

export function gameAnswer(data: RosterData, gameId: string): PickedPlayer {
  return findPlayer(data, decodeGameId(gameId).answerId)
}

export function guessPlayer(data: RosterData, gameId: string, playerId: number): Guess {
  const { mode, includeStaff, teams } = decodeGameId(gameId)
  const target = gameAnswer(data, gameId)
  const picked = findPlayer(data, playerId)
  if (!pool(data, mode, includeStaff, teams).includes(picked)) throw new Error('Player is not available in this game')

  const exact = (key: 'team' | 'position' | 'throwingHand' | 'battingSide'): { status: Status } =>
    ({ status: picked[key] === target[key] ? 'MATCH' : 'MISMATCH' })
  const number = (key: 'backNo' | 'birthYear' | 'height' | 'weight'): { status: Status } => {
    const [from, to] = [picked[key], target[key]]
    if (from === null || to === null) return { status: 'MISMATCH' }
    return { status: from === to ? 'MATCH' : to > from ? 'UP' : 'DOWN' }
  }
  return {
    picked,
    isCorrect: picked.id === target.id,
    compare: {
      team: exact('team'), backNo: number('backNo'), position: exact('position'), throwingHand: exact('throwingHand'),
      battingSide: exact('battingSide'), birthYear: number('birthYear'), height: number('height'), weight: number('weight'),
    },
  }
}

const INITIAL = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h']
const VOWEL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i']
const FINAL = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't']
const FAMILY_NAMES: Record<string, string> = {
  김: 'Kim', 이: 'Lee', 박: 'Park', 최: 'Choi', 정: 'Jung', 강: 'Kang', 조: 'Cho', 윤: 'Yoon', 장: 'Jang', 임: 'Lim',
  신: 'Shin', 한: 'Han', 오: 'Oh', 서: 'Seo', 권: 'Kwon', 황: 'Hwang', 안: 'Ahn', 송: 'Song', 류: 'Ryu', 유: 'Yoo',
  전: 'Jeon', 홍: 'Hong', 고: 'Ko', 문: 'Moon', 양: 'Yang', 손: 'Son', 배: 'Bae', 백: 'Baek', 허: 'Heo', 남: 'Nam',
  심: 'Shim', 노: 'Noh', 하: 'Ha', 곽: 'Kwak', 성: 'Sung', 차: 'Cha', 주: 'Joo', 우: 'Woo', 구: 'Koo', 민: 'Min',
  진: 'Jin', 지: 'Ji', 엄: 'Eom', 채: 'Chae', 원: 'Won', 천: 'Cheon', 방: 'Bang', 공: 'Kong', 현: 'Hyun', 함: 'Ham',
  변: 'Byun', 여: 'Yeo', 추: 'Choo', 도: 'Do', 소: 'So', 석: 'Seok', 선: 'Sun', 설: 'Seol', 마: 'Ma', 길: 'Gil',
  연: 'Yeon', 위: 'Wi', 표: 'Pyo', 명: 'Myung', 기: 'Ki', 반: 'Ban', 왕: 'Wang', 금: 'Geum', 옥: 'Ok', 육: 'Yuk',
  인: 'In', 맹: 'Maeng', 제: 'Je', 모: 'Mo', 탁: 'Tak', 국: 'Kook', 어: 'Eo', 은: 'Eun', 편: 'Pyeon', 용: 'Yong',
  남궁: 'Namgung', 황보: 'Hwangbo', 제갈: 'Jegal', 선우: 'Seonwoo', 독고: 'Dokgo', 사공: 'Sagong',
}

const transliterate = (text: string) => Array.from(text, char => {
  const syllable = char.charCodeAt(0) - 0xac00
  if (syllable < 0 || syllable > 11171) return char
  const value = INITIAL[Math.floor(syllable / 588)] + VOWEL[Math.floor(syllable % 588 / 28)] + FINAL[syllable % 28]
  return value[0].toUpperCase() + value.slice(1)
}).join('')

/** Fallback spelling for players without an official English name. */
export function romanize(koreanName: string) {
  const name = koreanName.trim().normalize('NFC')
  if (!/^[가-힣]+$/.test(name)) return transliterate(name)
  const familyLength = name.length >= 4 && name.slice(0, 2) in FAMILY_NAMES ? 2 : 1
  const family = name.slice(0, familyLength)
  return [FAMILY_NAMES[family] ?? transliterate(family), ...Array.from(name.slice(familyLength), transliterate)].join(' ')
}
