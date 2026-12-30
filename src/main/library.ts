// Liste dei canali e preferiti, salvati nella cartella dati dell'app.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { LibraryInfo, Section } from '../shared/protocol.ts';
import { isHlsStream, parseM3u, type Channel } from './m3u.ts';
import { isObject, readJson, writeJson } from './settings.ts';
import { cleanSource, download, isFile, logUnexpected, SourceError } from './source.ts';

const MAX_RECENTS = 12;

interface SavedList {
  id: string;
  name: string;
  source: string;
  updatedAt: string;
  /** Manca nei file salvati dalle prime versioni: sono canali TV. */
  section?: Section;
}

interface Saved {
  lists: SavedList[];
  favorites: string[];
  /** Canali guardati, dal più recente. Manca nei file salvati dalle prime versioni. */
  recents?: string[];
}

/** Molte liste vecchie non sono in UTF-8. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

async function readSource(source: string): Promise<string> {
  if (!isFile(source)) return decode(await download(source));
  try {
    return decode(await readFile(source));
  } catch {
    throw new SourceError('File non trovato su questo PC.');
  }
}

function parse(text: string, listId: string): Channel[] {
  if (isHlsStream(text)) throw new SourceError('Questo è l\'indirizzo di un solo canale, non di una lista.');
  const channels = parseM3u(text, listId);
  if (channels.length === 0) throw new SourceError('Qui non c\'è una lista di canali m3u valida.');
  return channels;
}

function sourceName(source: string): string {
  if (isFile(source)) return basename(source.replaceAll('\\', '/'));
  const url = new URL(source);
  return `${url.hostname}/${basename(url.pathname)}`.replace(/\/$/, '');
}

export class Library {
  #file: string;
  #dir: string;
  #saved: Saved = { lists: [], favorites: [] };
  #channels = new Map<string, Channel[]>();
  #onChange: () => void;

  constructor(dataDir: string, onChange: () => void = () => {}) {
    this.#file = join(dataDir, 'canali.json');
    this.#dir = join(dataDir, 'liste');
    this.#onChange = onChange;
    mkdirSync(this.#dir, { recursive: true });
    this.#saved = readJson(this.#file, this.#saved, (d) => isObject(d) && Array.isArray(d.lists) && Array.isArray(d.favorites));
    // Si parte dalla copia salvata: i canali ci sono subito, anche senza internet.
    for (const { id } of this.#saved.lists) {
      try {
        this.#channels.set(id, parseM3u(readFileSync(this.#copy(id), 'utf8'), id));
      } catch {
        this.#channels.set(id, []);
      }
    }
  }

  info(): LibraryInfo {
    return {
      lists: this.#saved.lists.map(({ id, name, updatedAt, section = 'tv' }) => ({ id, name, section, updatedAt, count: this.#channels.get(id)?.length ?? 0 })),
      channels: this.#saved.lists.flatMap(({ id: list, section = 'tv' }) => (this.#channels.get(list) ?? [])
        .map(({ id, name, group, logo }) => ({ id, section, name, group, logo }))),
      favorites: this.#saved.favorites,
      recents: this.#saved.recents ?? [],
    };
  }

  /** Da dove viene ogni lista. Resta nel processo principale. */
  sources(): { id: string; source: string }[] {
    return this.#saved.lists.map(({ id, source }) => ({ id, source }));
  }

  find(ids: string[]): Channel[] {
    const all = new Map([...this.#channels.values()].flat().map((c) => [c.id, c]));
    return ids.flatMap((id) => all.get(id) ?? []);
  }

  /** Aggiunge una lista da un indirizzo o da un file del PC. Restituisce l'errore da mostrare, o null. */
  add(input: string, section: Section = 'tv'): Promise<string | null> {
    return this.#attempt(async () => {
      const source = cleanSource(input);
      if (!source) throw new SourceError('Scrivi l\'indirizzo della lista.');
      if (!isFile(source) && !URL.canParse(source)) throw new SourceError('Questo indirizzo non è valido.');
      if (this.#saved.lists.some((l) => l.source === source)) throw new SourceError('Questa lista c\'è già.');
      await this.#load({ id: randomUUID().slice(0, 8), name: sourceName(source), source, updatedAt: '', section });
    });
  }

  refresh(id: string): Promise<string | null> {
    return this.#attempt(async () => {
      const list = this.#saved.lists.find((l) => l.id === id);
      if (list) await this.#load(list);
    });
  }

  /** All'avvio, in silenzio: se una lista non risponde resta valida la copia salvata. */
  async refreshAll(): Promise<void> {
    await Promise.all(this.#saved.lists.map((l) => this.refresh(l.id)));
  }

  remove(id: string): void {
    this.#saved.lists = this.#saved.lists.filter((l) => l.id !== id);
    this.#saved.favorites = this.#saved.favorites.filter((f) => !f.startsWith(`${id}-`));
    this.#saved.recents = this.#saved.recents?.filter((r) => !r.startsWith(`${id}-`));
    this.#channels.delete(id);
    rmSync(this.#copy(id), { force: true });
    this.#save();
  }

  toggleFavorite(id: string): void {
    const { favorites } = this.#saved;
    this.#saved.favorites = favorites.includes(id) ? favorites.filter((f) => f !== id) : [...favorites, id];
    this.#save();
  }

  addRecent(id: string): void {
    const recents = this.#saved.recents ?? [];
    if (recents[0] === id) return;
    this.#saved.recents = [id, ...recents.filter((r) => r !== id)].slice(0, MAX_RECENTS);
    this.#save();
  }

  async #load(list: SavedList): Promise<void> {
    const isNew = !this.#saved.lists.some((l) => l.id === list.id);
    const text = await readSource(list.source);
    const channels = parse(text, list.id);
    // Tolta mentre si scaricava: non deve ricomparire.
    if (!isNew && !this.#saved.lists.some((l) => l.id === list.id)) return;
    writeFileSync(this.#copy(list.id), text);
    this.#channels.set(list.id, channels);
    const updated = { ...list, updatedAt: new Date().toISOString() };
    this.#saved.lists = isNew ? [...this.#saved.lists, updated] : this.#saved.lists.map((l) => (l.id === list.id ? updated : l));
    this.#save();
  }

  async #attempt(run: () => Promise<void>): Promise<string | null> {
    try {
      await run();
      return null;
    } catch (error) {
      logUnexpected('liste', error);
      return error instanceof SourceError ? error.message : 'Non riesco a salvare la lista su questo PC.';
    }
  }

  #copy(id: string): string {
    return join(this.#dir, `${id}.m3u`);
  }

  #save(): void {
    writeJson(this.#file, this.#saved);
    this.#onChange();
  }
}
