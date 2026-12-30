// Il palinsesto dei canali in chiaro: si scarica da due raccolte pubbliche e si tiene solo quello dei canali delle nostre liste.
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { ChannelInfo, Guide, Programme } from '../shared/protocol.ts';
import { isObject, readJson, writeJson } from './settings.ts';
import { download, logUnexpected } from './source.ts';

/** In ordine di preferenza: la seconda riempie i canali che mancano nella prima, e la sostituisce se non risponde. */
export const GUIDES = ['https://iptv-epg.org/files/epg-it.xml.gz', 'https://epgshare01.online/epgshare01/epg_ripper_IT1.xml.gz'];
const MAX_PACKED = 20 * 1024 * 1024;
const MAX_UNPACKED = 120 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const HOUR = 3_600_000;
const FRESH = 6 * HOUR;
/** Dopo un tentativo andato male. */
const RETRY = 15 * 60_000;
/** Quanto se ne conserva, per quando internet manca, e quanto se ne dà alla TV. */
const KEPT = 72 * HOUR;
const SHOWN = 24 * HOUR;
const MAX_DESCRIPTION = 260;
/** Quanto si lavora di fila prima di lasciare il posto al resto dell'app. */
const SLICE_MS = 12;

/** Lo stesso canale chiamato in modi diversi. A sinistra il nome già ripulito. */
const ALIASES: Record<string, string> = {
  20: '20mediaset', mediaset20: '20mediaset', twentyseven: '27twentyseven', mediaset27twentyseven: '27twentyseven',
  tgcom: 'tgcom24', rainews: 'rainews24', giallotv: 'giallo', retequattro: 'rete4',
};

/** Il nome senza maiuscole, spazi e «HD»: due canali sono lo stesso solo se è uguale fino in fondo. */
export function channelKey(name: string): string {
  const key = name.replace(/^IT - /, '')
    // epgshare01 mette in coda il numero di Sky, staccato da due spazi.
    .replace(/\s{2,}\d+\s*$/, '')
    .normalize('NFD').toLowerCase().replace(/\b(full ?)?hd\b/g, '').replace(/[^a-z0-9+]/g, '');
  return ALIASES[key] ?? key;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
function decode(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? all;
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  }).replace(/\s+/g, ' ').trim();
}

/** Orari XMLTV: `20261230203000 +0100`. Senza fuso valgono come UTC. */
export function parseTime(text: string): number {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*(?:([+-])(\d\d)(\d\d))?/.exec(text);
  if (!m) return NaN;
  const offset = m[7] ? (Number(m[8]) * 60 + Number(m[9])) * (m[7] === '-' ? -1 : 1) : 0;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)) - offset * 60_000;
}

function shorten(text: string): string {
  if (text.length <= MAX_DESCRIPTION) return text;
  return `${text.slice(0, MAX_DESCRIPTION).replace(/[\s,;:.]+\S*$/, '')}…`;
}

const attribute = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? '';
const contents = (block: string, tag: string) => [...block.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, 'g'))].map((m) => decode(m[1]!)).filter(Boolean);
const pause = () => new Promise((resolve) => setImmediate(resolve));

type Listings = Record<string, Programme[]>;

/** Legge solo i canali chiesti. Il file è di decine di megabyte: si lavora a pezzi, per non fermare i comandi del telefono. */
export async function parseGuide(xml: string, wanted: Set<string>, from: number, to: number): Promise<Listings> {
  /** Codice del canale nel file → nostro nome. */
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  const found = new Map<string, Programme[]>();
  let until = performance.now() + SLICE_MS;
  const blocks = async function* (tag: string): AsyncGenerator<string> {
    const [open, close] = [`<${tag} `, `</${tag}>`];
    for (let at = xml.indexOf(open); at >= 0;) {
      const end = xml.indexOf(close, at);
      if (end < 0) return;
      yield xml.slice(at, end + close.length);
      at = xml.indexOf(open, end);
      if (performance.now() > until) { await pause(); until = performance.now() + SLICE_MS; }
    }
  };
  for await (const block of blocks('channel')) {
    const key = contents(block, 'display-name').map(channelKey).find((k) => wanted.has(k));
    if (key) ids.set(decode(attribute(block, 'id')), key);
  }
  for await (const block of blocks('programme')) {
    const tag = block.slice(0, block.indexOf('>'));
    const id = decode(attribute(tag, 'channel'));
    if (!ids.has(id)) continue;
    const start = parseTime(attribute(tag, 'start'));
    const end = parseTime(attribute(tag, 'stop'));
    const [title] = contents(block, 'title');
    if (!title || !(end > start) || end <= from || start >= to) continue;
    const list = found.get(id) ?? [];
    if (list.length === 0) found.set(id, list);
    list.push({ start, end, title, note: contents(block, 'sub-title')[0] ?? contents(block, 'category').at(-1) ?? '', description: shorten(contents(block, 'desc')[0] ?? '') });
  }
  const result: Listings = {};
  // Lo stesso canale può comparire due volte: vale il primo che ha programmi.
  for (const [id, key] of ids) {
    const list = found.get(id);
    if (!list || taken.has(key)) continue;
    taken.add(key);
    list.sort((a, b) => a.start - b.start);
    result[key] = list.filter((p, i) => list[i + 1]?.start !== p.start).map((p, i, all) => ({ ...p, end: Math.min(p.end, all[i + 1]?.start ?? p.end) }));
  }
  return result;
}

const unzip = promisify(gunzip);
async function fetchXml(url: string): Promise<string> {
  const bytes = await download(url, 'del palinsesto', MAX_PACKED, TIMEOUT_MS);
  const plain = bytes[0] === 0x1f && bytes[1] === 0x8b ? await unzip(bytes, { maxOutputLength: MAX_UNPACKED }) : bytes;
  return new TextDecoder().decode(plain);
}

interface Saved {
  at: number;
  /** I canali cercati l'ultima volta, trovati o no. */
  asked: string[];
  listings: Listings;
}

/**
 * I canali che possono avere un palinsesto italiano. In una lista di canali di tutto il mondo ci sono altri TV8 e altri DMAX:
 * valgono solo le liste in cui c'è Rai 1.
 */
function italian(channels: ChannelInfo[]): { id: string; key: string }[] {
  const all = channels.filter((c) => c.section === 'tv').map(({ id, name }) => ({ id, key: channelKey(name), list: id.split('-')[0] }));
  const lists = new Set(all.filter((c) => c.key === 'rai1').map((c) => c.list));
  return all.filter((c) => c.key && lists.has(c.list));
}

export class TvGuide {
  #file: string;
  #channels: () => ChannelInfo[];
  #onChange: () => void;
  #urls: string[];
  #saved: Saved;
  #triedAt = -Infinity;
  #running: Promise<void> | null = null;
  #shown = '';

  constructor(file: string, channels: () => ChannelInfo[], onChange: () => void = () => {}, urls = process.env.STREAMBOX_GUIDE?.split(' ') ?? GUIDES) {
    this.#file = file;
    this.#channels = channels;
    this.#onChange = onChange;
    this.#urls = urls;
    this.#saved = readJson<Saved>(file, { at: 0, asked: [], listings: {} }, (d) => isObject(d) && typeof d.at === 'number' && Array.isArray(d.asked) && isObject(d.listings));
    this.#shown = this.#matched();
  }

  /** Dal programma in onda in poi, per la TV. */
  current(now = Date.now()): Guide {
    const guide: Guide = {};
    for (const { id, key } of italian(this.#channels())) {
      const list = this.#saved.listings[key]?.filter((p) => p.end > now && p.start < now + SHOWN);
      if (list?.length) guide[id] = list;
    }
    return guide;
  }

  /** Quanti canali ce l'hanno e di quando è; null se nessun canale lo può avere. */
  status(): { channels: number; at: number } | null {
    const channels = italian(this.#channels());
    return channels.length ? { channels: channels.filter((c) => this.#saved.listings[c.key]).length, at: this.#saved.at } : null;
  }

  /** Adesso e dopo, da scrivere sopra il video. */
  line(id: string, now = Date.now()): string | null {
    const key = italian(this.#channels()).find((c) => c.id === id)?.key;
    const list = key ? this.#saved.listings[key]?.filter((p) => p.end > now) : undefined;
    const [first, second] = list ?? [];
    if (!first) return null;
    const time = (p: Programme) => new Date(p.start).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const next = (p: Programme) => `Dopo ${time(p)}: ${p.title}`;
    if (first.start > now) return next(first);
    return `Adesso: ${first.title}${second ? `\n${next(second)}` : ''}`;
  }

  /** La lista dei canali è cambiata: si avvisa solo se cambia chi ha il palinsesto, non per una stella. */
  channelsChanged(): void {
    const next = this.#matched();
    if (next === this.#shown) return;
    this.#shown = next;
    this.#onChange();
  }

  /** Da chiamare ogni tanto: scarica solo se serve. `now` subito, anche dopo un tentativo andato male. */
  refresh(force = false): Promise<void> {
    if (this.#running) return this.#running;
    const wanted = new Set(italian(this.#channels()).map((c) => c.key));
    const now = Date.now();
    const asked = new Set(this.#saved.asked);
    const fresh = now - this.#saved.at < FRESH && now >= this.#saved.at && [...wanted].every((k) => asked.has(k));
    if (wanted.size === 0 || fresh || (!force && now - this.#triedAt < RETRY)) return Promise.resolve();
    this.#triedAt = now;
    this.#running = this.#load(wanted, now).catch((error: unknown) => logUnexpected('guida', error)).finally(() => { this.#running = null; });
    return this.#running;
  }

  async #load(wanted: Set<string>, now: number): Promise<void> {
    const found: Listings = {};
    for (const url of this.#urls) {
      const missing = new Set([...wanted].filter((k) => !found[k]));
      if (missing.size === 0) break;
      try {
        Object.assign(found, await parseGuide(await fetchXml(url), missing, now, now + KEPT));
      } catch (error) {
        // Si prova l'altra; se manca anche quella resta la copia.
        logUnexpected('guida', error);
      }
    }
    if (Object.keys(found).length === 0) return;
    // Di un canale sparito dal file nuovo resta quello che si sapeva, finché vale.
    const old = Object.entries(this.#saved.listings).flatMap(([k, list]): [string, Programme[]][] => {
      const left = wanted.has(k) ? list.filter((p) => p.end > now) : [];
      return left.length ? [[k, left]] : [];
    });
    this.#saved = { at: now, asked: [...wanted], listings: { ...Object.fromEntries(old), ...found } };
    this.#shown = this.#matched();
    this.#onChange();
    writeJson(this.#file, this.#saved);
  }

  #matched(): string {
    return italian(this.#channels()).filter((c) => this.#saved.listings[c.key]).map((c) => c.id).join();
  }
}
