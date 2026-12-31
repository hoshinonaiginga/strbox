// Film ed episodi lasciati a metà, per ripartire da dove si era.
import type { Resume, Title } from '../shared/protocol.ts';
import { readJson, writeJson } from './settings.ts';

const MAX = 30;
/** Sotto il minuto non si è davvero iniziato; oltre il 95% restano solo i titoli di coda. */
const MIN_SECONDS = 60;
const DONE = 0.95;

interface Entry extends Title {
  video: string;
  position: number;
  duration: number;
}

export class Progress {
  #file: string;
  #entries: Entry[];

  constructor(file: string) {
    this.#file = file;
    this.#entries = readJson(file, [], Array.isArray);
  }

  /** Secondi da cui ripartire, un poco prima del punto in cui si era smesso. */
  position(video: string): number {
    const e = this.#entries.find((x) => x.video === video);
    return e ? Math.max(0, Math.floor(e.position) - 5) : 0;
  }

  /** Una voce per titolo: di una serie vale l'ultimo episodio guardato, e quando finisce quello dopo (`next`). */
  mark(title: Title, video: string, position: number, duration: number, next: string | null = null): void {
    const others = this.#entries.filter((e) => e.video !== video);
    const done = duration > 0 && position / duration >= DONE;
    const started = position >= MIN_SECONDS;
    // L'episodio che aspetta il suo turno resta in elenco anche se lo si è aperto per un attimo.
    if (!started && !done && !this.#entries.some((e) => e.video === video && e.position > 0)) return;
    const entry = done ? next && { ...title, video: next, position: 0, duration: 0 } : started && { ...title, video, position, duration };
    this.#entries = [...(entry ? [entry] : []), ...others.filter((e) => !entry || e.id !== title.id)].slice(0, MAX);
    writeJson(this.#file, this.#entries);
  }

  list(): Resume[] {
    return this.#entries.map(({ type, id, name, image, wide, note, video, position, duration }) => ({
      // Le voci salvate prima della 1.7 non hanno l'immagine larga.
      type, id, name, image, wide: wide ?? null, note, video, progress: duration > 0 ? position / duration : 0,
    }));
  }
}
