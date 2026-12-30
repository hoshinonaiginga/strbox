// Cataloghi, trame e locandine in italiano da The Movie Database, e su quali servizi si vede un titolo in Italia (dati JustWatch).
// Serve una chiave personale gratuita: resta su questo PC e non va mai nel registro né alla TV.
import type { Episode, Offer, Shelf, Title, TitleDetail } from '../shared/protocol.ts';
import { mergeOffers, SERVICES, serviceNamed } from './services.ts';
import { isObject } from './settings.ts';
import { download, SourceError } from './source.ts';

const API = process.env.STREAMBOX_TMDB || 'https://api.themoviedb.org/3';
const IMAGES = 'https://image.tmdb.org/t/p';
const image = (path: unknown, width: number) => (/^\/[\w.-]+$/.test(text(path)) ? `${IMAGES}/w${width}${text(path)}` : null);
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 10 * 1024 * 1024;
const CACHE_MS = 30 * 60_000;
/** TMDB accetta al massimo 20 richieste in una. */
const MAX_APPENDED = 20;

type Json = Record<string, unknown>;
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);
const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const kindOf = (type: string) => (type === 'series' ? 'tv' : 'movie');

/** Chiave breve, o il "token di lettura" lungo: la pagina di TMDB le mostra tutte e due. */
export const isTmdbKey = (s: string) => /^[0-9a-f]{32}$/i.test(s) || /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(s);

/** Le file, nell'ordine in cui compaiono. Quelle dei servizi si aggiungono dopo la prima. */
const SHELVES: Record<string, [id: string, name: string, path: string, query: Record<string, string>][]> = {
  movie: [
    ['momento', 'Del momento', 'trending/movie/week', {}],
    ['cinema', 'Al cinema', 'movie/now_playing', { region: 'IT' }],
    ['italiani', 'Film italiani', 'discover/movie', { with_original_language: 'it', sort_by: 'popularity.desc', 'vote_count.gte': '50' }],
    ['commedie', 'Commedie', 'discover/movie', { with_genres: '35', sort_by: 'popularity.desc', 'vote_count.gte': '200' }],
    ['azione', 'Azione', 'discover/movie', { with_genres: '28', sort_by: 'popularity.desc', 'vote_count.gte': '200' }],
    ['gialli', 'Gialli e thriller', 'discover/movie', { with_genres: '9648|53', sort_by: 'popularity.desc', 'vote_count.gte': '200' }],
    ['animazione', 'Animazione', 'discover/movie', { with_genres: '16', sort_by: 'popularity.desc', 'vote_count.gte': '200' }],
    ['votati', 'I più votati', 'discover/movie', { sort_by: 'vote_average.desc', 'vote_count.gte': '3000' }],
  ],
  series: [
    ['momento', 'Del momento', 'trending/tv/week', {}],
    ['italiane', 'Serie italiane', 'discover/tv', { with_origin_country: 'IT', sort_by: 'popularity.desc' }],
    ['gialle', 'Gialli e polizieschi', 'discover/tv', { with_genres: '80|9648', sort_by: 'popularity.desc', 'vote_count.gte': '50' }],
    ['commedie', 'Commedie', 'discover/tv', { with_genres: '35', sort_by: 'popularity.desc', 'vote_count.gte': '50' }],
    ['documentari', 'Documentari', 'discover/tv', { with_genres: '99', sort_by: 'popularity.desc' }],
    ['votate', 'Le più votate', 'discover/tv', { sort_by: 'vote_average.desc', 'vote_count.gte': '1000' }],
  ],
};

/** Numeri di TMDB per ogni categoria. Le serie ne hanno alcune accorpate. */
const CATEGORIES: Record<string, Record<string, number>> = {
  movie: {
    Animazione: 16, Avventura: 12, Azione: 28, Commedia: 35, Crime: 80, Documentario: 99, Dramma: 18, Famiglia: 10751, Fantascienza: 878, Fantasy: 14,
    Guerra: 10752, Horror: 27, Mistero: 9648, Musica: 10402, Romantico: 10749, Storia: 36, Thriller: 53, Western: 37,
  },
  series: {
    Animazione: 16, Avventura: 10759, Azione: 10759, Bambini: 10762, Commedia: 35, Crime: 80, Documentario: 99, Dramma: 18, Famiglia: 10751,
    Fantascienza: 10765, Fantasy: 10765, Guerra: 10768, Mistero: 9648, Reality: 10764, Western: 37,
  },
};

/** Le file di una categoria. */
const CATEGORY_SHELVES: [id: string, name: string, query: Record<string, string>][] = [
  ['cat:popolari', 'Popolari', { sort_by: 'popularity.desc' }],
  ['cat:votati', 'I più votati', { sort_by: 'vote_average.desc', 'vote_count.gte': '500' }],
];
/** Cercando in una categoria molti risultati si scartano: servono più pagine. */
const SEARCH_PAGES = 5;

function parseTitle(m: Json, type: string): Title | null {
  const name = text(m.title ?? m.name);
  if (!name || !Number.isInteger(m.id)) return null;
  const year = text(m.release_date ?? m.first_air_date).slice(0, 4);
  // Con pochi voti la media non dice nulla.
  const rating = Number(m.vote_count) >= 20 ? Number(m.vote_average).toFixed(1).replace('.', ',') : '';
  return {
    type, id: `tmdb:${String(m.id)}`, name, image: image(m.poster_path, 342),
    note: [year, rating && `★ ${rating}`].filter(Boolean).join('  ·  '),
  };
}

const length = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim() : minutes > 0 ? `${minutes} min` : '');

export function parseOffers(data: unknown, mine: string[]): Offer[] {
  const italy = isObject(data) && isObject(data.results) && isObject(data.results.IT) ? data.results.IT : {};
  const of = (key: string, how: Offer['how']) => objects(italy[key]).map((p) => ({ provider: text(p.provider_name), how }));
  return mergeOffers([...of('flatrate', 'incluso'), ...of('free', 'gratis'), ...of('ads', 'gratis'), ...of('rent', 'a noleggio'), ...of('buy', 'a noleggio')], mine);
}

export class Tmdb {
  #api: string;
  #key: () => string | null;
  #mine: () => string[];
  #cache = new Map<string, { at: number; data: Promise<Json> }>();
  /** Numeri dei servizi secondo TMDB, chiesti una volta sola. */
  #providers = new Map<string, Promise<Map<string, string>>>();

  constructor(key: () => string | null, mine: () => string[], api = API) {
    this.#api = api;
    this.#key = key;
    this.#mine = mine;
  }

  get active(): boolean {
    return this.#key() !== null;
  }

  /** Errore da mostrare, o null se la chiave funziona. */
  async check(key: string): Promise<string | null> {
    try {
      await this.#fetch('configuration', {}, key);
      return null;
    } catch (error) {
      return error instanceof SourceError && /\(401\)/.test(error.message) ? 'TMDB non riconosce questa chiave. Ricopiala per intero.' : (error as Error).message;
    }
  }

  categories(type: string): string[] {
    return Object.keys(CATEGORIES[type] ?? {});
  }

  shelves(type: string, searching: boolean, category?: string): Shelf[] {
    if (!SHELVES[type] || (category && !CATEGORIES[type]?.[category])) return [];
    if (searching) return [{ key: `tmdb/${type}/cerca`, name: type === 'series' ? 'Serie' : 'Film' }];
    const [first, ...others] = (category ? CATEGORY_SHELVES : SHELVES[type]).map(([id, name]) => ({ key: `tmdb/${type}/${id}`, name }));
    const services = SERVICES.filter((s) => this.#mine().includes(s.id)).map((s) => ({ key: `tmdb/${type}/su:${s.id}`, name: `Su ${s.name}` }));
    return [first!, ...services, ...others];
  }

  async titles(key: string, search?: string, category?: string): Promise<Title[]> {
    const [, type = '', shelf = ''] = key.split('/');
    const kind = kindOf(type);
    const genre = category ? CATEGORIES[type]?.[category] : undefined;
    if (category && !genre) return [];
    let path: string;
    let query: Record<string, string>;
    if (search) {
      path = `search/${kind}`;
      query = { query: search, ...(kind === 'movie' ? { region: 'IT' } : {}) };
    } else if (shelf.startsWith('su:')) {
      const ids = (await this.#serviceNumbers(kind)).get(shelf.slice(3));
      if (!ids) return [];
      path = `discover/${kind}`;
      query = { with_watch_providers: ids, watch_region: 'IT', with_watch_monetization_types: 'flatrate|free|ads', sort_by: 'popularity.desc' };
    } else if (genre) {
      const found = CATEGORY_SHELVES.find(([id]) => id === shelf);
      if (!found) return [];
      path = `discover/${kind}`;
      query = found[2];
    } else {
      const found = SHELVES[type]?.find(([id]) => id === shelf);
      if (!found) return [];
      [, , path, query] = found;
    }
    if (genre && !search) query = { ...query, with_genres: String(genre) };
    const count = genre && search ? SEARCH_PAGES : 2;
    const pages = await Promise.all(Array.from({ length: count }, (_, i) => this.#get(path, { ...query, page: String(i + 1) })));
    const seen = new Set<string>();
    return pages.flatMap((p) => objects(p.results)).flatMap((m) => {
      // La ricerca di TMDB non accetta categorie: si sceglie qui.
      if (genre && search && !(Array.isArray(m.genre_ids) && m.genre_ids.includes(genre))) return [];
      const title = parseTitle(m, type);
      if (!title || seen.has(title.id)) return [];
      seen.add(title.id);
      return [title];
    });
  }

  /** `id` di TMDB, oppure di IMDb per i titoli già cominciati con un altro catalogo. */
  async detail(type: string, id: string): Promise<Omit<TitleDetail, 'links'> | null> {
    const kind = kindOf(type);
    const number = id.startsWith('tmdb:') ? id.slice(5) : await this.#fromImdb(kind, id);
    if (!number || !/^\d+$/.test(number)) return null;
    const path = `${kind}/${number}`;
    const extra = ['external_ids', 'watch/providers'];
    const m = await this.#get(path, { append_to_response: extra.join() });
    const title = parseTitle(m, type);
    if (!title) return null;
    // Titoli poco noti: senza trama in italiano meglio quella in inglese.
    const description = text(m.overview, 1200) || text((await this.#get(path, { language: 'en-US' })).overview, 1200);
    const imdb = text(isObject(m.external_ids) ? m.external_ids.imdb_id : m.imdb_id);
    const video = /^tt\d+$/.test(imdb) ? imdb : title.id;
    const genres = objects(m.genres).map((g) => text(g.name)).slice(0, 3).join(', ');
    return {
      ...title, id, video, description,
      background: image(m.backdrop_path, 1280),
      note: [title.note, kind === 'movie' ? length(Number(m.runtime) || 0) : '', genres].filter(Boolean).join('  ·  '),
      episodes: kind === 'tv' ? await this.#episodes(path, objects(m.seasons).map((s) => Number(s.season_number)).filter((n) => n > 0), video) : [],
      offers: parseOffers(m['watch/providers'], this.#mine()),
    };
  }

  async #episodes(path: string, seasons: number[], video: string): Promise<Episode[]> {
    const groups = Array.from({ length: Math.ceil(seasons.length / MAX_APPENDED) }, (_, i) => seasons.slice(i * MAX_APPENDED, (i + 1) * MAX_APPENDED));
    const answers = await Promise.all(groups.map((g) => this.#get(path, { append_to_response: g.map((n) => `season/${n}`).join() })));
    const today = new Date().toISOString().slice(0, 10);
    return seasons.flatMap((n, i) => {
      const season = answers[Math.floor(i / MAX_APPENDED)]![`season/${n}`];
      return objects(isObject(season) ? season.episodes : null).filter((e) => { const day = text(e.air_date); return day && day <= today; }).map((e) => ({
        id: `${video}:${n}:${Number(e.episode_number)}`, season: n, number: Number(e.episode_number), name: text(e.name) || `Episodio ${Number(e.episode_number)}`,
      }));
    });
  }

  async #fromImdb(kind: string, id: string): Promise<string | null> {
    if (!/^tt\d+$/.test(id)) return null;
    const found = objects((await this.#get(`find/${id}`, { external_source: 'imdb_id' }))[`${kind}_results`])[0]?.id;
    return Number.isInteger(found) ? String(found) : null;
  }

  #serviceNumbers(kind: string): Promise<Map<string, string>> {
    let known = this.#providers.get(kind);
    if (!known) {
      known = this.#get(`watch/providers/${kind}`, { watch_region: 'IT' }).then((data) => {
        const ids = new Map<string, string>();
        for (const p of objects(data.results)) {
          const service = serviceNamed(text(p.provider_name));
          if (service && Number.isInteger(p.provider_id)) ids.set(service.id, [ids.get(service.id), String(p.provider_id)].filter(Boolean).join('|'));
        }
        return ids;
      });
      this.#providers.set(kind, known);
      known.catch(() => this.#providers.delete(kind));
    }
    return known;
  }

  #get(path: string, query: Record<string, string>): Promise<Json> {
    const name = `${path}?${new URLSearchParams(query)}`;
    const known = this.#cache.get(name);
    if (known && Date.now() - known.at < CACHE_MS) return known.data;
    const data = this.#fetch(path, query, this.#key() ?? '');
    if (this.#cache.size > 200) this.#cache.clear();
    this.#cache.set(name, { at: Date.now(), data });
    data.catch(() => this.#cache.delete(name));
    return data;
  }

  async #fetch(path: string, query: Record<string, string>, key: string): Promise<Json> {
    const long = key.startsWith('eyJ');
    const url = `${this.#api}/${path}?${new URLSearchParams({ language: 'it-IT', ...query, ...(long ? {} : { api_key: key }) })}`;
    const bytes = await download(url, 'di TMDB', MAX_BYTES, TIMEOUT_MS, long ? { Authorization: `Bearer ${key}` } : {});
    const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!isObject(data)) throw new SourceError('TMDB ha dato una risposta che non si capisce.');
    return data;
  }
}
