// Prova completa di impostazioni, radio, film, sport e YouTube, con add-on e siti finti.
// Uso: npm run build && node test/e2e-sezioni.mjs [cartella schermate]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { bench } from './banco.mjs';

const json = (res, data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); return true; };
/** I siti si aprono in Firefox, che da qui non si vede: ogni pagina finta racconta dove sta la cornice e cosa fa il video. */
const TELL = `<script>window.keys = []; addEventListener('keydown', (e) => keys.push(e.code)); let told; addEventListener('pageshow', () => { told = null; }); setInterval(() => {
  const r = [...document.body.children, ...(document.fullscreenElement?.children ?? [])].find((e) => e.style.zIndex === '2147483647');
  const b = r && r.style.display !== 'none' && r.getBoundingClientRect(); const v = document.querySelector('video');
  const now = JSON.stringify({ path: location.pathname + location.search, title: document.title, full: document.fullscreenElement !== null && (document.querySelector('.html5-video-player') ?? document.fullscreenElement).getBoundingClientRect().width === innerWidth, keys, wide: innerWidth > screen.width * 0.95, bare: innerHeight === screen.height, at: v && Math.round(v.currentTime), paused: v?.paused,
    ring: b ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.textContent : null, pointer: getComputedStyle(document.body).cursor });
  if (now !== told) { told = now; fetch('/racconta?' + encodeURIComponent(now)); } }, 100)</script>`;
let seen = {};
const html = (res, body) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><title>Prova</title><body>${body}${TELL}`); return true; };
const requests = [];
let internet = true;

/** TMDB finto, con la forma delle risposte vere. */
const KEY = '0123456789abcdef0123456789abcdef';
function italian(path, query, res) {
  if (query.get('api_key') !== KEY) return res.writeHead(401).end('{}');
  const film = (id, title) => ({ id, title, name: title, release_date: '1999-03-31', first_air_date: '1999-03-31', vote_average: 8.234, vote_count: 9000, poster_path: null });
  const provider = (...names) => names.map((provider_name, i) => ({ provider_name, provider_id: i + 1 }));
  if (path === 'configuration') return json(res, {});
  if (path === 'movie/11') return json(res, { ...film(11, 'Il film italiano'), overview: 'Una trama in italiano.', runtime: 112, genres: [{ name: 'Commedia' }], external_ids: { imdb_id: 'tt9000001' },
    'watch/providers': { results: { IT: { flatrate: provider('Netflix', 'Netflix Standard with Ads', 'Disney Plus', 'Paramount Plus Apple TV Channel'), rent: provider('Apple TV') } } } });
  if (path === 'tv/21') {
    if (query.get('append_to_response')?.startsWith('season')) return json(res, { ...film(21), 'season/1': { episodes: [{ episode_number: 1, name: 'Pilota', air_date: '2001-01-01' }, { episode_number: 2, name: 'Futuro', air_date: '2999-01-01' }] } });
    return json(res, { ...film(21, 'La serie italiana'), overview: 'Trama.', seasons: [{ season_number: 0 }, { season_number: 1 }], external_ids: { imdb_id: 'tt9000002' } });
  }
  if (path.startsWith('watch/providers/')) return json(res, { results: provider('Netflix', 'Disney Plus') });
  const kind = /tv/.test(path) ? 'La serie italiana' : 'Il film italiano';
  return json(res, { results: query.get('page') === '1' ? [film(/tv/.test(path) ? 21 : 11, kind), film(12, `Altro ${path.split('/')[0]}`)] : [] });
}

/** Calendario finto: una partita stasera (o in corso), una domani, una coppa fra tre giorni. */
function calendar(name, res) {
  const event = (id, days, home, away, more = {}) => {
    const t = new Date(Date.now() + days * 86_400_000 + (days === 0 ? 60_000 : 0)).toISOString();
    return { idEvent: id, dateEvent: t.slice(0, 10), strTime: `${t.slice(11, 16)}:00`, intRound: '17', strSeason: '2026-2027', strVenue: 'Stadio di prova',
      strHomeTeam: home, idHomeTeam: home, strAwayTeam: away, idAwayTeam: away, ...more };
  };
  const today = event('1', 0, 'Inter Milan', 'Lecce');
  const cup = event('3', 3, 'Napoli', 'Hellas Verona', { intRound: '16' });
  const nhl = event('4', 2, 'New York Rangers', 'Boston Bruins');
  const answers = {
    'eventsnextleague.php?id=4380': [nhl], 'eventsround.php?id=4380&r=17&s=2026-2027': [nhl],
    'eventsnextleague.php?id=4332': [today], 'eventsround.php?id=4332&r=17&s=2026-2027': [today, event('2', 1, 'Genoa', 'Como')], 'eventsnextleague.php?id=4506': [cup], 'eventsround.php?id=4506&r=16&s=2026-2027': [cup],
  };
  return json(res, { events: answers[name.slice(11)] ?? null });
}

function pages(name, res, at) {
  if (name.startsWith('racconta?')) { seen = JSON.parse(decodeURIComponent(name.slice(9))); return res.writeHead(204).end(); }
  requests.push(name);
  // I canali della prova e il controllo di internet smettono insieme.
  if (!internet && name.endsWith('uno.m3u8')) return res.writeHead(503).end();
  const metas = (kind, n) => Array.from({ length: n }, (_, i) => ({ id: `tt${kind}${i + 1}`, type: kind, name: `${kind === 'movie' ? 'Film' : 'Serie'} ${i + 1}`, releaseInfo: '2001–', imdbRating: '7.5' }));
  switch (name) {
    case 'radio.m3u': return res.end(`#EXTM3U\n#EXTINF:-1 group-title="Italia",Radio Uno\n${at}/uno.m3u8\n#EXTINF:-1 group-title="Italia",Radio Due\n${at}/due.m3u8`);
    case 'sport.m3u': return res.end(`#EXTM3U\n#EXTINF:-1 group-title="Sport",Sport Uno\n${at}/uno.m3u8`);
    // Il catalogo: schede senza link, come Cinemeta.
    case 'manifest.json': return json(res, {
      id: 'c', name: 'Catalogo', types: ['movie', 'series'], idPrefixes: ['tt'], resources: ['catalog', 'meta'],
      catalogs: [
        { type: 'movie', id: 'top', name: 'Top', extra: [{ name: 'search' }, { name: 'genre', options: ['Comedy', 'Action'] }] },
        { type: 'movie', id: 'vuoto', name: 'Vuoto' },
        { type: 'movie', id: 'anno', name: 'Anno', extra: [{ name: 'genre', isRequired: true }] },
        { type: 'movie', id: 'altri', name: 'Altri' },
        { type: 'series', id: 'top', name: 'Top', extra: [{ name: 'search' }] },
      ],
    });
    case 'catalog/movie/top.json': return json(res, { metas: metas('movie', 60) });
    case 'catalog/movie/altri.json': return json(res, { metas: metas('movie', 3) });
    case 'catalog/movie/vuoto.json': return json(res, { metas: [] });
    case 'catalog/movie/top/search=citt%C3%A0%201.json': return json(res, { metas: [{ id: 'tt77', type: 'movie', name: 'Città 1' }] });
    case 'catalog/movie/top/genre=Comedy.json': return json(res, { metas: metas('movie', 4) });
    case 'catalog/movie/top/search=film%202.json': return json(res, { metas: [{ id: 'tt88', type: 'movie', name: 'Film 2 d\'azione', genres: ['Action'] }] });
    case 'catalog/series/top.json': return json(res, { metas: metas('series', 2) });
    case 'meta/movie/ttmovie1.json': return json(res, { meta: { ...metas('movie', 1)[0], description: 'La trama.', runtime: '90 min', genres: ['Commedia'], background: `${at}/sfondo.svg` } });
    case 'sfondo.svg': res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9" width="1280" height="720"><rect width="16" height="9" fill="#357"/><circle cx="11" cy="4" r="3" fill="#fc8"/></svg>');
    case 'meta/series/ttseries1.json': return json(res, { meta: { ...metas('series', 1)[0], videos: [
      { id: 'ttseries1:0:1', season: 0, episode: 1, name: 'Speciale' },
      ...[1, 2].flatMap((s) => [1, 2, 3].map((e) => ({ id: `ttseries1:${s}:${e}`, season: s, episode: e, name: `Titolo ${s}.${e}` }))),
    ] } });
    // Un add-on che dà i link: diretti, torrent, YouTube.
    case 'chiave-segreta/link/manifest.json': return json(res, { id: 'l', name: 'Link di prova', types: ['movie', 'series'], idPrefixes: ['tt'], resources: ['stream'], catalogs: [] });
    case 'chiave-segreta/link/stream/movie/ttmovie1.json': return json(res, { streams: [
      { infoHash: 'a'.repeat(40), title: 'Torrent' }, { url: `magnet:?xt=urn:btih:${'b'.repeat(40)}` },
      { name: 'Diretto', title: '720p\nItaliano', url: `${at}/uno.m3u8`, behaviorHints: { proxyHeaders: { request: { 'X-Prova': 'si' } } } },
      { name: 'Trailer', ytId: 'abcdefghijk' },
    ] });
    case 'chiave-segreta/link/stream/series/ttseries1%3A1%3A2.json': case 'chiave-segreta/link/stream/series/ttseries1%3A1%3A3.json': return json(res, { streams: [
      { name: 'Altro', url: `${at}/due.m3u8`, behaviorHints: { bingeGroup: 'altro' } }, { name: `Buono ${name.at(-6)}`, url: `${at}/uno.m3u8`, behaviorHints: { bingeGroup: 'buono' } },
    ] });
    case 'chiave-segreta/link/stream/series/ttseries1%3A2%3A1.json': return json(res, { streams: [{ infoHash: 'c'.repeat(40) }] });
    // Un servizio finto: accesso con una casella, riquadri, un video che copre la pagina.
    case 'sito': case 'sito/netflix': case 'sito/dazn': case 'sito/libero': return html(res, `<h1>Un sito</h1><input id="q" style="font-size:30px"><br>
      <style>a,button{display:inline-block;width:260px;height:150px;margin:30px;background:#357;color:#fff}</style>
      ${[1, 2, 3].map((n) => `<a href="/sito/film${n}"><button>Film ${n}</button></a>`).join('')}
      <div role="dialog" style="display:none;position:fixed;inset:auto 0 0;background:#fff"><button onclick="this.parentElement.remove();sessionStorage.risposto=1">Rifiuta</button></div>
      <script>if (!sessionStorage.risposto) setTimeout(() => { const d = document.querySelector('[role=dialog]'); if (d) d.style.display = 'block'; }, 900);</script>`);
    case 'sito/film2': return html(res, `<style>body{margin:0}</style><video src="${at}/filmato.webm" style="position:fixed;inset:0;width:100vw;height:100vh"></video>
      <button style="position:fixed;right:40px;bottom:40px;width:200px;height:60px" onclick="document.title='saltata'">Salta intro</button>`);
    default:
  }
  if (name.startsWith('calendario/')) return calendar(name, res);
  const tmdb = /^3\/([^?]+)\?(.*)$/.exec(name);
  if (tmdb) return italian(tmdb[1], new URLSearchParams(tmdb[2]), res);
  if (name.startsWith('results?')) {
    return html(res, `<ytd-app></ytd-app><style>a{display:inline-block;width:300px;height:170px;margin:30px;background:#357}</style>${
      Array.from({ length: 8 }, (_, i) => `<a href="/watch?v=video${i + 1}">Video ${i + 1}</a>`).join('')}
      <div role="dialog" style="display:none;position:fixed;inset:0;background:#fff"><button>Lingua</button><p style="height:300px"></p><button>Rifiuta tutto</button><button>Accetta tutto</button></div>
      <script>const d = document.querySelector('[role=dialog]'); d.onclick = () => { d.style.display = 'none'; document.cookie = 'risposto=1'; };
      if (!document.cookie.includes('risposto')) setTimeout(() => { d.style.display = 'block'; }, 1000);</script>`);
  }
  if (name.startsWith('watch?')) {
    // Come quello vero: il pulsante risponde subito, ma la pagina ingrandisce il lettore solo quando è pronta. Con "rotto" non lo fa mai.
    // "fermo" si interrompe dopo qualche secondo, solo la prima volta; "sempre" ogni volta; "guasto" non parte proprio.
    return html(res, `<ytd-app></ytd-app><style>body{margin:0}.html5-video-player{width:800px;height:450px;background:#000}.html5-video-player.pieno{width:100vw;height:100vh}video{width:400px;height:200px}</style>
      <div id="guscio"><div class="html5-video-player"><video src="${at}/filmato.webm" autoplay></video><button class="ytp-fullscreen-button">S</button><a href="/watch?v=dopo" style="display:inline-block;width:40px;height:40px">Dopo</a></div></div>
      <script>const shell = document.getElementById('guscio'); const opened = Date.now();
      document.querySelector('button').onclick = () => shell.requestFullscreen();
      document.onfullscreenchange = () => shell.firstChild.classList.toggle('pieno', document.fullscreenElement === shell && Date.now() - opened > 1500 && !location.search.includes('rotto'));
      const v = document.querySelector('video'); const ask = new URLSearchParams(location.search); const id = ask.get('v');
      v.currentTime = parseInt(ask.get('t') ?? 0);
      const stop = () => { v.removeAttribute('src'); v.load(); v.insertAdjacentHTML('afterend', '<div class="ytp-error" style="width:400px;height:60px;color:#fff">Si è verificato un problema. Aggiorna o riprova più tardi.</div>'); };
      if (id === 'guasto') stop();
      // Come la riproduzione automatica: cambia video senza ricaricare la pagina. Il titolo conta le uscite dallo schermo intero.
      let exits = 0;
      if (id === 'seguito') { document.title = 'uscite 0'; setTimeout(() => { history.pushState({}, '', '/watch?v=seguito2'); document.addEventListener('fullscreenchange', () => { document.title = 'uscite ' + (++exits); }); }, 4000); }
      else if (id === 'sempre' || (id === 'fermo' && !sessionStorage.fermato)) setTimeout(() => { sessionStorage.fermato = 1; stop(); }, 3500);</script>`);
  }
  return false;
}

/** `film` o `altro`: due parti indipendenti, da lanciare insieme. Senza indicazioni si fanno di seguito. */
const part = process.argv[3];
await bench({ port: part === 'altro' ? 8901 : 8900, pages, env: (site) => ({ STREAMBOX_YOUTUBE: site }) }, async ({ app, tv, phone, step, wait, shot, screenshot, focused, focusIs, key, tab, pair, windowOpen, onAir, site, errors, output, spent }) => {
  const write = async (text) => { await phone.locator('#box').fill(text); await phone.locator('#box').press('Enter'); };
  const goTo = async (id) => { await key('home'); await focusOn(`#${id}`); await key('ok'); };
  const focusOn = (selector) => tv.evaluate((s) => document.querySelector(s).focus(), selector);
  const text = (selector) => tv.locator(selector).innerText();
  /** Le fonti stanno solo in Impostazioni, nella riga Fonti. */
  const openSources = async (name) => {
    await goTo('apri-impostazioni');
    await tv.evaluate((n) => [...document.querySelectorAll('#impostazioni-voci > *')].find((r) => r.textContent.startsWith('Fonti')).querySelectorAll('button')[n === 'Sport' ? 1 : 0].focus(), name);
    await focusIs(name);
    await key('ok');
    await tv.locator('#fonti').waitFor();
  };
  /** Aspetta che la pagina in Firefox racconti una certa cosa. */
  const inSite = (check, message) => wait(async () => check(seen) || seen, message);

  /** Finestra del servizio, vista dal sistema. */
  const siteWindow = () => { try { return execFileSync('xdotool', ['search', '--onlyvisible', '--class', 'firefox']).toString().trim().split('\n').at(-1); } catch { return ''; } };

  await step('abbinamento', pair);

  if (part !== 'altro') {
    await step('film: catalogo, file vuote tolte, locandine create man mano, ricerca', async () => {
      await goTo('apri-film');
      await focusIs('riquadro Film 1');
      await wait(async () => JSON.stringify(await tv.locator('#scaffali h2').allInnerTexts()) === '["Popolari","Altri"]' || await tv.locator('#scaffali h2').allInnerTexts(), 'file');
      assert.ok(await tv.locator('.locandina').count() < 20);
      assert.equal(await text('#titoli-nota'), '2001 · ★ 7,5');
      for (let i = 0; i < 12; i++) await key('right');
      await focusIs('riquadro Film 13');
      await wait(() => tv.evaluate(() => {
        const [a, f] = [document.getElementById('scaffali-anello'), document.activeElement].map((e) => e.getBoundingClientRect());
        const off = [a.left + a.width / 2 - f.left - f.width / 2, a.top + a.height / 2 - f.top - f.height / 2].map(Math.abs);
        return (Math.max(...off) < 2 && f.right <= innerWidth) || off;
      }), 'cornice sulla locandina');
      await key('down');
      await focusIs('riquadro Film 1');
      for (const k of ['up', 'up']) await key(k);
      await focusOn('#titoli-testo');
      await phone.getByText('Scrivi sulla TV: Cerca un titolo').waitFor();
      await phone.locator('#box').fill('città 1');
      await tv.locator('.locandina').getByText('Città 1').waitFor();
      assert.equal(await tv.locator('.locandina').count(), 1);
      await phone.locator('#box').press('Enter');
      await focusIs('riquadro Città 1');
    });

    await step('film: categorie con le frecce, e ricerca dentro la categoria', async () => {
      await goTo('apri-film');
      await focusIs('riquadro Film 1');
      await key('up');
      await focusIs('Tutte');
      assert.deepEqual(await tv.locator('#titoli-categorie button').allInnerTexts(), ['Tutte', 'Azione', 'Commedia']);
      for (const k of ['right', 'right']) await key(k);
      await focusIs('Commedia');
      await key('ok');
      await focusIs('riquadro Film 1');
      await wait(async () => (await tv.locator('.locandina').count()) === 4, 'solo la categoria');
      await shot(tv, 'tv-categorie');
      await key('up');
      await focusIs('Commedia');
      await key('up');
      await focusIs('Film');
      await focusOn('#titoli-testo');
      await phone.getByText('Scrivi sulla TV: Cerca un titolo').waitFor();
      await phone.locator('#box').fill('film 2');
      await wait(async () => (await tv.locator('.locandina').count()) === 1 || await tv.locator('.locandina').count(), 'il film d\'azione resta fuori');
      await phone.locator('#box').press('Enter');
      await focusIs('riquadro Film 2');
    });

    await step('senza add-on che diano i link lo si dice; aggiunto dal telefono, il suo indirizzo non arriva alla TV', async () => {
      await goTo('apri-film');
      await focusIs('riquadro Film 1');
      await key('ok');
      await focusIs('Guarda');
      await tv.getByText('La trama.').waitFor();
      // Dietro alla scheda c'è l'immagine del film; se manca, si vede la locandina.
      await tv.locator('#fondale.pronto img').waitFor();
      assert.equal(await tv.locator('#scheda-immagine').isVisible(), false);
      await shot(tv, 'tv-scheda');
      await key('ok');
      await tv.getByText('Nessun add-on dà i link').waitFor();
      await key('back');
      assert.doesNotMatch(await tv.locator('#titoli').innerText(), /Fonti/);
      await openSources('Film e serie');
      await write(`${site}/sito`);
      await tv.getByText('Qui non c\'è un add-on di Stremio').waitFor();
      await write(`${site}/chiave-segreta/link/manifest.json`);
      await tv.getByText('Fonte aggiunta.').waitFor();
      await tv.locator('#fonti-elenco').getByText('Link di prova').waitFor();
      assert.doesNotMatch(await tv.evaluate(async () => JSON.stringify([await window.streambox.getSources(), document.body.innerHTML])), /chiave-segreta/);
      await shot(tv, 'tv-fonti');
      await key('back');
    });

    await step('la stessa fonte anche in Sport, senza incollarla di nuovo; tolta da lì resta nei film', async () => {
      const share = (label) => tv.evaluate((l) => [...document.querySelectorAll('#fonti-elenco button')].find((b) => b.textContent === l).focus(), label);
      await openSources('Sport');
      await tv.locator('#fonti-elenco').getByText('ora solo in Film e serie').waitFor();
      await share('Usa anche qui');
      await key('ok');
      await tv.locator('#fonti-elenco').getByText('anche in Film e serie').waitFor();
      await focusIs('Rimuovi');
      await shot(tv, 'tv-fonti-sport');
      await key('ok');
      await focusIs('Sicuro? Premi ancora OK');
      await phone.waitForTimeout(450);
      await key('ok');
      await focusIs('Usa anche qui');
      await goTo('apri-film');
      await focusIs('riquadro Film 1');
    });

    await step('film: torrent esclusi e contati, si guarda, si va avanti e si riparte da lì', async () => {
      await focusOn('.locandina');
      await key('ok');
      await focusIs('Guarda');
      await key('ok');
      await wait(async () => (await tv.locator('#link-elenco button').count()) === 2, 'due link');
      await tv.getByText('2 voci sono torrent e non compaiono.').waitFor();
      await shot(tv, 'tv-link');
      await key('ok');
      await onAir('Film 1', 'In riproduzione');
      await phone.getByText('sinistra e destra spostano').waitFor();
      await wait(windowOpen, 'finestra video');
      for (let i = 0; i < 7; i++) await key('right');
      await phone.waitForTimeout(700);
      screenshot('video-film');
      await key('back');
      await tv.getByText(/Riparti da 01:\d\d/).waitFor();
      await wait(() => !windowOpen(), 'finestra video chiusa');
      for (const k of ['back', 'back']) await key(k);
      await tv.locator('#scaffali').getByText('Continua a guardare').waitFor();
      await focusOn('.locandina');
      await key('ok');
      await tv.getByText(/Riparti da 01:\d\d/).waitFor();
      await tv.locator('#link-elenco button').first().waitFor();
      await key('ok');
      await onAir('Film 1', 'In riproduzione');
      // Ripartito verso il minuto e 10, su 90 secondi: arriva in fondo da solo, e a fine film non c'è nulla da riprendere.
      for (let i = 0; i < 2; i++) await key('right');
      await wait(async () => (await tv.locator('#link').isVisible()), 'fine del film');
      assert.equal(await text('#link-messaggio'), '');
      await wait(() => tv.locator('#link-punto').isHidden(), 'nessun punto da riprendere');
    });

    await step('serie: stagioni ed episodi; solo torrent, spiegato', async () => {
      for (const k of ['back', 'back']) await key(k);
      await tv.locator('#titoli-tipi').getByText('Serie').waitFor();
      await tv.evaluate(() => [...document.querySelectorAll('#titoli-tipi button')].find((b) => b.textContent === 'Serie').focus());
      await key('ok');
      await focusIs('riquadro Serie 1');
      await key('ok');
      await focusIs('Stagione 1');
      assert.equal(await tv.locator('#fondale img').count(), 0);
      assert.equal(await tv.locator('#scheda-immagine').isVisible(), true);
      assert.deepEqual(await tv.locator('#scheda-azioni button').allInnerTexts(), ['Stagione 1', 'Stagione 2', 'Speciali']);
      for (const k of ['right', 'down']) await key(k);
      await focusIs('1  Titolo 2.1');
      await key('ok');
      assert.equal(await text('#link-nome'), 'Serie 1 2×01');
      await tv.getByText('Qui ci sono solo torrent').waitFor();
      await key('back');
      await focusIs('1  Titolo 2.1');
    });

    await step('episodio finito: parte da solo quello dopo, con lo stesso tipo di link; dalla Home si continua', async () => {
      await key('up');
      await key('left');
      await focusIs('Stagione 1');
      for (const k of ['down', 'down', 'ok']) await key(k);
      await focusIs('Altro');
      assert.equal(await text('#link-nome'), 'Serie 1 1×02');
      for (const k of ['down', 'ok']) await key(k);
      await onAir('Serie 1 1×02', 'In riproduzione');
      for (let i = 0; i < 9; i++) await key('right');
      await tv.getByText(/L'episodio parte tra \d/).waitFor();
      assert.equal(await text('#link-nome'), 'Serie 1 1×03');
      await focusIs('Buono 3');
      await shot(tv, 'tv-prossimo');
      await phone.waitForTimeout(4500);
      await onAir('Serie 1 1×03', 'In riproduzione');
      await key('home');
      await tv.locator('#home').waitFor();
      await focusOn('#fila-film .riquadro');
      await focusIs('riquadro Serie 1');
      await wait(async () => (await text('#home-stato')) === 'Premi OK per continuare' || text('#home-stato'), 'invito a continuare');
      await shot(tv, 'tv-home-film');
      await key('ok');
      await wait(async () => (await text('#link-nome')) === 'Serie 1 1×03' || text('#link-nome'), 'episodio da continuare');
      await focusIs('Buono 3');
      await key('back');
      await focusIs('Stagione 1');
      await key('back');
      await focusIs('riquadro Serie 1');
      await tv.locator('#home').waitFor();
    });


    await step('chiave TMDB dal telefono: catalogo e trame in italiano, servizi e dove si vede', async () => {
      await goTo('apri-impostazioni');
      await tv.evaluate(() => [...document.querySelectorAll('#impostazioni-voci button')].find((b) => b.textContent === 'Scegli i servizi').focus());
      await key('ok');
      await focusIs('Netflix');
      await key('ok');
      await shot(tv, 'tv-servizi');
      await goTo('apri-film');
      await focusIs('riquadro Serie 1');
      await openSources('Film e serie');
      await write(KEY.replace('0', 'f'));
      await tv.getByText('TMDB non riconosce questa chiave').waitFor();
      await write(KEY);
      await tv.getByText('Fonte aggiunta.').waitFor();
      await key('back');
      await key('back');
      await goTo('apri-film');
      // In cima resta la serie già cominciata.
      await focusIs('riquadro Serie 1');
      await tv.evaluate(() => [...document.querySelectorAll('#titoli-tipi button')].find((b) => b.textContent === 'Film').focus());
      await key('ok');
      await focusIs('riquadro Il film italiano');
      await wait(async () => (await tv.locator('#scaffali h2').allInnerTexts()).slice(0, 3).join() === 'Del momento,Su Netflix,Al cinema' || await tv.locator('#scaffali h2').allInnerTexts(), 'file in italiano');
      assert.deepEqual(await tv.locator('#titoli-tipi button').allInnerTexts(), ['Film', 'Serie', 'Netflix']);
      await shot(tv, 'tv-titoli');
      await key('ok');
      await focusIs('Guarda su Netflix');
      assert.equal(await text('#scheda-nota'), '1999 · ★ 8,2 · 1 h 52 min · Commedia');
      assert.equal(await text('#scheda-altrove'), 'Anche su Disney+. A noleggio su Apple TV.');
      await tv.getByText('Una trama in italiano.').waitFor();
      assert.deepEqual(await tv.locator('#scheda-azioni button').allInnerTexts(), ['Altri link']);
      await shot(tv, 'tv-dove');
      assert.doesNotMatch(await tv.evaluate(async () => JSON.stringify([await window.streambox.getSources(), await window.streambox.getSettings()])), new RegExp(KEY));
    });

    await step('servizio nel browser: schermo intero, frecce, video, Indietro, Home', async () => {
      await key('ok');
      await wait(() => requests.includes('sito/netflix'), 'sito del servizio aperto');
      await wait(() => siteWindow() !== '' || 'nessuna finestra', 'finestra del browser');
      await inSite((s) => s.ring === 'Rifiuta' && s.pointer === 'none', 'cornice sull\'avviso comparso dopo, puntatore nascosto');
      await key('ok');
      await inSite((s) => s.ring === '', 'chiuso l\'avviso, cornice sulla casella');
      screenshot('sito');
      await key('down');
      await inSite((s) => s.ring === 'Film 1', 'primo riquadro');
      await key('right');
      await inSite((s) => s.ring === 'Film 2', 'secondo riquadro');
      await key('ok');
      await inSite((s) => s.path === '/sito/film2' && s.ring === null, 'video aperto, senza cornice');
      for (const k of ['playPause', 'right', 'ok']) await key(k);
      await inSite((s) => s.keys.join() === 'Space,ArrowRight,Space', 'guardando, i tasti vanno al sito');
      await key('down');
      await inSite((s) => s.ring === 'Salta intro', 'i comandi del sito si raggiungono');
      await key('ok');
      await inSite((s) => s.title === 'saltata', 'pulsante premuto');
      screenshot('sito-video');
      await key('back');
      await inSite((s) => s.path === '/sito/netflix' && s.ring !== null, 'di nuovo alla pagina di prima');
      await key('back');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'dalla prima pagina Indietro chiude');
      await focusIs('Guarda su Netflix');
      requests.length = 0;
      await key('ok');
      await wait(() => requests.includes('sito/netflix'), 'riaperto');
      await key('home');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'Home chiude');
      await tv.locator('#home').waitFor();
    });

    await step('serie in italiano: solo gli episodi già usciti; tolta la chiave si torna al catalogo di prima', async () => {
      await goTo('apri-film');
      await focusIs('riquadro Il film italiano');
      await tv.evaluate(() => [...document.querySelectorAll('#titoli-tipi button')].find((b) => b.textContent === 'Serie').focus());
      await key('ok');
      await focusIs('riquadro Serie 1');
      await key('down');
      await focusIs('riquadro La serie italiana');
      await key('ok');
      await focusIs('Stagione 1');
      assert.deepEqual(await tv.locator('#scheda-episodi button').allInnerTexts(), ['1 Pilota']);
      await openSources('Film e serie');
      await tv.evaluate(() => document.querySelector('[data-source="tmdb"]').focus());
      await key('ok');
      await focusIs('Sicuro? Premi ancora OK');
      await phone.waitForTimeout(450);
      await key('ok');
      await wait(async () => !(await tv.locator('#fonti-elenco').innerText()).includes('TMDB'), 'TMDB tolto');
    });
  }

  if (part !== 'film') {
    await step('Impostazioni: lo stile Televideo si applica subito e resta', async () => {
      await focusOn('#apri-impostazioni');
      await key('ok');
      // Muovendosi tra i nomi non cambia ancora niente: lo stile si sceglie con OK.
      for (const name of ['Carosello', 'Primo piano', 'Vetrina', 'Mosaico', 'Scaffale']) { await focusIs(name); await key('right'); }
      assert.equal(await tv.evaluate(() => document.documentElement.dataset.stile), 'carosello');
      await key('ok');
      await focusIs('Televideo');
      assert.equal(await tv.evaluate(() => document.documentElement.dataset.stile), 'televideo');
      await tv.reload();
      await wait(() => tv.evaluate(() => document.documentElement.dataset.stile === 'televideo'), 'stile dopo il ricaricamento');
    });

    await step('sezioni: quelle spente spariscono dalla Home, anche dopo il ricaricamento', async () => {
      await goTo('apri-impostazioni');
      const names = () => tv.locator('#menu button:visible').allInnerTexts();
      const flip = () => tv.evaluate(() => [...document.querySelectorAll('#impostazioni-voci button')].find((b) => b.textContent === 'Browser').click());
      await flip();
      await tv.reload();
      await wait(async () => (await names()).join() === 'TV,Film e serie,Sport,YouTube,Radio,Giochi,Impostazioni,Spegni' || names(), 'menu senza Browser');
      await goTo('apri-impostazioni');
      await flip();
      await shot(tv, 'tv-impostazioni');
      await key('home');
      await wait(async () => (await names()).includes('Browser') || names(), 'Browser di nuovo');
    });

    await step('radio: lista a parte dai canali TV, ascolto, preferita sulla Home', async () => {
      await goTo('apri-radio');
      await tv.getByText('Per ascoltare la radio serve una lista').waitFor();
      await key('ok');
      await phone.getByText('Scrivi sulla TV: Indirizzo della lista').waitFor();
      await write(`${site}/radio.m3u`);
      await tv.getByText('Lista aggiunta.').waitFor();
      await key('back');
      await tv.locator('.riga').first().waitFor();
      assert.equal(await tv.locator('.riga').count(), 2);
      await focusOn('.canale');
      await key('ok');
      await onAir('Radio Uno');
      // Con la radio la finestra del video non c'è: la guida da sfogliare la disegna la nostra schermata.
      await key('down');
      await tv.locator('#video-guida').getByText('Premi OK per cambiare').waitFor();
      assert.deepEqual(await tv.locator('#video-guida li').allInnerTexts(), ['1   Radio Uno', '2   Radio Due']);
      await shot(tv, 'tv-radio-guida');
      await key('back');
      await tv.locator('#video-guida').waitFor({ state: 'hidden' });
      await onAir('Radio Uno');
      await key('back');
      for (const k of ['right', 'ok']) await key(k);
      await goTo('apri-tv');
      await tv.getByText('Per vedere i canali serve una lista').waitFor();
      await key('back');
      await tv.locator('#fila-preferiti').getByRole('button', { name: 'Radio Uno' }).waitFor();
      await focusOn('#fila-preferiti .riquadro');
      await tv.locator('#home-stato').getByText('Premi OK per ascoltare').waitFor();
      await key('down');
      await focusIs('TV');
      await key('up');
      await focusIs('riquadro Radio Uno');
      await shot(tv, 'tv-televideo');
    });

    await step('gli altri stili: la Home si gira tutta con le frecce, e il telefono ne prende i colori', async () => {
      const choose = async (name, id) => {
        await goTo('apri-impostazioni');
        await tv.evaluate((n) => [...document.querySelectorAll('#impostazioni-voci button')].find((b) => b.textContent === n).focus(), name);
        await key('ok');
        await wait(() => phone.evaluate((s) => document.documentElement.dataset.stile === s, id), 'colori del telefono');
        await key('home');
        await tv.locator('#home').waitFor();
        await focusOn('#fila-preferiti .riquadro');
        await focusIs('riquadro Radio Uno');
      };
      /** Una freccia alla volta, e dove si deve arrivare. */
      const walk = async (steps) => {
        for (const [k, to] of steps) {
          await key(k);
          await wait(async () => { const at = await tv.evaluate(() => { const f = document.activeElement; return `${f.closest('.riquadro') ? f.closest('section[id]').id.slice(5) : ''} ${f.getAttribute('aria-label') ?? f.firstChild.textContent}`.trim(); }); return at === to || at; }, `${k}: ${to}`);
        }
      };
      await choose('Primo piano', 'primopiano');
      await wait(async () => (await text('#home-nome')) === 'Radio Uno' || text('#home-nome'), 'nome in grande');
      await walk([['up', 'Impostazioni'], ['right', 'Spegni'], ['down', 'preferiti Radio Uno']]);
      await shot(tv, 'tv-primopiano');
      await choose('Vetrina', 'vetrina');
      await walk([['up', 'film Film 1'], ['right', 'film Film 2'], ['up', 'Impostazioni'], ['left', 'Browser'], ['down', 'film Film 2'], ['down', 'preferiti Radio Uno']]);
      await shot(tv, 'tv-vetrina');
      await choose('Mosaico', 'mosaico');
      await walk([['right', 'Impostazioni'], ['up', 'Browser'], ['down', 'Impostazioni'], ['down', 'Spegni'], ['left', 'preferiti Radio Uno'], ['up', 'Sport'], ['up', 'TV'], ['right', 'Film e serie']]);
      await wait(async () => (await tv.locator('#apri-film .targa').count()) === 3, 'locandine nel riquadro');
      await walk([['down', 'YouTube'], ['right', 'Radio'], ['right', 'Giochi'], ['down', 'Browser'], ['left', 'preferiti Radio Uno']]);
      await shot(tv, 'tv-mosaico');
      await choose('Scaffale', 'scaffale');
      assert.equal(await tv.locator('#apri-film .targa').count(), 0, 'i riquadri tornano voci semplici');
      await walk([['down', 'film Film 1'], ['right', 'film Film 2'], ['up', 'preferiti Radio Uno'], ['up', 'Impostazioni']]);
      await shot(tv, 'tv-scaffale');
      await choose('Televideo', 'televideo');
    });

    await step('partite: per giorno, dove si vedono, servizio aperto, squadre seguite in cima', async () => {
      const list = () => tv.locator('#partite-elenco').innerText();
      await goTo('apri-sport');
      // Il calendario arriva un campionato alla volta, per non superare le richieste concesse.
      await tv.locator('#partite-elenco').getByText('Napoli - Verona').waitFor({ timeout: 15_000 });
      await wait(async () => /^Oggi, .*Inter - Lecce.*Serie A.*Domani, .*Genoa - Como.*Napoli - Verona.*Coppa Italia$/s.test(await list()) || list(), 'partite per giorno');
      assert.deepEqual(await tv.locator('#partite-gruppi button').allInnerTexts(), ['Calcio', 'Basket', 'Hockey', 'Pallavolo', 'Rugby', 'Motori', 'Tutte']);
      await wait(async () => /^(In corso|\d\d:\d\d)Inter - Lecce/.test(await focused()) || focused(), 'prima partita scelta');
      await shot(tv, 'tv-partite');
      await key('left');
      await focusIs('Calcio');
      for (const k of ['down', 'down']) await key(k);
      await focusIs('Hockey');
      await wait(async () => /Rangers.*NHL/s.test(await list()) || list(), 'solo hockey');
      assert.doesNotMatch(await list(), /Inter/);
      await key('up');
      await focusIs('Basket');
      await tv.locator('#partite-elenco').getByText('Niente in programma').waitFor({ timeout: 15_000 });
      await key('right');
      await focusIs('Basket');
      for (const k of ['up', 'right', 'ok']) await key(k);
      await focusIs('Apri DAZN');
      assert.match(await text('#partita-dettagli'), /^Serie A · giornata 17 · Stadio di prova$/);
      await shot(tv, 'tv-partita');
      requests.length = 0;
      await key('ok');
      await wait(() => requests.includes('sito/dazn') || requests.slice(-3), 'servizio aperto');
      await wait(() => siteWindow() !== '' || 'nessuna finestra', 'finestra del browser');
      await phone.waitForTimeout(1200);
      assert.equal(seen.bare, true, 'il sito ha tutto lo schermo');
      await key('back');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'servizio chiuso');
      await focusIs('Apri DAZN');
      await key('down');
      await focusIs('Segui Inter');
      await key('ok');
      await focusIs('★ Inter');
      await goTo('apri-sport');
      await wait(async () => (await tv.locator('#partite-gruppi .scelta').innerText()) === 'Le tue squadre', 'gruppo delle squadre seguite');
      assert.match(await list(), /Inter - Lecce {1,2}★/);
      assert.doesNotMatch(await list(), /Genoa/);
    });

    await step('sport: la stessa casella accetta una lista e un sito', async () => {
      await goTo('apri-sport');
      await tv.locator('#partite').waitFor();
      assert.equal(await tv.locator('#partite-altro button').count(), 0, 'senza fonti resta solo il calendario');
      await openSources('Sport');
      await phone.getByText('Scrivi sulla TV: Indirizzo di una lista').waitFor();
      await write(`${site}/sport.m3u`);
      await tv.getByText('Fonte aggiunta.').waitFor();
      await focusOn('#fonte');
      await phone.getByText('Scrivi sulla TV: Indirizzo di una lista').waitFor();
      requests.length = 0;
      await write(`${site}/sito`);
      await wait(async () => (await tv.locator('#fonti-elenco li').count()) === 2, 'due fonti');
      await focusOn('#fonte');
      await phone.getByText('Scrivi sulla TV: Indirizzo di una lista').waitFor();
      await write('http://127.0.0.1:1/niente');
      await tv.getByText('Indirizzo non raggiungibile').waitFor();
      await goTo('apri-sport');
      await tv.locator('#partite').waitFor();
      assert.deepEqual(await tv.locator('#partite-altro button').allInnerTexts(), ['Canali', 'Cataloghi']);
      await tv.locator('#partite-altro button').last().focus();
      await key('ok');
      await wait(async () => (await tv.locator('#titoli-tipi button').allInnerTexts()).join() === 'Canali,127.0.0.1' || (await tv.locator('#titoli-tipi').innerHTML()), 'canali e sito');
      await tv.evaluate(() => document.querySelector('#titoli-tipi button:last-child').focus());
      await key('ok');
      await wait(() => requests.includes('sito') || requests.slice(-3), 'sito nel browser');
      await wait(() => siteWindow() !== '' || 'nessuna finestra', 'finestra del browser');
      await phone.waitForTimeout(1200);
      await key('back');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'sito chiuso');
      await focusIs('127.0.0.1');
      await key('left');
      await key('ok');
      await tv.locator('.riga').getByText('Sport Uno').waitFor();
      await key('back');
      await focusIs('Canali');
    });

    await step('YouTube: ricerca dal telefono, frecce tra i video, schermo intero, Indietro, Home', async () => {
      await goTo('apri-youtube');
      await phone.getByText('Scrivi sulla TV: Cerca un video').waitFor();
      await write('gatti è');
      await wait(() => requests.includes('results?search_query=gatti%20%C3%A8'), 'ricerca');
      await phone.getByText('Cerca su YouTube').waitFor();
      const on = (name) => inSite((x) => x.ring === name, `cornice su ${name}`);
      // La finestra dei cookie compare dopo la pagina.
      await on('Rifiuta tutto');
      await key('right');
      await on('Accetta tutto');
      await key('ok');
      await on('Video 1');
      await key('right');
      await on('Video 2');
      assert.deepEqual([seen.wide, seen.bare], [true, false], 'finestra normale, ingrandita');
      screenshot('youtube');
      await key('ok');
      await inSite((x) => x.path === '/watch?v=video2' && x.full && x.at > 0 && !x.paused && x.ring === null, 'video a schermo intero');
      screenshot('youtube-video');
      await key('right');
      await inSite((x) => x.at >= 10, 'dieci secondi avanti');
      await key('ok');
      await inSite((x) => x.paused, 'pausa');
      await key('back');
      await inSite((x) => x.path.startsWith('/results') && x.ring !== null, 'un Indietro solo: di nuovo ai risultati');
      await phone.locator('#box').fill('cani');
      await phone.getByRole('button', { name: 'Invia' }).tap();
      await wait(() => requests.includes('results?search_query=cani'), 'nuova ricerca');
      await key('home');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'pagina chiusa');
      await tv.locator('#home').waitFor();
      await phone.getByText('Seleziona un campo sulla TV').waitFor();
    });

    await step('YouTube scelto sul telefono: il video condiviso parte sulla TV, anche se ne sta andando un altro', async () => {
      assert.equal(await phone.evaluate(() => { window.streamboxOpen('https://youtu.be/abc?si=traccia&t=5'); return document.getElementById('box-message').textContent; }), 'Apro sulla TV…');
      await inSite((x) => x.path === '/watch?v=abc&t=5' && x.full, 'video condiviso a schermo intero');
      await phone.evaluate(() => window.streamboxOpen('https://www.youtube.com/shorts/def?feature=share'));
      await inSite((x) => x.path === '/watch?v=def' && x.full, 'secondo video');
      await phone.evaluate(() => window.streamboxOpen('https://youtu.be/rotto'));
      for (let i = 0; i < 2 && !(seen.path === '/watch?v=rotto' && seen.full); i++) await phone.waitForTimeout(4000);
      await inSite((x) => x.path === '/watch?v=rotto' && x.full, 'il pulsante non basta: lettore ingrandito da noi');
      screenshot('youtube-ripiego');
      const loads = (id) => requests.filter((r) => r.startsWith(`watch?v=${id}`));
      await phone.evaluate(() => window.streamboxOpen('https://youtu.be/fermo'));
      await inSite((x) => x.path === '/watch?v=fermo' && x.at > 1, 'video che si interromperà');
      await inSite((x) => /^\/watch\?v=fermo&t=[1-4]s$/.test(x.path), 'video interrotto: pagina ricaricata dallo stesso punto');
      await inSite((x) => x.full && x.at > 5 && !x.paused, 'e va avanti, a schermo intero');
      await phone.evaluate(() => window.streamboxOpen('https://youtu.be/guasto'));
      await inSite((x) => x.path === '/watch?v=guasto', 'video che non parte');
      await phone.waitForTimeout(3000);
      assert.equal(loads('guasto').length, 1, 'non si ricarica un video mai partito');
      await phone.evaluate(() => window.streamboxOpen('https://youtu.be/seguito'));
      await inSite((x) => x.path === '/watch?v=seguito' && x.full, 'primo video');
      await inSite((x) => x.path === '/watch?v=seguito2', 'parte da solo il secondo');
      await phone.waitForTimeout(2500);
      assert.deepEqual([seen.title, seen.full], ['uscite 0', true], 'resta a schermo intero');
      await phone.evaluate(() => window.streamboxOpen('https://youtu.be/sempre'));
      await wait(() => loads('sempre').length === 3 || loads('sempre'), 'primo tentativo e due ripetuti').catch(() => wait(() => loads('sempre').length === 3 || loads('sempre'), 'primo tentativo e due ripetuti'));
      await phone.waitForTimeout(5500);
      assert.equal(loads('sempre').length, 3, 'poi si lascia il messaggio');
      await key('home');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'chiuso');
      // Telefono appena risvegliato: il collegamento sembra aperto ma non passa più nulla.
      await phone.evaluate(() => { window.sockets.at(-1).frozen = true; window.streamboxOpen('https://youtu.be/svegliato'); });
      await inSite((x) => x.path === '/watch?v=svegliato', 'aperto dopo il ricollegamento').catch(() => inSite((x) => x.path === '/watch?v=svegliato', 'aperto dopo il ricollegamento'));
      await key('home');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'chiuso');
      // Senza app Android: il collegamento si incolla nella ricerca.
      await goTo('apri-youtube');
      await phone.getByText('Scrivi sulla TV: Cerca un video').waitFor();
      await write('Guarda che bello https://m.youtube.com/watch?v=ghi&pp=xyz');
      await inSite((x) => x.path === '/watch?v=ghi' && x.full, 'video incollato');
      await key('back');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'era la prima pagina: Indietro chiude');
      await tv.locator('#youtube').waitFor();
    });

    await step('finestra privata: nascosta finché non la si sblocca, poi si sceglie per ogni collegamento', async () => {
      const share = (path) => phone.evaluate((url) => window.streamboxOpen(url), `${site}/sito/${path}`);
      const title = () => execFileSync('xdotool', ['getwindowname', siteWindow()]).toString().trim();
      const taps = async () => { for (let i = 0; i < 7; i++) await phone.locator('#status').tap(); };
      await share('dazn');
      await inSite((x) => x.path === '/sito/dazn', 'senza sbloccarla si apre come sempre');
      assert.equal(await phone.locator('#link-dialog').isVisible(), false);
      assert.doesNotMatch(title(), /anonima|private/i);
      await taps();
      await phone.getByText('Finestra privata sbloccata').waitFor();
      await share('netflix');
      await phone.getByText('Dove apro 127.0.0.1?').waitFor();
      await shot(phone, 'telefono-scelta');
      await phone.getByRole('button', { name: 'Annulla' }).tap();
      await phone.waitForTimeout(500);
      assert.equal(seen.path, '/sito/dazn', 'annullato: resta quello di prima');
      await share('netflix');
      await phone.getByRole('button', { name: 'In una finestra privata' }).tap();
      await inSite((x) => x.path === '/sito/netflix', 'aperto in una finestra privata');
      await wait(() => /anonima|private/i.test(title()) || title(), 'finestra privata');
      await phone.waitForTimeout(1000);
      await phone.getByText('Scrivi nella finestra aperta sul PC').waitFor();
      screenshot('sito-privato');
      await share('libero');
      await phone.getByRole('button', { name: 'Sulla TV' }).tap();
      await inSite((x) => x.path === '/sito/libero', 'di nuovo in quella normale').catch(() => inSite((x) => x.path === '/sito/libero', 'di nuovo in quella normale'));
      assert.doesNotMatch(title(), /anonima|private/i);
      await key('home');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'chiuso');
      await taps();
      await phone.getByText('Finestra privata nascosta').waitFor();
    });

    await step('Browser: finestra libera, senza cornice; Home la chiude', async () => {
      await goTo('apri-browser');
      await inSite((x) => x.path === '/sito/libero', 'prima pagina');
      await phone.getByText('Scrivi nella finestra aperta sul PC').waitFor();
      await phone.waitForTimeout(1000);
      assert.deepEqual([seen.ring, seen.pointer, seen.wide], [null, 'auto', true]);
      screenshot('browser');
      await key('home');
      await wait(() => siteWindow() === '' || 'ancora aperta', 'chiuso');
    });

    await step('Spegni: chiede conferma, dice se non riesce, manda il comando giusto', async () => {
      await goTo('spegni');
      await tv.getByText('Vuoi spegnere?').waitFor();
      await focusIs('Spegni');
      await shot(tv, 'tv-spegni');
      await key('right');
      await focusIs('Annulla');
      await key('ok');
      await focusIs('Spegni');
      assert.equal(await tv.locator('#home').isVisible(), true);
      await key('ok');
      await key('ok');
      await tv.getByText('Non si è spento').waitFor();
      await key('ok');
      await tv.getByText('Si sta spegnendo').waitFor();
      await wait(() => spent().join() === '/s /t 1,/s /t 1' || spent(), 'comando di spegnimento');
      await key('home');
    });

    await step('senza internet la TV dice cosa fare, e l\'avviso sparisce da solo', async () => {
      internet = false;
      await goTo('apri-radio');
      await focusOn('.canale');
      await key('ok');
      await tv.getByText('Spegni il modem, aspetta un minuto').waitFor({ timeout: 12_000 });
      await key('home');
      await shot(tv, 'tv-senza-internet');
      internet = true;
      await wait(() => tv.locator('#avviso').isHidden(), 'avviso tolto');
    });
  }

  await step('nel registro nessun indirizzo né ricerca; nessun errore nelle pagine', async () => {
    assert.doesNotMatch(output(), /127\.0\.0\.1|chiave|gatti|m3u|0123456789abcdef|privata/);
    assert.deepEqual(errors.filter((e) => !/404|503/.test(e)), []);
  });
});
