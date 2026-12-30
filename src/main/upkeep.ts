// Liste sempre fresche: gli indirizzi dei canali cambiano, e chi guarda la TV non deve pensarci.
// Rifà quelle preparate da "strumenti" quando nessuno guarda; se sono molto vecchie, piano piano anche mentre si guarda.
// Allo stesso modo controlla se c'è un Firefox più nuovo.
import { fork } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { log } from './log.ts';

const TOOLS: Record<string, string[]> = { 'italia.m3u': ['canali', 'italia'], 'mondo.m3u': ['canali', 'mondo'], 'radio.m3u': ['radio'], 'application.ini': ['firefox'] };
const HOUR = 3_600_000;
/** Età da cui rifarla a TV ferma, e da cui non si aspetta più. */
const OLD = 72 * HOUR;
const VERY_OLD = 240 * HOUR;
/** Da quanto non si guarda nulla prima di occupare la rete. */
const QUIET = 120_000;
/** Dopo un tentativo andato male. */
const RETRY = 6 * HOUR;

export interface Job {
  /** Vero se la lista è stata rifatta. */
  done: Promise<boolean>;
  stop(): void;
}

export interface UpkeepOptions {
  lists: () => { id: string; source: string }[];
  /** Vero mentre si guarda o si ascolta qualcosa. */
  busy: () => boolean;
  refresh: (id: string) => Promise<unknown>;
  start: (tool: string, args: string[]) => Job;
}

export class Upkeep {
  #o: UpkeepOptions;
  #job: { job: Job; gentle: boolean } | null = null;
  #quietSince: number | null = null;
  #tried = new Map<string, number>();
  /** Liste che qualcuno ha chiesto di rifare subito, qualunque età abbiano. */
  #asked = new Set<string>();

  constructor(options: UpkeepOptions) {
    this.#o = options;
  }

  /** Rifà tutte le liste, una alla volta, anche mentre si guarda. */
  redo(): void {
    this.#asked = new Set(this.#o.lists().map(({ id }) => id).filter((id) => id !== 'firefox'));
    this.tick();
  }

  /** Da chiamare ogni tanto; qui dentro si decide se è il momento. */
  tick(now = Date.now()): void {
    const busy = this.#o.busy();
    this.#quietSince = busy ? null : this.#quietSince ?? now;
    if (this.#job) {
      if (busy && !this.#job.gentle) this.stop();
      return;
    }
    const quiet = this.#quietSince !== null && now - this.#quietSince >= QUIET;
    const next = this.#o.lists().flatMap(({ id, source }) => {
      const cut = Math.max(source.lastIndexOf('/'), source.lastIndexOf('\\'));
      const tool = TOOLS[source.slice(cut + 1).toLowerCase()];
      // Firefox si cambia solo da fermo: mentre si guarda peserebbe sulla rete, e potrebbe essere aperto.
      if (!tool || (tool[0] === 'firefox' && !quiet) || (!this.#asked.has(id) && now - (this.#tried.get(id) ?? -Infinity) < RETRY)) return [];
      const made = statSync(source, { throwIfNoEntry: false })?.mtimeMs;
      if (made === undefined) return [];
      const age = this.#asked.has(id) ? Infinity : now - made;
      return age > (quiet ? OLD : VERY_OLD) ? [{ id, tool, age, folder: source.slice(0, cut) }] : [];
    }).sort((a, b) => b.age - a.age)[0];
    if (!next) return;

    const asked = this.#asked.delete(next.id);
    const gentle = !quiet;
    const [tool, ...args] = next.tool;
    const job = this.#o.start(tool!, [...args, `--cartella=${next.folder}`, ...(gentle ? ['--piano'] : [])]);
    const current = { job, gentle };
    this.#job = current;
    this.#tried.set(next.id, now);
    void job.done.then(async (ok) => {
      // Interrotta da chi si è messo a guardare: non conta come tentativo.
      if (this.#job !== current) {
        this.#tried.delete(next.id);
        if (asked) this.#asked.add(next.id);
        return;
      }
      if (ok) await this.#o.refresh(next.id);
      this.#job = null;
    });
  }

  stop(): void {
    this.#job?.job.stop();
    this.#job = null;
  }
}

/** Lancia uno strumento con lo stesso Electron dell'app, che fa da Node: sul PC non serve altro. */
export function startTool(dir: string): UpkeepOptions['start'] {
  return (tool, args) => {
    const child = fork(join(dir, `${tool}.mjs`), args, {
      execPath: process.execPath, execArgv: [], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const name = [tool, ...args.filter((a) => !a.startsWith('--'))].join(' ');
    /** L'ultima cosa che ha detto: se non riesce, è il motivo. */
    let said = '';
    for (const output of [child.stdout, child.stderr]) output?.setEncoding('utf8').on('data', (text: string) => { said = `${said}${text}`.slice(-400); });
    let stopped = false;
    log('strumenti', `${name}: comincia`);
    const done = new Promise<boolean>((resolve) => {
      child.once('error', () => resolve(false));
      child.once('exit', (code) => {
        if (stopped) log('strumenti', `${name}: interrotto, si sta usando la TV`);
        else log('strumenti', code === 0 ? `${name}: fatto` : `${name}: non riuscito. ${said.trim().split('\n').at(-1)}`, code !== 0);
        resolve(code === 0);
      });
    });
    return { done, stop: () => { stopped = true; if (child.connected) child.disconnect(); } };
  };
}
