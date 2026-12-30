// Diagnosi: un controllo di ogni pezzo, detto in italiano, e il riassunto da fotografare per chi aiuta da lontano.
import { statfs } from 'node:fs/promises';
import { release, type, version as osVersion } from 'node:os';
import QRCode from 'qrcode';
import type { Check, CheckState, Diagnosis, LogLine, NetworkState } from '../shared/protocol.ts';
import { log, logLines } from './log.ts';
import { MpvMissing } from './mpv.ts';

const DAY = 86_400_000;
const GB = 1024 ** 3;
/** Le liste si rifanno da sole ogni pochi giorni: oltre, qualcosa non va. */
const OLD_LISTS = 12 * DAY;
const OLD_GUIDE = DAY;
const FAILURES = 7 * DAY;
const MPV_MS = 10_000;
/** Righe del registro mandate alla TV. */
const SHOWN = 200;
const REPORT_ERRORS = 12;
/** Quanto testo sta in un QR che si legge anche dalla foto di una TV. */
export const QR_BYTES = 600;

export interface Parts {
  version: string;
  network: () => Promise<NetworkState>;
  phones: () => { paired: number; connected: number; error: string | null };
  /** La versione di mpv, chiesta a lui: se non parte, si vede. */
  mpv: () => Promise<unknown>;
  lastVideo: () => string | null;
  /** Come va quello che è in onda, o null. Sulla TV la Diagnosi non si apre mentre si guarda, dal telefono sì. */
  onAir: () => Promise<string | null>;
  /** La versione, o null se manca. */
  firefox: () => string | null;
  /** null se la sezione è nascosta. */
  games: () => boolean | null;
  lists: () => { lists: number; channels: number; oldest: number };
  /** null se non ci sono canali che lo possono avere. */
  guide: () => { channels: number; at: number } | null;
  folder: string;
}

const day = (at: number) => new Date(at).toLocaleDateString('it-IT', { day: 'numeric', month: 'numeric' });
const time = (at: number) => new Date(at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
const moment = (at: number) => `${day(at)} ${time(at)}`;

/** Quante volte non si è aperto ogni canale, e l'ultimo motivo. */
export function failingChannels(lines: readonly LogLine[], now = Date.now()): { name: string; times: number; why: string }[] {
  const found = new Map<string, { name: string; times: number; why: string }>();
  for (const { at, bad, area, text } of lines) {
    const cut = text.lastIndexOf(': ');
    if (area !== 'canale' || !bad || now - at > FAILURES || cut < 0) continue;
    const name = text.slice(0, cut);
    found.set(name, { name, times: (found.get(name)?.times ?? 0) + 1, why: text.slice(cut + 2) });
  }
  return [...found.values()].sort((a, b) => b.times - a.times);
}

const NETWORK: Record<NetworkState, [CheckState, string]> = {
  ok: ['ok', 'Funziona'],
  'niente-internet': ['errore', 'Non funziona. Spegni il modem, aspetta un minuto e riaccendilo.'],
  'niente-rete': ['errore', 'Il PC non è collegato alla rete di casa: controlla il cavo e il modem.'],
};

async function video(parts: Parts): Promise<[CheckState, string]> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('tempo scaduto')), MPV_MS); });
    const answer = String(await Promise.race([parts.mpv(), late]));
    const last = parts.lastVideo();
    return ['ok', `mpv ${/\d+(\.\d+)+/.exec(answer)?.[0] ?? 'risponde'}${last ? `. Ultimo: ${last}` : ''}`];
  } catch (error) {
    return ['errore', error instanceof MpvMissing ? 'Manca mpv, il programma che riproduce i video.' : 'mpv, il programma dei video, non risponde.'];
  } finally {
    clearTimeout(timer);
  }
}

async function disk(folder: string): Promise<[CheckState, string]> {
  try {
    const { bavail, bsize } = await statfs(folder);
    const free = bavail * bsize / GB;
    return [free < 1 ? 'errore' : free < 5 ? 'attenzione' : 'ok', `${free < 10 ? free.toFixed(1).replace('.', ',') : Math.round(free)} GB liberi`];
  } catch {
    return ['errore', 'Non si riesce a leggere.'];
  }
}

export async function runChecks(parts: Parts, lines: readonly LogLine[], now = Date.now()): Promise<Check[]> {
  const [network, mpv, onAir, space] = await Promise.all([parts.network(), video(parts), parts.onAir(), disk(parts.folder)]);
  const checks: Check[] = [];
  const add = (name: string, state: CheckState, text: string) => checks.push({ name, state, text });

  add('Internet', ...NETWORK[network]);
  const phones = parts.phones();
  if (phones.error) add('Telefono', 'errore', phones.error);
  else if (phones.connected > 0) add('Telefono', 'ok', phones.connected === 1 ? 'Collegato' : `${phones.connected} collegati`);
  else add('Telefono', 'attenzione', phones.paired ? 'Nessuno collegato in questo momento' : 'Nessuno abbinato');
  add('Video', ...mpv);
  if (onAir) add('In onda', 'ok', onAir);
  const firefox = parts.firefox();
  add('Browser', firefox ? 'ok' : 'errore', firefox ?? 'Manca Firefox: YouTube e gli altri siti non si aprono come dovrebbero.');
  const games = parts.games();
  if (games !== null) add('Giochi', games ? 'ok' : 'attenzione', games ? 'Pronti' : 'Manca RetroArch, il programma dei giochi.');
  const { lists, channels, oldest } = parts.lists();
  if (lists === 0) add('Liste', 'attenzione', 'Nessuna lista: la TV è vuota.');
  else add('Liste', channels === 0 || now - oldest > OLD_LISTS ? 'attenzione' : 'ok', `${channels} canali, la lista più vecchia è del ${day(oldest)}`);
  const guide = parts.guide();
  if (guide) {
    if (guide.at === 0) add('Guida TV', 'attenzione', 'Mai scaricata');
    else add('Guida TV', now - guide.at > OLD_GUIDE ? 'attenzione' : 'ok', `${guide.channels} canali, scaricata il ${day(guide.at)} alle ${time(guide.at)}`);
  }
  const failing = failingChannels(lines, now);
  add('Canali', failing.length ? 'attenzione' : 'ok', failing.length
    ? `${failing.length === 1 ? 'Uno non si è aperto' : `${failing.length} non si sono aperti`} negli ultimi 7 giorni: ${failing.slice(0, 3).map((f) => `${f.name}, ${f.why}${f.times > 1 ? `, ${f.times} volte` : ''}`).join('; ')}`
    : 'Nessuno ha dato errori negli ultimi 7 giorni');
  add('Disco', ...space);
  return checks;
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * Gli errori dal più recente. Lo stesso si scrive una volta, con l'ora dell'ultima.
 * Dei canali dice già il controllo che li riguarda.
 */
function errorRows(lines: readonly LogLine[]): string[] {
  const errors = new Map<string, { at: number; times: number }>();
  for (const { at, bad, area, text } of lines.toReversed()) {
    if (!bad || area === 'canale' || area === 'diagnosi') continue;
    const key = `${area}: ${cut(text, 110)}`;
    const known = errors.get(key);
    if (known) known.times++;
    else errors.set(key, { at, times: 1 });
  }
  return [...errors].map(([what, { at, times }]) => `${moment(at)} ${what}${times > 1 ? ` (x${times})` : ''}`);
}

const MARK: Record<CheckState, string> = { errore: 'NO', attenzione: '!', ok: 'ok' };

/** Il testo che il telefono manda a chi aiuta: qui lo spazio c'è. */
export function fullReport(about: string, checks: Check[], lines: readonly LogLine[], now = Date.now()): string {
  const errors = errorRows(lines).slice(0, REPORT_ERRORS);
  return [
    `${about}, ${moment(now)}`, ...checks.map((c) => `${MARK[c.state]} ${c.name}: ${c.text}`),
    ...(errors.length ? ['', 'Ultimi errori:', ...errors] : []),
  ].join('\n');
}

/** Il testo dentro al QR: prima i guai, poi gli ultimi errori finché ce ne stanno. */
export function summary(about: string, checks: Check[], lines: readonly LogLine[], now = Date.now(), max = QR_BYTES): string {
  const fine = checks.filter((c) => c.state === 'ok').map((c) => c.name);
  let text = [
    `${about}, ${moment(now)}`,
    ...checks.filter((c) => c.state !== 'ok').map((c) => `${MARK[c.state]} ${c.name}: ${cut(c.text, 110)}`),
    ...(fine.length ? [`Ok: ${fine.join(', ')}`] : []),
  ].join('\n');
  for (const row of errorRows(lines)) {
    if (Buffer.byteLength(`${text}\n${row}`) > max) break;
    text += `\n${row}`;
  }
  while (Buffer.byteLength(text) > max) text = text.slice(0, -1);
  return text;
}

function since(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  if (hours >= 48) return `${Math.floor(hours / 24)} giorni`;
  if (hours >= 1) return hours === 1 ? 'un\'ora' : `${hours} ore`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 2 ? 'poco' : `${minutes} minuti`;
}

export async function diagnose(parts: Parts): Promise<Diagnosis> {
  const lines = logLines();
  const checks = await runChecks(parts, lines);
  const wrong = checks.filter((c) => c.state !== 'ok');
  log('diagnosi', wrong.length ? wrong.map((c) => `${c.name}: ${c.text}`).join(' | ') : 'Tutto a posto');
  const system = process.platform === 'win32' ? osVersion() : type();
  const about = `Streambox ${parts.version}, ${system} ${release()}, aperto da ${since(process.uptime())}`;
  const svg = await QRCode.toString(summary(about, checks, lines), { type: 'svg', margin: 2, errorCorrectionLevel: 'L' });
  // Prima quello che non va.
  const sorted = [...checks.filter((c) => c.state === 'errore'), ...checks.filter((c) => c.state === 'attenzione'), ...checks.filter((c) => c.state === 'ok')];
  return {
    about, qr: `data:image/svg+xml,${encodeURIComponent(svg)}`, checks: sorted, report: fullReport(about, sorted, lines),
    lines: lines.slice(-SHOWN).reverse(),
  };
}
