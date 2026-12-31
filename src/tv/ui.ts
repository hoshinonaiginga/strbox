// Schermate, focus e tasti: la base comune a tutta l'interfaccia TV.
import type { NavAction, Style, TvApi } from '../shared/protocol.ts';

export const tv = (window as unknown as { streambox: TvApi }).streambox;
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export type ScreenId = 'home' | 'canali' | 'guida' | 'liste' | 'titoli' | 'scheda' | 'link' | 'partite' | 'partita' | 'youtube' | 'giochi' | 'impostazioni' | 'servizi' | 'spegnimento' | 'fonti' | 'telefoni' | 'diagnosi' | 'registro' | 'video';
export type Direction = 'up' | 'down' | 'left' | 'right';

/** Dove porta Indietro. */
const parent: Partial<Record<ScreenId, ScreenId>> = {
  canali: 'home', guida: 'canali', titoli: 'home', youtube: 'home', giochi: 'home', partite: 'home', partita: 'partite', impostazioni: 'home', spegnimento: 'home', telefoni: 'impostazioni', servizi: 'impostazioni', diagnosi: 'impostazioni', registro: 'diagnosi', link: 'scheda',
};

let screen: ScreenId = 'home';
/** Ultimo elemento a fuoco di ogni schermata, per ritrovarlo tornando indietro. */
const remembered = new Map<ScreenId, HTMLElement>();
const showListeners: ((screen: ScreenId) => void)[] = [];
/** Movimenti, o Indietro, che una parte della schermata gestisce da sé; vero se ci ha pensato lei. */
const movers: ((from: HTMLElement, dir: Direction) => boolean)[] = [];
const backs: (() => boolean)[] = [];

export const currentScreen = () => screen;
export const onShow = (cb: (screen: ScreenId) => void) => showListeners.push(cb);
export const onMove = (cb: (from: HTMLElement, dir: Direction) => boolean) => movers.push(cb);
export const onBack = (cb: () => boolean) => backs.push(cb);

const visible = (e: HTMLElement) => e.isConnected && e.offsetParent !== null;
const focusables = () => [...$(screen).querySelectorAll<HTMLElement>('button, input')].filter(visible);

export function restoreFocus(): void {
  const last = remembered.get(screen);
  (last && visible(last) ? last : focusables()[0])?.focus();
}

export function show(next: ScreenId): void {
  screen = next;
  // Ogni schermata ha il suo colore di fondo.
  document.body.dataset.schermo = next;
  for (const s of document.querySelectorAll<HTMLElement>('.screen')) s.hidden = s.id !== next;
  for (const cb of showListeners) cb(next);
  // Chi ascolta può aver già scelto dove mettere il focus.
  if (!$(screen).contains(document.activeElement)) restoreFocus();
}

/** Per le schermate raggiungibili da più punti: Indietro torna da dove si è arrivati. */
export function open(next: ScreenId): void {
  parent[next] = screen;
  show(next);
}

/** Primo elemento visibile di un elenco che scorre: chi è scelto resta in vista, con un elemento di margine. */
export const scrollStart = (first: number, index: number, visible: number, total: number) =>
  Math.max(0, Math.min(Math.max(index - visible + 2, Math.min(first, index - 1)), total - visible));

export const style = () => document.documentElement.dataset.stile as Style;
export const televideo = () => style() === 'televideo';

export function button(label: string, click: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', click);
  return b;
}

export const SURE = 'Sicuro? Premi ancora OK';
/** Due OK attaccati sono uno solo premuto male. */
const DOUBLE_MS = 400;
/** Per i pulsanti che cancellano o chiudono: il primo OK chiede, il secondo fa. Spostandosi la domanda sparisce. */
export function careful(label: string, question: string, act: () => void): HTMLButtonElement {
  let asked = 0;
  const b = button(label, () => {
    if (!asked) {
      asked = performance.now();
      b.textContent = question;
    } else if (performance.now() - asked > DOUBLE_MS) act();
  });
  b.addEventListener('blur', () => { asked = 0; b.textContent = label; });
  return b;
}

/** Elemento più vicino nella direzione scelta: lo spostamento laterale pesa di più. */
function neighbour(from: HTMLElement, dir: Direction): HTMLElement | null {
  const a = from.getBoundingClientRect();
  const horizontal = dir === 'left' || dir === 'right';
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of focusables()) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const ahead = { up: a.top - b.bottom, down: b.top - a.bottom, left: a.left - b.right, right: b.left - a.right }[dir];
    if (ahead < -1) continue;
    const aside = horizontal
      ? Math.max(0, b.top - a.bottom, a.top - b.bottom)
      : Math.max(0, b.left - a.right, a.left - b.right);
    if (horizontal && aside > 0) continue;
    const centre = horizontal ? Math.abs(a.top + a.bottom - b.top - b.bottom) : Math.abs(a.left - b.left);
    const score = ahead * 4 + aside * 8 + centre / 100;
    if (score < bestScore) {
      best = el;
      bestScore = score;
    }
  }
  return best;
}

export function nav(action: NavAction): void {
  const active = document.activeElement;
  const current = active instanceof HTMLElement && $(screen).contains(active) ? active : null;
  switch (action) {
    case 'home':
      show('home');
      break;
    case 'back':
      if (!backs.some((back) => back()) && parent[screen]) show(parent[screen]!);
      break;
    case 'ok':
      if (!current) restoreFocus();
      else if (current instanceof HTMLInputElement) current.form?.requestSubmit();
      else current.click();
      break;
    default:
      if (!current) restoreFocus();
      else if (!movers.some((move) => move(current, action))) neighbour(current, action)?.focus();
  }
}

// Tastiera fisica: stesse azioni. In un campo, sinistra e destra muovono il cursore.
const PHYSICAL: Record<string, NavAction> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Escape: 'back', BrowserBack: 'back', BrowserHome: 'home',
};
document.addEventListener('keydown', (e) => {
  if (screen === 'video') {
    const action = e.key === 'Enter' ? 'ok' : e.key === ' ' || e.key === 'MediaPlayPause' ? 'playPause' : PHYSICAL[e.key];
    e.preventDefault();
    if (action) tv.playerKey(action);
    if (action === 'home') show('home');
    return;
  }
  const action = PHYSICAL[e.key];
  if (!action || e.isComposing) return;
  if ((action === 'left' || action === 'right') && e.target instanceof HTMLInputElement) return;
  e.preventDefault();
  nav(action);
});

document.addEventListener('focusin', (e) => {
  const el = e.target as HTMLElement;
  remembered.set(screen, el);
  // Riquadri e locandine li spostano le loro schermate.
  if (el.dataset.tile === undefined) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});

// Un clic sullo sfondo non deve far sparire il focus.
document.addEventListener('mousedown', (e) => {
  if (!(e.target as Element).closest('button, input')) e.preventDefault();
});
