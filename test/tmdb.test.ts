import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { SERVICES, serviceNamed, serviceUrl } from '../src/main/services.ts';
import { isTmdbKey, parseOffers, Tmdb } from '../src/main/tmdb.ts';

const names = (...n: string[]) => n.map((provider_name) => ({ provider_name }));

test('servizi: nomi di TMDB riconosciuti, pacchetti "Channel" esclusi, ricerca con titolo codificato', () => {
  const ids = (list: string[]) => list.map((n) => serviceNamed(n)?.id);
  assert.deepEqual(ids(['Netflix', 'Netflix Standard with Ads', 'Amazon Prime Video', 'Amazon Prime Video with Ads', 'Disney Plus', 'Now TV', 'Rai Play', 'Mediaset Infinity', 'Apple TV Plus', 'Paramount Plus', 'HBO Max', 'Sky Go']),
    ['netflix', 'netflix', 'prime', 'prime', 'disney', 'now', 'raiplay', 'infinity', 'apple', 'paramount', 'max', 'sky']);
  assert.deepEqual(ids(['Paramount+ Amazon Channel', 'HBO Max Amazon Channel', 'Rakuten TV', 'Nowness']), [undefined, undefined, undefined, undefined]);
  const find = (id: string) => SERVICES.find((s) => s.id === id)!;
  assert.equal(serviceUrl(find('netflix'), 'Così è & basta'), 'https://www.netflix.com/search?q=Cos%C3%AC%20%C3%A8%20%26%20basta');
  assert.equal(serviceUrl(find('dazn'), 'Partita'), find('dazn').home);
  for (const s of SERVICES) assert.ok(s.home.startsWith('https://'));
});

test('dove si vede: un\'offerta per servizio, la più conveniente; prima i propri', () => {
  const data = { results: { IT: { flatrate: names('Disney Plus', 'Netflix'), rent: names('Apple TV', 'Netflix'), ads: names('Rai Play') }, US: { flatrate: names('HBO Max') } } };
  assert.deepEqual(parseOffers(data, ['netflix']).map((o) => [o.service, o.how, o.mine]),
    [['netflix', 'incluso', true], ['disney', 'incluso', false], ['raiplay', 'gratis', false], ['apple', 'a noleggio', false]]);
  assert.deepEqual(parseOffers({ results: {} }, []), []);
  assert.deepEqual(parseOffers(null, []), []);
});

test('chiave: le due forme di TMDB, e nient\'altro', () => {
  assert.ok(isTmdbKey('0123456789abcdef0123456789ABCDEF'));
  assert.ok(isTmdbKey('eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIx.abc-_1'));
  for (const s of ['', 'https://x/manifest.json', '0123', 'eyJabc']) assert.equal(isTmdbKey(s), false);
});

let web: Server;
let at = '';
const asked: { path: string; auth: string | undefined }[] = [];
before(async () => {
  web = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    asked.push({ path: `${url.pathname}?${[...url.searchParams].map((p) => p.join('=')).join('&')}`, auth: req.headers.authorization });
    const appended = url.searchParams.get('append_to_response') ?? '';
    let answer: unknown = null;
    if (url.pathname === '/tv/5') {
      answer = appended.startsWith('season')
        ? Object.fromEntries(appended.split(',').map((k) => [k, { episodes: [{ episode_number: 1, name: '', air_date: '2001-01-01' }, { episode_number: 2, air_date: null }] }]))
        : { id: 5, name: 'Lunga', overview: url.searchParams.get('language') === 'en-US' ? 'English plot' : '', seasons: Array.from({ length: 24 }, (_, i) => ({ season_number: i })), vote_count: 3, vote_average: 9 };
    }
    if (url.pathname === '/find/tt7') answer = { movie_results: [], tv_results: [{ id: 5 }] };
    if (url.pathname === '/search/movie') answer = { results: [{ id: Number(url.searchParams.get('page')), title: 'A', genre_ids: [35] }, { id: 90, title: 'B', genre_ids: [28] }] };
    if (url.pathname === '/discover/movie') answer = { results: [{ id: 1, title: 'C' }] };
    if (url.pathname === '/configuration' && url.searchParams.get('api_key') === 'buona') answer = {};
    res.writeHead(answer ? 200 : url.pathname === '/configuration' ? 401 : 404).end(JSON.stringify(answer));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => web.once('listening', r));
  at = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
});
after(() => { web.close(); });

test('serie lunga: stagioni a gruppi di 20, episodi non usciti esclusi, trama in inglese se manca in italiano', async () => {
  const tmdb = new Tmdb(() => 'eyJa.b.c', () => [], at);
  const d = (await tmdb.detail('series', 'tt7'))!;
  assert.equal(d.id, 'tt7');
  assert.equal(d.description, 'English plot');
  assert.equal(d.note, '', 'pochi voti: niente media');
  assert.equal(d.episodes.length, 23);
  assert.deepEqual(d.episodes.at(-1), { id: 'tmdb:5:23:1', season: 23, number: 1, name: 'Episodio 1' });
  assert.equal(asked.filter((a) => a.path.includes('season/')).length, 2);
  assert.ok(asked.every((a) => a.auth === 'Bearer eyJa.b.c' && !a.path.includes('eyJ')), 'la chiave lunga non sta nell\'indirizzo');
  assert.equal(await tmdb.detail('movie', 'tt7'), null);
});

test('chiave provata prima di salvarla; il messaggio non la riporta', async () => {
  const tmdb = new Tmdb(() => null, () => [], at);
  assert.equal(await tmdb.check('buona'), null);
  assert.match((await tmdb.check('segreta'))!, /non riconosce/);
  assert.doesNotMatch((await tmdb.check('segreta'))!, /segreta/);
});

test('categorie: sfogliando le sceglie TMDB, cercando si scartano gli altri generi', async () => {
  const tmdb = new Tmdb(() => 'eyJa.b.c', () => ['netflix'], at);
  assert.ok(tmdb.categories('movie').includes('Commedia'));
  assert.deepEqual(tmdb.shelves('movie', false, 'Commedia').map((s) => s.name), ['Popolari', 'Su Netflix', 'I più votati']);
  assert.deepEqual(tmdb.shelves('movie', false, 'Calcio'), []);
  assert.deepEqual((await tmdb.titles('tmdb/movie/cerca', 'a', 'Commedia')).map((t) => t.id), ['tmdb:1', 'tmdb:2', 'tmdb:3', 'tmdb:4', 'tmdb:5']);
  asked.length = 0;
  assert.equal((await tmdb.titles('tmdb/movie/cat:popolari', undefined, 'Commedia')).length, 1);
  assert.ok(asked.every((a) => a.path.startsWith('/discover/movie') && a.path.includes('with_genres=35')));
});
