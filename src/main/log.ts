// Il registro: cosa è successo e cosa è andato storto, in un file di testo che si apre anche col Blocco note.
// Non ci finiscono mai testi digitati, codici, chiavi o indirizzi.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { LogLine } from '../shared/protocol.ts';

/** Oltre, il file diventa quello vecchio e se ne comincia un altro: in tutto non più del doppio. */
const MAX_BYTES = 2 * 1024 * 1024;
/** Righe tenute a portata di mano, anche di accensioni passate. */
const KEPT = 2000;
const SELDOM_MS = 60_000;
const MAX_LENGTH = 500;
const CLOSED = 'Chiuso';

const lines: LogLine[] = [];
let file: string | null = null;
let size = 0;
let closed = false;

const two = (n: number) => String(n).padStart(2, '0');
function format({ at, bad, area, text }: LogLine): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())} ${bad ? 'ERRORE' : '      '} ${area}: ${text}\n`;
}
function parse(row: string): LogLine | null {
  const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) (ERRORE| {6}) (\w+): (.*)$/.exec(row);
  return m && { at: Date.parse(`${m[1]}T${m[2]}`), bad: m[3] === 'ERRORE', area: m[4]!, text: m[5]! };
}

const HOME = homedir();
/** Via gli indirizzi, che possono contenere chiavi, e il nome dell'utente di Windows. */
export function clean(text: string): string {
  const plain = HOME.length > 3 ? text.replaceAll(HOME, '~') : text;
  return plain.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[indirizzo]').replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
}

/** Che errore è, senza i dati che lo hanno causato. */
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return 'errore sconosciuto';
  // Il messaggio di questi riporta un pezzo di ciò che si stava leggendo.
  if (error instanceof SyntaxError) return 'dati non leggibili';
  const { code, path } = (error.cause instanceof Error ? error.cause : error) as NodeJS.ErrnoException;
  return typeof code === 'string' ? `${code}${path ? ` ${basename(path)}` : ''}` : `${error.name}: ${error.message}`;
}

/** Il punto del programma in cui è successo. */
export const where = (error: unknown) => (error instanceof Error ? (error.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 3).map((l) => l.trim()).join(' ') : '');

export function log(area: string, text: string, bad = false): void {
  if (closed) return;
  const line: LogLine = { at: Date.now(), bad, area, text: clean(text) };
  lines.push(line);
  if (lines.length > KEPT) lines.shift();
  if (!file) return;
  const row = format(line);
  // Se il disco è pieno Streambox deve andare avanti lo stesso.
  try {
    if (size > MAX_BYTES) {
      renameSync(file, oldFile(file));
      size = 0;
    }
    appendFileSync(file, row);
    size += Buffer.byteLength(row);
  } catch { /* resta comunque in memoria */ }
}
const oldFile = (path: string) => path.replace(/\.txt$/, '-vecchio.txt');

const recent = new Map<string, { at: number; more: number }>();
/** Per ciò che può ripetersi a raffica: una riga al minuto, che dice quante ne mancano. */
export function logSeldom(area: string, text: string, bad = false): void {
  const key = `${area} ${text.replace(/\d+/g, '')}`;
  const now = Date.now();
  const last = recent.get(key);
  if (last && now - last.at < SELDOM_MS) { last.more++; return; }
  if (recent.size > 200) recent.clear();
  recent.set(key, { at: now, more: 0 });
  log(area, last?.more ? `${text} (altre volte: ${last.more})` : text, bad);
}

/** Dalla più vecchia. */
export const logLines = (): readonly LogLine[] => lines;

/** Fino a qui le righe restano solo in memoria. */
export function openLog(dir: string): void {
  const path = join(dir, 'registro.txt');
  try {
    mkdirSync(dir, { recursive: true });
    const before = [oldFile(path), path].flatMap((f) => (statSync(f, { throwIfNoEntry: false }) ? readFileSync(f, 'utf8').split('\n') : []))
      .slice(-KEPT).map(parse).filter((l) => l !== null);
    lines.unshift(...before);
    size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
    file = path;
    const last = before.at(-1);
    if (last && !last.text.startsWith(CLOSED)) log('avvio', 'La volta prima si è chiuso di colpo: un errore, o è mancata la corrente.', true);
  } catch (error) {
    log('avvio', `Il registro non si può scrivere: ${describe(error)}`, true);
  }
}

/** Ultima riga: se alla prossima accensione manca, si era chiuso di colpo. */
export function closeLog(why = ''): void {
  log('avvio', why ? `${CLOSED}: ${why}` : CLOSED);
  closed = true;
}
