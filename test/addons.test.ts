import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Addons, parseDetail, parseManifest, parseStreams } from '../src/main/addons.ts';
import { categoryList } from '../src/main/categories.ts';
import { Progress } from '../src/main/progress.ts';

const file = (name: string) => join(mkdtempSync(join(tmpdir(), 'streambox-')), name);

test('manifesto: risorse brevi ed estese, parametri nelle due forme', () => {
  const m = parseManifest({
    name: 'Prova', types: ['movie'], idPrefixes: ['tt'],
    resources: ['catalog', { name: 'stream', types: ['series'], idPrefixes: ['kitsu:'] }, 7],
    catalogs: [{ type: 'movie', id: 'a', extra: [{ name: 'search', isRequired: true }] }, { type: 'movie', id: 'b', extraRequired: ['genre'], extraSupported: ['genre', 'search'] }, null],
  })!;
  assert.deepEqual(m.resources, [{ name: 'catalog', types: ['movie'], prefixes: ['tt'] }, { name: 'stream', types: ['series'], prefixes: ['kitsu:'] }]);
  assert.deepEqual(m.catalogs.map((c) => c.required), [['search'], ['genre']]);
  for (const bad of [null, [], {}, { name: 'x' }, 'testo']) assert.equal(parseManifest(bad), null);
});

test('link: passano solo indirizzi web, YouTube e pagine; i torrent si contano', () => {
  const { streams, torrents } = parseStreams({ streams: [
    { infoHash: 'a', url: undefined }, { url: 'magnet:?xt=x' }, { url: 'file:///C:/Windows/win.ini' }, { externalUrl: 'javascript:alert(1)' }, { url: 'https://x/a.mp4', name: ' HD\n4K ',
      behaviorHints: { proxyHeaders: { request: { Referer: 'https://x/', Cattivo: 'a\r\nHost: b', 'No spazi': 'x', Numero: 3 } } }, subtitles: [{ url: 'https://x/it.srt', lang: 'ita' }, { url: '/etc/passwd', lang: 'x' }] },
    { ytId: 'abcdefghijk' }, { ytId: '../../x' }, { externalUrl: 'https://sito.example/film' }, null,
  ] }, 'Fonte');
  assert.equal(torrents, 2);
  assert.deepEqual(streams.map((s) => s.target), [
    { kind: 'link', url: 'https://x/a.mp4', headers: { Referer: 'https://x/' }, subtitles: [{ url: 'https://x/it.srt', lang: 'ita' }] },
    { kind: 'youtube', id: 'abcdefghijk' }, { kind: 'pagina', url: 'https://sito.example/film' },
  ]);
  assert.deepEqual(streams.map((s) => s.name), ['HD 4K', 'Fonte', 'Fonte']);
  assert.deepEqual(parseStreams('niente', 'x'), { streams: [], torrents: 0 });
});

test('scheda: episodi in ordine, film con un solo video senza episodi', () => {
  const videos = [{ id: 'b', season: 2, episode: 1, title: 'Due' }, { id: 'a', season: 1, episode: 2, name: 'Uno' }, { season: 1 }];
  assert.deepEqual(parseDetail({ meta: { id: 's', name: 'S', videos } }, 'series')!.episodes.map((e) => [e.id, e.name]), [['a', 'Uno'], ['b', 'Due']]);
  assert.deepEqual(parseDetail({ meta: { id: 'f', name: 'F', videos: [{ id: 'f' }] } }, 'movie')!.episodes, []);
  assert.equal(parseDetail({ meta: null }, 'movie'), null);
  const behind = (background: unknown) => parseDetail({ meta: { id: 'f', name: 'F', background } }, 'movie')!.wide;
  assert.deepEqual(['https://x/a.jpg', 'file:///C:/a.jpg', 7].map(behind), ['https://x/a.jpg', null, null]);
});

let web: Server;
let at = '';
let answers: Record<string, unknown> = {};
before(async () => {
  web = createServer((req, res) => { const a = answers[req.url!]; if (a) res.end(JSON.stringify(a)); else res.writeHead(404).end('no'); }).listen(0, '127.0.0.1');
  await new Promise((r) => web.once('listening', r));
  at = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
});
after(() => { web.close(); });

test('aggiunta: con o senza manifest.json, doppioni, indirizzi che non sono add-on; il catalogo fisso resta', async () => {
  const manifest = { name: 'Prova', types: ['movie'], resources: ['stream'], catalogs: [] };
  answers = { '/cine/manifest.json': { ...manifest, name: 'Cine' }, '/k/manifest.json': manifest, '/pagina': { ciao: 1 }, '/k/stream/movie/tt1.json': { streams: [{ url: 'https://x/a.mp4' }] } };
  const saved = file('fonti.json');
  const addons = new Addons(saved, () => {}, `${at}/cine/manifest.json`);
  await addons.refresh();
  assert.equal(await addons.add(`${at}/k/configure`, 'film'), true);
  await assert.rejects(addons.add(`${at}/k/manifest.json`, 'film'), /c'è già/);
  assert.equal(await addons.add(`${at}/pagina`, 'film'), false);
  await assert.rejects(addons.add(`${at}/manca/manifest.json`, 'film'), /404/);
  assert.deepEqual(addons.info().map((s) => [s.name, s.fixed]), [['Cine', true], ['Prova', false]]);
  for (const s of addons.info()) assert.ok(!JSON.stringify(s).includes('/k'), 'l\'indirizzo completo non esce');

  const { streams, asked } = await addons.streams('movie', 'tt1');
  assert.equal(asked, 2);
  assert.deepEqual(addons.target(streams[0]!.key), { kind: 'link', url: 'https://x/a.mp4', headers: {}, subtitles: [] });
  assert.equal(addons.target('inventata'), null);

  for (const s of addons.info()) addons.remove(s.id, 'film');
  assert.deepEqual(addons.info().map((s) => s.name), ['Cine']);
  assert.equal(JSON.parse(readFileSync(saved, 'utf8')).length, 1);
});

test('fonte in tutte e due le sezioni: si divide per tipo, si toglie da una sola, e i file di prima restano validi', async () => {
  const manifest = { name: 'Mista', types: ['movie', 'tv'], resources: ['catalog'], catalogs: [{ type: 'movie', id: 'a' }, { type: 'tv', id: 'b' }] };
  answers = { '/cine/manifest.json': { ...manifest, name: 'Cine', catalogs: [] }, '/m/manifest.json': manifest };
  const saved = file('fonti.json');
  writeFileSync(saved, JSON.stringify([{ id: 'm', place: 'film', kind: 'add-on', url: `${at}/m/manifest.json`, name: 'Mista' }]));
  const addons = new Addons(saved, () => {}, `${at}/cine/manifest.json`);
  await addons.refresh();
  const types = (place: 'film' | 'sport') => addons.types(place).map((t) => t.type);
  assert.deepEqual([types('film'), types('sport')], [['movie'], []], 'le dirette tra i film non si vedono');
  assert.equal(await addons.add(`${at}/m/manifest.json`, 'sport'), true);
  await assert.rejects(addons.add(`${at}/m/manifest.json`, 'sport'), /c'è già/);
  assert.deepEqual([types('film'), types('sport')], [['movie'], ['tv']]);
  assert.deepEqual(new Addons(saved).info().find((s) => s.id === 'm')!.places, ['film', 'sport']);
  addons.remove('m', 'film');
  assert.deepEqual([types('film'), types('sport')], [[], ['movie', 'tv']]);
  addons.share('m', 'film');
  addons.remove('m', 'film');
  addons.remove('m', 'sport');
  assert.deepEqual(addons.info().map((s) => s.name), ['Cine']);
});

test('categorie: nomi in italiano, sfogliate e cercate; senza generi nella risposta si guarda la scheda', async () => {
  const film = (id: string, name: string, genres?: string[]) => ({ id, name, genres });
  answers = {
    '/cine/manifest.json': { name: 'Cine', types: ['movie'], resources: ['catalog', 'meta'], catalogs: [
      { type: 'movie', id: 'top', extra: [{ name: 'search' }, { name: 'genre', options: ['Comedy', 'Action'] }] },
      { type: 'movie', id: 'anno', extra: [{ name: 'genre', isRequired: true, options: ['2026', 'Comedy'] }] },
    ] },
    '/cine/catalog/movie/top/genre=Comedy.json': { metas: [film('1', 'Città che ride'), film('2', 'Altro')] },
    '/cine/catalog/movie/top/search=citta.json': { metas: [film('1', 'Città che ride'), film('3', 'Città buia', ['Action']), film('4', 'La citta'), film('5', 'Citta ignota')] },
    '/cine/catalog/movie/anno/genre=Comedy.json': { metas: [film('6', 'Una città')] },
    '/cine/meta/movie/1.json': { meta: film('1', 'x', ['Comedy']) }, '/cine/meta/movie/4.json': { meta: film('4', 'x', ['Comedy', 'Drama']) },
  };
  const addons = new Addons(file('fonti.json'), () => {}, `${at}/cine/manifest.json`);
  await addons.refresh();
  assert.deepEqual(categoryList(addons.categories('film', 'movie')), ['Azione', 'Commedia']);
  const keys = (searching: boolean, category?: string) => addons.shelves('film', 'movie', searching, true, category).map((s) => s.key);
  assert.deepEqual([keys(false), keys(true)], [['cinemeta/0'], ['cinemeta/0']]);
  assert.deepEqual([keys(false, 'Azione'), keys(true, 'Commedia')], [['cinemeta/0'], ['cinemeta/0', 'cinemeta/1']]);
  const ids = async (key: string, search?: string) => (await addons.titles(key, search, 'Commedia')).map((t) => t.id);
  assert.deepEqual(await ids('cinemeta/0'), ['1', '2']);
  assert.deepEqual(await ids('cinemeta/0', 'citta'), ['1', '4']);
  assert.deepEqual(await ids('cinemeta/1', 'citta'), ['6']);
});

test('ripresa: né i primi istanti né i titoli di coda; di una serie vale l\'ultimo episodio', () => {
  const saved = file('film.json');
  const p = new Progress(saved);
  const title = (id: string) => ({ type: 'series', id, name: id, image: null, wide: null, note: '' });
  p.mark(title('s'), 's:1', 30, 1000);
  assert.equal(p.position('s:1'), 0);
  p.mark(title('s'), 's:1', 500, 1000);
  p.mark(title('f'), 'f', 100, 0);
  p.mark(title('s'), 's:2', 200, 1000);
  const again = new Progress(saved);
  assert.deepEqual(again.list().map((e) => [e.video, e.progress]), [['s:2', 0.2], ['f', 0]]);
  assert.equal(again.position('s:2'), 195);
  again.mark(title('s'), 's:2', 1, 1);
  assert.deepEqual(again.list().map((e) => e.video), ['f']);
  // Finito un episodio tocca a quello dopo, che resta in elenco anche se lo si apre per un attimo; un film finito sparisce.
  again.mark(title('s'), 's:2', 960, 1000, 's:3');
  again.mark(title('s'), 's:3', 5, 1000, 's:4');
  again.mark(title('f'), 'f', 1, 1, null);
  assert.deepEqual(again.list().map((e) => [e.video, e.progress]), [['s:3', 0]]);
  assert.equal(again.position('s:3'), 0);
});
