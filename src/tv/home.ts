// Home: le sezioni, i canali, le locandine e il nome di ciò che è scelto. Come sono disposti lo decide lo stile.
import type { ChannelInfo, Fixture, LibraryInfo, Resume, SportInfo, Style, Title } from '../shared/protocol.ts';
import { time, when } from '../shared/when.ts';
import { backdrop, openDetail, resumeVideo } from './detail.ts';
import { onAir, onGuide } from './guide.ts';
import { plate, tint } from './logo.ts';
import { setName } from './scene.ts';
import { $, currentScreen, onMove, onShow, scrollStart, show, style, televideo, tv, type Direction } from './ui.ts';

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

/** Dove sta il menu: in Mosaico le sue voci sono i riquadri grandi, con i canali sotto. */
const MENU_AT: Record<Style, 'lato' | 'sopra' | 'sotto' | 'muro'> = { carosello: 'lato', primopiano: 'sopra', vetrina: 'sopra', mosaico: 'muro', scaffale: 'sopra', televideo: 'sotto' };
/** Il nome di ciò che è scelto è enorme, e lo sfondo ne prende il colore. */
const onStage = () => style() === 'primopiano' || style() === 'vetrina';
/** I film stanno in riquadri larghi, come i canali. */
const wideFilms = () => MENU_AT[style()] === 'sopra';

const home = $('home');
const menu = $('menu');
const name = $('home-nome');
const status = $('home-stato');
const sign = $('insegna');
const ring = $('anello');
const READY = { tv: 'Premi OK per guardare', sport: 'Premi OK per guardare', radio: 'Premi OK per ascoltare', film: 'Premi OK per continuare' };
/** In Televideo e in Primo piano i film da continuare stanno in cima ai recenti. */
const MAX_RESUMES = 3;
const TELE_ROW_VH = 7.1;
/** Finché non ci sono preferiti si mostrano i primi canali della lista. */
const FIRST_CHANNELS = 12;
const MAX_FILMS = 20;
const POPULAR_MS = 60 * 60_000;
const RETRY_MS = 20_000;
/** Scorrendo in fretta l'immagine di sfondo non si carica a ogni passo. */
const SCENE_MS = 180;
/** Canali e locandine dentro ai riquadri grandi di Mosaico. */
const WALL_CHANNELS = 4;
const WALL_FILMS = 3;

const count = { tv: 0, radio: 0, sport: 0 };
let lastFocus: HTMLElement | null = null;
let lastInMenu: HTMLElement | null = null;

const tilesOf = (r: Row) => r.strip.children as HTMLCollectionOf<HTMLElement>;
const menuItems = () => [...menu.querySelectorAll<HTMLElement>('button:not([hidden])')];
/** Nell'ordine in cui si vedono: in Vetrina i film vengono prima. */
const usable = () => (style() === 'vetrina' ? [films, favorites, recents] : rows).filter((r) => r.items.length > 0);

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
  'apri-giochi': () => 'Il telefono fa da controller',
  'apri-browser': () => 'Apre internet sul PC',
  'apri-impostazioni': () => 'Stile, liste, telefoni, Windows',
  spegni: () => 'Spegne la scatoletta',
};

function describe(el: HTMLElement): void {
  const item = el.dataset.tile === undefined ? null : active.items[active.index] ?? null;
  // Nei riquadri di Mosaico dopo il nome c'è altro.
  const text = item?.name ?? el.firstChild?.textContent ?? '';
  if (onStage()) setName(name, text, moving);
  else name.textContent = text;
  tint(onStage() ? item : null);
  setScene(item);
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
let sceneTimer: ReturnType<typeof setTimeout> | undefined;
/** In Vetrina dietro a tutto c'è l'immagine del film, o il logo del canale in grande. */
function setScene(item: Item | null): void {
  clearTimeout(sceneTimer);
  if (style() !== 'vetrina') return;
  const film = (item?.resume ?? item?.title)?.wide ?? null;
  const logo = item && item.section !== 'film' ? item.logo : null;
  sceneTimer = setTimeout(() => {
    if (currentScreen() !== 'home') return;
    backdrop(film);
    if (sign.dataset.logo === (logo ?? '')) return;
    sign.dataset.logo = logo ?? '';
    const img = document.createElement('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove());
    if (logo) img.src = logo;
    sign.replaceChildren(...(logo ? [img] : []));
  }, SCENE_MS);
}

/** Verso dell'ultima freccia: il nome enorme entra da lì. */
let moving: Direction | undefined;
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

/** Menu in alto e file sotto. */
function moveBelow(from: HTMLElement, dir: Direction): boolean {
  const list = usable();
  if (from.dataset.tile === undefined) {
    // Di lato tra le voci del menu ci pensa la navigazione comune.
    if (dir !== 'down') return false;
    if (list[0]) focusTile(list[0], list[0].index);
  } else if (dir === 'left' || dir === 'right') focusTile(active, active.index + (dir === 'right' ? 1 : -1));
  else {
    const next = list[list.indexOf(active) + (dir === 'down' ? 1 : -1)];
    if (next) focusBeside(next);
    else if (dir === 'up') focusMenu();
  }
  return true;
}

/** Riquadri grandi, canali e tre voci piccole: conta la posizione sullo schermo, tranne nella fila che scorre. */
function moveWall(from: HTMLElement, dir: Direction): boolean {
  if (from.dataset.tile !== undefined) {
    const next = active.index + (dir === 'right' ? 1 : dir === 'left' ? -1 : 0);
    if (next === active.index || !active.items[next]) return false;
    focusTile(active, next);
    return true;
  }
  // Dall'ultimo riquadro in giù si va alle voci piccole, che stanno proprio lì sotto.
  const items = menuItems();
  const small = items.findIndex((b) => b.id === 'apri-browser' || b.id === 'apri-impostazioni');
  if (dir !== 'down' || items.indexOf(from) !== small - 1) return false;
  items[small]!.focus();
  return true;
}

const focusMenu = () => (lastInMenu && menuItems().includes(lastInMenu) ? lastInMenu : menuItems()[0]!).focus();

/** Canali e locandine possono avere larghezze diverse: si va a quello che sta sotto, non a quello con lo stesso numero. */
const focusBeside = (next: Row) => focusTile(next, next.first + Math.round((active.index - active.first) * stepOf(active) / (stepOf(next) || 1)));

/** Menu di lato e file accanto. */
function moveBeside(from: HTMLElement, dir: Direction): boolean {
  const list = usable();
  if (from.dataset.tile === undefined) {
    const items = menuItems();
    const r = list.includes(active) ? active : list[0];
    if (dir === 'up' || dir === 'down') items[items.indexOf(from) + (dir === 'down' ? 1 : -1)]?.focus();
    else if (dir === 'right' && r) focusTile(r, r.index);
  } else if (dir === 'right') focusTile(active, active.index + 1);
  else if (dir === 'left') {
    if (active.index > 0) focusTile(active, active.index - 1);
    else focusMenu();
  } else {
    const next = list[list.indexOf(active) + (dir === 'down' ? 1 : -1)];
    if (next) focusBeside(next);
  }
  return true;
}

const MOVES = { lato: moveBeside, sopra: moveBelow, sotto: moveTelevideo, muro: moveWall };
onMove((from, dir) => {
  if (currentScreen() !== 'home') return false;
  moving = dir;
  // Il movimento può finirlo la navigazione comune, subito dopo.
  queueMicrotask(() => { moving = undefined; });
  return MOVES[MENU_AT[style()]](from, dir);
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
  // Quali di questi si vedono lo decide lo stile: la targhetta in tutti tranne Televideo.
  const number = document.createElement('b');
  number.textContent = item.resume ? '>' : String(numbers.get(item.id) ?? '');
  const label = document.createElement('span');
  label.className = 'nome';
  label.textContent = item.name;
  button.classList.toggle('film', item.section === 'film');
  button.append(number, label, plate(item, item.name));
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
  if (performance.now() - popularAt < POPULAR_MS || televideo() || style() === 'primopiano' || $('apri-film').hidden) return;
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
  const item = (t: Title, more: Partial<Item>): Item => ({ id: t.id, name: t.name, logo: (wideFilms() ? t.wide : null) ?? t.image, section: 'film', ...more });
  const started = (withFilms ? resumes : []).map((f) => item(f, { resume: f }));
  const others = popular.filter((t) => !started.some((s) => s.id === t.id)).map((t) => item(t, { title: t }));
  const allFilms = withFilms ? [...started, ...others].slice(0, MAX_FILMS) : [];
  const chosen = pick(library.favorites);
  const seen = pick(library.recents);
  // Senza preferiti: gli ultimi visti e poi i primi della lista, tutti in una fila.
  const mixed = [...new Set([...chosen, ...seen, ...(chosen.length > 0 ? [] : library.channels.filter((c) => c.section === 'tv').slice(0, FIRST_CHANNELS))])];
  const mine = chosen.length > 0 ? chosen : mixed;
  const recent = chosen.length > 0 ? seen : [];
  const content: Record<Style, [Item[], Item[], Item[]]> = {
    carosello: [mine, recent, allFilms],
    scaffale: [mine, recent, allFilms],
    primopiano: [mine, [...started.slice(0, MAX_RESUMES), ...recent], []],
    vetrina: [mixed, [], allFilms],
    mosaico: [mixed, [], []],
    televideo: [chosen, [...started.slice(0, MAX_RESUMES), ...seen], []],
  };
  rows.forEach((r, i) => fill(r, content[style()][i]!));
  favorites.section.querySelector('h2')!.textContent = style() === 'vetrina' && chosen.length > 0 ? 'I tuoi canali' : chosen.length > 0 || televideo() ? 'Preferiti' : 'Canali';
  films.section.querySelector('h2')!.textContent = started.length > 0 ? 'Continua a guardare' : 'Film del momento';
  drawWall(mixed, allFilms);
  $('home-vuota').hidden = favorites.items.length + recents.items.length > 0;
  if (currentScreen() !== 'home') return;
  // Arrivando sulla Home il focus lo rimette la schermata, dov'era.
  if (!lastFocus?.isConnected) land();
  else if (home.contains(document.activeElement) && lastFocus.dataset.tile === undefined) describe(lastFocus);
  for (const r of usable()) place(r);
}

// --- Riquadri grandi, solo in Mosaico ---

const inside = new Map<string, string>();
let match: Fixture | null = null;

/** Mette sotto al nome di una sezione una riga e delle figure; senza riga rimane solo il nome. */
function put(id: string, note: string, pictures: Item[] = []): void {
  const face = JSON.stringify([note, pictures.map((p) => p.logo)]);
  if ((inside.get(id) ?? '') === face) return;
  inside.set(id, face);
  const button = $(id);
  const line = document.createElement('small');
  line.textContent = note;
  const box = document.createElement('span');
  box.className = 'dentro';
  box.append(...pictures.map((p) => plate(p, p.name)));
  button.replaceChildren(button.firstChild!, line, box);
}

function drawWall(row: Item[], shown: Item[]): void {
  if (style() !== 'mosaico') {
    for (const id of inside.keys()) $(id).replaceChildren($(id).firstChild!);
    inside.clear();
    return;
  }
  const channels = library!.channels.filter((c) => c.section === 'tv');
  // Quelli già in vista nella fila qui sotto non si ripetono, se ce ne sono altri.
  const fresh = channels.filter((c) => !row.slice(0, 6).includes(c));
  put('apri-tv', about['apri-tv']!(), (fresh.length >= WALL_CHANNELS ? fresh : channels).slice(0, WALL_CHANNELS));
  put('apri-film', shown[0]?.resume ? `Riprendi ${shown[0].name}` : 'Cataloghi e schede', shown.slice(0, WALL_FILMS));
  put('apri-sport', match ? `${match.name}\n${match.start <= Date.now() ? 'In corso' : match.timed ? when(match.start) : 'Orario da definire'}` : 'Le partite dei prossimi giorni');
  put('apri-radio', about['apri-radio']!());
  put('apri-youtube', 'Cerca dal telefono');
  put('apri-giochi', 'Dal NES alla PS2');
}

/** La prossima partita delle squadre seguite, o la prima di calcio; se non ce ne sono, la prima che c'è. */
function setMatch({ fixtures, leagues }: SportInfo): void {
  const next = fixtures.filter((f) => !f.postponed);
  const football = leagues.filter((l) => l.sport === 'Calcio').map((l) => l.id);
  match = next.find((f) => f.followed) ?? next.find((f) => football.includes(f.league)) ?? next[0] ?? null;
  if (currentScreen() === 'home') draw();
}
tv.onSport(setMatch);

/** Primo arrivo, o riquadro sparito nel frattempo: si parte dal primo canale, se c'è. */
function land(): void {
  const list = usable();
  const r = list.includes(active) ? active : list[0];
  if (r) focusTile(r, r.index);
  else menuItems()[0]!.focus();
}

let drawn: Style | undefined;
onShow((screen) => {
  if (screen !== 'home') return;
  // Lo stile, o le voci da mostrare, possono essere cambiati nelle Impostazioni.
  if (style() !== drawn) {
    drawn = style();
    name.removeAttribute('style');
    name.textContent = '';
    name.classList.toggle('nome-grande', onStage());
  }
  draw();
  if (style() === 'mosaico') void tv.getSport().then(setMatch);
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
