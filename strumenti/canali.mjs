// Prepara le liste dei canali: scarica raccolte pubbliche, tiene solo canali gratuiti,
// prova ogni indirizzo da questo PC e scrive nella cartella "canali" quelli che si aprono davvero.
// Uso: node strumenti/canali.mjs italia|mondo
import { findMpv } from '../src/main/mpv.ts';
import { gentle, save, succeeds, words } from './comune.mjs';

const FREE_TV = 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8';
const IPTV_ORG = 'https://iptv-org.github.io/iptv/countries/it.m3u';
const which = words[0] === 'mondo' ? 'Mondo' : 'Italia';
const italy = which === 'Italia';

// --- Cosa resta fuori ---

/** Ripetitori non ufficiali, operatori a pagamento, e siti che mpv non apre da solo. */
const BAD_HOST = new RegExp([
  'd3k8wzt41aflvx', 'netplus\\.ch', 'cdn-redge\\.media', 'team-tv\\.co', 'ranapkz', 'youtube', 'youtu\\.be', 'twitch', 'dailymotion',
  'mcquack', 'mxnticek', 'tvkaista', 'antik\\.sk', 'mov3\\.co', '7m\\.pl', 'isp\\.bg', 'j00r', 'sason\\.top', 'hotiptv', 'armelin\\.one', 'botflix',
  'canlitv', 'sky4k', 'premiumfree', 'duckdns', 'dynu\\.net', 'ddns\\.net', 'tochka\\.ru', 'ucom\\.am', 'skygo\\.mn', 'hls\\.tv', 'rttv\\.com',
].join('|'), 'i');
const PAY = /\b(sky (cinema|sport|uno|atlantic|serie|crime)|eurosport|dazn|hbo|axn|disney|nickelodeon|nick jr|cartoon network|nat(ional)? geo(graphic)?|viasat|milan tv|inter tv|lazio style|comedy central|dea kids|boing plus|wowow|animax|j sports|bein|cinemax|espn)\b/i;
const IP = /^[\d.]+$/;

function allowed(c) {
  let url;
  try { url = new URL(c.url); } catch { return false; }
  if (!/^https?:$/.test(url.protocol) || BAD_HOST.test(url.hostname) || PAY.test(c.name)) return false;
  // Un indirizzo numerico non dice chi trasmette. In Italia si tengono le TV locali della raccolta più severa.
  if (IP.test(url.hostname) && (!italy || (c.source === 'org' && url.port !== '1935'))) return false;
  // Emittenti in gran parte vietate nell'Unione europea.
  return c.group !== 'Russia' && !/^(RT |Russia Today|Al Manar)/.test(c.name);
}

// --- Lettura delle raccolte ---

function read(text, source) {
  const out = [];
  let info = null;
  let opts = {};
  for (const line of text.split(/\r?\n/).map((l) => l.trim())) {
    if (line.startsWith('#EXTINF')) {
      const attrs = Object.fromEntries([...line.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
      info = { attrs, name: line.replace(/"[^"]*"/g, '""').replace(/^[^,]*,/, '') };
    } else if (line.startsWith('#EXTVLCOPT:')) {
      const [key, ...value] = line.slice(11).split('=');
      opts[key] = value.join('=');
    } else if (line && !line.startsWith('#') && info) {
      const { attrs } = info;
      out.push({
        source, name: tidy(info.name), url: line, group: attrs['group-title'] ?? '', logo: attrs['tvg-logo'] ?? '', number: Number(attrs['tvg-chno']) || null,
        ua: opts['http-user-agent'] ?? attrs['http-user-agent'], referrer: opts['http-referrer'] ?? attrs['http-referrer'],
      });
      info = null;
      opts = {};
    }
  }
  return out;
}

const NAMES = {
  '20': '20 Mediaset', Twentyseven: '27 Twentyseven', LA7d: 'La7 Cinema', BOING: 'Boing', RadioItaliaTV: 'Radio Italia TV',
  'Rai YoYo': 'Rai Yoyo', 'La 5': 'La5', 'Radio24-IlSole24OreTV': 'Radio 24 TV', 'HGTV – Home & Garden Tv': 'HGTV', Turbo: 'Discovery Turbo', 'Discovery Channel': 'Discovery',
};
function tidy(name) {
  const n = name.replace(/[ⒼⓈⓎⓉ]/g, '').replace(/\[[^\]]*\]/g, '').replace(/\((\d+p|\d+i|SD|HD|Italy|Germany|Netherlands|Poland|International)\)/gi, '')
    .replace(/ – (Pluto|Rakuten) TV$/, '').replace(/^Pluto TV /, '').replace(/[",]/g, ' ').replace(/\s+/g, ' ').trim().replace(/( (HD|SD|IT|Italy))+$/, '');
  return NAMES[n] ?? n;
}
const same = (name) => name.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}!+]/gu, '');

// --- Gruppi ---

const ITALIAN_GROUPS = [
  ['Notizie', /^(rai news 24|sky tg ?24|tgcom ?24|euronews.*|class cnbc|senato tv|camera dei deputati|adnkronos|cbs news|giornale radio tv|radio 24 tv)$/i],
  ['Bambini', /^(boing|cartoonito|super!|rai gulp|rai yoyo|bejoy|duck ?tv|supertoons|teletubbies|planeta junior|mondo tv kids|mr bean|.*\bkids\b|yu-gi|anime|yamato|avatar|inazuma|due fantagenitori|teenage mutant)/i],
  ['Sport', /(^(?!rete 8).*sport|supertennis|solocalcio|fifa|radio tv serie a|bike channel|horse tv|\bmma\b|wrestling|poker|nautical|fishing|boat show|motor1|fuel tv|monster jam|top calcio|strongman)/i],
  ['Musica e radio', /(^radio|^rtl 102|^rds|^r101|deejay|\bm2o\b|virgin radio|vevo|vh1|^trace |clubbing|deluxe lounge|k-pop|70-80|fm italia|kiss kiss|visual radio|stereo 5)/i],
];
const ITALIAN_ORDER = ['Principali', 'Notizie', 'Sport', 'Bambini', 'Film e serie', 'Musica e radio', 'Locali'];
const FREE_FILMS = /pluto\.tv|jmp2\.uk|wurl\.|amagi\.tv|rakuten|mediatailor|samsung/i;

function italianGroup(c) {
  if (/^peer tv/i.test(c.name)) return 'Locali';
  const byName = ITALIAN_GROUPS.find(([, names]) => names.test(c.name))?.[0];
  if (byName) return byName;
  // Da 10 a 19 il digitale terrestre ha le TV regionali.
  if (c.source === 'free' && c.number && c.number <= 70 && !(c.number >= 10 && c.number <= 19)) return 'Principali';
  return c.group === 'VOD Italy' || FREE_FILMS.test(c.url) ? 'Film e serie' : 'Locali';
}

const region = (locale) => new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' });
const countries = new Map();
for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
  const code = String.fromCharCode(a, b);
  const english = region('en').of(code);
  if (english && !countries.has(english)) countries.set(english, region('it').of(code));
}
const WORLD_NAMES = {
  UK: 'Regno Unito', USA: 'Stati Uniti', Korea: 'Corea del Sud', '日本 / Japan': 'Giappone', Turkey: 'Turchia', 'Czech Republic': 'Cechia', Trinidad: 'Trinidad e Tobago',
  'Bosnia and Herzegovina': 'Bosnia ed Erzegovina', 'Hong Kong': 'Hong Kong', Macau: 'Macao', News: '*Notizie (inglese)', 'News (AR)': '*Notizie (arabo)', 'News (ES)': '*Notizie (spagnolo)',
  Business: '*Economia', Weather: '*Meteo', 'VOD Movies (EN)': '*Film (inglese)', 'Documentaries (EN)': '*Documentari (inglese)', 'Documentaries (AR)': '*Documentari (arabo)', 'Music (EN)': '*Musica',
};
const worldGroup = (c) => WORLD_NAMES[c.group] ?? countries.get(c.group) ?? c.group;

// --- Prove ---

/** Esegue `run` su tutti gli elementi, al massimo `limit` alla volta. */
async function pool(items, limit, run) {
  const queue = [...items];
  await Promise.all(Array.from({ length: limit }, async () => { while (queue.length) await run(queue.shift()); }));
}

const headers = (c) => ({ 'User-Agent': c.ua ?? 'libmpv', ...(c.referrer ? { Referer: c.referrer } : {}) });

/** Controllo veloce: la playlist si apre, non è protetta e il primo pezzo di video arriva. */
async function quick(c) {
  const get = (url) => fetch(url, { headers: headers(c), signal: AbortSignal.timeout(9000) });
  try {
    let url = c.url;
    for (let depth = 0; depth < 4; depth++) {
      const r = await get(url);
      if (r.status === 429) return null; // troppe richieste insieme: decide mpv, con calma
      if (!r.ok) return `errore ${r.status}`;
      const reader = r.body.getReader();
      let text = '';
      const decoder = new TextDecoder();
      while (text.length < 2_000_000) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        if (text.length > 20 && !/^\s*\uFEFF?#EXTM3U/.test(text)) break;
      }
      reader.cancel().catch(() => {});
      if (!/^\s*\uFEFF?#EXTM3U/.test(text)) return depth === 0 && /html/i.test(r.headers.get('content-type') ?? '') ? 'pagina web' : null;
      if (/#EXT-X-(SESSION-)?KEY:.*(SAMPLE-AES|widevine|playready|streamingkeydelivery)/i.test(text)) return 'protetto';
      const links = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      if (links.length === 0) return 'vuoto';
      url = new URL(/#EXT-X-STREAM-INF/.test(text) ? links[0] : links.at(-1), r.url).href;
    }
    return null;
  } catch (error) {
    // Certificati vecchi: mpv li accetta, quindi decide lui.
    return /CERT|SELF_SIGNED|TLS|SSL|ISSUER/i.test(String(error?.cause?.code ?? '')) ? null : 'non risponde';
  }
}

const mpv = findMpv();
/**
 * Prova vera: mpv deve mostrare qualche fotogramma. Si sceglie una qualità bassa per non intasare la rete,
 * ma non la minima, che in alcuni canali è solo audio.
 */
const plays = (c) => succeeds(mpv, [
  '--no-config', '--ytdl=no', '--no-terminal', '--vo=null', '--ao=null', '--no-audio', '--frames=10', '--hls-bitrate=1500000', '--network-timeout=10',
  `--user-agent=${c.ua ?? 'libmpv'}`, `--referrer=${c.referrer ?? ''}`, '--', c.url,
], 30_000);

// --- Avvio ---

const text = async (url) => (await fetch(url, { signal: AbortSignal.timeout(30_000) })).text();
const all = read(await text(FREE_TV), 'free').filter((c) => /^(VOD )?Italy$/.test(c.group) === italy);
if (italy) all.push(...read(await text(IPTV_ORG), 'org'));
const found = all.length;
const seen = new Set();
const candidates = all.filter((c) => allowed(c) && !seen.has(c.url) && seen.add(c.url));

const started = Date.now();
const seconds = () => Math.round((Date.now() - started) / 1000);
const why = {};
await pool(candidates, gentle ? 6 : 48, async (c) => {
  c.problem = await quick(c);
  if (c.problem) why[c.problem] = (why[c.problem] ?? 0) + 1;
});
console.log(`${which}: ${found} trovati, ${candidates.length} dopo il filtro, ${candidates.filter((c) => !c.problem).length} rispondono (${seconds()} s)`, why);

// Stesso canale da più fonti: vince il primo che funziona, cominciando dalla raccolta più severa.
const channels = new Map();
for (const c of candidates) {
  const key = italy ? same(c.name) : `${c.group} ${same(c.name)}`;
  channels.set(key, [...(channels.get(key) ?? []), c]);
}
const good = [];
/** Restituisce i canali che non si aprono. */
async function tryAll(items, limit) {
  const failed = [];
  await pool(items, limit, async (options) => {
    for (const c of options.filter((o) => !o.problem)) {
      if (!(await plays(c))) continue;
      good.push({ ...c, logo: c.logo || options.find((o) => o.logo)?.logo || '', number: options[0].number, shown: italy ? italianGroup(options[0]) : worldGroup(c) });
      return;
    }
    failed.push(options);
  });
  console.log(`  ${good.length} canali si aprono (${seconds()} s)`);
  return failed;
}
const first = await tryAll(channels.values(), gentle ? 2 : 10);
// Secondo giro con calma: molti canali insieme si rubano la banda e i più lenti sembrano spenti.
const answering = (options) => options.some((o) => !o.problem);
const lost = [...first.filter((o) => !answering(o)), ...await tryAll(first.filter(answering), gentle ? 1 : 3)].map((o) => o[0]);

const compare = new Intl.Collator('it', { numeric: true }).compare;
const rank = (c) => (italy ? ITALIAN_ORDER.indexOf(c.shown) : c.shown.startsWith('*') ? 0 : 1);
good.sort((a, b) => rank(a) - rank(b) || compare(a.shown, b.shown) || (italy ? (a.number ?? 9999) - (b.number ?? 9999) : 0) || compare(a.name, b.name));

const list = ['#EXTM3U', ...good.flatMap((c) => [
  `#EXTINF:-1 tvg-logo="${c.logo}" group-title="${c.shown.replace('*', '')}",${c.name}`,
  ...(c.ua ? [`#EXTVLCOPT:http-user-agent=${c.ua}`] : []),
  ...(c.referrer ? [`#EXTVLCOPT:http-referrer=${c.referrer}`] : []),
  c.url,
])].join('\n');
save(which, `${list}\n`);

const groups = {};
for (const c of good) (groups[c.shown.replace('*', '')] ??= []).push(c.name);
console.log(`${which}: ${good.length} canali si vedono su ${channels.size} (${seconds()} s)`);
for (const [g, names] of Object.entries(groups)) console.log(`  ${g} ${names.length}: ${names.slice(0, italy ? 60 : 3).join(' | ')}`);
if (italy) console.log(`  Nazionali che non si aprono: ${lost.filter((c) => italianGroup(c) !== 'Locali' && c.number).map((c) => `${c.name} (${c.problem ?? 'mpv'})`).join(' | ')}`);
