// YouTube con frecce e OK: si scelgono i video, che partono a tutto schermo.
import type { Key } from '../shared/protocol.ts';
import type { PageReply } from './api.ts';
import { area, Ring, shown } from './ring.ts';

const SEEK_SECONDS = 10;
const VIDEOS = 'a[href*="/watch"], yt-chip-cloud-chip-renderer button, chip-shape button';
const DIALOG = 'ytd-consent-bump-v2-lightbox, tp-yt-paper-dialog, [role="dialog"], [aria-modal="true"]';
const ANY = 'a[href], button, [role="button"]';

/** La pagina dei cookie di YouTube, che sta a un altro indirizzo, non ce l'ha: vale come un sito qualunque. */
export const isYouTube = (): boolean => document.querySelector('ytd-app') !== null;

const openDialog = () => [...document.querySelectorAll<HTMLElement>(DIALOG)].find((d) => shown(d) && answer(d));

/** Il primo pulsante dell'ultima fila: nella finestra dei cookie è «Rifiuta tutto». */
function answer(dialog: HTMLElement): HTMLElement | undefined {
  const buttons = [...dialog.querySelectorAll('button')].filter(shown);
  const last = Math.max(...buttons.map((b) => b.getBoundingClientRect().top));
  return buttons.find((b) => last - b.getBoundingClientRect().top < 10);
}

function choices(): HTMLElement[] {
  const dialog = openDialog();
  const found = [...(dialog ?? document).querySelectorAll<HTMLElement>(dialog ? ANY : VIDEOS)].filter((e) => shown(e) && !e.closest('.html5-video-player'));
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
export { ring as youtubeRing };

export function youtubeKey(key: Key): PageReply {
  const video = document.querySelector('video');
  const toggle = () => { if (video) void (video.paused ? video.play() : video.pause()); };
  if (key === 'back') {
    // Un Indietro solo: fuori dal video e di nuovo all'elenco da cui si era partiti.
    if (document.fullscreenElement) void document.exitFullscreen();
    return false;
  }
  if (key === 'playPause') toggle();
  else if (document.fullscreenElement && video) {
    if (key === 'ok') toggle();
    if (key === 'left') video.currentTime -= SEEK_SECONDS;
    if (key === 'right') video.currentTime += SEEK_SECONDS;
  } else if (key === 'ok') (ring.current?.isConnected ? ring.current : choices()[0])?.click();
  else if (key === 'up' || key === 'down' || key === 'left' || key === 'right') ring.move(key);
  return null;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Il lettore copre davvero lo schermo. */
function filled(player: HTMLElement): boolean {
  const r = player.getBoundingClientRect();
  return document.fullscreenElement !== null && r.width >= innerWidth * 0.97 && r.height >= innerHeight * 0.97;
}

/**
 * Aperto un video, lo si porta a tutto schermo appena è pronto. Il lettore però è pronto prima del resto della pagina: premendo
 * il suo pulsante troppo presto la pagina non se ne accorge e il video resta piccolo. Quindi si controlla, e nel caso si riprova.
 */
async function fullScreen(): Promise<void> {
  const place = location.href;
  let presses = 0;
  for (let i = 0; i < 80 && location.href === place; i++) {
    await pause(250);
    const player = document.querySelector<HTMLElement>('.html5-video-player');
    const button = player?.querySelector<HTMLElement>('.ytp-fullscreen-button');
    if (!player || !button || !(player.querySelector('video')!.readyState > 1)) continue;
    // Finito un video ne parte un altro, già a tutto schermo: il pulsante lo toglierebbe.
    if (filled(player)) return;
    if (presses < 4) {
      presses++;
      button.click();
      await pause(1000);
      if (filled(player) || location.href !== place) return;
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      continue;
    }
    // Il pulsante non basta: si ingrandisce il lettore da qui.
    const style = document.createElement('style');
    style.textContent = '.html5-video-player:fullscreen video { inset: 0 !important; width: 100% !important; height: 100% !important; object-fit: contain; }';
    document.head.append(style);
    await player.requestFullscreen().catch(() => {});
    return;
  }
}

const RESUMED = 'streambox-ripreso';
const RESUMES = 2;
/** Fin dove si è visto il video, in secondi. */
let watched = 0;

/**
 * A chi guarda senza account YouTube a volte manda solo il primo minuto, poi dice «Si è verificato un problema. Aggiorna».
 * Dal divano non si può: lo facciamo noi, dallo stesso punto. Se si riferma subito, o se il video non è mai partito, resta il messaggio.
 */
function resume(): void {
  const player = document.querySelector<HTMLElement>('.html5-video-player');
  const error = player?.querySelector<HTMLElement>('.ytp-error');
  if (!error || !shown(error)) {
    const at = player?.querySelector('video')?.currentTime ?? 0;
    if (at > 1 && !player!.classList.contains('ad-showing')) watched = at;
    return;
  }
  if (!watched) return;
  const at = Math.floor(watched);
  watched = 0;
  const url = new URL(location.href);
  const id = url.searchParams.get('v');
  const last = JSON.parse(sessionStorage.getItem(RESUMED) ?? 'null') as { id: string | null; at: number; tries: number } | null;
  const tries = last?.id === id && Math.abs(at - last.at) < 20 ? last.tries + 1 : 1;
  if (tries > RESUMES) {
    // Riaperto più tardi, quel video ha di nuovo i suoi tentativi.
    sessionStorage.removeItem(RESUMED);
    return;
  }
  sessionStorage.setItem(RESUMED, JSON.stringify({ id, at, tries }));
  url.searchParams.set('t', `${at}s`);
  location.replace(url);
}

export function youtubeTick(arrived: boolean): void {
  if (arrived) {
    ring.current = null;
    watched = 0;
    if (location.pathname === '/watch') void fullScreen();
  }
  if (location.pathname === '/watch') resume();
  const dialog = openDialog();
  // Una finestra può comparire a pagina già aperta. Finestre chiuse e pagine lasciate restano lì, nascoste.
  if (dialog && !dialog.contains(ring.current)) ring.focus(answer(dialog));
  else if (ring.current?.getClientRects().length === 0) ring.current = null;
  if (!ring.current?.isConnected && !document.fullscreenElement) ring.focus(choices().find((e) => e.matches('a[href*="/watch"]')));
  ring.draw();
}
