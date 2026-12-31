// Giochi: l'elenco dei file nella cartella "giochi" e RetroArch che li apre. Giochi e BIOS li mette Riccardo.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, sep } from 'node:path';
import { CONSOLE_IDS, CONSOLES, PAD, padBit, type ConsoleId, type PadKey } from '../shared/consoles.ts';
import type { ConsoleInfo, GameInfo, GamesInfo, Key, Playing } from '../shared/protocol.ts';
import type { InputDriver } from './input.ts';
import { describe, log } from './log.ts';
import { CORES, corePath, findRetroArch, prepareRetroArch } from './retroarch.ts';
import { isObject, readJson, writeJson } from './settings.ts';

/** Quanto si aspetta che RetroArch si chiuda da solo, scrivendo i salvataggi, prima di chiuderlo noi. */
const CLOSE_MS = 8000;
/** Chiuso da sé entro questo tempo, il gioco non è mai partito. */
const START_MS = 10_000;
/** Un tocco dal telecomando dura quanto basta perché il gioco lo veda. */
const TAP_MS = 80;

/** Dischi in più file: questi elencano gli altri, che da soli non si aprono. */
const INDEXES = ['.m3u', '.cue', '.gdi'];
const ARROWS = new Set<Key>(['up', 'down', 'left', 'right']);

export interface GamesOptions {
  appDir: string;
  dataDir: string;
  input: Pick<InputDriver, 'pad'>;
  /** Un gioco si è aperto o chiuso. */
  onChange: () => void;
  onClosed: (error: string | null) => void;
}

interface Run {
  game: GameInfo;
  child: ChildProcess;
  since: number;
  closing: boolean;
}

/** Nomi che dicono solo che cos'è il file: il gioco è scritto sulla cartella. */
const NAMELESS = /^(disc|disk|disco|cd|eboot|game|gioco|track|image|gdi)[\s\d]*$/i;

/** "Sonic_Adventure (Europe) (En,Fr) [!].gdi" diventa "Sonic Adventure". */
export const gameName = (file: string): string => clean(basename(file, extname(file)));

function clean(name: string): string {
  const full = name.replaceAll('_', ' ');
  return full.replace(/\s*(\([^)]*\)|\[[^\]]*\])/g, '').trim() || full;
}

/** I file di una console che sono giochi, senza i pezzi dei dischi. */
async function filesOf(root: string, console: ConsoleId): Promise<string[]> {
  const folder = join(root, CONSOLES[console].name);
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const files = entries.filter((e) => e.isFile() && CORES[console].files.includes(extname(e.name).slice(1).toLowerCase())).map((e) => join(e.parentPath, e.name));
  const parts = new Set<string>();
  for (const index of files.filter((f) => INDEXES.includes(extname(f).toLowerCase()))) {
    const bytes = await readFile(index).catch(() => Buffer.alloc(0));
    // I file vecchi non sono in UTF-8, e un accento non si ritroverebbe.
    const text = (bytes.toString('utf8').includes('\uFFFD') ? bytes.toString('latin1') : bytes.toString('utf8')).toLowerCase();
    for (const f of files) if (f !== index && dirname(f) === dirname(index) && text.includes(basename(f).toLowerCase())) parts.add(f);
  }
  return files.filter((f) => !parts.has(f));
}

export class Games {
  #o: GamesOptions;
  #root: string;
  #lightFile: string;
  #light: string[];
  #games = new Map<string, GameInfo>();
  #run: Run | null = null;
  #held = 0;

  constructor(options: GamesOptions) {
    this.#o = options;
    // `STREAMBOX_GAMES` serve alle prove.
    this.#root = process.env.STREAMBOX_GAMES || join(options.appDir, 'giochi');
    this.#lightFile = join(options.dataDir, 'giochi.json');
    this.#light = readJson<{ light: string[] }>(this.#lightFile, { light: [] }, (d) => isObject(d) && Array.isArray(d.light)).light;
  }

  get isOpen(): boolean {
    return this.#run !== null;
  }

  /** Il gioco aperto, da cui il telefono sceglie il controller. */
  get playing(): Playing | null {
    return this.#run && !this.#run.closing ? { name: this.#run.game.name, console: this.#run.game.console } : null;
  }

  async list(): Promise<GamesInfo> {
    const found = await Promise.all(CONSOLE_IDS.map(async (console) => {
      const files = await filesOf(this.#root, console);
      const inside = (file: string) => dirname(file) !== join(this.#root, CONSOLES[console].name);
      const folderName = (file: string) => clean(basename(dirname(file)));
      const names = files.map((f) => (inside(f) && NAMELESS.test(gameName(f)) ? folderName(f) : gameName(f)));
      /** Due versioni dello stesso gioco: si vede il nome intero, altrimenti sembrerebbero uguali. Se lo è anche quello, la cartella. */
      const distinct = (file: string, name: string) => {
        if (names.filter((n) => n === name).length === 1) return name;
        const same = files.filter((f) => basename(f) === basename(file)).length > 1;
        return same && inside(file) ? basename(dirname(file)) : basename(file, extname(file));
      };
      return files.map((file, i): GameInfo => {
        const id = file.slice(this.#root.length + 1).split(sep).join('/');
        return {
          id, console,
          name: distinct(file, names[i]!),
          light: CORES[console].light ? this.#light.includes(id) : null,
        };
      }).sort((a, b) => a.name.localeCompare(b.name, 'it', { numeric: true }));
    }));
    const games = found.flat();
    this.#games = new Map(games.map((g) => [g.id, g]));
    const exe = findRetroArch(this.#o.appDir);
    const consoles = Object.fromEntries(CONSOLE_IDS.map((console): [ConsoleId, ConsoleInfo] => [console, {
      folder: join(this.#root, CONSOLES[console].name), files: CORES[console].files, emulator: exe !== null && existsSync(corePath(exe, console)), bios: this.#missingBios(console),
    }])) as GamesInfo['consoles'];
    return { ready: exe !== null, games, consoles };
  }

  /** Dove va messo il BIOS di questa console, se senza non parte e non c'è. */
  #missingBios(console: ConsoleId): string | null {
    const { bios } = CORES[console];
    const folder = bios && join(this.#root, 'BIOS', bios);
    return folder && !hasFiles(folder) ? folder : null;
  }

  /** Restituisce il motivo per cui il gioco non si può aprire, o null. */
  play(id: string): string | null {
    const game = this.#games.get(id);
    if (!game) return 'Questo gioco non c\'è più.';
    if (this.#run) return 'Aspetta che si chiuda il gioco di prima.';
    const exe = findRetroArch(this.#o.appDir);
    const console = CONSOLES[game.console].name;
    if (!exe || !existsSync(corePath(exe, game.console))) return `Manca il programma che fa girare i giochi per ${console}.`;
    const file = join(this.#root, ...id.split('/'));
    if (!existsSync(file)) return 'Questo gioco non c\'è più.';
    const missing = this.#missingBios(game.console);
    if (missing) return `Per ${console} serve il BIOS della console: mettilo in ${missing}`;

    // Ogni gioco salva in una cartella come la sua: due console possono avere giochi con lo stesso nome.
    const saves = join(this.#root, 'Salvataggi', ...dirname(id).split('/'));
    let child: ChildProcess;
    try {
      child = spawn(exe, prepareRetroArch(exe, game.console, this.#light.includes(id), file, { work: join(this.#o.dataDir, 'giochi'), bios: join(this.#root, 'BIOS'), saves }), { cwd: dirname(exe), stdio: 'ignore' });
    } catch (error) {
      log('giochi', `RetroArch non parte: ${describe(error)}`, true);
      return 'Non riesco ad avviare i giochi: controlla che sul disco del PC ci sia spazio.';
    }
    const run: Run = { game, child, since: Date.now(), closing: false };
    this.#run = run;
    log('giochi', `${game.name}, ${console}: si apre`);
    child.once('error', (error) => {
      log('giochi', `RetroArch non parte: ${describe(error)}`, true);
      this.#gone(run, true);
    });
    child.once('exit', (code, signal) => {
      const failed = !run.closing && (code !== 0 || Date.now() - run.since < START_MS);
      log('giochi', `${game.name}: ${failed ? `si è chiuso da solo dopo ${Math.round((Date.now() - run.since) / 1000)} secondi (${signal ?? `codice ${code}`})` : 'chiuso'}`, failed);
      this.#gone(run, failed);
    });
    this.#o.onChange();
    return null;
  }

  close(): void {
    const run = this.#run;
    if (!run || run.closing) return;
    this.pad(0);
    run.closing = true;
    this.#o.onChange();
    this.#end(run, false);
    setTimeout(() => { if (this.#run === run) this.#end(run, true); }, CLOSE_MS).unref();
  }

  /** Tasti del controller tenuti giù in questo momento, un bit ciascuno. */
  pad(held: number): void {
    if (!this.playing) return;
    for (const key of PAD) {
      const bit = padBit(key);
      if ((held & bit) !== (this.#held & bit)) this.#o.input.pad(key, (held & bit) !== 0);
    }
    this.#held = held;
  }

  /** Tasti del telecomando. Falso per quelli che non riguardano il gioco, come il volume. */
  key(key: Key): boolean {
    if (!this.#run || key.startsWith('volume') || key === 'mute') return false;
    if (key === 'back') this.close();
    else if (ARROWS.has(key)) this.#tap(key as PadKey);
    else if (key === 'ok') this.#tap(CONSOLES[this.#run.game.console].pad.ok);
    else if (key === 'playPause') this.#tap('start');
    return true;
  }

  toggleLight(id: string): void {
    this.#light = this.#light.includes(id) ? this.#light.filter((l) => l !== id) : [...this.#light, id];
    writeJson(this.#lightFile, { light: this.#light });
  }

  #tap(key: PadKey): void {
    if (!this.playing || this.#held & padBit(key)) return;
    this.#o.input.pad(key, true);
    setTimeout(() => { if (!(this.#held & padBit(key))) this.#o.input.pad(key, false); }, TAP_MS);
  }

  #end(run: Run, force: boolean): void {
    // Senza /F Windows chiede alla finestra di chiudersi, come cliccando sulla X.
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(run.child.pid), ...(force ? ['/T', '/F'] : [])], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
    else run.child.kill(force ? 'SIGKILL' : 'SIGTERM');
  }

  #gone(run: Run, failed: boolean): void {
    if (this.#run !== run) return;
    this.pad(0);
    this.#run = null;
    this.#held = 0;
    this.#o.onChange();
    this.#o.onClosed(failed ? `«${run.game.name}» non parte. Il file può essere rovinato, o di un tipo che l'emulatore non legge.` : null);
  }
}

function hasFiles(dir: string): boolean {
  try {
    return readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}
