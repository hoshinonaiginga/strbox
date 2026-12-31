import assert from 'node:assert/strict';
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Connection } from '../src/main/connection.ts';
import { Settings } from '../src/main/settings.ts';
import { Upkeep } from '../src/main/upkeep.ts';
import { STYLES, type NetworkState } from '../src/shared/protocol.ts';

const DAY = 86_400_000;
const MINUTE = 60_000;
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(ages: Record<string, number>) {
  const dir = mkdtempSync(join(tmpdir(), 'streambox-'));
  const now = Date.now();
  const lists = Object.entries(ages).map(([name, days]) => {
    const source = join(dir, name);
    writeFileSync(source, '#EXTM3U');
    utimesSync(source, new Date(now - days * DAY), new Date(now - days * DAY));
    return { id: name, source };
  });
  const s = { now, dir, busy: false, runs: [] as string[], refreshed: [] as string[], stopped: 0, finish: (_ok: boolean) => {} };
  const upkeep = new Upkeep({
    lists: () => [...lists, { id: 'web', source: 'https://x/Italia.m3u' }],
    busy: () => s.busy,
    refresh: async (id) => { s.refreshed.push(id); },
    start: (tool, args) => {
      s.runs.push([tool, ...args].join(' ').replace(dir, 'QUI'));
      return { done: new Promise((r) => { s.finish = r; }), stop: () => { s.stopped++; s.finish(false); } };
    },
  });
  return { s, upkeep };
}

test('liste: a TV ferma si rifà la più vecchia, poi le altre; quelle fresche e quelle di altri restano', async () => {
  const { s, upkeep } = setup({ 'Italia.m3u': 4, 'Mondo.m3u': 6, 'Radio.m3u': 1, 'mia.m3u': 90 });
  upkeep.tick(s.now);
  assert.deepEqual(s.runs, [], 'appena accesa si aspetta: di solito si sta per scegliere un canale');
  upkeep.tick(s.now + 3 * MINUTE);
  upkeep.tick(s.now + 4 * MINUTE);
  assert.deepEqual(s.runs, ['canali mondo --cartella=QUI'], 'una alla volta');
  s.finish(true);
  await tick();
  assert.deepEqual(s.refreshed, ['Mondo.m3u']);
  upkeep.tick(s.now + 5 * MINUTE);
  assert.equal(s.runs[1], 'canali italia --cartella=QUI');
  s.finish(false);
  await tick();
  upkeep.tick(s.now + 6 * MINUTE);
  assert.equal(s.runs.length, 2, 'dopo un tentativo andato male si aspetta');
  upkeep.tick(s.now + 7 * 60 * MINUTE);
  assert.equal(s.runs.length, 3);
});

test('liste: se si comincia a guardare si smette; molto vecchie si rifanno piano anche guardando', async () => {
  const { s, upkeep } = setup({ 'Radio.m3u': 5 });
  upkeep.tick(s.now);
  upkeep.tick(s.now + 3 * MINUTE);
  s.busy = true;
  upkeep.tick(s.now + 4 * MINUTE);
  await tick();
  assert.deepEqual([s.stopped, s.refreshed.length], [1, 0]);
  upkeep.tick(s.now + 5 * MINUTE);
  assert.equal(s.runs.length, 1);
  upkeep.tick(s.now + 6 * DAY);
  assert.equal(s.runs[1], 'radio --cartella=QUI --piano');
  upkeep.tick(s.now + 6 * DAY + MINUTE);
  assert.equal(s.stopped, 1, 'quella lenta va avanti');
});

test('Firefox si controlla solo a TV ferma', async () => {
  const { s, upkeep } = setup({ 'application.ini': 30, 'Radio.m3u': 12 });
  s.busy = true;
  upkeep.tick(s.now);
  assert.deepEqual(s.runs, ['radio --cartella=QUI --piano'], 'guardando, le liste vecchissime sì e Firefox no');
  s.finish(true);
  await tick();
  s.busy = false;
  upkeep.tick(s.now + MINUTE);
  upkeep.tick(s.now + 4 * MINUTE);
  assert.equal(s.runs[1], 'firefox --cartella=QUI');
});

test('rete: l\'avviso esce al secondo tentativo a vuoto, distingue rete e internet, e sparisce da solo', async () => {
  const seen: NetworkState[] = [];
  let works = true;
  let network = true;
  const c = new Connection((s) => seen.push(s), async () => works, () => network, 5);
  await c.check();
  assert.deepEqual(seen, []);
  works = false;
  await c.check();
  assert.deepEqual(seen, [], 'un solo tentativo non basta');
  const until = async (state: NetworkState) => { for (let i = 0; i < 100 && seen.at(-1) !== state; i++) await new Promise((r) => setTimeout(r, 5)); };
  await until('niente-internet');
  network = false;
  await until('niente-rete');
  works = network = true;
  await until('ok');
  assert.deepEqual(seen, ['niente-internet', 'niente-rete', 'ok']);
  c.close();
});

test('rete: se all\'avvio il Wi-Fi arriva dopo, si recupera anche senza che l\'avviso sia uscito', async () => {
  const seen: NetworkState[] = [];
  let works = false;
  const c = new Connection((s) => seen.push(s), async () => works, () => false, 5);
  await c.check();
  works = true;
  for (let i = 0; i < 100 && seen.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(seen, ['ok']);
  await c.check();
  assert.deepEqual(seen, ['ok'], 'una volta sola');
  c.close();
});

test('impostazioni: sezioni nascoste salvate, voci sconosciute ignorate', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'streambox-')), 'impostazioni.json');
  writeFileSync(file, JSON.stringify({ style: 'televideo', hidden: ['sport', 'inventata', 3] }));
  const s = new Settings(file);
  assert.deepEqual(s.hidden, ['sport']);
  s.hidden = ['film', 'browser'];
  const again = new Settings(file);
  assert.deepEqual([again.hidden, again.style], [['film', 'browser'], 'televideo']);
  // Lo stile di prima si chiamava così: al suo posto c'è il Carosello.
  writeFileSync(file, JSON.stringify({ style: 'primo-piano' }));
  assert.equal(new Settings(file).style, 'carosello');
  for (const style of STYLES) {
    new Settings(file).style = style;
    assert.equal(new Settings(file).style, style);
  }
});

test('rifai le liste: subito, una alla volta, anche fresche e mentre si guarda; quelle di altri e Firefox no', async () => {
  const { s, upkeep } = setup({ 'Italia.m3u': 0, 'Radio.m3u': 0, 'mia.m3u': 90 });
  s.busy = true;
  upkeep.redo();
  assert.deepEqual(s.runs, ['canali italia --cartella=QUI --piano']);
  s.finish(true);
  await tick();
  upkeep.tick(s.now + MINUTE);
  assert.equal(s.runs[1], 'radio --cartella=QUI --piano');
  s.finish(true);
  await tick();
  upkeep.tick(s.now + 2 * MINUTE);
  assert.equal(s.runs.length, 2, 'una volta sola');
  assert.deepEqual(s.refreshed, ['Italia.m3u', 'Radio.m3u']);
});
