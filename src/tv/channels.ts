// Schermate dei canali (TV, radio e sport), delle liste e del video.
import type { ChannelInfo, LibraryInfo, PlayerInfo, Section } from '../shared/protocol.ts';
import { time } from '../shared/when.ts';
import { backdrop, playNext } from './detail.ts';
import { elapsed, hasGuide, onAir, onGuide, write } from './guide.ts';
import { backHome } from './home.ts';
import { backToListings } from './listings.ts';
import { plate, tint } from './logo.ts';
import { setName } from './scene.ts';
import { $, button, careful, currentScreen, nav, onBack, onMove, onShow, open, restoreFocus, scrollStart, show, SURE, televideo, tv, type ScreenId } from './ui.ts';

const SECTIONS: Record<Section, { title: string; search: string; empty: string }> = {
  tv: { title: 'TV', search: 'Cerca un canale', empty: 'Per vedere i canali serve una lista m3u.' },
  radio: { title: 'Radio', search: 'Cerca una radio', empty: 'Per ascoltare la radio serve una lista m3u.' },
  sport: { title: 'Canali sport', search: 'Cerca un canale', empty: 'Per vedere i canali serve una lista m3u.' },
};
let section: Section = 'tv';

let all: LibraryInfo = { lists: [], channels: [], favorites: [], recents: [] };
/** Solo la parte della sezione aperta. */
let library = all;
let byId = new Map<string, ChannelInfo>();
let favorites = new Set<string>();

const FAVORITES = 'preferiti';
const ALL = 'tutti';
/** "gruppo:" davanti ai gruppi della lista, che potrebbero chiamarsi proprio "tutti". */
let category = ALL;

const search = $<HTMLInputElement>('cerca');
const categoriesBox = $('categorie');
const rowsBox = $('righe');
const viewport = $('elenco');
const message = $('canali-messaggio');
const listMessage = $('liste-messaggio');

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// --- Elenco canali: si disegnano solo le righe vicine a quella scelta, così regge liste di migliaia di canali ---
// Una griglia di loghi, oppure una riga per canale nello stile Televideo.

const EXTRA_ROWS = 3;
let shown: ChannelInfo[] = [];
let index = 0;
let top = 0;
let columns = 1;
let rowVh = 0;
/** Un elemento per canale, con il suo posto nell'elenco. */
const rows = new Map<number, HTMLElement>();

const rowsPerPage = () => Math.max(1, Math.floor(viewport.clientHeight / (window.innerHeight * rowVh / 100)));

/** Mentre si scelgono i preferiti OK mette o toglie la stella, invece di aprire il canale. */
let choosing = false;
function setChoosing(on: boolean): void {
  choosing = on;
  message.textContent = on ? 'Premi OK sui canali che vuoi tra i preferiti. Quando hai finito, Indietro.' : '';
  $('scegli-preferiti').textContent = on ? 'Fatto' : 'Scegli preferiti';
  $('scegli-preferiti').classList.toggle('scelta', on);
  $('canali').classList.toggle('stelle', on);
}
$('scegli-preferiti').addEventListener('click', () => {
  setChoosing(!choosing);
  drawRows();
  if (choosing && shown.length > 0) focusRow(index);
});
onBack(() => {
  if (currentScreen() !== 'canali') return false;
  if (choosing) {
    setChoosing(false);
    drawRows();
    return true;
  }
  if (!search.value) return false;
  // Prima si torna a tutti i canali, restando su quello trovato.
  clearSearch();
  if (shown.length > 0) focusRow(index);
  return true;
});

const initials = (name: string) => name.replace(/[^\p{L}\p{N} ]/gu, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('');

function starLabel(star: HTMLElement, channel: ChannelInfo): void {
  const on = favorites.has(channel.id);
  star.textContent = on ? '★' : '☆';
  star.classList.toggle('on', on);
  if (star instanceof HTMLButtonElement) star.setAttribute('aria-label', on ? 'Togli dai preferiti' : 'Aggiungi ai preferiti');
}

function makeRow(i: number): HTMLElement {
  const channel = shown[i]!;
  const row = document.createElement('div');
  row.className = 'riga';
  row.style.top = `${Math.floor(i / columns) * rowVh}vh`;
  row.style.left = `${(i % columns) * 100 / columns}%`;
  row.style.width = `${100 / columns}%`;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'canale';
  open.dataset.row = String(i);
  const name = document.createElement('span');
  name.className = 'nome';
  name.textContent = channel.name;
  const number = document.createElement('span');
  number.className = 'numero';
  number.textContent = String(i + 1);
  const programme = document.createElement('span');
  programme.className = 'in-onda';
  programme.textContent = onAir(channel.id).now?.title ?? '';
  open.append(number, plate(channel, initials(channel.name)), name, programme);
  open.addEventListener('click', () => {
    if (choosing) { tv.toggleFavorite(channel.id); return; }
    message.textContent = '';
    tv.play(shown.map((c) => c.id), i);
  });
  // Nella griglia la stella si vede e basta: a destra c'è già il canale dopo.
  const star = document.createElement(columns > 1 ? 'span' : 'button');
  star.className = 'stella';
  if (star instanceof HTMLButtonElement) {
    star.type = 'button';
    star.dataset.row = String(i);
    star.addEventListener('click', () => tv.toggleFavorite(channel.id));
  }
  starLabel(star, channel);
  row.append(open, star);
  return row;
}

/** Di almeno un canale di questa sezione si conosce il palinsesto. */
let known = false;
const knows = () => library.channels.some((c) => hasGuide(c.id));

/** Sopra l'elenco: che cosa c'è adesso e dopo sul canale scelto. Se non si sa, il suo nome; se non si sa per nessuno, niente. */
function describe(): void {
  const strip = $('canali-adesso');
  const channel = shown[index];
  strip.hidden = !known || !channel;
  if (!known || !channel) return;
  const { now, next } = onAir(channel.id);
  write($('adesso-nome'), now?.title ?? channel.name);
  $('adesso-ora').hidden = !now;
  if (now) {
    write($('adesso-inizio'), time(now.start));
    write($('adesso-fine'), time(now.end));
    $<HTMLProgressElement>('adesso-punto').value = elapsed(now);
  }
  $('adesso-dopo').hidden = !next;
  if (next) {
    write($('dopo-ora'), `Dopo, alle ${time(next.start)}`);
    write($('dopo-nome'), next.title);
  }
}
onGuide(() => {
  const before = known;
  known = knows();
  for (const [i, r] of rows) write(r.querySelector<HTMLElement>('.in-onda')!, onAir(shown[i]!.id).now?.title ?? '');
  // La fascia appena comparsa toglie posto all'elenco.
  if (known !== before && currentScreen() === 'canali') drawRows();
  else describe();
});

/** Porta in vista la riga scelta e tiene nel documento solo quelle intorno. */
function drawRows(): void {
  // Le stesse misure sono in tv.css.
  const wanted = televideo() ? 1 : 4;
  if (columns !== wanted || rowVh === 0) {
    columns = wanted;
    rowVh = televideo() ? 10 : 19.6;
    top = 0;
    rows.clear();
    rowsBox.replaceChildren();
  }
  index = Math.max(0, Math.min(index, shown.length - 1));
  // Prima delle misure: la fascia toglie posto all'elenco.
  describe();
  const page = rowsPerPage();
  top = scrollStart(top, Math.floor(index / columns), page, Math.ceil(shown.length / columns));
  rowsBox.style.transform = `translateY(${-top * rowVh}vh)`;
  const from = Math.max(0, top - EXTRA_ROWS) * columns;
  const to = Math.min(shown.length, (top + page + EXTRA_ROWS) * columns);
  for (const [i, row] of rows) {
    if (i < from || i >= to) {
      row.remove();
      rows.delete(i);
    }
  }
  for (let i = from; i < to; i++) {
    if (rows.has(i)) continue;
    const row = makeRow(i);
    rows.set(i, row);
    rowsBox.append(row);
  }
}

function focusRow(i: number, star = false): void {
  // Il motivo per cui un canale non si è aperto vale finché si resta lì.
  if (i !== index && !choosing) message.textContent = '';
  index = i;
  drawRows();
  rows.get(index)?.querySelector<HTMLElement>(star ? '.stella' : '.canale')?.focus({ preventScroll: true });
}

onMove((from, dir) => {
  if (currentScreen() !== 'canali') return false;
  const row = from.dataset.row === undefined ? null : Number(from.dataset.row);
  if (row === null) {
    // Dalle categorie si entra dove si era rimasti, non nella riga alla stessa altezza.
    if (dir === 'right' && from.dataset.category !== undefined && shown.length > 0) {
      focusRow(index);
      return true;
    }
    if (dir === 'down' && $('cerca-form').contains(from) && shown.length > 0) {
      focusRow(from === search && search.value ? 0 : index);
      return true;
    }
    return false;
  }
  const star = from.classList.contains('stella');
  const last = shown.length - 1;
  if (columns > 1) {
    const line = Math.floor(row / columns);
    if (dir === 'left' && row % columns === 0) categoriesBox.querySelector<HTMLElement>('.scelta')?.focus();
    else if (dir === 'left') focusRow(row - 1);
    else if (dir === 'right') { if (row < last && row % columns < columns - 1) focusRow(row + 1); }
    else if (dir === 'up') { if (line === 0) search.focus(); else focusRow(row - columns); }
    // L'ultima riga può essere più corta.
    else if (line < Math.floor(last / columns)) focusRow(Math.min(row + columns, last));
  } else if (dir === 'down') {
    if (row < last) focusRow(row + 1, star);
  } else if (dir === 'up') {
    if (row === 0) search.focus();
    else focusRow(row - 1, star);
  } else if (dir === 'right') {
    if (!star) focusRow(row, true);
  } else if (star) {
    focusRow(row);
  } else {
    categoriesBox.querySelector<HTMLElement>('.scelta')?.focus();
  }
  return true;
});

// --- Categorie e ricerca ---

/** Ricalcola l'elenco. Con un testo da cercare si guarda in tutti i canali, qualunque sia la categoria. */
function filter(keepId?: string): void {
  const words = plain(search.value).split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    shown = library.channels.filter((c) => { const name = plain(c.name); return words.every((w) => name.includes(w)); });
  } else if (category === FAVORITES) {
    shown = library.favorites.flatMap((id) => byId.get(id) ?? []);
  } else if (category === ALL) {
    shown = library.channels;
  } else {
    shown = library.channels.filter((c) => `gruppo:${c.group}` === category);
  }
  index = keepId ? Math.max(0, shown.findIndex((c) => c.id === keepId)) : 0;
  top = 0;
  rows.clear();
  rowsBox.replaceChildren();
  drawRows();
  $('canali-vuoto').hidden = shown.length > 0 || library.lists.length === 0;
  $('canali-vuoto').textContent = words.length > 0
    ? 'Nessun canale con questo nome.'
    : columns > 1 ? 'Ancora nessun preferito. Aggiungili con «Scegli preferiti», qui in alto.'
      : 'Ancora nessun preferito. Su un canale premi la freccia destra e poi OK sulla stella.';
}

function clearSearch(): void {
  const keep = shown[index]?.id;
  $<HTMLFormElement>('cerca-form').reset();
  filter(keep);
}

function drawCategories(): void {
  const groups = [...new Set(library.channels.map((c) => c.group))];
  const items: [string, string][] = [[ALL, 'Tutti'], [FAVORITES, 'Preferiti'], ...groups.map((g): [string, string] => [`gruppo:${g}`, g])];
  if (!items.some(([id]) => id === category)) category = ALL;
  categoriesBox.replaceChildren(...items.map(([id, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.category = id;
    button.classList.toggle('scelta', id === category);
    return button;
  }));
}

function choose(id: string): void {
  category = id;
  for (const b of categoriesBox.querySelectorAll<HTMLElement>('button')) b.classList.toggle('scelta', b.dataset.category === id);
}

// Passando su una categoria se ne vedono subito i canali.
categoriesBox.addEventListener('focusin', (e) => {
  const id = (e.target as HTMLElement).dataset.category!;
  if (id === category && !search.value) return;
  if (search.value) $<HTMLFormElement>('cerca-form').reset();
  choose(id);
  filter();
});
categoriesBox.addEventListener('click', () => { if (shown.length > 0) focusRow(index); });

search.addEventListener('input', () => {
  if (search.value) choose(ALL);
  filter();
});
$('cerca-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (shown.length > 0) focusRow(0);
});
$('apri-liste').addEventListener('click', () => open('liste'));
$('vuoto-liste').addEventListener('click', () => open('liste'));

/** Cambia sezione; con `lists` va dritto alle sue liste. */
export function openSection(next: Section, lists = false): void {
  document.body.dataset.sezione = next;
  setChoosing(false);
  if (next !== section) {
    section = next;
    category = ALL;
    $<HTMLFormElement>('cerca-form').reset();
    message.textContent = listMessage.textContent = '';
    const { title, search: hint, empty } = SECTIONS[section];
    $('canali-titolo').textContent = $('canali-nessuna-titolo').textContent = title;
    $('liste-titolo').textContent = section === 'tv' ? 'Liste canali' : `Liste ${title.toLowerCase()}`;
    search.placeholder = search.labels![0]!.textContent = hint;
    $('canali-nessuna-testo').textContent = empty;
    index = 0;
    renderLibrary(all);
  } else if (search.value) clearSearch(); // Una ricerca di ieri nasconderebbe gli altri canali.
  open(lists ? 'liste' : 'canali');
  // Si parte dai canali e non dalla ricerca: con l'app sul telefono la tastiera si aprirebbe subito.
  if (!lists && shown.length > 0 && document.activeElement === search) focusRow(index);
}
onShow((screen) => { if (screen === 'canali') drawRows(); });

// --- Liste canali ---

const source = $<HTMLInputElement>('indirizzo');
const addButton = $<HTMLButtonElement>('aggiungi');
let busy = false;

async function work(label: string, run: () => Promise<string | null>, done: string): Promise<boolean> {
  if (busy) return false;
  busy = true;
  listMessage.textContent = label;
  const error = await run();
  busy = false;
  listMessage.textContent = error ?? done;
  return error === null;
}

$<HTMLFormElement>('liste-form').addEventListener('submit', (e) => {
  e.preventDefault();
  void work('Scarico la lista…', () => tv.addList(source.value, section), 'Lista aggiunta.').then((ok) => {
    if (!ok) return;
    $<HTMLFormElement>('liste-form').reset();
    if (currentScreen() === 'liste') $('liste-indietro').focus();
  });
});
$('liste-indietro').addEventListener('click', () => nav('back'));

function drawLists(): void {
  const focused = document.activeElement as HTMLElement | null;
  const { list, action } = focused?.dataset ?? {};
  $('liste-elenco').replaceChildren(...library.lists.map((l) => {
    const li = document.createElement('li');
    const text = document.createElement('div');
    const detail = document.createElement('small');
    detail.textContent = `${l.count} ${section === 'radio' ? 'radio' : 'canali'} · aggiornata il ${new Date(l.updatedAt).toLocaleDateString('it-IT')}`;
    text.append(l.name, detail);
    const refresh = button('Aggiorna', () => void work('Aggiorno…', () => tv.refreshList(l.id), 'Lista aggiornata.'));
    refresh.dataset.action = 'aggiorna';
    const remove = careful('Rimuovi', SURE, () => { listMessage.textContent = ''; tv.removeList(l.id); });
    remove.dataset.action = 'rimuovi';
    refresh.dataset.list = remove.dataset.list = l.id;
    li.append(
      text,
      refresh,
      remove,
    );
    return li;
  }));
  if (list) (document.querySelector<HTMLElement>(`[data-list="${list}"][data-action="${action}"]`) ?? $('liste-indietro')).focus();
}

// --- Aggiornamenti dal processo principale ---

export function renderLibrary(info: LibraryInfo): void {
  all = info;
  const channels = info.channels.filter((c) => c.section === section);
  const ids = new Set(channels.map((c) => c.id));
  const next: LibraryInfo = { ...info, channels, lists: info.lists.filter((l) => l.section === section), favorites: info.favorites.filter((f) => ids.has(f)) };
  const focused = document.activeElement as HTMLElement | null;
  const row = focused?.dataset.row;
  const star = focused?.classList.contains('stella') ?? false;
  const inCategories = focused?.dataset.category !== undefined;
  const currentId = shown[index]?.id;
  const sameChannels = next.channels.length === library.channels.length
    && next.channels.every((c, i) => { const o = library.channels[i]!; return c.id === o.id && c.group === o.group && c.logo === o.logo; });

  library = next;
  known = knows();
  byId = new Map(next.channels.map((c) => [c.id, c]));
  favorites = new Set(next.favorites);
  $('canali-pieno').hidden = next.lists.length === 0;
  $('canali-nessuna').hidden = next.lists.length > 0;
  drawLists();

  if (sameChannels && (category !== FAVORITES || search.value)) {
    // Cambiata solo una stella: non si ridisegna l'elenco sotto gli occhi.
    for (const [i, r] of rows) starLabel(r.querySelector<HTMLElement>('.stella')!, shown[i]!);
    return;
  }
  const position = index;
  drawCategories();
  filter(currentId);
  // Tolto un preferito dalla sua stessa lista: si resta alla stessa altezza.
  if (currentId && !shown.some((c) => c.id === currentId)) index = position;
  drawRows();
  if (row !== undefined) {
    if (shown.length > 0) focusRow(Math.min(index, shown.length - 1), star);
    else categoriesBox.querySelector<HTMLElement>('.scelta')?.focus();
  } else if (inCategories) {
    categoriesBox.querySelector<HTMLElement>('.scelta')?.focus();
  }
  if (currentScreen() === 'canali' && !$('canali').contains(document.activeElement)) restoreFocus();
}

let openedFrom: ScreenId = 'canali';
const videoTitle = $('video-titolo');
const videoGuide = $('video-guida');

/** La stessa guida che c'è sopra il video: qui serve con la radio e mentre un canale si apre, quando il video non c'è. */
function drawBrowse(browse: PlayerInfo['browse']): void {
  videoGuide.hidden = !browse;
  if (!browse) return;
  $('video-guida-ora').textContent = browse.when;
  $('video-guida-aiuto').textContent = browse.hint;
  $('video-guida-righe').replaceChildren(...browse.rows.map((r, i) => {
    const li = document.createElement('li');
    li.classList.toggle('scelta', i === browse.selected);
    li.classList.toggle('qui', r.onAir);
    li.append(...[`${r.number}   ${r.name}`, r.start, r.title].map((text) => Object.assign(document.createElement('span'), { textContent: text })));
    return li;
  }));
}

// La Home ci pensa da sé: in alcuni stili prende il colore del canale scelto.
onShow((screen) => { if (screen !== 'video' && screen !== 'home') tint(null); });

tv.onPlayer((info: PlayerInfo) => {
  if (info.channel) {
    const opening = currentScreen() !== 'video';
    if (opening) {
      openedFrom = currentScreen();
      show('video');
    }
    drawBrowse(info.browse);
    setName($('video-nome'), info.channel.name, opening ? undefined : info.step > 0 ? 'up' : 'down');
    const film = info.channel.kind === 'film';
    $('video-stato').textContent = info.playing ? (film ? 'In riproduzione' : 'In onda') : film ? 'Apro il video…' : 'Apro il canale…';
    const programme = onAir(info.channel.id).now;
    videoTitle.textContent = info.channel.title ?? (programme && `${programme.title}, fino alle ${time(programme.end)}`);
    // A canale partito la nostra schermata sta dietro al video: niente deve più muoversi.
    $('attesa').hidden = info.playing;
    // Dietro a un film resta la sua immagine, dietro a un canale c'è la tinta del logo.
    if (!film) backdrop(null);
    tint(film ? null : { logo: info.channel.image });
    return;
  }
  if (openedFrom === 'home') {
    if (currentScreen() === 'video') backHome(info.lastId, info.error);
    return;
  }
  if (openedFrom === 'guida') {
    if (currentScreen() === 'video') backToListings(info.lastId, info.error);
    return;
  }
  if (openedFrom === 'link') {
    if (currentScreen() === 'video') show('link');
    if (info.finished && currentScreen() === 'link' && playNext(info.lastId)) return;
    $('link-messaggio').textContent = info.error ?? '';
    return;
  }
  if (currentScreen() === 'video') {
    show('canali');
    const i = shown.findIndex((c) => c.id === info.lastId);
    if (i >= 0) focusRow(i);
  }
  message.textContent = info.error ?? '';
});
