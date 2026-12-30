// Schermata dei cataloghi, per Film e serie e per Sport: file di locandine che si caricano man mano.
import type { Place, Resume, SourceInfo, Title } from '../shared/protocol.ts';
import { openSection } from './channels.ts';
import { openDetail, resumeVideo } from './detail.ts';
import { plate, tint } from './logo.ts';
import { myServices } from './settings.ts';
import { openSources } from './sources.ts';
import { $, button, currentScreen, onMove, onShow, open, scrollStart, tv } from './ui.ts';

interface Row {
  key: string | null;
  section: HTMLElement;
  strip: HTMLElement;
  titles: (Title | Resume)[];
  state: 'attesa' | 'caricamento' | 'pronta';
  index: number;
  first: number;
}

// Le stesse misure sono in tv.css.
const TILE_VH = 24;
const GAP_VH = 2.2;
const SHELF_VH = 46;
const RESUME = 'Continua a guardare';
const SEARCH_MS = 450;

const form = $<HTMLFormElement>('titoli-form');
const search = $<HTMLInputElement>('titoli-testo');
const typesBox = $('titoli-tipi');
const categoriesBox = $('titoli-categorie');
const shelves = $('scaffali');
const mover = $('scaffali-file');
const ring = $('scaffali-anello');
const title = $('titoli-nome');
const note = $('titoli-nota');

let place: Place = 'film';
let type = '';
/** Vuota: tutte. */
let category = '';
let rows: Row[] = [];
let active = 0;
let failed = 0;
/** Cresce a ogni nuova ricerca: le risposte arrivate tardi si scartano. */
let request = 0;
/** Appena arriva la prima fila il focus ci va da solo, se nel frattempo non si è toccato nulla. */
let arriving = false;

const visible = () => Math.max(2, Math.floor(shelves.clientWidth / (window.innerHeight * (TILE_VH + GAP_VH) / 100)));

// --- File ---

function makeRow(name: string, key: string | null, titles: Row['titles'] = []): Row {
  const section = document.createElement('section');
  const heading = document.createElement('h2');
  heading.textContent = name;
  const strip = document.createElement('div');
  strip.className = 'fila';
  section.append(heading, strip);
  return { key, section, strip, titles, state: key ? 'attesa' : 'pronta', index: 0, first: 0 };
}

function makeTile(item: Title | Resume): HTMLElement {
  const b = button('', () => ('video' in item ? resumeVideo(item) : openDetail(item)));
  b.className = 'riquadro locandina';
  b.dataset.tile = '';
  b.setAttribute('aria-label', item.name);
  b.append(plate({ logo: item.image }, item.name));
  if ('progress' in item) {
    const bar = document.createElement('progress');
    bar.value = item.progress;
    b.append(bar);
  }
  return b;
}

/** Riquadri e immagini si creano solo quando stanno per vedersi. */
function draw(r: Row): void {
  r.index = Math.max(0, Math.min(r.index, r.titles.length - 1));
  r.first = scrollStart(r.first, r.index, visible(), r.titles.length);
  const end = Math.min(r.titles.length, r.first + visible() + 4);
  while (r.strip.children.length < end) r.strip.append(makeTile(r.titles[r.strip.children.length]!));
  r.strip.style.transform = `translateX(${-r.first * (TILE_VH + GAP_VH)}vh)`;
}

function settle(): void {
  active = Math.max(0, Math.min(active, rows.length - 1));
  mover.style.transform = `translateY(${-active * SHELF_VH}vh)`;
  const r = rows[active];
  if (!r) return;
  if (r.titles.length > 0) draw(r);
  ring.style.transform = `translateX(${(r.index - r.first) * (TILE_VH + GAP_VH)}vh)`;
}

function focusTile(row: number, index: number): void {
  active = row;
  const r = rows[row];
  if (!r) return;
  r.index = index;
  settle();
  (r.strip.children[r.index] as HTMLElement | undefined)?.focus({ preventScroll: true });
  fetchNear();
}

/** Si chiedono solo le file vicine a quella scelta. */
function fetchNear(): void {
  for (const r of rows.slice(0, active + 3)) if (r.state === 'attesa') void fetchRow(r, request);
}

async function fetchRow(r: Row, mine: number): Promise<void> {
  r.state = 'caricamento';
  const titles = await tv.getTitles(r.key!, search.value.trim() || undefined, category || undefined);
  if (mine !== request) return;
  r.state = 'pronta';
  if (titles === null) failed++;
  r.titles = titles ?? [];
  if (r.titles.length === 0) {
    // Una fila vuota sparisce: quelle sotto salgono.
    const i = rows.indexOf(r);
    rows.splice(i, 1);
    r.section.remove();
    if (i < active) active--;
  } else draw(r);
  settle();
  if (arriving && rows[0]?.state === 'pronta') {
    arriving = false;
    if (currentScreen() === 'titoli') focusTile(0, 0);
  }
  describe();
  fetchNear();
}

function describe(): void {
  const r = rows[active];
  const onTile = (document.activeElement as HTMLElement | null)?.dataset.tile !== undefined;
  const item = onTile ? r?.titles[r.index] : undefined;
  title.textContent = item?.name ?? '';
  if (item) note.textContent = item.note;
  else if (rows.some((x) => x.state !== 'pronta')) note.textContent = 'Carico…';
  else if (rows.length > 0) note.textContent = '';
  else if (failed > 0) note.textContent = 'Gli add-on non rispondono. Controlla che internet funzioni.';
  else if (search.value.trim()) note.textContent = category ? `Nessun titolo con questo nome in «${category}».` : 'Nessun titolo con questo nome.';
  else if (category) note.textContent = `Nessun titolo in «${category}».`;
  else if (type) note.textContent = 'Questi cataloghi sono vuoti.';
  else if (typesBox.childElementCount === 0) {
    note.textContent = place === 'sport' ? 'Per lo sport serve la tua fonte: premi OK su Fonti e incolla l\'indirizzo dal telefono.' : 'Nessun catalogo: premi OK su Fonti.';
  } else note.textContent = '';
}

// --- Caricamento ---

async function load(): Promise<void> {
  const mine = ++request;
  failed = 0;
  const text = search.value.trim();
  const [types, sources, library] = await Promise.all([tv.getTypes(place), tv.getSources(), tv.getLibrary()]);
  if (mine !== request) return;
  if (!types.some((t) => t.type === type)) type = types[0]?.type ?? '';
  drawTypes(types, sources.filter((s) => s.places.includes(place) && s.kind === 'sito'), place === 'sport' && library.lists.some((l) => l.section === 'sport'));
  const categories = type ? await tv.getCategories(place, type) : [];
  if (mine !== request) return;
  if (!categories.includes(category)) category = '';
  drawCategories(categories);
  const [found, resume] = await Promise.all([
    type ? tv.getShelves(place, type, text !== '', category || undefined) : [],
    place === 'film' && !text && !category ? tv.getResume() : [],
  ]);
  if (mine !== request) return;
  const started = resume.filter((r) => r.type === type);
  rows = [...(started.length > 0 ? [makeRow(RESUME, null, started)] : []), ...found.map((s) => makeRow(s.name, s.key))];
  active = 0;
  mover.replaceChildren(...rows.map((r) => r.section));
  settle();
  if (arriving && rows[0]?.state === 'pronta') {
    arriving = false;
    focusTile(0, 0);
  }
  describe();
  fetchNear();
}

function drawTypes(types: { type: string; name: string }[], sites: SourceInfo[], channels: boolean): void {
  const focused = typesBox.contains(document.activeElement) ? document.activeElement!.textContent : null;
  typesBox.replaceChildren(
    ...(channels ? [button('Canali', () => openSection('sport'))] : []),
    ...types.map((t) => {
      const b = button(t.name, () => {
        if (t.type === type) return;
        type = t.type;
        arriving = true;
        void load();
      });
      b.classList.toggle('scelta', t.type === type);
      return b;
    }),
    ...sites.map((s) => button(s.name, () => tv.openSite(s.id))),
    ...(place === 'film' ? myServices().map((s) => button(s.name, () => tv.openService(s.id))) : []),
  );
  if (currentScreen() !== 'titoli') return;
  const all = [...typesBox.querySelectorAll('button')];
  if (focused) (all.find((b) => b.textContent === focused) ?? all[0] ?? search).focus();
  else if (arriving && !categoriesBox.contains(document.activeElement)) (all.find((b) => b.classList.contains('scelta')) ?? all[0] ?? $('titoli-fonti')).focus();
}

/** Le categorie valgono sia per sfogliare sia per cercare. */
function drawCategories(names: string[]): void {
  const focused = categoriesBox.contains(document.activeElement);
  categoriesBox.replaceChildren(...(names.length > 0 ? ['', ...names] : []).map((name) => {
    const b = button(name || 'Tutte', () => {
      if (name === category) return;
      category = name;
      arriving = true;
      void load();
    });
    b.classList.toggle('scelta', name === category);
    return b;
  }));
  const chosen = categoriesBox.querySelector<HTMLElement>('.scelta');
  if (focused && currentScreen() === 'titoli') (chosen ?? typesBox.querySelector<HTMLElement>('.scelta') ?? search).focus();
  else chosen?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function openTitles(next: Place): void {
  if (next !== place) type = '';
  category = '';
  place = next;
  form.reset();
  $('titoli-titolo').textContent = place === 'film' ? 'Film e serie' : 'Sport';
  rows = [];
  mover.replaceChildren();
  typesBox.replaceChildren();
  categoriesBox.replaceChildren();
  arriving = true;
  open('titoli');
  tint(null);
  void load();
}

$('titoli-fonti').addEventListener('click', () => openSources(place));
tv.onSources(() => { if (currentScreen() === 'fonti') void load(); });
tv.onLibrary(() => { if (currentScreen() === 'fonti') void load(); });

let typing: ReturnType<typeof setTimeout> | undefined;
search.addEventListener('input', () => {
  arriving = false;
  clearTimeout(typing);
  typing = setTimeout(() => void load(), SEARCH_MS);
});
form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (rows[0]?.titles.length) focusTile(0, 0);
});

// --- Focus ---

onMove((from, dir) => {
  if (currentScreen() !== 'titoli') return false;
  arriving = false;
  const r = rows[active];
  if (from.dataset.tile === undefined) {
    const inCategories = categoriesBox.contains(from);
    if (inCategories && dir === 'up') {
      (typesBox.querySelector<HTMLElement>('.scelta') ?? search).focus();
      return true;
    }
    if (dir !== 'down') return false;
    const chosen = categoriesBox.querySelector<HTMLElement>('.scelta');
    if (!inCategories && chosen) {
      chosen.focus();
      return true;
    }
    if (r && r.titles.length > 0) focusTile(active, r.index);
    return true;
  }
  if (!r) return false;
  if (dir === 'left') focusTile(active, r.index - 1);
  else if (dir === 'right') focusTile(active, r.index + 1);
  else if (dir === 'down') {
    if (rows[active + 1]?.titles.length) focusTile(active + 1, rows[active + 1]!.index);
  } else if (active > 0) focusTile(active - 1, rows[active - 1]!.index);
  else (categoriesBox.querySelector<HTMLElement>('.scelta') ?? typesBox.querySelector<HTMLElement>('.scelta') ?? search).focus();
  return true;
});

let color: ReturnType<typeof setTimeout> | undefined;
$('titoli').addEventListener('focusin', (e) => {
  const tile = e.target as HTMLElement;
  // Riquadro scelto con il mouse.
  const row = rows.findIndex((r) => r.strip === tile.parentElement);
  if (row >= 0) {
    active = row;
    rows[row]!.index = [...tile.parentElement!.children].indexOf(tile);
    settle();
  }
  describe();
  clearTimeout(color);
  color = setTimeout(() => {
    if (currentScreen() !== 'titoli') return;
    const item = rows[active]?.titles[rows[active]!.index];
    tint(row >= 0 && item ? { logo: item.image } : null);
  }, 220);
});
window.addEventListener('resize', () => { if (currentScreen() === 'titoli') settle(); });

// Tornando da un film la fila "Continua a guardare" può essere cambiata.
onShow((screen) => {
  if (screen !== 'titoli' || arriving || place !== 'film' || search.value || category) return;
  void tv.getResume().then((resume) => {
    if (currentScreen() !== 'titoli') return;
    const started = resume.filter((r) => r.type === type);
    const old = rows[0]?.key === null ? rows[0] : null;
    if (JSON.stringify(started) === JSON.stringify(old?.titles ?? [])) return;
    const onTile = mover.contains(document.activeElement);
    const chosen = rows[active];
    if (old) { rows.shift(); old.section.remove(); }
    if (started.length > 0) {
      const r = makeRow(RESUME, null, started);
      rows.unshift(r);
      mover.prepend(r.section);
      draw(r);
    }
    active = Math.max(0, chosen === old ? 0 : rows.indexOf(chosen!));
    settle();
    if (onTile && rows[active]) focusTile(active, rows[active]!.index);
  });
});
