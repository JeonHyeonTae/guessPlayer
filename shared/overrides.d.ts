import type { StoredPlayer } from '../src/game-core'

export type EditableField = 'name' | 'nameEn' | 'team' | 'rosterLevel' | 'position' | 'backNo' | 'throwingHand' | 'battingSide' | 'birthYear' | 'height' | 'weight'
export type PlayerEdit = Partial<Pick<StoredPlayer, EditableField>> & { hidden?: true }
export type Overrides = Record<string, PlayerEdit>

export const TEAM_CODES: string[]
export const POSITIONS: string[]
export const MANUAL_ID_START: number
export const FIELDS: Record<EditableField, { label: string; valid: (value: unknown) => boolean }>
export function isComplete(edit: PlayerEdit): boolean
export function findOverrideError(overrides: unknown): string | null
export function applyOverrides(players: StoredPlayer[], overrides: Overrides): StoredPlayer[]
