// Sport: le partite dei prossimi giorni e, per ognuna, dove si vede.
import type { Fixture, SportInfo } from '../shared/protocol.ts';
import { openSection } from './channels.ts';
import { plate } from './logo.ts';
import { allServices } from './settings.ts';
import { openTitles } from './titles.ts';
import { $, button, currentScreen, onMove, open, show, tv } from './ui.ts';

const others = $('partite-altro');
const groupsBox = $('partite-gruppi');
const list = $('partite-elenco');

const MINE = 'mie';
const ALL = 'tutte';

let info: SportInfo = { leagues: [], fixtures: [], teams: [], known: false, loading: false };
let group = '';
let match: Fixture | null = null;
/** Aperta a calendario vuoto: appena arriva la prima partita il focus ci va da solo, se nel frattempo non si è toccato nulla. */
let arriving = false;

const league = (f: Fixture) => info.leagues.find((l) => l.id === f.league)!;
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const longDay = (t: number) => new Date(t).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });

function dayName(t: number): string {
  const midnight = (x: number) => new Date(x).setHours(0, 0, 0, 0);
  // Arrotondato: al cambio dell'ora un giorno dura 23 o 25 ore.
  const days = Math.round((midnight(t) - midnight(Date.now())) / 86_400_000);
  return upper(days === 0 ? `oggi, ${longDay(t)}` : days === 1 ? `domani, ${longDay(t)}` : longDay(t));
}

function hour(f: Fixture): string {
  if (f.postponed) return 'Rinviata';
  if (!f.timed) return 'Da definire';
  return f.start <= Date.now() ? 'In corso' : new Date(f.start).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
}

// --- Elenco ---

const inGroup = (id: string) => info.fixtures.filter((f) => id === ALL || (id === MINE ? f.followed : league(f).sport === id));

function drawGroups(): void {
  const focused = groupsBox.contains(document.activeElement);
  const groups = [
    ...(inGroup(MINE).length > 0 ? [{ id: MINE, name: 'Le tue squadre' }] : []),
    // Tutti gli sport, anche quelli senza partite in arrivo: così si sa sempre che cosa c'è.
    ...[...new Set(info.leagues.map((l) => l.sport))].map((name) => ({ id: name, name })),
    { id: ALL, name: 'Tutte' },
  ];
  if (!groups.some((g) => g.id === group)) group = groups[0]!.id;
  groupsBox.replaceChildren(...groups.map((g) => {
    const b = button(g.name, () => list.querySelector('button')?.focus());
    b.dataset.group = g.id;
    b.classList.toggle('scelta', g.id === group);
    b.classList.toggle('vuoto', inGroup(g.id).length === 0);
    // Passandoci sopra se ne vedono subito le partite.
    b.addEventListener('focus', () => {
      if (g.id === group) return;
      group = g.id;
      for (const x of groupsBox.children) x.classList.toggle('scelta', x === b);
      drawList();
      list.scrollTop = 0;
    });
    return b;
  }));
  if (focused) groupsBox.querySelector<HTMLElement>('.scelta')!.focus();
}

function row(f: Fixture): HTMLButtonElement {
  const b = button('', () => openMatch(f));
  b.dataset.id = f.id;
  const cell = (tag: string, text: string) => Object.assign(document.createElement(tag), { textContent: text });
  const time = cell('span', hour(f));
  time.className = 'ora';
  b.append(time, cell('span', `${f.name}${f.followed ? '  ★' : ''}`), cell('small', league(f).name));
  return b;
}

function drawList(): void {
  const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.id : undefined;
  const rows: HTMLElement[] = [];
  let day = '';
  for (const f of inGroup(group)) {
    const name = dayName(f.start);
    if (name !== day) rows.push(Object.assign(document.createElement('h2'), { textContent: name }));
    day = name;
    rows.push(row(f));
  }
  if (rows.length === 0) {
    const text = info.known ? 'Niente in programma nei prossimi giorni.' : info.loading ? 'Scarico il calendario…' : 'Il calendario non è ancora arrivato: con internet arriva da solo.';
    rows.push(Object.assign(document.createElement('p'), { textContent: text }));
  }
  const { scrollTop } = list;
  list.replaceChildren(...rows);
  list.scrollTop = scrollTop;
  if (focused) (list.querySelector<HTMLElement>(`[data-id="${CSS.escape(focused)}"]`) ?? groupsBox.querySelector<HTMLElement>('.scelta')!).focus();
}

function render(next: SportInfo): void {
  info = next;
  drawGroups();
  drawList();
  if (arriving && currentScreen() === 'partite') land();
  if (match) {
    match = info.fixtures.find((f) => f.id === match!.id) ?? match;
    drawTeams();
  }
}

function land(): void {
  const first = list.querySelector('button');
  arriving = !first;
  (first ?? groupsBox.querySelector('button'))?.focus();
}

export function openSport(): void {
  group = '';
  void Promise.all([tv.getSport(), tv.getLibrary(), tv.getSources()]).then(([next, library, sources]) => {
    others.replaceChildren(
      ...(library.lists.some((l) => l.section === 'sport') ? [button('Canali', () => openSection('sport'))] : []),
      ...(sources.some((s) => s.places.includes('sport')) ? [button('Cataloghi', () => openTitles('sport'))] : []),
    );
    render(next);
    open('partite');
    land();
  });
}

tv.onSport(render);

onMove((from, dir) => {
  if (currentScreen() !== 'partite') return false;
  arriving = false;
  const inList = list.contains(from);
  if (inList && dir === 'left') groupsBox.querySelector<HTMLElement>('.scelta')!.focus();
  else if (groupsBox.contains(from) && dir === 'right') list.querySelector('button')?.focus();
  else if (inList && (dir === 'up' || dir === 'down')) {
    const all = [...list.querySelectorAll('button')];
    const next = all[all.indexOf(from as HTMLButtonElement) + (dir === 'down' ? 1 : -1)];
    if (next) next.focus();
    else if (dir === 'up') others.querySelector('button')?.focus();
  } else return false;
  return true;
});

// --- Partita ---

function openMatch(f: Fixture): void {
  match = f;
  const l = league(f);
  $('partita-stemmi').replaceChildren(...f.teams.filter((t) => t.badge).map((t) => plate({ logo: t.badge }, t.name)));
  $('partita-nome').textContent = f.name;
  $('partita-quando').textContent = `${dayName(f.start)}, ${f.timed && !f.postponed ? '' : 'orario '}${hour(f).toLowerCase()}`.replace('orario rinviata', 'rinviata');
  $('partita-dettagli').textContent = [l.name, f.stage, f.venue].filter(Boolean).join('  ·  ');
  // Se si è detto quali abbonamenti ci sono, bastano quelli.
  const usable = l.where.flatMap((id) => allServices().find((s) => s.id === id) ?? []);
  const mine = usable.filter((s) => s.mine);
  $('partita-dove').textContent = l.note || `Di solito su ${usable.map((s) => s.name).join(' e ')}.`;
  $('partita-servizi').replaceChildren(...(mine.length > 0 ? mine : usable).map((s) => button(`Apri ${s.name}`, () => tv.openService(s.id))));
  drawTeams();
  show('partita');
  $('partita-servizi').querySelector('button')?.focus();
}

function drawTeams(): void {
  const box = $('partita-squadre');
  const index = [...box.children].indexOf(document.activeElement!);
  box.replaceChildren(...match!.teams.map((t) => {
    const on = info.teams.includes(t.id);
    const b = button(on ? `★ ${t.name}` : `Segui ${t.name}`, () => tv.toggleTeam(t.id));
    b.classList.toggle('scelta', on);
    return b;
  }));
  if (index >= 0) (box.children[index] as HTMLElement).focus();
}
