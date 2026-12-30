import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TEAM_CODES, createGame, decodeGameId, encodeGameId, gameAnswer, gameState, guessPlayer, isStaff, listTeams, romanize, searchPlayers } from '../src/game-core.ts'

const player = (id, name, details = {}) => ({
  id, name, team: 'LG', backNo: 10, position: '투수', throwingHand: '우', battingSide: '우', birthYear: 1995,
  height: 185, weight: 90, rosterLevel: 'REGULAR', nameEn: romanize(name), nameEnSource: 'ROMANIZED', ...details,
})
const data = {
  rosterDate: '2026-10-01',
  teamRanks: ['LG', 'KT'],
  players: [
    player(1, '김하나'),
    player(2, '이두리', { team: 'KT', backNo: 3, position: '포수', battingSide: '좌', birthYear: 2000, height: null, weight: 80 }),
    player(3, '박세찬', { team: '고양', rosterLevel: 'FUTURES' }),
    player(4, '최감독', { position: '감독' }),
  ],
}

test('game IDs round-trip every setting and reject anything else', () => {
  for (const mode of ['REGULAR', 'ALL']) for (const includeStaff of [true, false]) {
    for (const teams of [TEAM_CODES, ['LG'], ['울산', '삼성']]) for (let salt = 0; salt < 256; salt++) {
      const id = encodeGameId({ mode, includeStaff, teams, answerId: 4294967295 - salt }, salt)
      assert.match(id, /^[\w-]{12}$/)
      assert.deepEqual(decodeGameId(id), { mode, includeStaff, teams: TEAM_CODES.filter(team => teams.includes(team)), answerId: 4294967295 - salt })
    }
  }
  // Links created by the retired server used UUIDs.
  assert.throws(() => decodeGameId('3f0c9f0e-52c5-4a51-9a53-111111111111'))
  assert.throws(() => encodeGameId({ mode: 'ALL', includeStaff: false, teams: ['없는팀'], answerId: 1 }))
})

test('answers respect the selected roster, staff and team settings', () => {
  for (let count = 0; count < 50; count++) {
    assert.equal(gameAnswer(data, createGame(data, 'REGULAR', false, ['LG', '고양']).gameId).id, 1)
  }
  assert.equal(createGame(data, 'ALL', true, ['LG', 'KT', '고양']).playerCount, 4)
  assert.throws(() => createGame(data, 'REGULAR', false, ['고양']))
  const gone = encodeGameId({ mode: 'ALL', includeStaff: false, teams: ['LG'], answerId: 999 })
  assert.throws(() => gameState(data, gone))
})

test('guesses point from the picked player toward the answer', () => {
  const game = encodeGameId({ mode: 'REGULAR', includeStaff: false, teams: ['LG', 'KT'], answerId: 2 })
  const { compare, isCorrect } = guessPlayer(data, game, 1)
  assert.equal(isCorrect, false)
  assert.deepEqual(Object.fromEntries(Object.entries(compare).map(([key, { status }]) => [key, status])), {
    team: 'MISMATCH', backNo: 'DOWN', position: 'MISMATCH', throwingHand: 'MATCH', battingSide: 'MISMATCH',
    birthYear: 'UP', height: 'MISMATCH', weight: 'DOWN',
  })
  assert.equal(guessPlayer(data, game, 2).isCorrect, true)
  assert.throws(() => guessPlayer(data, game, 3))
  assert.throws(() => guessPlayer(data, game, 4))
})

test('search accepts Korean, official English and romanized spellings', () => {
  const search = (query, teams = ['LG', 'KT', '고양']) => searchPlayers(data, query, 'ALL', false, teams).map(({ id }) => id)
  assert.deepEqual(search('두리'), [2])
  assert.deepEqual(search('kim HA'), [1])
  assert.deepEqual(search('감독'), [])
  assert.deepEqual(search('두리', ['LG']), [])
  assert.deepEqual(search(' - '), [])
  assert.deepEqual(listTeams(data, 'ALL'), ['LG', 'KT', '고양'])
})

test('the published roster can start a game for every team', () => {
  const roster = JSON.parse(readFileSync(new URL('../src/data/players.json', import.meta.url), 'utf8'))
  assert.equal(new Set(roster.players.map(({ id }) => id)).size, roster.players.length)
  const teams = listTeams(roster, 'REGULAR')
  assert.equal(teams.length, 10)
  for (const team of teams) assert.ok(createGame(roster, 'REGULAR', false, [team]).playerCount >= 15, team)
  for (const team of listTeams(roster, 'ALL')) assert.ok(TEAM_CODES.includes(team), team)
  for (const entry of roster.players) {
    assert.ok(entry.name && entry.nameEn && entry.position && entry.birthYear > 1930, JSON.stringify(entry))
    assert.ok(isStaff(entry.position) || ['투수', '포수', '내야수', '외야수'].includes(entry.position), entry.position)
  }
})
