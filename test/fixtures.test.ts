import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Fixtures, parseFixture, raceName } from '../src/main/fixtures.ts';

const SERIE_A = { id: '4332', kind: 'squadre' as const, next: true };
const NOW = Date.parse('2027-01-02T10:00:00Z');
const event = (id: string, time: string, extra: object = {}) => ({
  idEvent: id, strEvent: 'x', dateEvent: time.slice(0, 10), strTime: `${time.slice(11)}:00`, intRound: '17', strSeason: '2026-2027', strStatus: 'NS', strPostponed: 'no',
  strHomeTeam: 'Inter Milan', idHomeTeam: '1', strHomeTeamBadge: 'https://x/a.png', strAwayTeam: 'Lecce', idAwayTeam: `t${id}`, strAwayTeamBadge: 'javascript:1', strVenue: 'San Siro', ...extra,
});

test('partita: nomi italiani, orario universale, stemmi solo da indirizzi web, orario mancante e rinvii', () => {
  const f = parseFixture(event('9', '2027-01-02T19:45'), SERIE_A)!;
  assert.deepEqual([f.name, f.stage, f.timed, new Date(f.start).toISOString()], ['Inter - Lecce', 'giornata 17', true, '2027-01-02T19:45:00.000Z']);
  assert.deepEqual(f.teams.map((t) => t.badge), ['https://x/a.png', null]);
  assert.equal(parseFixture(event('9', '2027-01-02T00:00'), SERIE_A)!.timed, false);
  assert.equal(parseFixture(event('9', '2027-01-02T19:45', { strPostponed: 'yes' }), SERIE_A)!.postponed, true);
  assert.equal(parseFixture(event('9', '2027-01-12T20:00', { intRound: '16' }), { id: '4506', kind: 'squadre', next: false })!.stage, 'ottavi di finale');
  for (const bad of [null, {}, event('', '2027-01-02T19:45'), event('9', 'domani'), event('9', '2027-01-02T19:45', { strHomeTeam: null })]) assert.equal(parseFixture(bad, SERIE_A), null);
});

test('NHL: mezzanotte è un orario vero e il numero del turno non dice niente; nomi italiani anche negli altri sport', () => {
  const nhl = parseFixture(event('9', '2027-01-02T00:00', { intRound: '16' }), { id: '4380', kind: 'squadre', next: false, american: true })!;
  assert.deepEqual([nhl.timed, nhl.stage, new Date(nhl.start).toISOString()], [true, '', '2027-01-02T00:00:00.000Z']);
  assert.equal(parseFixture(event('9', '2027-02-06T14:10', { strHomeTeam: 'Scotland Rugby', strAwayTeam: 'Italy Rugby' }), SERIE_A)!.name, 'Scozia - Italia');
  assert.equal(parseFixture(event('9', '2027-01-05T18:00', { strHomeTeam: 'Savino Del Bene Scandicci Women' }), SERIE_A)!.name, 'Savino Del Bene Scandicci - Lecce');
});

test('motori: gara, sprint e qualifiche; le prove no', () => {
  assert.deepEqual(['Canadian Grand Prix', 'Canadian Grand Prix Sprint', 'Bahrain Grand Prix Qualifying', 'Thailand Sprint Race', 'France GP', 'France Qualifying 2'].map(raceName),
    ['GP Canada', 'GP Canada, sprint', 'GP Bahrain, qualifiche', 'GP Thailandia, sprint', 'GP Francia', 'GP Francia, qualifiche']);
  for (const e of ['Bahrain Grand Prix Practice 1', 'France Practice', 'France Free Practice 2', 'Canadian Grand Prix Sprint Qualifying', 'France Qualifying 1']) assert.equal(raceName(e), null);
});

let web: Server;
let at = '';
let works = true;
const asked: string[] = [];
before(async () => {
  web = createServer((req, res) => {
    asked.push(req.url!);
    if (!works) { res.writeHead(500).end(); return; }
    const url = new URL(req.url!, 'http://x');
    const round = url.searchParams.get('r');
    let events: unknown = null;
    if (url.searchParams.get('id') === '4332') {
      events = round === null ? [event('1', '2027-01-02T11:30')]
        : round === '17' ? [event('1', '2027-01-02T11:30'), event('0', '2027-01-01T11:30'), event('2', '2027-01-03T19:45')] : [event('3', '2027-01-09T14:00'), event('4', '2027-02-09T14:00')];
    }
    res.end(JSON.stringify({ events }));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => web.once('listening', r));
  at = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
});
after(() => { web.close(); });

test('calendario: due giornate, finite e lontane escluse, squadre seguite; resta su disco e non si riscarica di continuo', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sb-')), 'partite.json');
  let changes = 0;
  const cal = new Fixtures(file, () => ['t2'], () => { changes++; }, at, 1);
  assert.deepEqual([cal.info(NOW).known, cal.info(NOW).fixtures], [false, []]);
  assert.deepEqual([...new Set(cal.info(NOW).leagues.map((l) => l.sport))], ['Calcio', 'Basket', 'Hockey', 'Pallavolo', 'Rugby', 'Motori']);
  works = false;
  await cal.refresh(NOW);
  assert.equal(cal.info(NOW).known, false);
  const failed = asked.length;
  await cal.refresh(NOW + 60_000);
  assert.equal(asked.length, failed, 'dopo un errore si aspetta');
  works = true;
  await cal.refresh(NOW + 40 * 60_000);
  assert.deepEqual(cal.info(NOW).fixtures.map((f) => [f.id, f.followed]), [['1', false], ['2', true], ['3', false]]);
  assert.ok(asked.includes('/eventsround.php?id=4332&r=18&s=2026-2027'));
  const count = asked.length;
  await cal.refresh(NOW + 2 * 3_600_000);
  assert.equal(asked.length, count, 'fresco: non si chiede di nuovo');
  assert.ok(changes > 0);
  const again = new Fixtures(file, () => [], () => {}, at, 1);
  assert.deepEqual([again.info(NOW).known, again.info(NOW).fixtures.length], [true, 3]);
  // Iniziata da due ore e più: è finita.
  assert.deepEqual(again.info(Date.parse('2027-01-02T13:31:00Z')).fixtures.map((f) => f.id), ['2', '3']);
});
