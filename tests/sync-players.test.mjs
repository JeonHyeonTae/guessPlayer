import test from 'node:test'
import assert from 'node:assert/strict'
import { mergePlayers, parseEnglishName, parseRoster, parseTeamRanks } from '../scripts/sync-players.mjs'

const table = (position, rows) => `<table class="tNData"><thead><tr><th>등번호</th><th>${position}</th><th>투타유형</th><th>생년월일</th><th>체격</th></tr></thead><tbody>${rows}</tbody></table>`
const row = (id, name) => `<tr>\n<td>54</td><td><a href="/Record/Player/PitcherDetail/Basic.aspx?playerId=${id}">${name}</a></td><td>좌투양타</td><td>1988-03-01</td><td>183cm, 91kg</td></tr>`

test('roster tables become players and unrelated or incomplete rows are skipped', () => {
  const html = table('투수', row(77637, '양현종') + '<tr><td colspan="5">없음</td></tr>') + table('말소', row(1, '제외'))
  const { birthDate, ...player } = parseRoster(html, 'KIA', 'REGULAR')[0]
  assert.equal(parseRoster(html, 'KIA', 'REGULAR').length, 1)
  assert.equal(birthDate, '1988-03-01')
  assert.deepEqual(player, { id: 77637, name: '양현종', team: 'KIA', backNo: 54, position: '투수', throwingHand: '좌', battingSide: '양', birthYear: 1988, height: 183, weight: 91, rosterLevel: 'REGULAR' })
})

test('team ranks keep the published order', () => {
  assert.deepEqual(parseTeamRanks('<table><tr><th>순위</th><th>팀명</th></tr><tr><td>1</td><td>LG</td></tr><tr><td>2</td><td>KT</td></tr></table>'), ['LG', 'KT'])
  assert.throws(() => parseTeamRanks('<table></table>'))
})

test('English names require the matching photo and birthday', () => {
  const html = '<div class="player_detail"><img src="//img/77637.jpg"><ul><li><span><b>Name</b> : YANG Hyeon Jong</span></li><li><span><b>Born</b> : 01/03/1988</span></li></ul></div>'
  assert.equal(parseEnglishName(html, { id: 77637, birthDate: '1988-03-01' }), 'YANG Hyeon Jong')
  assert.equal(parseEnglishName(html, { id: 77638, birthDate: '1988-03-01' }), null)
  assert.equal(parseEnglishName(html, { id: 77637, birthDate: '1988-03-02' }), null)
  assert.throws(() => parseEnglishName('', { id: 1, birthDate: '1988-03-01' }))
})

test('merging updates details, adds newcomers and keeps absent players and English names', () => {
  const [source] = parseRoster(table('투수', row(77637, '양현종')), 'KIA', 'REGULAR')
  const { birthDate: _, ...base } = source
  const stored = [{ ...base, backNo: 1, nameEn: 'YANG Hyeon Jong', nameEnSource: 'KBO_OFFICIAL' }, { ...base, id: 2, name: '김하나', nameEn: 'Kim Ha Na', nameEnSource: 'ROMANIZED' }]
  const merged = mergePlayers(stored, [source, { ...source, id: 3, name: '이두리' }])
  assert.deepEqual(merged.map(({ id, backNo, nameEn }) => [id, backNo, nameEn]), [[2, 54, 'Kim Ha Na'], [3, 54, 'Lee Du Ri'], [77637, 54, 'YANG Hyeon Jong']])
  assert.ok(merged.every(player => !('birthDate' in player)))
  assert.deepEqual(mergePlayers(stored, [{ ...source, id: 9 }]).map(({ id, nameEn }) => [id, nameEn]), [[2, 'Kim Ha Na'], [9, 'YANG Hyeon Jong']])
})
