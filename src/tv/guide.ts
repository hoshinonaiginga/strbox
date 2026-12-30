// Il palinsesto: che cosa c'è adesso e dopo su ogni canale. L'ora la conta questa schermata, così non serve chiederlo ogni minuto.
import type { Guide, Programme } from '../shared/protocol.ts';
import { tv } from './ui.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let guide: Guide = {};
const listeners: (() => void)[] = [];

/** Chiamato quando arriva un palinsesto nuovo e a ogni minuto: chi ascolta tocca solo quello che è cambiato. */
export const onGuide = (cb: () => void) => listeners.push(cb);
const tell = () => { for (const cb of listeners) cb(); };

function set(next: Guide): void {
  guide = next;
  tell();
}
tv.onGuide(set);
void tv.getGuide().then(set);

function minute(): void {
  tell();
  setTimeout(minute, MINUTE - Date.now() % MINUTE);
}
setTimeout(minute, MINUTE - Date.now() % MINUTE);

/** Il canale ha ancora qualcosa in programma. */
export const hasGuide = (id: string) => (guide[id]?.at(-1)?.end ?? 0) > Date.now();

/** I programmi da quello che c'è a quell'ora in poi. */
export function programmes(id: string, at = Date.now()): Programme[] {
  const all = guide[id] ?? [];
  const first = all.findIndex((p) => p.end > at);
  return first < 0 ? [] : all.slice(first);
}

/** Il programma prima di quello che c'è a quell'ora. */
export const before = (id: string, at: number): Programme | undefined => guide[id]?.findLast((p) => p.end <= at);

export function onAir(id: string): { now: Programme | null; next: Programme | null } {
  const [first, second] = programmes(id);
  return !first ? { now: null, next: null } : first.start > Date.now() ? { now: null, next: first } : { now: first, next: second ?? null };
}

/** Da 0 a 1. */
export const elapsed = (p: Programme) => Math.min(1, Math.max(0, (Date.now() - p.start) / (p.end - p.start)));

const clock = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat('it-IT', { weekday: 'long' });
export const time = (ms: number) => clock.format(ms);
const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

/** «alle 21:30», «stanotte alle 01:10», «domani alle 08:00», «sabato alle 08:00». */
export function when(ms: number): string {
  // Il giorno che cambia l'ora non dura 24 ore: per questo si arrotonda.
  const days = Math.round((midnight(ms) - midnight(Date.now())) / DAY);
  const night = days === 1 && new Date(ms).getHours() < 5;
  return `${days <= 0 ? '' : night ? 'stanotte ' : days === 1 ? 'domani ' : `${weekday.format(ms)} `}alle ${time(ms)}`;
}

/** Scrive solo se è cambiato: ogni minuto quasi tutto resta com'è. */
export function write(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
