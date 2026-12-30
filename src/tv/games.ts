// Giochi: a sinistra le console, a destra i giochi trovati nella cartella del PC.
import { CONSOLE_IDS, CONSOLES, type ConsoleId } from '../shared/consoles.ts';
import type { GamesInfo } from '../shared/protocol.ts';
import { $, button, currentScreen, onMove, restoreFocus, show, tv } from './ui.ts';

const consolesBox = $('giochi-console');
const listBox = $('giochi-elenco');
const message = $('giochi-messaggio');
const LIGHT = 'Leggero: meno dettagli e gioco più fluido. Provalo se va a scatti.';

let info: GamesInfo = { ready: false, folder: '', games: [] };
let chosen: ConsoleId | null = null;
let busy = false;
/** Gioco scelto per ultimo in ogni console. */
const last = new Map<ConsoleId, string>();

const gamesOf = (id: ConsoleId | null) => info.games.filter((g) => g.console === id);
const consoles = () => CONSOLE_IDS.filter((id) => gamesOf(id).length > 0);
const row = (id: string | undefined) => [...listBox.children].find((r) => (r as HTMLElement).dataset.game === id) ?? listBox.children[0];
const focusRow = (r: Element | null | undefined, light = false) => (r?.querySelector<HTMLElement>(light ? '.leggero' : '.gioco') ?? r?.querySelector<HTMLElement>('.gioco'))?.focus();

async function play(id: string, name: string): Promise<void> {
  if (busy) return;
  busy = true;
  message.textContent = `Apro ${name}…`;
  const problem = await tv.playGame(id).catch(() => `Non riesco ad aprire ${name}.`);
  busy = false;
  if (problem) message.textContent = problem;
}

function drawGames(): void {
  listBox.replaceChildren(...gamesOf(chosen).map((game) => {
    const line = document.createElement('div');
    line.className = 'line';
    line.dataset.game = game.id;
    const start = button(game.name, () => void play(game.id, game.name));
    start.className = 'gioco';
    line.append(start);
    if (game.light !== null) {
      const light = button('Leggero', () => {
        game.light = !game.light;
        light.classList.toggle('scelta', game.light);
        light.setAttribute('aria-pressed', String(game.light));
        tv.toggleLight(game.id);
      });
      light.className = 'leggero';
      light.classList.toggle('scelta', game.light);
      light.setAttribute('aria-pressed', String(game.light));
      line.append(light);
    }
    return line;
  }));
}

function choose(id: ConsoleId): void {
  chosen = id;
  for (const b of consolesBox.querySelectorAll<HTMLElement>('button')) b.classList.toggle('scelta', b.dataset.console === id);
  drawGames();
}

function draw(): void {
  const found = consoles();
  if (!chosen || !found.includes(chosen)) chosen = found[0] ?? null;
  $('giochi-pieno').hidden = found.length === 0;
  $('giochi-nessuno').hidden = found.length > 0;
  $('giochi-guida').textContent = info.ready
    ? `Copia i giochi in ${info.folder}, ognuno nella cartella della sua console. Poi torna qui.`
    : 'Manca RetroArch, il programma che li fa girare. Sul PC, nella cartella di Streambox: npm run giochi';
  consolesBox.replaceChildren(...found.map((id) => {
    const b = button(CONSOLES[id].name, () => focusRow(row(last.get(id))));
    b.dataset.console = id;
    return b;
  }));
  if (chosen) choose(chosen);
}

export async function openGames(): Promise<void> {
  message.textContent = '';
  info = await tv.getGames();
  draw();
  // Aprendosi, la schermata mette il focus sulla prima console e la sceglie: poi si torna a quella di prima.
  const before = chosen;
  show('giochi');
  if (!before) return;
  if (chosen !== before) choose(before);
  focusRow(row(last.get(before)));
}

// Passando su una console se ne vedono subito i giochi.
consolesBox.addEventListener('focusin', (e) => {
  const id = (e.target as HTMLElement).dataset.console as ConsoleId;
  if (id !== chosen) choose(id);
});
listBox.addEventListener('focusin', (e) => {
  const target = e.target as HTMLElement;
  last.set(chosen!, target.closest<HTMLElement>('.line')!.dataset.game!);
  message.textContent = target.className.includes('leggero') ? LIGHT : '';
});

onMove((from, dir) => {
  if (currentScreen() !== 'giochi') return false;
  const line = from.closest('#giochi-elenco > .line');
  if (!line) {
    if (dir !== 'right' || !from.dataset.console) return false;
    focusRow(row(last.get(chosen!)));
    return true;
  }
  const light = from.classList.contains('leggero');
  if (dir === 'down') focusRow(line.nextElementSibling, light);
  else if (dir === 'up') focusRow(line.previousElementSibling, light);
  else if (dir === 'right') focusRow(line, true);
  else if (light) focusRow(line);
  else consolesBox.querySelector<HTMLElement>('.scelta')?.focus();
  return true;
});

tv.onGameClosed((error) => {
  message.textContent = error ?? '';
  if (currentScreen() === 'giochi') restoreFocus();
  if (error) message.textContent = error;
});
