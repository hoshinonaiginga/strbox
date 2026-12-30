import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Addons, parseDetail, parseManifest, parseStreams } from '../src/main/addons.ts';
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
  const behind = (background: unknown) => parseDetail({ meta: { id: 'f', name: 'F', background } }, 'movie')!.background;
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

  for (const s of addons.info()) addons.remove(s.id);
  assert.deepEqual(addons.info().map((s) => s.name), ['Cine']);
  assert.equal(JSON.parse(readFileSync(saved, 'utf8')).length, 1);
});

test('ripresa: né i primi istanti né i titoli di coda; di una serie vale l\'ultimo episodio', () => {
  const saved = file('film.json');
  const p = new Progress(saved);
  const title = (id: string) => ({ type: 'series', id, name: id, image: null, note: '' });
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
