// Home: a sinistra le sezioni, a destra i canali e le locandine. Nella fascia in alto, il nome di ciò che è scelto.
import type { ChannelInfo, LibraryInfo, Resume, Title } from '../shared/protocol.ts';
import { openDetail, resumeVideo } from './detail.ts';
import { onAir, onGuide, time } from './guide.ts';
import { plate } from './logo.ts';
import { $, currentScreen, onMove, onShow, scrollStart, show, televideo, tv, type Direction } from './ui.ts';

/** Un canale, oppure un film o una serie: da continuare, o tra quelli del momento. */
type Item = Pick<ChannelInfo, 'id' | 'name' | 'logo'> & { section: ChannelInfo['section'] | 'film'; resume?: Resume; title?: Title };

interface Row {
  section: HTMLElement;
  strip: HTMLElement;
  items: Item[];
  /** Riquadro scelto l'ultima volta e primo visibile a sinistra. */
  index: number;
  first: number;
}

const row = (id: string): Row => ({ section: $(id), strip: $(id).querySelector<HTMLElement>('.fila')!, items: [], index: 0, first: 0 });
const favorites = row('fila-preferiti');
const recents = row('fila-recenti');
const films = row('fila-film');
const rows = [favorites, recents, films];
let active = favorites;

const home = $('home');
const menu = $('menu');
const status = $('home-stato');
const ring = $('anello');
const READY = { tv: 'Premi OK per guardare', sport: 'Premi OK per guardare', radio: 'Premi OK per ascoltare', film: 'Premi OK per continuare' };
/** Nello stile Televideo i film da continuare stanno in cima ai recenti. */
const MAX_RESUMES = 3;
const TELE_ROW_VH = 7.1;
/** Finché non ci sono preferiti si mostrano i primi canali della lista. */
const FIRST_CHANNELS = 12;
const MAX_FILMS = 20;
const POPULAR_MS = 60 * 60_000;
const RETRY_MS = 20_000;

const count = { tv: 0, radio: 0, sport: 0 };
let lastFocus: HTMLElement | null = null;
let lastInMenu: HTMLElement | null = null;

const tilesOf = (r: Row) => r.strip.children as HTMLCollectionOf<HTMLElement>;
const menuItems = () => [...menu.querySelectorAll<HTMLElement>('button:not([hidden])')];
const usable = () => rows.filter((r) => r.items.length > 0);

// --- Focus: una sola cornice che scivola da un riquadro all'altro ---

/** Distanza tra l'inizio di un riquadro e il successivo. */
function stepOf(r: Row): number {
  const [a, b] = tilesOf(r);
  return a && b ? b.offsetLeft - a.offsetLeft : a?.offsetWidth ?? 0;
}

/** Fa scorrere la fila quanto basta e porta la cornice sul riquadro scelto. */
function place(r: Row): void {
  const tiles = tilesOf(r);
  const tile = tiles[r.index];
  if (!tile) return;
  if (televideo()) {
    const box = r.section.clientHeight - r.strip.offsetTop;
    if (box <= 0) return;
    r.first = scrollStart(r.first, r.index, Math.max(2, Math.floor(box / (window.innerHeight * TELE_ROW_VH / 100))), tiles.length);
    r.strip.style.transform = `translateY(${-r.first * TELE_ROW_VH}vh)`;
    return;
  }
  const step = stepOf(r);
  // A schermata nascosta non ci sono misure: si riprova quando compare.
  if (step === 0) return;
  r.first = scrollStart(r.first, r.index, Math.max(2, Math.floor(r.section.clientWidth / step)), tiles.length);
  r.strip.style.transform = `translateX(${-r.first * step}px)`;
  if (r !== active) return;
  ring.classList.toggle('film', r === films);
  ring.style.transform = `translate(${r.section.offsetLeft + tile.offsetLeft - r.first * step}px, ${r.section.offsetTop + r.strip.offsetTop}px)`;
}

function focusTile(r: Row, index: number): void {
  active = r;
  r.index = Math.max(0, Math.min(index, r.items.length - 1));
  place(r);
  tilesOf(r)[r.index]?.focus({ preventScroll: true });
}

const about: Record<string, () => string> = {
  'apri-tv': () => (count.tv ? `${count.tv} canali` : 'Aggiungi la prima lista'),
  'apri-film': () => 'Cataloghi e schede',
  'apri-sport': () => 'Le partite di oggi e dei prossimi giorni',
  'apri-youtube': () => 'Cerca un video dal telefono',
  'apri-radio': () => (count.radio ? `${count.radio} radio` : 'Aggiungi la prima lista'),
  'apri-giochi': () => 'Dal NES alla PlayStation 2, col telefono come controller',
  'apri-browser': () => 'Apre internet sul PC',
  'apri-impostazioni': () => 'Stile, liste, telefoni, Windows',
  spegni: () => 'Spegne la scatoletta',
};

function describe(el: HTMLElement): void {
  const item = el.dataset.tile === undefined ? null : active.items[active.index];
  $('home-nome').textContent = item?.name ?? el.textContent;
  const programme = item && item.section !== 'film' ? onAir(item.id).now : null;
  problem = false;
  status.classList.toggle('in-onda', programme !== null);
  if (programme) {
    // Se non c'è posto si accorcia il titolo, non l'orario.
    const title = document.createElement('span');
    title.textContent = `Adesso: ${programme.title}`;
    status.replaceChildren(title, ` fino alle ${time(programme.end)}`);
  } else status.textContent = item ? item.title?.note ?? READY[item.section] : about[el.id]?.() ?? '';
}
/** Al posto dell'invito c'è scritto perché un canale non si è aperto: resta finché non ci si sposta. */
let problem = false;
onGuide(() => { if (currentScreen() === 'home' && !problem && lastFocus?.dataset.tile !== undefined && home.contains(document.activeElement)) describe(lastFocus); });

home.addEventListener('focusin', (e) => {
  lastFocus = e.target as HTMLElement;
  if (menu.contains(lastFocus)) lastInMenu = lastFocus;
  // Arrivati qui con il mouse o al ritorno da un'altra schermata, la fila va comunque allineata.
  for (const r of rows) {
    const i = [...tilesOf(r)].indexOf(lastFocus);
    if (i >= 0) {
      active = r;
      r.index = i;
      place(r);
    }
  }
  describe(lastFocus);
});

/** Nello stile Televideo le file sono due colonne e il menu sta sotto. */
function moveTelevideo(from: HTMLElement, dir: Direction): boolean {
  const list = usable();
  const r = list.includes(active) ? active : list[0];
  if (from.dataset.tile === undefined) {
    if (dir === 'left' || dir === 'right') return false;
    if (dir === 'up' && r) focusTile(r, r.index);
  } else if (dir === 'up') focusTile(active, active.index - 1);
  else if (dir === 'down') {
    if (active.index < active.items.length - 1) focusTile(active, active.index + 1);
    else menuItems()[0]!.focus();
  } else {
    const next = list[list.indexOf(active) + (dir === 'right' ? 1 : -1)];
    // Si resta alla stessa altezza.
    if (next) focusTile(next, next.first + active.index - active.first);
  }
  return true;
}

onMove((from, dir) => {
  if (currentScreen() !== 'home') return false;
  if (televideo()) return moveTelevideo(from, dir);
  const list = usable();
  if (from.dataset.tile === undefined) {
    const items = menuItems();
    const r = list.includes(active) ? active : list[0];
    if (dir === 'up' || dir === 'down') items[items.indexOf(from) + (dir === 'down' ? 1 : -1)]?.focus();
    else if (dir === 'right' && r) focusTile(r, r.index);
  } else if (dir === 'right') focusTile(active, active.index + 1);
  else if (dir === 'left') {
    if (active.index > 0) focusTile(active, active.index - 1);
    else (lastInMenu && menuItems().includes(lastInMenu) ? lastInMenu : menuItems()[0]!).focus();
  } else {
    const next = list[list.indexOf(active) + (dir === 'down' ? 1 : -1)];
    // Canali e locandine hanno larghezze diverse: si va a quello che sta sotto, non a quello con lo stesso numero.
    if (next) focusTile(next, next.first + Math.round((active.index - active.first) * stepOf(active) / (stepOf(next) || 1)));
  }
  return true;
});

// --- Contenuto ---

/** Dello stesso film cambia solo a che punto si è: il riquadro si rifà. */
const face = (c: Item) => `${c.id} ${c.name} ${c.logo} ${c.resume?.video} ${c.resume?.progress}`;

function fill(r: Row, items: Item[]): void {
  if (items.map(face).join('\n') === r.items.map(face).join('\n')) return;
  const focused = r.strip.contains(document.activeElement);
  const id = r.items[r.index]?.id;
  const existing = new Map(r.items.map((c, i) => [face(c), tilesOf(r)[i]!]));
  r.items = items;
  // I riquadri già pronti si spostano: i loghi non lampeggiano.
  r.strip.replaceChildren(...items.map((c) => existing.get(face(c)) ?? tile(r, c)));
  r.section.hidden = items.length === 0;
  const found = items.findIndex((c) => c.id === id);
  r.index = Math.max(0, found >= 0 ? found : Math.min(r.index, items.length - 1));
  if (focused && items.length > 0) focusTile(r, r.index);
}

function tile(r: Row, item: Item): HTMLElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'riquadro';
  button.dataset.tile = '';
  button.setAttribute('aria-label', item.name);
  // Numero e nome si vedono solo nello stile Televideo, la targhetta solo nell'altro.
  const number = document.createElement('b');
  number.textContent = item.resume ? '>' : String(numbers.get(item.id) ?? '');
  const name = document.createElement('span');
  name.className = 'nome';
  name.textContent = item.name;
  button.append(number, name, plate(item, item.name));
  const { resume, title } = item;
  if (resume) {
    const bar = document.createElement('progress');
    bar.value = resume.progress;
    button.append(bar);
  }
  button.addEventListener('click', () => {
    if (resume) { resumeVideo(resume); return; }
    if (title) { void openDetail(title); return; }
    const ids = r.items.filter((c) => c.section !== 'film').map((c) => c.id);
    tv.play(ids, ids.indexOf(item.id));
  });
  return button;
}

/** Posto del canale nell'elenco della sua sezione. */
let numbers = new Map<string, number>();

let library: LibraryInfo | null = null;
let resumes: Resume[] = [];
let popular: Title[] = [];
let popularAt = -Infinity;
let retry: ReturnType<typeof setTimeout> | undefined;

export function renderHome(next: LibraryInfo): void {
  library = next;
  void updateResumes();
  void updatePopular();
  draw();
}

async function updateResumes(always = false): Promise<void> {
  const found = await tv.getResume();
  if (!always && JSON.stringify(found) === JSON.stringify(resumes)) return;
  resumes = found;
  draw();
}

/** Le locandine del momento, per riempire la fila dei film. All'accensione internet può non esserci ancora: si riprova. */
async function updatePopular(): Promise<void> {
  if (performance.now() - popularAt < POPULAR_MS || televideo() || $('apri-film').hidden) return;
  popularAt = performance.now();
  const [shelf] = await tv.getShelves('film', 'movie', false);
  const found = shelf ? await tv.getTitles(shelf.key) : null;
  if (found?.length) {
    popular = found;
    draw();
    return;
  }
  popularAt = -Infinity;
  clearTimeout(retry);
  retry = setTimeout(() => void updatePopular(), RETRY_MS);
}

function draw(): void {
  if (!library) return;
  const byId = new Map(library.channels.map((c) => [c.id, c]));
  const pick = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  count.tv = count.radio = count.sport = 0;
  numbers = new Map(library.channels.map((c) => [c.id, ++count[c.section]]));
  // Chi ha tolto i film dalla Home non li ritrova qui.
  const withFilms = !$('apri-film').hidden;
  const started = (withFilms ? resumes : []).map((f): Item => ({ id: f.id, name: f.name, logo: f.image, section: 'film', resume: f }));
  const chosen = pick(library.favorites);
  favorites.section.querySelector('h2')!.textContent = chosen.length > 0 || televideo() ? 'Preferiti' : 'Canali';
  if (televideo()) {
    fill(favorites, chosen);
    fill(recents, [...started.slice(0, MAX_RESUMES), ...pick(library.recents)]);
    fill(films, []);
  } else {
    const seen = pick(library.recents);
    // Senza preferiti: gli ultimi visti e poi i primi della lista, tutti in una fila.
    fill(favorites, chosen.length > 0 ? chosen : [...new Set([...seen, ...library.channels.filter((c) => c.section === 'tv').slice(0, FIRST_CHANNELS)])]);
    fill(recents, chosen.length > 0 ? seen : []);
    const others = popular.filter((t) => !started.some((s) => s.id === t.id)).map((t): Item => ({ id: t.id, name: t.name, logo: t.image, section: 'film', title: t }));
    films.section.querySelector('h2')!.textContent = started.length > 0 ? 'Continua a guardare' : 'Film del momento';
    fill(films, withFilms ? [...started, ...others].slice(0, MAX_FILMS) : []);
  }
  $('home-vuota').hidden = favorites.items.length + recents.items.length > 0;
  if (currentScreen() !== 'home') return;
  // Arrivando sulla Home il focus lo rimette la schermata, dov'era.
  if (!lastFocus?.isConnected) land();
  else if (home.contains(document.activeElement) && lastFocus.dataset.tile === undefined) describe(lastFocus);
  for (const r of usable()) place(r);
}

/** Primo arrivo, o riquadro sparito nel frattempo: si parte dal primo canale, se c'è. */
function land(): void {
  const list = usable();
  const r = list.includes(active) ? active : list[0];
  if (r) focusTile(r, r.index);
  else menuItems()[0]!.focus();
}

onShow((screen) => {
  if (screen !== 'home') return;
  // Lo stile, o le voci da mostrare, possono essere cambiati nelle Impostazioni.
  draw();
  void updatePopular();
  // Il punto in cui si è lasciato un film arriva un attimo dopo la sua chiusura.
  for (const ms of [0, 700]) setTimeout(() => void updateResumes(ms === 0), ms);
  for (const r of usable()) place(r);
  if (!lastFocus?.isConnected) land();
  else if (home.contains(document.activeElement)) describe(lastFocus);
});
window.addEventListener('resize', () => { if (currentScreen() === 'home') for (const r of usable()) place(r); });

/** Fine di un video aperto da qui: si torna sull'ultimo canale guardato, con l'eventuale problema al posto dell'invito. */
export function backHome(lastId: string | null, error: string | null): void {
  show('home');
  const i = active.items.findIndex((c) => c.id === lastId);
  if (i >= 0) focusTile(active, i);
  if (!error) return;
  problem = true;
  status.classList.remove('in-onda');
  status.textContent = error;
}
