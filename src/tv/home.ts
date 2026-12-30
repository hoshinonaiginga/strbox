// Home: il nome di ciò che è scelto in grande, poi preferiti e visti di recente.
import type { ChannelInfo, LibraryInfo, Resume } from '../shared/protocol.ts';
import { resumeVideo } from './detail.ts';
import { plate, tint } from './logo.ts';
import { setName, type From } from './scene.ts';
import { $, currentScreen, onMove, onShow, scrollStart, show, televideo, tv, type Direction } from './ui.ts';

/** Un canale, oppure un film o una serie da continuare. */
type Item = Pick<ChannelInfo, 'id' | 'name' | 'logo'> & { section: ChannelInfo['section'] | 'film'; resume?: Resume };

interface Row {
  section: HTMLElement;
  strip: HTMLElement;
  channels: Item[];
  /** Riquadro scelto l'ultima volta e primo visibile a sinistra. */
  index: number;
  first: number;
}

const row = (id: string): Row => ({ section: $(id), strip: $(id).querySelector<HTMLElement>('.fila')!, channels: [], index: 0, first: 0 });
const favorites = row('fila-preferiti');
const recents = row('fila-recenti');
const rows = [favorites, recents];
let active = favorites;

const home = $('home');
const menu = $('menu');
const title = $('home-nome');
const status = $('home-stato');
const ring = $('anello');
const READY = { tv: 'Premi OK per guardare', sport: 'Premi OK per guardare', radio: 'Premi OK per ascoltare', film: 'Premi OK per continuare' };
const MAX_RESUMES = 3;
const TELE_ROW_VH = 7.1;

const count = { tv: 0, radio: 0, sport: 0 };
let lastFocus: HTMLElement | null = null;
let moving: From | undefined;

const tilesOf = (r: Row) => r.strip.children as HTMLCollectionOf<HTMLElement>;
const firstInMenu = () => menu.querySelector<HTMLElement>('button:not([hidden])')!;
const usable = () => rows.filter((r) => r.channels.length > 0);

// --- Focus: una sola cornice che scivola da un riquadro all'altro ---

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
  const step = tiles[1] ? tiles[1].offsetLeft - tiles[0]!.offsetLeft : tile.offsetWidth;
  // A schermata nascosta non ci sono misure: si riprova quando compare.
  if (step === 0) return;
  const visible = Math.max(2, Math.floor(r.section.clientWidth / step));
  r.first = scrollStart(r.first, r.index, visible, tiles.length);
  r.strip.style.transform = `translateX(${-r.first * step}px)`;
  if (r !== active) return;
  ring.style.transform = `translate(${tile.offsetLeft - r.first * step}px, ${r.section.offsetTop + r.strip.offsetTop}px)`;
}

function focusTile(r: Row, index: number): void {
  active = r;
  r.index = Math.max(0, Math.min(index, r.channels.length - 1));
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
  const channel = el.dataset.tile === undefined ? null : active.channels[active.index];
  setName(title, channel?.name ?? el.textContent ?? '', moving);
  status.textContent = channel ? READY[channel.section] : about[el.id]?.() ?? '';
  tint(channel);
}

home.addEventListener('focusin', (e) => {
  lastFocus = e.target as HTMLElement;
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
    if (active.index < active.channels.length - 1) focusTile(active, active.index + 1);
    else firstInMenu().focus();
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
  moving = dir;
  try {
    const list = usable();
    if (from.dataset.tile === undefined) {
      if (dir !== 'down') return false;
      const r = list.includes(active) ? active : list[0];
      if (r) focusTile(r, r.index);
      return true;
    }
    if (dir === 'left') focusTile(active, active.index - 1);
    else if (dir === 'right') focusTile(active, active.index + 1);
    else {
      const next = list[list.indexOf(active) + (dir === 'down' ? 1 : -1)];
      if (next) focusTile(next, next.index);
      else if (dir === 'up') firstInMenu().focus();
    }
    return true;
  } finally {
    // Il movimento laterale nel menu lo fa la navigazione comune, subito dopo.
    queueMicrotask(() => { moving = undefined; });
  }
});

// --- Contenuto ---

/** Dello stesso film cambia solo a che punto si è: il riquadro si rifà. */
const face = (c: Item) => `${c.id} ${c.name} ${c.logo} ${c.resume?.video} ${c.resume?.progress}`;

function fill(r: Row, channels: Item[]): void {
  if (channels.map(face).join('\n') === r.channels.map(face).join('\n')) return;
  const focused = r.strip.contains(document.activeElement);
  const id = r.channels[r.index]?.id;
  const existing = new Map(r.channels.map((c, i) => [face(c), tilesOf(r)[i]!]));
  r.channels = channels;
  // I riquadri già pronti si spostano: i loghi non lampeggiano.
  r.strip.replaceChildren(...channels.map((c) => existing.get(face(c)) ?? tile(r, c)));
  r.section.hidden = channels.length === 0;
  const found = channels.findIndex((c) => c.id === id);
  r.index = Math.max(0, found >= 0 ? found : Math.min(r.index, channels.length - 1));
  if (focused && channels.length > 0) focusTile(r, r.index);
}

function tile(r: Row, channel: Item): HTMLElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'riquadro';
  button.dataset.tile = '';
  button.setAttribute('aria-label', channel.name);
  // Numero e nome si vedono solo nello stile Televideo, la targhetta solo nell'altro.
  const number = document.createElement('b');
  number.textContent = channel.resume ? '>' : String(numbers.get(channel.id) ?? '');
  const name = document.createElement('span');
  name.className = 'nome';
  name.textContent = channel.name;
  button.append(number, name, plate(channel, channel.name));
  const { resume } = channel;
  if (resume) {
    button.classList.add('film');
    const bar = document.createElement('progress');
    bar.value = resume.progress;
    button.append(bar);
  }
  button.addEventListener('click', () => {
    if (resume) { resumeVideo(resume); return; }
    const ids = r.channels.filter((c) => !c.resume).map((c) => c.id);
    tv.play(ids, ids.indexOf(channel.id));
  });
  return button;
}

/** Posto del canale nell'elenco della sua sezione. */
let numbers = new Map<string, number>();

let library: LibraryInfo | null = null;
let resumes: Resume[] = [];

export function renderHome(next: LibraryInfo): void {
  library = next;
  void updateResumes();
  draw();
}

async function updateResumes(always = false): Promise<void> {
  const found = await tv.getResume();
  if (!always && JSON.stringify(found) === JSON.stringify(resumes)) return;
  resumes = found;
  draw();
}

function draw(): void {
  if (!library) return;
  const byId = new Map(library.channels.map((c) => [c.id, c]));
  const pick = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  count.tv = count.radio = count.sport = 0;
  numbers = new Map(library.channels.map((c) => [c.id, ++count[c.section]]));
  fill(favorites, pick(library.favorites));
  // Chi ha tolto i film dalla Home non li ritrova qui.
  const films = $('apri-film').hidden ? [] : resumes.slice(0, MAX_RESUMES);
  fill(recents, [...films.map((f): Item => ({ id: f.id, name: f.name, logo: f.image, section: 'film', resume: f })), ...pick(library.recents)]);
  $('home-vuota').hidden = usable().length > 0;
  if (currentScreen() !== 'home') return;
  if (!lastFocus?.isConnected || !home.contains(document.activeElement)) land();
  else if (lastFocus.dataset.tile === undefined) describe(lastFocus);
  for (const r of usable()) place(r);
}

/** Primo arrivo, o riquadro sparito nel frattempo: si parte dal primo canale, se c'è. */
function land(): void {
  const list = usable();
  const r = list.includes(active) ? active : list[0];
  if (r) focusTile(r, r.index);
  else firstInMenu().focus();
}

onShow((screen) => {
  if (screen !== 'home') return;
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
  const i = active.channels.findIndex((c) => c.id === lastId);
  if (i >= 0) focusTile(active, i);
  if (error) status.textContent = error;
}
