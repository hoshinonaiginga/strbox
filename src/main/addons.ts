// Client del protocollo add-on di Stremio: cataloghi, schede e link da riprodurre.
// Gli indirizzi degli add-on possono contenere chiavi personali: non vanno mai scritti nel registro né mandati alla TV.
import { createHash, randomUUID } from 'node:crypto';
import type { Place, Shelf, SourceInfo, StreamInfo, Streams, Title, TitleDetail } from '../shared/protocol.ts';
import { categoryName } from './categories.ts';
import { isObject, readJson, writeJson } from './settings.ts';
import { cleanSource, download, SourceError } from './source.ts';

const CINEMETA = 'https://v3-cinemeta.strem.io/manifest.json';
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 20 * 1024 * 1024;
const CACHE_MS = 10 * 60_000;
const MAX_TITLES = 100;
/** Titoli trovati senza categoria di cui si va a leggere la scheda per saperla. */
const MAX_LOOKUPS = 30;

type Json = Record<string, unknown>;

interface Catalog {
  type: string;
  id: string;
  name: string;
  /** Parametri accettati e, tra questi, quelli obbligatori. */
  extra: string[];
  required: string[];
  /** Valori ammessi per `genre`. Manca nei manifesti salvati fino alla 1.3.0. */
  genres?: string[];
}

interface Resource {
  name: string;
  types: string[];
  prefixes: string[] | null;
}

interface Manifest {
  name: string;
  types: string[];
  catalogs: Catalog[];
  resources: Resource[];
}

interface Saved {
  id: string;
  /** Sempre almeno una sezione. */
  places: Place[];
  kind: 'add-on' | 'sito';
  url: string;
  name: string;
  manifest?: Manifest;
}

/** Quello che si può aprire: un link per mpv, un video di YouTube o una pagina per il browser. */
export type Target =
  | { kind: 'link'; url: string; headers: Record<string, string>; subtitles: { url: string; lang: string }[] }
  | { kind: 'youtube'; id: string }
  | { kind: 'pagina'; url: string };

const text = (v: unknown, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const objects = (v: unknown) => list(v).filter(isObject);
const strings = (v: unknown) => list(v).filter((x) => typeof x === 'string');
const web = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v) && URL.canParse(v) ? v : null);

const TYPE_NAMES: Record<string, string> = { movie: 'Film', series: 'Serie', tv: 'TV', channel: 'Canali', events: 'Eventi', anime: 'Anime' };
/** Una fonte usata in tutte e due le sezioni si divide: film e serie da una parte, il resto dall'altra. */
const FILM_TYPES = ['movie', 'series', 'anime'];
const belongs = (type: string, place: Place) => FILM_TYPES.includes(type.toLowerCase()) === (place === 'film');

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Vero se il nome contiene tutte le parole cercate. */
const named = (name: string, search: string) => plain(search).split(/\s+/).every((word) => plain(name).includes(word));

/** Nei file salvati fino alla 1.3.0 ogni fonte sta in una sola sezione, `place`. */
function parseSaved(s: Saved & { place?: Place }): Saved {
  const { place, ...rest } = s;
  return { ...rest, places: Array.isArray(s.places) && s.places.length > 0 ? s.places : [place ?? 'film'] };
}

const typeName = (type: string) => TYPE_NAMES[type.toLowerCase()] ?? type.charAt(0).toUpperCase() + type.slice(1);

export function parseManifest(data: unknown): Manifest | null {
  if (!isObject(data) || !text(data.name) || !Array.isArray(data.resources)) return null;
  const types = strings(data.types);
  const prefixes = Array.isArray(data.idPrefixes) ? strings(data.idPrefixes) : null;
  return {
    name: text(data.name, 60),
    types,
    resources: data.resources.flatMap((r): Resource[] => {
      if (typeof r === 'string') return [{ name: r, types, prefixes }];
      if (!isObject(r) || typeof r.name !== 'string') return [];
      return [{
        name: r.name,
        types: Array.isArray(r.types) ? strings(r.types) : types,
        prefixes: Array.isArray(r.idPrefixes) ? strings(r.idPrefixes) : prefixes,
      }];
    }),
    catalogs: objects(data.catalogs).flatMap((c) => {
      if (typeof c.type !== 'string' || typeof c.id !== 'string') return [];
      const extra = objects(c.extra);
      return [{
        type: c.type,
        id: c.id,
        name: text(c.name, 60),
        extra: [...extra.map((e) => text(e.name)), ...strings(c.extraSupported)],
        required: [...extra.filter((e) => e.isRequired === true).map((e) => text(e.name)), ...strings(c.extraRequired)],
        genres: [...new Set([...extra.filter((e) => e.name === 'genre').flatMap((e) => strings(e.options)), ...strings(c.genres)])],
      }];
    }),
  };
}

const genresOf = (m: Json) => strings(m.genres ?? m.genre);
const searchable = (c: Catalog) => c.extra.includes('search') && c.required.every((r) => r === 'search');
const browsable = (c: Catalog) => c.required.every((r) => r === 'genre');
/** Come il catalogo chiama una nostra categoria, se la sa sfogliare. */
const genreOf = (c: Catalog, category: string) => (browsable(c) ? c.genres?.find((g) => categoryName(g) === category) : undefined);

function parseTitle(m: Json, type: string): Title | null {
  const id = text(m.id, 500);
  const name = text(m.name);
  if (!id || !name) return null;
  const rating = text(m.imdbRating);
  // "2019–2023" se è finita, "2019–" se va avanti: il trattino finale da solo non dice nulla.
  const year = text(m.releaseInfo ?? m.year, 20).replace(/[–-]$/, '');
  return {
    type: text(m.type) || type, id, name, image: web(m.poster) ?? web(m.logo) ?? web(m.background), wide: web(m.background),
    note: [year, rating && `★ ${rating.replace('.', ',')}`].filter(Boolean).join('  ·  '),
  };
}

export function parseDetail(data: unknown, type: string): Omit<TitleDetail, 'links'> | null {
  const meta = isObject(data) && isObject(data.meta) ? data.meta : null;
  const title = meta && parseTitle(meta, type);
  if (!meta || !title) return null;
  const genres = genresOf(meta).slice(0, 3).join(', ');
  const now = Date.now();
  // Gli episodi annunciati ma non ancora usciti non hanno nulla da far vedere.
  const videos = objects(meta.videos).filter((v) => text(v.id, 500) && !(Date.parse(text(v.released)) > now));
  // Un film può avere un solo "video", che è il film stesso.
  const single = videos.length === 1 && type === 'movie';
  return {
    ...title,
    note: [title.note, text(meta.runtime, 20), genres].filter(Boolean).join('  ·  '),
    description: text(meta.description, 1200),
    video: title.id,
    offers: [],
    episodes: single ? [] : videos.map((v, i) => ({
      id: text(v.id, 500),
      season: Number(v.season ?? 1) || 0,
      number: Number(v.episode ?? v.number ?? i + 1) || 0,
      name: text(v.name ?? v.title) || `Episodio ${i + 1}`,
    })).sort((a, b) => a.season - b.season || a.number - b.number),
  };
}

export interface ParsedStreams {
  /** `group`: fonte e qualità, uguali da un episodio all'altro. */
  streams: { target: Target; name: string; detail: string; group: string }[];
  torrents: number;
}

/** Solo link diretti, YouTube e pagine web. I torrent si contano, per spiegare perché non compaiono. */
export function parseStreams(data: unknown, addon: string): ParsedStreams {
  const result: ParsedStreams = { streams: [], torrents: 0 };
  for (const s of objects(isObject(data) ? data.streams : null)) {
    const hints = isObject(s.behaviorHints) ? s.behaviorHints : {};
    const proxy = isObject(hints.proxyHeaders) && isObject(hints.proxyHeaders.request) ? hints.proxyHeaders.request : {};
    const url = web(s.url);
    const page = web(s.externalUrl);
    let target: Target;
    if (url) {
      target = {
        kind: 'link',
        url,
        headers: Object.fromEntries(Object.entries(proxy).filter(([k, v]) => /^[\w-]+$/.test(k) && typeof v === 'string' && !/[\r\n]/.test(v))) as Record<string, string>,
        subtitles: objects(s.subtitles).flatMap((x) => { const u = web(x.url); return u ? [{ url: u, lang: text(x.lang, 20) }] : []; }),
      };
    } else if (typeof s.ytId === 'string' && /^[\w-]{5,20}$/.test(s.ytId)) {
      target = { kind: 'youtube', id: s.ytId };
    } else if (page) {
      target = { kind: 'pagina', url: page };
    } else {
      if (s.infoHash || /^magnet:/i.test(text(s.url))) result.torrents++;
      continue;
    }
    const lines = text(s.title ?? s.description, 300).split('\n').map((l) => l.trim()).filter(Boolean);
    const where = { link: '', youtube: 'YouTube', pagina: 'Si apre nel browser' }[target.kind];
    const name = text(s.name, 80).replace(/\s+/g, ' ') || addon;
    result.streams.push({
      target,
      name,
      group: `${addon} ${text(hints.bingeGroup) || name}`,
      detail: [...lines.slice(0, 2), where].filter(Boolean).join('  ·  '),
    });
  }
  return result;
}

export class Addons {
  #file: string;
  #saved: Saved[];
  #onChange: () => void;
  #cinemeta: string;
  #cache = new Map<string, { at: number; data: Promise<unknown> }>();
  /** Link dell'ultima ricerca: alla TV arriva solo una chiave. */
  #targets = new Map<string, { target: Target; group: string }>();
  #lastGroup = '';

  constructor(file: string, onChange: () => void = () => {}, cinemeta = CINEMETA) {
    this.#file = file;
    this.#onChange = onChange;
    this.#cinemeta = cinemeta;
    this.#saved = readJson<Saved[]>(file, [], Array.isArray).map(parseSaved);
  }

  info(): SourceInfo[] {
    return this.#saved.map(({ id, name, places, kind, url }) => ({ id, name, places, kind, host: new URL(url).hostname, fixed: url === this.#cinemeta }));
  }

  /** All'avvio: Cinemeta sempre presente, manifesti aggiornati. Se non rispondono valgono quelli salvati. */
  async refresh(): Promise<void> {
    if (!this.#saved.some((s) => s.url === this.#cinemeta)) {
      this.#saved = [{ id: 'cinemeta', places: ['film'], kind: 'add-on', url: this.#cinemeta, name: 'Cinemeta' }, ...this.#saved];
    }
    await Promise.all(this.#saved.map(async (s) => {
      if (s.kind !== 'add-on') return;
      const manifest = await this.#json(s.url).then(parseManifest, () => null);
      if (manifest) this.#saved = this.#saved.map((x) => (x.id === s.id ? { ...x, manifest, name: manifest.name } : x));
    }));
    this.#save();
  }

  /** Vero se era un add-on ed è stato aggiunto, o se la fonte c'era già nell'altra sezione; falso se quell'indirizzo è un'altra cosa. */
  async add(input: string, place: Place): Promise<boolean> {
    const base = cleanSource(input.trim().replace(/^stremio:\/\//i, 'https://'));
    if (!URL.canParse(base)) throw new SourceError('Questo indirizzo non è valido.');
    const url = /\/manifest\.json$/i.test(new URL(base).pathname) ? base : `${base.replace(/\/(configure)?\/?$/, '')}/manifest.json`;
    const known = this.#saved.find((s) => s.url === url || s.url === base);
    if (known) {
      if (known.places.includes(place) || known.url === this.#cinemeta) throw new SourceError(known.kind === 'sito' ? 'Questo sito c\'è già.' : 'Questo add-on c\'è già.');
      this.share(known.id, place);
      return true;
    }
    let manifest: Manifest | null;
    try {
      manifest = parseManifest(await this.#json(url));
    } catch (error) {
      if (url === base) throw error;
      return false;
    }
    if (!manifest) {
      if (url === base) throw new SourceError('Questo indirizzo non è di un add-on di Stremio.');
      return false;
    }
    this.#saved = [...this.#saved, { id: randomUUID().slice(0, 8), places: [place], kind: 'add-on', url, name: manifest.name, manifest }];
    this.#save();
    return true;
  }

  addSite(url: string, name: string, place: Place): void {
    if (this.#saved.some((s) => s.url === url)) throw new SourceError('Questo sito c\'è già.');
    this.#saved = [...this.#saved, { id: randomUUID().slice(0, 8), places: [place], kind: 'sito', url, name: name.slice(0, 60) || new URL(url).hostname }];
    this.#save();
  }

  /** Usa la fonte anche in un'altra sezione. */
  share(id: string, place: Place): void {
    this.#saved = this.#saved.map((s) => (s.id === id && s.url !== this.#cinemeta && !s.places.includes(place) ? { ...s, places: [...s.places, place] } : s));
    this.#save();
  }

  /** Tolta dall'ultima sezione in cui stava, la fonte sparisce. */
  remove(id: string, place: Place): void {
    this.#saved = this.#saved.map((s) => (s.id === id && s.url !== this.#cinemeta ? { ...s, places: s.places.filter((p) => p !== place) } : s)).filter((s) => s.places.length > 0);
    this.#save();
  }

  site(id: string): string | null {
    return this.#saved.find((s) => s.id === id && s.kind === 'sito')?.url ?? null;
  }

  // --- Cataloghi ---

  /** I cataloghi di una sezione, con quello che ci si può fare o no. */
  #all(place: Place): { key: string; addon: Saved; catalog: Catalog }[] {
    return this.#saved.filter((s) => s.places.includes(place)).flatMap((addon) => {
      const catalogs = (addon.manifest?.catalogs ?? []).map((catalog, i) => ({ key: `${addon.id}/${i}`, addon, catalog }))
        // I canali in diretta tra i film non c'entrano: per quelli c'è la sezione TV.
        .filter((c) => place !== 'film' || c.catalog.type.toLowerCase() !== 'tv');
      if (addon.places.length < 2) return catalogs;
      const own = catalogs.filter((c) => belongs(c.catalog.type, place));
      // Se per questa sezione non c'è nulla di adatto, meglio mostrare tutto che niente.
      return own.length > 0 ? own : catalogs;
    });
  }

  /** Con una categoria si può cercare anche in un catalogo che sa solo sfogliarla: si scelgono i nomi giusti qui. */
  #catalogs(place: Place, searching = false, category?: string): { key: string; addon: Saved; catalog: Catalog }[] {
    return this.#all(place).filter(({ catalog }) => (searching && searchable(catalog))
      || (category ? genreOf(catalog, category) !== undefined : !searching && catalog.required.length === 0));
  }

  /** Nomi delle categorie, così come li danno gli add-on. */
  categories(place: Place, type: string, english = true): string[] {
    return this.#all(place).filter((c) => c.catalog.type === type && (english || c.addon.url !== this.#cinemeta) && browsable(c.catalog)).flatMap((c) => c.catalog.genres ?? []);
  }

  types(place: Place): { type: string; name: string }[] {
    const types = new Set([...this.#catalogs(place), ...this.#catalogs(place, true)].map((c) => c.catalog.type));
    return [...types].map((type) => ({ type, name: typeName(type) }));
  }

  /** Con TMDB attivo il catalogo in inglese non serve più. */
  shelves(place: Place, type: string, searching: boolean, english = true, category?: string): Shelf[] {
    const found = this.#catalogs(place, searching, category).filter((c) => c.catalog.type === type && (english || c.addon.url !== this.#cinemeta));
    const several = new Set(found.map((c) => c.addon.id)).size > 1;
    return found.map(({ key, addon, catalog }) => {
      const known = addon.url === this.#cinemeta ? CINEMETA_SHELVES[catalog.id] : undefined;
      const name = known ?? (catalog.name || typeName(type));
      return { key, name: several && !known ? `${name} · ${addon.name}` : name };
    });
  }

  async titles(key: string, search?: string, category?: string): Promise<Title[]> {
    const [addonId, index] = key.split('/');
    const addon = this.#saved.find((s) => s.id === addonId);
    const catalog = addon?.manifest?.catalogs[Number(index)];
    if (!addon || !catalog) return [];
    const ask = async (extra = '') => {
      const data = await this.#ask(addon, ['catalog', catalog.type, catalog.id], extra);
      return objects(isObject(data) ? data.metas : null);
    };
    const genre = category && genreOf(catalog, category);
    const searches = search !== undefined && searchable(catalog);
    let found: Json[];
    if (category) {
      // Pochi add-on accettano insieme parole e categoria: si chiedono a parte e si incrociano qui.
      const answers = await Promise.allSettled([
        searches ? ask(`search=${encodeURIComponent(search)}`).then((metas) => this.#inCategory(addon, catalog.type, metas, category)) : [],
        genre ? ask(`genre=${encodeURIComponent(genre)}`).then((metas) => metas.filter((m) => !search || named(text(m.name), search))) : [],
      ]);
      const failed = answers.find((a) => a.status === 'rejected');
      found = answers.flatMap((a) => (a.status === 'fulfilled' ? a.value : []));
      if (failed && found.length === 0) throw failed.reason;
    } else found = await ask(searches ? `search=${encodeURIComponent(search)}` : '');
    const seen = new Set<string>();
    return found.flatMap((m) => {
      const title = parseTitle(m, catalog.type);
      if (!title || seen.has(title.id)) return [];
      seen.add(title.id);
      return [title];
    }).slice(0, MAX_TITLES);
  }

  /** Tiene solo i titoli della categoria. Se la risposta non la dice, si guarda nella scheda. */
  async #inCategory(addon: Saved, type: string, metas: Json[], category: string): Promise<Json[]> {
    let lookups = 0;
    const keep = await Promise.all(metas.map(async (m) => {
      let genres = genresOf(m);
      const id = text(m.id, 500);
      if (genres.length === 0 && this.#able('meta', type, id).includes(addon) && lookups++ < MAX_LOOKUPS) {
        const data = await this.#ask(addon, ['meta', type, id]).catch(() => null);
        if (isObject(data) && isObject(data.meta)) genres = genresOf(data.meta);
      }
      return genres.some((g) => categoryName(g) === category);
    }));
    return metas.filter((_, i) => keep[i]);
  }

  // --- Schede e link ---

  #able(resource: string, type: string, id: string): Saved[] {
    return this.#saved.filter((s) => s.manifest?.resources.some((r) => r.name === resource
      && r.types.includes(type) && (r.prefixes === null || r.prefixes.some((p) => id.startsWith(p)))));
  }

  /** Vale la prima scheda valida, nell'ordine in cui sono gli add-on. */
  async detail(type: string, id: string): Promise<Omit<TitleDetail, 'links'> | null> {
    const answers = this.#able('meta', type, id).map((a) => this.#ask(a, ['meta', type, id]).then((d) => parseDetail(d, type), () => null));
    for (const answer of answers) {
      const detail = await answer;
      if (detail) return detail;
    }
    return null;
  }

  /** Vero se almeno un add-on può dare i link di quel titolo. */
  hasLinks(type: string, video: string): boolean {
    return this.#able('stream', type, video).length > 0;
  }

  async streams(type: string, video: string): Promise<Streams> {
    const addons = this.#able('stream', type, video);
    this.#targets.clear();
    const answers = await Promise.all(addons.map((a) => this.#ask(a, ['stream', type, video], '', false)
      .then((d) => parseStreams(d, a.name), (): ParsedStreams => ({ streams: [], torrents: 0 }))));
    const streams = answers.flatMap((a) => a.streams).map(({ target, name, detail, group }, i): StreamInfo => {
      const key = createHash('sha256').update(`${i}${JSON.stringify(target)}`).digest('hex').slice(0, 16);
      this.#targets.set(key, { target, group });
      return { key, name, detail, same: target.kind === 'link' && group === this.#lastGroup };
    });
    return { streams, torrents: answers.reduce((n, a) => n + a.torrents, 0), asked: addons.length };
  }

  /** Il link scelto: da qui in poi conta come ultima fonte usata. */
  target(key: string): Target | null {
    const found = this.#targets.get(key);
    if (found) this.#lastGroup = found.group;
    return found?.target ?? null;
  }

  // --- Rete ---

  #ask(addon: Saved, parts: string[], extra = '', cache = true): Promise<unknown> {
    const base = addon.url.replace(/\/manifest\.json.*$/i, '');
    return this.#json(`${base}/${parts.map(encodeURIComponent).join('/')}${extra && `/${extra}`}.json`, cache);
  }

  #json(url: string, cache = false): Promise<unknown> {
    const known = this.#cache.get(url);
    if (cache && known && Date.now() - known.at < CACHE_MS) return known.data;
    const data = download(url, 'dell\'add-on', MAX_BYTES, TIMEOUT_MS).then((bytes) => {
      try {
        return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      } catch {
        throw new SourceError('L\'add-on ha dato una risposta che non si capisce.');
      }
    });
    if (cache) {
      if (this.#cache.size > 400) this.#cache.clear();
      this.#cache.set(url, { at: Date.now(), data });
      data.catch(() => this.#cache.delete(url));
    }
    return data;
  }

  #save(): void {
    writeJson(this.#file, this.#saved);
    this.#onChange();
  }
}

/** Cinemeta dà i nomi dei cataloghi in inglese. */
const CINEMETA_SHELVES: Record<string, string> = { top: 'Popolari', year: 'Per anno', imdbRating: 'I più votati' };
