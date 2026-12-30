// YouTube comandato con frecce e OK.
import { ipcRenderer } from 'electron';
import type { NavAction } from '../shared/protocol.ts';
import { area, Ring, shown } from './ring.ts';

const SEEK_SECONDS = 10;
/** Su YouTube contano i video e i filtri; altrove (la pagina dei cookie) ogni pulsante. */
const VIDEOS = 'a[href*="/watch"], yt-chip-cloud-chip-renderer button, chip-shape button';
const DIALOG = 'ytd-consent-bump-v2-lightbox, tp-yt-paper-dialog, [role="dialog"], [aria-modal="true"]';
const ANY = 'a[href], button, [role="button"]';

const openDialog = () => [...document.querySelectorAll<HTMLElement>(DIALOG)].find((d) => shown(d) && answer(d));

/** Il primo pulsante dell'ultima fila: nella finestra dei cookie è «Rifiuta tutto». */
function answer(dialog: HTMLElement): HTMLElement | undefined {
  const buttons = [...dialog.querySelectorAll('button')].filter(shown);
  const last = Math.max(...buttons.map((b) => b.getBoundingClientRect().top));
  return buttons.find((b) => last - b.getBoundingClientRect().top < 10);
}

function choices(): HTMLElement[] {
  const dialog = openDialog();
  const youtube = document.querySelector('ytd-app') !== null;
  const found = [...(dialog ?? document).querySelectorAll<HTMLElement>(dialog || !youtube ? ANY : VIDEOS)].filter(shown);
  // Lo stesso video ha più collegamenti (immagine, titolo): vale il più grande.
  const best = new Map<unknown, HTMLElement>();
  for (const e of found) {
    const key = e instanceof HTMLAnchorElement ? e.href.replace(/&.*$/, '') : e;
    const other = best.get(key);
    if (!other || area(e) > area(other)) best.set(key, e);
  }
  return [...best.values()];
}

const ring = new Ring(choices, () => document.fullscreenElement !== null);

ipcRenderer.on('nav', (_e, action: NavAction | 'playPause' | 'enter') => {
  const video = document.querySelector('video');
  if (document.fullscreenElement && video) {
    if (action === 'ok' || action === 'playPause' || action === 'enter') void (video.paused ? video.play() : video.pause());
    if (action === 'left') video.currentTime -= SEEK_SECONDS;
    if (action === 'right') video.currentTime += SEEK_SECONDS;
    return;
  }
  if (action === 'up' || action === 'down' || action === 'left' || action === 'right') ring.move(action);
  else if (action === 'ok' || action === 'enter') (ring.current?.isConnected ? ring.current : choices()[0])?.click();
  else if (action === 'playPause' && video) void (video.paused ? video.play() : video.pause());
});

// Pagina nuova: la cornice parte dal primo video appena c'è.
let place = '';
setInterval(() => {
  if (location.href !== place) {
    place = location.href;
    ring.current = null;
  }
  const dialog = openDialog();
  // Una finestra può comparire a pagina già aperta. Finestre chiuse e pagine lasciate restano lì, nascoste.
  if (dialog && !dialog.contains(ring.current)) ring.focus(answer(dialog));
  else if (ring.current?.getClientRects().length === 0) ring.current = null;
  if (!ring.current?.isConnected && !document.fullscreenElement) {
    const first = choices().find((e) => e.matches('a[href*="/watch"]')) ?? (document.querySelector('ytd-app') ? undefined : choices()[0]);
    ring.focus(first);
  }
  ring.draw();
}, 400);
