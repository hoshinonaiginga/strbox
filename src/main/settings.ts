// Scelte fatte nella schermata Impostazioni.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { MENU_IDS, STYLES, type MenuId, type Style } from '../shared/protocol.ts';
import { log } from './log.ts';

/** Legge un file JSON; se è rovinato lo mette da parte e parte da `fallback`. */
export function readJson<T>(file: string, fallback: T, valid: (data: unknown) => boolean): T {
  if (!existsSync(file)) return fallback;
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!valid(data)) throw new Error('formato inatteso');
    return data as T;
  } catch {
    log('dati', `${basename(file)} era rovinato: messo da parte, si ricomincia da vuoto`, true);
    renameSync(file, `${file}.rovinato`);
    return fallback;
  }
}

/** Scrittura su file provvisorio, portata fino al disco, e poi scambio: se salta la corrente resta il file di prima o quello nuovo, mai uno vuoto. */
export function writeJson(file: string, data: unknown): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { flush: true });
  renameSync(tmp, file);
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : []);

interface Saved {
  style?: Style;
  hidden?: unknown;
  services?: unknown;
  teams?: unknown;
  /** Chiave personale di TMDB. Non esce dal processo principale. */
  tmdb?: unknown;
}

export class Settings {
  #file: string;
  #saved: Saved;

  constructor(file: string) {
    this.#file = file;
    this.#saved = readJson(file, {}, isObject);
  }

  get style(): Style {
    return STYLES.find((s) => s === this.#saved.style) ?? 'carosello';
  }

  set style(style: Style) {
    this.#set({ style });
  }

  /** Sezioni tolte dalla Home. */
  get hidden(): MenuId[] {
    const { hidden } = this.#saved;
    return MENU_IDS.filter((id) => Array.isArray(hidden) && hidden.includes(id));
  }

  set hidden(hidden: MenuId[]) {
    this.#set({ hidden });
  }

  /** Servizi a cui si è abbonati. */
  get services(): string[] {
    return strings(this.#saved.services);
  }

  set services(services: string[]) {
    this.#set({ services });
  }

  /** Squadre seguite. */
  get teams(): string[] {
    return strings(this.#saved.teams);
  }

  set teams(teams: string[]) {
    this.#set({ teams });
  }

  get tmdb(): string | null {
    return typeof this.#saved.tmdb === 'string' ? this.#saved.tmdb : null;
  }

  set tmdb(tmdb: string | null) {
    this.#set({ tmdb });
  }

  #set(change: Saved): void {
    this.#saved = { ...this.#saved, ...change };
    writeJson(this.#file, this.#saved);
  }
}
