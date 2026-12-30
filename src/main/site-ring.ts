// Siti dei servizi (Netflix, RaiPlay...) comandati con frecce e OK. Viene inserito nella pagina aperta nel browser, in un mondo separato dal suo.
import { area, Ring, shown, type Direction } from './ring.ts';

/** Cosa deve fare chi comanda il browser: niente, premere un punto, oppure passare il tasto al sito così com'è. */
export type SiteReply = 'fatto' | 'tasto' | { x: number; y: number };

const ANY = [
  'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea',
  ...['button', 'link', 'menuitem', 'option', 'tab', 'checkbox', 'radio', 'switch', 'textbox'].map((r) => `[role="${r}"]`), '[tabindex="0"]',
].join();
const DIALOG = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
/** Mentre si guarda, la cornice compare solo per usare i comandi del sito e poi si toglie. */
const CONTROLS_MS = 6000;

let controlsUntil = 0;

/** Si sta guardando: un video copre tutta la pagina. Le anteprime della pagina iniziale sono più basse. */
function watching(): boolean {
  if (document.fullscreenElement) return true;
  return [...document.querySelectorAll('video')].some((v) => {
    const r = v.getBoundingClientRect();
    return r.width >= innerWidth * 0.97 && r.height >= innerHeight * 0.9 && r.top < innerHeight * 0.1;
  });
}

const onControls = () => Date.now() < controlsUntil;

/** Quello che si vede davvero al centro: esclude ciò che sta dietro un avviso o sotto un altro campo. Fuori dallo schermo non si può sapere. */
function reachable(e: HTMLElement): boolean {
  const r = e.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !hit || e.contains(hit) || hit.contains(e) || hit.closest('label')?.control === e;
}

function choices(): HTMLElement[] {
  const dialog = [...document.querySelectorAll<HTMLElement>(DIALOG)].filter(shown).at(-1);
  const all = [...(dialog ?? document).querySelectorAll<HTMLElement>(ANY)].filter((e) => shown(e) && !(e as HTMLButtonElement).disabled && reachable(e)
    // Un riquadro grande quanto lo schermo è lo sfondo, non una scelta.
    && area(e) < innerWidth * innerHeight * 0.6);
  // Di elementi uno dentro l'altro conta quello esterno, se è un collegamento o un pulsante.
  return all.filter((e) => !all.some((o) => o !== e && o.contains(e) && o.matches('a[href], button, [role="button"], [role="link"]')));
}

const ring = new Ring(choices, () => watching() && !onControls());

function nav(action: Direction | 'ok' | 'playPause'): SiteReply {
  const video = watching();
  if (video && action === 'playPause') return 'tasto';
  if (video && !onControls()) {
    if (action !== 'up' && action !== 'down') return 'tasto';
    ring.current = null;
  }
  if (video) controlsUntil = Date.now() + CONTROLS_MS;
  if (action === 'playPause') return 'tasto';
  if (action !== 'ok') {
    ring.move(action);
    return 'fatto';
  }
  const e = ring.current?.isConnected ? ring.current : choices()[0];
  if (!e) return 'tasto';
  const r = e.getBoundingClientRect();
  const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1);
  const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
  // Meglio un clic vero, che i siti accettano sempre; se lì davanti c'è altro, si preme l'elemento direttamente.
  const hit = document.elementFromPoint(x, y);
  if (hit && (e.contains(hit) || hit.contains(e))) return { x, y };
  e.click();
  return 'fatto';
}

const world = globalThis as { streamboxNav?: typeof nav };
if (!world.streamboxNav) {
  world.streamboxNav = nav;
  let place = '';
  setInterval(() => {
    if (location.href !== place) {
      place = location.href;
      ring.current = null;
      controlsUntil = 0;
    }
    if (!ring.current?.isConnected && !watching()) ring.focus(choices().find((e) => e.getBoundingClientRect().top >= 0));
    ring.draw();
  }, 400);
}
