// Updates src/data/players.json from the KBO roster pages. Usage: npm run sync-players [-- YYYY-MM-DD]
// Players missing from today's roster are kept, so the off-season does not empty the game.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { TEAM_CODES, isStaff, romanize } from '../src/game-core.ts'

const DATA_FILE = new URL('../src/data/players.json', import.meta.url)
const SITE = 'https://www.koreabaseball.com'
const FIELD = 'ctl00$ctl00$ctl00$cphContents$cphContents$cphContents$'
const POSITIONS = ['감독', '코치', '투수', '포수', '내야수', '외야수']
const DETAILS = ['name', 'team', 'backNo', 'position', 'throwingHand', 'battingSide', 'birthYear', 'height', 'weight', 'rosterLevel']

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }
const decode = text => text
  .replace(/&#(x?)([\da-f]+);/gi, (_, hex, code) => String.fromCodePoint(parseInt(code, hex ? 16 : 10)))
  .replace(/&(amp|lt|gt|quot|nbsp);/g, (_, name) => ENTITIES[name])
const text = html => decode(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()
const all = (html, tag) => [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))].map(match => match[1])
const attribute = (tag, name) => decode(tag.match(new RegExp(`\\s${name}=(["'])(.*?)\\1`, 'i'))?.[2] ?? '')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function get(url, init = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KboPlayerGuessBot/1.0)' },
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.text()
    } catch (error) {
      if (attempt === 3) throw new Error(`${url}: ${error.message}`)
      await sleep(1000 * attempt)
    }
  }
}

export function parseRoster(html, team, rosterLevel) {
  return all(html, 'table').flatMap(table => {
    const position = text(all(table, 'th')[1] ?? '')
    if (!POSITIONS.includes(position)) return []
    return all(table, 'tr').flatMap(row => {
      const cells = all(row, 'td')
      if (cells.length !== 5) return []
      const id = cells[1].match(/[?&;]playerId=(\d+)/)?.[1]
      const hands = text(cells[2]).match(/^([좌우]).*([좌우양])타$/)
      const birthDate = text(cells[3])
      const body = text(cells[4]).match(/(\d+)\s*cm\s*,\s*(\d+)\s*kg/i)
      if (!id || !hands || !body || !/^\d+$/.test(text(cells[0])) || !/^\d{4}-\d\d-\d\d$/.test(birthDate)) return []
      return [{
        id: Number(id), name: text(cells[1]), team, backNo: Number(text(cells[0])), position,
        throwingHand: hands[1], battingSide: hands[2], birthYear: Number(birthDate.slice(0, 4)),
        height: Number(body[1]), weight: Number(body[2]), rosterLevel, birthDate,
      }]
    })
  })
}

export function parseTeamRanks(html) {
  for (const table of all(html, 'table')) {
    const headers = all(table, 'th').map(text)
    if (!headers.includes('순위') || !headers.includes('팀명')) continue
    const ranks = all(table, 'tr').map(row => all(row, 'td').map(text)).filter(cells => /^\d+$/.test(cells[0] ?? '')).map(cells => cells[1])
    if (ranks.length) return ranks
  }
  throw new Error('KBO team rank table not found')
}

export function parseEnglishName(html, player) {
  const detail = html.match(/class="player_detail"[\s\S]*?<\/ul>/)?.[0]
  if (!detail) throw new Error('KBO English profile markup not found')
  const items = all(detail, 'li').map(text)
  const field = label => items.find(item => item.startsWith(`${label} :`))?.slice(label.length + 2).trim() ?? ''
  const name = field('Name')
  const [year, month, day] = player.birthDate.split('-')
  // The photo file name and birthday must both belong to this player.
  if (!new RegExp(`/${player.id}\\.(jpg|png)`, 'i').test(detail) || field('Born') !== `${day}/${month}/${year}`) return null
  return /\p{L}/u.test(name) && /^[\p{Script=Latin}\p{M} .,'’-]{1,200}$/u.test(name) ? name : null
}

/** Applies the fetched roster to the stored players, preserving known English names. */
export function mergePlayers(stored, fetched) {
  const players = new Map(stored.map(player => [player.id, player]))
  const fetchedIds = new Set(fetched.map(player => player.id))
  for (const source of fetched) {
    let previous = players.get(source.id)
    if (!previous) {
      // KBO occasionally reissues an ID; replace the old record when the match is unambiguous.
      const matches = stored.filter(player => player.name === source.name && player.birthYear === source.birthYear
        && player.team === source.team && !fetchedIds.has(player.id))
      if (matches.length === 1) {
        previous = matches[0]
        players.delete(previous.id)
      }
    }
    const keepsName = previous?.name === source.name
    players.set(source.id, {
      id: source.id,
      ...Object.fromEntries(DETAILS.map(key => [key, source[key]])),
      nameEn: keepsName ? previous.nameEn : romanize(source.name),
      nameEnSource: keepsName ? previous.nameEnSource : 'ROMANIZED',
    })
  }
  return [...players.values()].sort((a, b) => a.id - b.id)
}

async function fetchLeague(path, rosterLevel, date) {
  const url = SITE + path
  const page = await get(url)
  const teams = [...page.matchAll(/<li\b[^>]*\sdata-id=(["'])(\w+)\1[^>]*>([\s\S]*?)<\/li>/g)].map(match => [match[2], text(match[3])])
  if (teams.length === 0) throw new Error(`No teams found at ${url}`)
  const unknown = teams.filter(([, team]) => !TEAM_CODES.includes(team))
  if (unknown.length) throw new Error(`Append new teams to TEAM_CODES first: ${unknown.map(([, team]) => team)}`)
  const hidden = [...page.matchAll(/<input\b[^>]*type="hidden"[^>]*>/g)].map(([tag]) => [attribute(tag, 'name'), attribute(tag, 'value')]).filter(([name]) => name)

  const rosters = await Promise.all(teams.map(async ([code, team], index) => {
    await sleep(index * 200)
    const body = new URLSearchParams(hidden)
    body.set(`${FIELD}hfSearchTeam`, code)
    body.set(`${FIELD}hfSearchDate`, date.replaceAll('-', ''))
    body.set('__EVENTTARGET', `${FIELD}btnCalendarSelect`)
    body.set('__EVENTARGUMENT', '')
    return parseRoster(await get(url, { method: 'POST', body }), team, rosterLevel)
  }))
  const empty = teams.filter((_, index) => rosters[index].length === 0).map(([, team]) => team)
  console.log(`${rosterLevel}: ${rosters.flat().length} players, empty teams: ${empty.join(', ') || 'none'}`)
  // Clubs publish no roster once their season ends; mergePlayers keeps their players.
  return rosters.flat()
}

async function addEnglishNames(players, fetched) {
  const birthDates = new Map(fetched.map(player => [player.id, player.birthDate]))
  let failures = 0
  let updated = 0
  for (const player of players) {
    if (player.rosterLevel !== 'REGULAR' || player.nameEnSource !== 'ROMANIZED' || isStaff(player.position) || !birthDates.has(player.id)) continue
    const kind = player.position === '투수' ? 'Pitcher' : 'Hitter'
    try {
      const page = await get(`https://eng.koreabaseball.com/Teams/PlayerInfo${kind}/Summary.aspx?pcode=${player.id}`)
      const name = parseEnglishName(page, { id: player.id, birthDate: birthDates.get(player.id) })
      if (name) {
        player.nameEn = name
        player.nameEnSource = 'KBO_OFFICIAL'
        updated++
      }
      failures = 0
    } catch (error) {
      // English names are optional; never block the roster update on them.
      console.warn(`English name unavailable for ${player.id}: ${error.message}`)
      if (++failures === 3) break
    }
    await sleep(250)
  }
  console.log(`English names added: ${updated}`)
}

export const serialize = ({ rosterDate, teamRanks, players }) =>
  `{\n"rosterDate": ${JSON.stringify(rosterDate)},\n"teamRanks": ${JSON.stringify(teamRanks)},\n"players": [\n${players.map(player => JSON.stringify(player)).join(',\n')}\n]\n}\n`

async function main() {
  const yesterdayInSeoul = new Date(Date.now() + (9 - 24) * 3_600_000).toISOString().slice(0, 10)
  const date = process.argv[2] ?? yesterdayInSeoul
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('Date must be YYYY-MM-DD')
  const current = JSON.parse(readFileSync(DATA_FILE, 'utf8'))

  const [futures, regular, teamRanks] = await Promise.all([
    fetchLeague('/Futures/Player/Register.aspx', 'FUTURES', date),
    fetchLeague('/Player/Register.aspx', 'REGULAR', date),
    // Ranks only order the team list, and may be missing before the season starts.
    get(`${SITE}/Record/TeamRank/TeamRankDaily.aspx`).then(parseTeamRanks).catch(error => {
      console.warn(`Keeping previous team order: ${error.message}`)
      return current.teamRanks
    }),
  ])
  const fetched = [...new Map([...futures, ...regular].map(player => [player.id, player])).values()] // first team wins
  if (fetched.length === 0) return console.log(`No roster published for ${date}; nothing changed.`)

  const players = mergePlayers(current.players, fetched)
  await addEnglishNames(players, fetched)
  writeFileSync(DATA_FILE, serialize({ rosterDate: date, teamRanks, players }))
  console.log(`Saved ${players.length} players for ${date}.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
