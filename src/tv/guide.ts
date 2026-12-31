// Il palinsesto: che cosa c'è adesso e dopo su ogni canale. L'ora la conta questa schermata, così non serve chiederlo ogni minuto.
import type { Guide, Programme } from '../shared/protocol.ts';
import { tv } from './ui.ts';

const MINUTE = 60_000;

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

/** Scrive solo se è cambiato: ogni minuto quasi tutto resta com'è. */
export function write(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
