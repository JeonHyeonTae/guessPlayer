import {
  createGame, gameAnswer, gameState, guessPlayer, listPlayers, listTeams, searchPlayers,
  type Mode, type RosterData,
} from './game-core'
import { applyOverrides, type Overrides } from '../shared/overrides.js'

export type * from './game-core'

let roster: Promise<RosterData> | undefined
function loadRoster() {
  roster ??= Promise.all([import('./data/players.json'), import('./data/overrides.json')]).then(([players, overrides]) => {
    const data = players.default as RosterData
    return { ...data, players: applyOverrides(data.players, overrides.default as Overrides) }
  }).catch(error => {
    roster = undefined
    throw error
  })
  return roster
}

export const api = {
  teams: async (mode: Mode) => listTeams(await loadRoster(), mode),
  players: async (mode: Mode, includeStaff: boolean) => listPlayers(await loadRoster(), mode, includeStaff),
  search: async (query: string, mode: Mode, includeStaff: boolean, teams: string[]) => searchPlayers(await loadRoster(), query, mode, includeStaff, teams),
  create: async (mode: Mode, includeStaff: boolean, teams: string[]) => createGame(await loadRoster(), mode, includeStaff, teams),
  state: async (gameId: string) => gameState(await loadRoster(), gameId),
  guess: async (gameId: string, playerId: number) => guessPlayer(await loadRoster(), gameId, playerId),
  answer: async (gameId: string) => gameAnswer(await loadRoster(), gameId),
}
