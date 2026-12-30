// I comandi del browser che si eseguono dentro la pagina: schermo intero, come il tasto F, e avanti o indietro di una schermata.
import { area, shown } from './ring.ts';

const big = (e: HTMLElement, part: number) => shown(e) && area(e) >= innerWidth * innerHeight * part;
const biggest = <T extends HTMLElement>(all: T[]): T | undefined => all.sort((a, b) => area(b) - area(a))[0];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Il video della pagina, o il riquadro di un altro sito che ne contiene uno. Le anteprime piccole non contano. */
function player(): HTMLElement | undefined {
  const video = biggest([...document.querySelectorAll('video')].filter((v) => big(v, 0.12)));
  const frame = biggest([...document.querySelectorAll('iframe')].filter((f) => (f.allowFullscreen || f.allow.includes('fullscreen')) && big(f, 0.2)));
  return !video || (frame && area(frame) > area(video)) ? frame : video;
}

/** Il riquadro più esterno grande quanto il video: dentro ci sono anche i comandi del sito. */
function shell(video: HTMLElement): HTMLElement {
  let best = video;
  for (let e = video.parentElement; e && e !== document.body && area(e) <= area(video) * 1.25; e = e.parentElement) {
    if (area(e) >= area(video) * 0.9) best = e;
  }
  return best;
}

async function enlarge(video: HTMLElement): Promise<void> {
  const box = video instanceof HTMLVideoElement ? shell(video) : video;
  await box.requestFullscreen();
  if (box === video) return;
  await pause(300);
  // In certi siti il riquadro si ingrandisce ma il video resta com'era: allora si ingrandisce lui.
  const r = video.getBoundingClientRect();
  if (document.fullscreenElement === box && r.width < innerWidth * 0.95 && r.height < innerHeight * 0.95) await video.requestFullscreen();
}

/** Falso se qui non c'è un video da ingrandire. */
export async function fullscreen(): Promise<boolean> {
  if (document.fullscreenElement) {
    // Il riquadro e il video possono essere ingranditi uno dentro l'altro.
    for (let i = 0; i < 4 && document.fullscreenElement; i++) await document.exitFullscreen();
    return true;
  }
  const video = player();
  if (!video) return false;
  // YouTube sistema il suo lettore solo se si usa il suo pulsante.
  const button = video.closest('.html5-video-player')?.querySelector<HTMLElement>('.ytp-fullscreen-button');
  if (button) {
    button.click();
    await pause(600);
    if (document.fullscreenElement) return true;
  }
  await enlarge(video).catch(() => {});
  return true;
}

/** Molti siti non scorrono la pagina ma un riquadro grande al suo interno. */
function scroller(): Element {
  for (let e = document.elementFromPoint(innerWidth / 2, innerHeight / 2); e && e !== document.body; e = e.parentElement) {
    if (e.scrollHeight > e.clientHeight + 40 && e.clientHeight > innerHeight * 0.4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
  }
  return document.scrollingElement ?? document.documentElement;
}

const SETTLE_MS = 450;
let last = 0;
let target = 0;
let settle = 0;

/** Quasi una schermata: le ultime righe restano in vista. `done` a scorrimento finito. */
export function turnPage(verse: 1 | -1, done: () => void): void {
  const box = scroller();
  // Tenendo premuto, ogni salto parte da dove sta arrivando quello prima, non da metà strada.
  const from = Date.now() - last < 600 ? target : box.scrollTop;
  last = Date.now();
  target = Math.max(0, Math.min(from + verse * Math.min(box.clientHeight, innerHeight) * 0.85, box.scrollHeight - box.clientHeight));
  box.scrollTo({ top: target, behavior: 'smooth' });
  clearTimeout(settle);
  settle = window.setTimeout(done, SETTLE_MS);
}
