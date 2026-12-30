// Prepara la lista delle radio: le più ascoltate secondo il catalogo pubblico radio-browser.info,
// provate una per una da questo PC. Scrive canali/Radio.m3u con quelle che si sentono davvero.
// Uso: node strumenti/radio.mjs [quante italiane] [quante dal mondo]
import { findMpv } from '../src/main/mpv.ts';
import { gentle, save, succeeds, words } from './comune.mjs';

const API = 'https://de1.api.radio-browser.info/json/stations';
const [italian = 400, foreign = 80] = words.map(Number);
const TOP = 40;
const PARALLEL = gentle ? 3 : 24;

const GROUPS = [
  ['Rai', /^rai\b/i, 'name'],
  ['Notizie e parlato', /\b(news|talk|information|informazione|notizie|sport|politic)/i],
  ['Religiose', /\b(relig|catholic|cattolic|christian|cristian|gospel|preghiera)/i],
  ['Classica e jazz', /\b(classical|classica|opera|jazz|blues|swing|lounge|chill)/i],
  ['Rock', /\b(rock|metal|punk|grunge|indie|alternative)/i],
  ['Dance', /\b(dance|house|techno|electro|edm|trance|disco|club)/i],
  ['Successi di ieri', /\b([5-9]0'?s|19[5-9]0s|oldies|anni|vintage|retro|classic hits)/i],
  ['Italiana e folk', /\b(italian|italiana|folk|liscio|napoli|napoletan|neapolitan|sarda|tradizion)/i],
];

const get = async (query) => {
  const r = await fetch(`${API}/${query}`, { headers: { 'User-Agent': 'radio-list/1.0' }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Il catalogo delle radio ha risposto ${r.status}`);
  return r.json();
};
const tidy = (name) => name.replace(/[\r\n",]/g, ' ').replace(/\s*[([](?:[^)\]]*(?:kbps|mp3|aac|hls)[^)\]]*)[)\]]/gi, '').replace(/^[\s\-_.*|]+|[\s\-_|]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
const same = (name) => name.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');

/** Stessa radio registrata più volte: si tengono gli indirizzi in ordine di ascolto. */
function merge(stations, limit) {
  const byName = new Map();
  for (const s of stations) {
    const name = tidy(s.name);
    const url = s.url_resolved || s.url;
    if (!name || !/^https?:/i.test(url)) continue;
    const known = byName.get(same(name));
    if (known) known.urls.push(url);
    else byName.set(same(name), { name, urls: [url], logo: /^https?:/i.test(s.favicon) ? s.favicon.replace(/["\s]/g, '') : '', tags: s.tags ?? '' });
  }
  return [...byName.values()].slice(0, limit);
}

const mpv = findMpv();
/** Vera solo se mpv riproduce due secondi di audio. */
const plays = (url) => succeeds(mpv, ['--no-config', '--ytdl=no', '--no-terminal', '--no-video', '--ao=null', '--length=2', '--network-timeout=8', '--', url], 15_000);

const [it, world] = await Promise.all([
  get(`bycountrycodeexact/IT?order=clickcount&reverse=true&hidebroken=true&limit=${italian * 2}`),
  foreign ? get(`topclick/${foreign * 3}?hidebroken=true`) : [],
]);
const stations = [
  ...merge(it, italian).map((s, i) => ({
    ...s,
    group: GROUPS.find(([, test, field]) => field && test.test(s.name))?.[0] ?? (i < TOP ? 'Più ascoltate' : GROUPS.find(([, test, field]) => !field && test.test(s.tags))?.[0] ?? 'Varie'),
  })),
  // Emittenti vietate nell'Unione europea: come per i canali TV restano fuori.
  ...merge(world.filter((s) => s.countrycode !== 'IT' && !/\b(rt|russia today|sputnik)\b/i.test(s.name)), foreign).map((s) => ({ ...s, group: 'Dal mondo' })),
];

const started = Date.now();
const queue = [...stations];
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  for (let s = queue.shift(); s; s = queue.shift()) {
    for (const url of s.urls.slice(0, 2)) if (await plays(url)) { s.url = url; break; }
  }
}));

const order = ['Più ascoltate', ...GROUPS.map(([g]) => g), 'Varie', 'Dal mondo'];
const good = order.flatMap((g) => stations.filter((s) => s.url && s.group === g));
save('Radio', `#EXTM3U\n${good.map((s) => `#EXTINF:-1 tvg-logo="${s.logo}" group-title="${s.group}",${s.name}\n${s.url}\n`).join('')}`);
console.log(`${good.length} radio si sentono su ${stations.length} (${Math.round((Date.now() - started) / 1000)} s)`);
for (const g of order) console.log(`  ${g} ${good.filter((s) => s.group === g).length}: ${good.filter((s) => s.group === g).slice(0, 8).map((s) => s.name).join(' | ')}`);
