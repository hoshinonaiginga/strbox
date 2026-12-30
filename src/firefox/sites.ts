// Siti dei servizi (Netflix, RaiPlay...) comandati con frecce e OK.
import type { Key } from '../shared/protocol.ts';
import type { PageReply } from './api.ts';
import { area, Ring, shown } from './ring.ts';

const ANY = [
  'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea',
  ...['button', 'link', 'menuitem', 'option', 'tab', 'checkbox', 'radio', 'switch', 'textbox'].map((r) => `[role="${r}"]`), '[tabindex="0"]',
].join();
const DIALOG = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
/** Mentre si guarda, la cornice compare solo per usare i comandi del sito e poi si toglie. */
const CONTROLS_MS = 6000;

let controlsUntil = 0;
const onControls = () => Date.now() < controlsUntil;

/** Si sta guardando: un video copre tutta la pagina. Le anteprime della pagina iniziale sono più basse. */
function watching(): boolean {
  if (document.fullscreenElement) return true;
  return [...document.querySelectorAll('video')].some((v) => {
    const r = v.getBoundingClientRect();
    return r.width >= innerWidth * 0.97 && r.height >= innerHeight * 0.9 && r.top < innerHeight * 0.1;
  });
}

/** Quello che si vede davvero al centro: esclude ciò che sta dietro un avviso o sotto un altro campo. Fuori dallo schermo non si può sapere. */
function reachable(e: HTMLElement): boolean {
  const r = e.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !hit || e.contains(hit) || hit.contains(e) || hit.closest('label')?.control === e;
}

/** L'avviso davanti alla pagina, se ce n'è uno in cui si può scegliere qualcosa. */
const openDialog = () => [...document.querySelectorAll<HTMLElement>(DIALOG)].filter((d) => shown(d) && [...d.querySelectorAll<HTMLElement>(ANY)].some(shown)).at(-1);

function choices(): HTMLElement[] {
  const dialog = openDialog();
  const all = [...(dialog ?? document).querySelectorAll<HTMLElement>(ANY)].filter((e) => shown(e) && !(e as HTMLButtonElement).disabled && reachable(e)
    // Un riquadro grande quanto lo schermo è lo sfondo, non una scelta.
    && area(e) < innerWidth * innerHeight * 0.6);
  // Di elementi uno dentro l'altro conta quello esterno, se è un collegamento o un pulsante.
  return all.filter((e) => !all.some((o) => o !== e && o.contains(e) && o.matches('a[href], button, [role="button"], [role="link"]')));
}

const ring = new Ring(choices, () => watching() && !onControls());
export { ring as siteRing };

/** Un tasto vero se si può, altrimenti uno finto: molti siti lo accettano lo stesso. */
function press(key: 'left' | 'right' | 'space', real: boolean): PageReply {
  if (real) return { press: key };
  const [name, code, keyCode] = { left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39], space: [' ', 'Space', 32] }[key] as [string, string, number];
  for (const type of ['keydown', 'keyup']) {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, { key: name, code, keyCode, bubbles: true, cancelable: true }));
  }
  return null;
}

function choose(real: boolean): PageReply {
  const e = ring.current?.isConnected ? ring.current : choices()[0];
  if (!e) return press('space', real);
  const r = e.getBoundingClientRect();
  const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1);
  const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
  const hit = document.elementFromPoint(x, y);
  // Se lì davanti c'è altro, un clic vero finirebbe su quello: si preme l'elemento direttamente.
  if (real && hit && (e.contains(hit) || hit.contains(e))) {
    const { mozInnerScreenX, mozInnerScreenY } = window as unknown as { mozInnerScreenX: number; mozInnerScreenY: number };
    return { at: { x: (mozInnerScreenX + x) / screen.width, y: (mozInnerScreenY + y) / screen.height } };
  }
  e.focus();
  e.click();
  return null;
}

/** `real`: si possono usare tasti e mouse veri, e finiscono in questa pagina. */
export function siteKey(key: Key, real: boolean): PageReply {
  const video = watching();
  if (key === 'back') {
    // Prima si esce dal video a tutto schermo, poi si torna alla pagina di prima.
    if (!document.fullscreenElement) return false;
    void document.exitFullscreen();
    return true;
  }
  if (key === 'playPause') return press('space', real);
  if (video && !onControls()) {
    if (key === 'left' || key === 'right') return press(key, real);
    if (key === 'ok') return press('space', real);
    ring.current = null;
  }
  if (video) controlsUntil = Date.now() + CONTROLS_MS;
  if (key === 'ok') return choose(real);
  if (key === 'up' || key === 'down' || key === 'left' || key === 'right') ring.move(key);
  return null;
}

export function siteTick(arrived: boolean): void {
  if (arrived) {
    ring.current = null;
    controlsUntil = 0;
  }
  // Un avviso, di solito quello dei cookie, può comparire a pagina già aperta.
  const dialog = openDialog();
  if (dialog && ring.current && !dialog.contains(ring.current)) ring.current = null;
  if (!ring.current?.isConnected && !watching()) ring.focus(choices().find((e) => e.getBoundingClientRect().top >= 0));
  ring.draw();
}
