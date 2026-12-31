// Guida TV: una riga per canale. Tutte le righe partono dalla stessa ora, adesso o più tardi; destra e sinistra la spostano.
import type { ChannelInfo, LibraryInfo, Programme } from '../shared/protocol.ts';
import { before, elapsed, hasGuide, onGuide, programmes, time, when, write } from './guide.ts';
import { plate } from './logo.ts';
import { $, currentScreen, nav, onMove, onShow, open, scrollStart, show, televideo, tv } from './ui.ts';

const EXTRA_ROWS = 2;
/** Programmi visibili in ogni riga. */
const CELLS = 3;

const viewport = $('guida-elenco');
const box = $('guida-righe');
const message = $('guida-messaggio');

let library: LibraryInfo = { lists: [], channels: [], favorites: [], recents: [] };
let channels: ChannelInfo[] = [];
let index = 0;
let top = 0;
/** L'ora da cui partono le righe; null è adesso. */
let from: number | null = null;

interface Row { element: HTMLElement; first: HTMLButtonElement; bar: HTMLProgressElement; cells: { time: HTMLElement; title: HTMLElement }[] }
const rows = new Map<number, Row>();

// La stessa misura è in tv.css.
const rowVh = () => (televideo() ? 10 : 13);

/** Prima i preferiti, poi gli altri nell'ordine della lista; solo i canali di cui si sa qualcosa. */
function pick(): ChannelInfo[] {
  const known = library.channels.filter((c) => c.section === 'tv' && hasGuide(c.id));
  const byId = new Map(known.map((c) => [c.id, c]));
  return [...new Set([...library.favorites.flatMap((id) => byId.get(id) ?? []), ...known])];
}

const chosen = (): Programme | undefined => programmes(channels[index]?.id ?? '', from ?? undefined)[0];

function makeRow(i: number): Row {
  const channel = channels[i]!;
  const element = document.createElement('div');
  element.className = 'guida-riga';
  element.style.top = `${i * rowVh()}vh`;
  const name = document.createElement('span');
  name.className = 'nome';
  name.textContent = channel.name;
  const first = document.createElement('button');
  first.type = 'button';
  first.addEventListener('click', () => {
    message.textContent = '';
    tv.play(channels.map((c) => c.id), i);
  });
  const bar = document.createElement('progress');
  const parts = Array.from({ length: CELLS }, (_, n) => {
    const cell = n === 0 ? first : document.createElement('div');
    cell.classList.add('programma');
    const [hour, title] = [document.createElement('small'), document.createElement('span')];
    cell.append(hour, title);
    return { cell, time: hour, title };
  });
  first.append(bar);
  element.append(plate(channel, channel.name), name, ...parts.map((p) => p.cell));
  return { element, first, bar, cells: parts };
}

function fill(i: number, row: Row): void {
  const list = programmes(channels[i]!.id, from ?? undefined);
  row.cells.forEach((cell, n) => {
    const p = list[n];
    write(cell.time, p ? time(p.start) : '');
    write(cell.title, p?.title ?? (n === 0 ? 'Non ancora annunciato' : ''));
  });
  const now = list[0] && list[0].start <= Date.now() ? list[0] : null;
  row.bar.hidden = !now;
  if (now) row.bar.value = elapsed(now);
}

function draw(): void {
  const page = Math.max(1, Math.floor(viewport.clientHeight / (window.innerHeight * rowVh() / 100)));
  index = Math.max(0, Math.min(index, channels.length - 1));
  top = scrollStart(top, index, page, channels.length);
  box.style.transform = `translateY(${-top * rowVh()}vh)`;
  const [start, end] = [Math.max(0, top - EXTRA_ROWS), Math.min(channels.length, top + page + 1 + EXTRA_ROWS)];
  for (const [i, row] of rows) {
    if (i >= start && i < end) continue;
    row.element.remove();
    rows.delete(i);
  }
  for (let i = start; i < end; i++) {
    if (!rows.has(i)) {
      rows.set(i, makeRow(i));
      box.append(rows.get(i)!.element);
    }
    fill(i, rows.get(i)!);
  }
  describe();
}

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

function describe(): void {
  const channel = channels[index];
  const p = chosen();
  const now = p !== undefined && p.start <= Date.now();
  write($('guida-ora'), from === null ? 'Adesso' : capital(when(from)));
  write($('guida-nome'), p?.title ?? channel?.name ?? '');
  write($('guida-nota'), !channel ? '' : [channel.name, p && (now ? `Adesso, fino alle ${time(p.end)}` : `${capital(when(p.start))}, fino alle ${time(p.end)}`), p?.note].filter(Boolean).join(' · '));
  write($('guida-trama'), p?.description ?? '');
}

function focusRow(i: number): void {
  index = i;
  draw();
  rows.get(index)?.first.focus({ preventScroll: true });
}

/** Passa al programma dopo, o torna a quello prima, del canale scelto: le altre righe vanno alla stessa ora. */
function shift(step: 1 | -1): void {
  const { id } = channels[index]!;
  const at = from ?? Date.now();
  const target = step > 0 ? programmes(id, at)[1] : before(id, at);
  if (!target && (step > 0 || from === null)) return;
  const next = target && target.start > Date.now() ? target.start : null;
  if (next === from) return;
  from = next;
  draw();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || televideo()) return;
  for (const { cells } of rows.values()) {
    for (const { time: hour, title } of cells) for (const el of [hour, title]) el.animate([{ transform: `translateX(${step * 3}vh)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 160, easing: 'ease-out' });
  }
}

onMove((_from, dir) => {
  if (currentScreen() !== 'guida' || channels.length === 0) return false;
  if (dir === 'up' || dir === 'down') focusRow(Math.max(0, Math.min(index + (dir === 'down' ? 1 : -1), channels.length - 1)));
  else shift(dir === 'right' ? 1 : -1);
  return true;
});

const button = $('apri-guida');
const showButton = () => { button.hidden = channels.length === 0 || document.body.dataset.sezione !== 'tv'; };

/** Canali o palinsesto cambiati: si resta sullo stesso canale. */
function refresh(): void {
  const next = pick();
  if (from !== null && from <= Date.now()) from = null;
  const same = next.length === channels.length && next.every((c, i) => { const o = channels[i]!; return c.id === o.id && c.name === o.name && c.logo === o.logo; });
  if (!same) {
    const id = channels[index]?.id;
    channels = next;
    index = Math.max(0, channels.findIndex((c) => c.id === id));
    clear();
  }
  showButton();
  if (currentScreen() !== 'guida') return;
  if (channels.length === 0) nav('back');
  else if (same) draw();
  else focusRow(index);
}
onGuide(refresh);

function clear(): void {
  rows.clear();
  box.replaceChildren();
}

export function renderListings(next: LibraryInfo): void {
  library = next;
  refresh();
}

/** Si riparte sempre da adesso, dal canale scelto l'ultima volta. */
export function openListings(): void {
  from = null;
  message.textContent = '';
  open('guida');
}

onShow((screen) => {
  if (screen === 'canali') showButton();
  if (screen !== 'guida') return;
  // Lo stile può essere cambiato: le righe si rifanno.
  clear();
  focusRow(index);
});

/** Fine di un canale aperto da qui: si torna dov'era la guida, o su quello che c'è adesso se nel frattempo si è cambiato canale. */
export function backToListings(lastId: string | null, error: string | null): void {
  const i = channels.findIndex((c) => c.id === lastId);
  if (i >= 0 && i !== index) {
    index = i;
    from = null;
  }
  show('guida');
  message.textContent = error ?? '';
}
