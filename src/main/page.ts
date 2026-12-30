// YouTube dentro l'app: il sito normale, usato con frecce, OK e Indietro. La ricerca si scrive dal telefono.
import { WebContentsView, type BrowserWindow } from 'electron';
import { join } from 'node:path';
import type { Key, NavAction } from '../shared/protocol.ts';

const SITE = process.env.STREAMBOX_YOUTUBE || 'https://www.youtube.com';
/** Restare qui dentro: YouTube e la pagina dei cookie. L'accesso con l'account Google si fa nel browser. */
const ALLOWED = [new URL(SITE).host, 'www.youtube.com', 'youtube.com', 'm.youtube.com', 'consent.youtube.com', 'consent.google.com'];
const PHYSICAL: Record<string, NavAction | 'playPause'> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', Escape: 'back',
  BrowserBack: 'back', BrowserHome: 'home', MediaPlayPause: 'playPause',
};

export class Page {
  #window: BrowserWindow;
  #view: WebContentsView | null = null;
  #onChange: (playing: boolean) => void;
  #onClosed: (error: string | null) => void;
  #onHome: () => void;

  constructor(window: BrowserWindow, onChange: (playing: boolean) => void, onClosed: (error: string | null) => void, onHome: () => void) {
    this.#window = window;
    this.#onChange = onChange;
    this.#onClosed = onClosed;
    this.#onHome = onHome;
    window.on('resize', () => this.#resize());
  }

  get isOpen(): boolean {
    return this.#view !== null;
  }

  search(text: string): void {
    this.#load(`${SITE}/results?search_query=${encodeURIComponent(text)}`);
  }

  video(id: string): void {
    this.#load(`${SITE}/watch?v=${encodeURIComponent(id)}`);
  }

  close(error: string | null = null): void {
    const view = this.#view;
    if (!view) return;
    this.#view = null;
    this.#window.contentView.removeChildView(view);
    view.webContents.close();
    this.#window.webContents.focus();
    this.#onChange(false);
    this.#onClosed(error);
  }

  key(action: Key): void {
    const contents = this.#view?.webContents;
    if (!contents) return;
    if (action === 'home') this.close();
    else if (action === 'back' || action === 'escape') {
      if (!contents.navigationHistory.canGoBack()) this.close();
      else void contents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {})
        .then(() => { if (!contents.isDestroyed()) contents.navigationHistory.goBack(); });
    } else {
      // Il tasto arriva dal telefono: per la pagina deve contare come un gesto di chi guarda, altrimenti
      // Chromium salta le pagine aperte così quando si torna indietro.
      void contents.executeJavaScript('0', true).catch(() => {}).then(() => { if (!contents.isDestroyed()) contents.send('nav', action); });
    }
  }

  #load(url: string): void {
    if (!this.#view) this.#open();
    void this.#view!.webContents.loadURL(url).catch(() => {});
  }

  #open(): void {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, 'page-preload.cjs'), partition: 'persist:youtube',
        contextIsolation: true, nodeIntegration: false, sandbox: true, autoplayPolicy: 'no-user-gesture-required',
        // La finestra è già a schermo intero: ci deve restare anche quando il video ne esce.
        disableHtmlFullscreenWindowResize: true,
      },
    });
    this.#view = view;
    const { webContents: contents } = view;
    view.setBackgroundColor('#0f0f0f');
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => {
      if (!URL.canParse(event.url) || !ALLOWED.includes(new URL(event.url).host)) event.preventDefault();
    });
    contents.session.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'fullscreen'));
    contents.on('media-started-playing', () => this.#onChange(true));
    contents.on('media-paused', () => this.#onChange(false));
    contents.on('did-navigate', (_e, url) => this.#arrived(url));
    contents.on('did-navigate-in-page', (_e, url, main) => { if (main) this.#arrived(url); });
    contents.on('did-fail-load', (_e, code, _d, _url, main) => {
      // -3: caricamento sostituito da un altro.
      if (main && code !== -3) this.close('YouTube non risponde. Controlla che internet funzioni e riprova.');
    });
    contents.on('render-process-gone', () => this.close());
    contents.on('before-input-event', (event, input) => {
      const action = PHYSICAL[input.key];
      if (input.type !== 'keyDown' || !action) return;
      event.preventDefault();
      if (action === 'home') this.#onHome();
      this.key(action);
    });
    this.#window.contentView.addChildView(view);
    this.#resize();
    contents.focus();
    this.#onChange(false);
  }

  /** Aperto un video, lo si porta a tutto schermo: i siti lo permettono solo come risposta a un gesto. */
  #arrived(url: string): void {
    const contents = this.#view?.webContents;
    if (!contents || new URL(url).pathname !== '/watch') return;
    void contents.executeJavaScript(`(async () => {
      for (let i = 0; i < 40; i++) {
        const button = document.querySelector('.ytp-fullscreen-button');
        if (location.pathname !== '/watch' || document.fullscreenElement) return;
        if (button && document.querySelector('video')?.readyState > 1) { button.click(); return; }
        await new Promise((r) => setTimeout(r, 250));
      }
    })()`, true).catch(() => {});
  }

  #resize(): void {
    const { width, height } = this.#window.getContentBounds();
    this.#view?.setBounds({ x: 0, y: 0, width, height });
  }
}
