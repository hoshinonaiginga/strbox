// Siti che vogliono un browser vero: si aprono a schermo intero in una finestra senza barre, comandata da qui.
// Il collegamento passa da un canale privato tra i due processi: nessun altro programma può usarlo.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import type { Key } from '../shared/protocol.ts';
import type { SiteReply } from './site-ring.ts';

const WORLD = 'streambox';
const REPLY_TIMEOUT_MS = 4000;

type Json = Record<string, unknown>;

/** Edge c'è in ogni Windows; altrove, e per le prove, si può indicare un altro browser. */
export function findBrowser(env = process.env): string | null {
  const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA];
  const candidates = [
    env.STREAMBOX_BROWSER,
    ...roots.map((r) => r && join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    ...roots.map((r) => r && join(r, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    ...(process.platform === 'win32' ? [] : (env.PATH ?? '').split(delimiter).flatMap((d) => ['chromium', 'google-chrome'].map((n) => join(d, n)))),
  ];
  return candidates.find((p) => p && existsSync(p)) ?? null;
}

const NATIVE: Partial<Record<Key, { key: string; code: number; text?: string }>> = {
  left: { key: 'ArrowLeft', code: 37 }, right: { key: 'ArrowRight', code: 39 }, up: { key: 'ArrowUp', code: 38 }, down: { key: 'ArrowDown', code: 40 },
  ok: { key: ' ', code: 32, text: ' ' }, playPause: { key: ' ', code: 32, text: ' ' },
};

export class SiteBrowser {
  #dataDir: string;
  #script: string;
  #onClosed: (error: string | null) => void;
  #child: ChildProcess | null = null;
  #pipe: Writable | null = null;
  #replies = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  #nextId = 1;
  /** Finestre aperte, l'ultima è quella che si usa: alcuni siti ne aprono una per l'accesso. */
  #pages: { target: string; session: string }[] = [];
  /** Si sta chiudendo; intanto si può già aver chiesto un altro sito, che si apre subito dopo. */
  #closing = false;
  #next: { url: string; name: string } | null = null;

  constructor(dataDir: string, scriptFile: string, onClosed: (error: string | null) => void) {
    this.#dataDir = dataDir;
    this.#script = readFileSync(scriptFile, 'utf8');
    this.#onClosed = onClosed;
  }

  get isOpen(): boolean {
    return this.#child !== null;
  }

  /** Falso se sul PC non c'è un browser adatto. */
  open(url: string, name: string): boolean {
    const page = this.#pages.at(-1);
    if (page && !this.#closing) {
      void this.#send('Page.navigate', { url }, page.session).catch(() => {});
      return true;
    }
    if (this.#child) {
      if (this.#closing) this.#next = { url, name };
      return true;
    }
    const path = findBrowser();
    if (!path) return false;
    const child = spawn(path, [
      `--app=${url}`, '--start-fullscreen', '--remote-debugging-pipe', `--user-data-dir=${join(this.#dataDir, 'browser')}`,
      '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', '--autoplay-policy=no-user-gesture-required',
      ...(process.env.STREAMBOX_BROWSER_ARGS?.split(' ') ?? []),
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    this.#child = child;
    this.#pipe = child.stdio[3] as Writable;
    this.#pipe.on('error', () => {});
    this.#listen(child.stdio[4] as Readable);
    let failed = false;
    child.once('error', () => { failed = true; this.#gone(child, `Non riesco ad aprire ${name}.`); });
    child.once('exit', () => { if (!failed) this.#gone(child, null); });
    void this.#send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
    return true;
  }

  close(): void {
    const child = this.#child;
    this.#next = null;
    if (!child || this.#closing) return;
    this.#closing = true;
    // Chiusura gentile: così il sito ricorda l'accesso. Se non risponde, si chiude e basta.
    void this.#send('Browser.close').catch(() => {});
    const timer = setTimeout(() => { if (this.#child === child) child.kill(); }, 3000);
    child.once('exit', () => clearTimeout(timer));
  }

  /** Falso se il tasto non è di quelli che si gestiscono qui. */
  key(key: Key): boolean {
    const page = this.#pages.at(-1);
    if (key === 'back') void this.#back(page?.session).catch(() => {});
    else if (key in NATIVE) { if (page) void this.#nav(key, page.session).catch(() => {}); }
    else return false;
    return true;
  }

  async #nav(key: Key, session: string): Promise<void> {
    const reply = await this.#inPage(`streamboxNav(${JSON.stringify(key)})`, session) as SiteReply | undefined;
    if (typeof reply === 'object' && reply) {
      const at = { x: reply.x, y: reply.y };
      await this.#send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at }, session);
      for (const type of ['mousePressed', 'mouseReleased']) await this.#send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }, session);
    } else if (reply === 'tasto') {
      const { key: name, code, text } = NATIVE[key]!;
      const event = { key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: code };
      await this.#send('Input.dispatchKeyEvent', { type: 'keyDown', ...event, ...(text ? { text } : {}) }, session);
      await this.#send('Input.dispatchKeyEvent', { type: 'keyUp', ...event }, session);
    }
  }

  /** Esce dal video a tutto schermo, poi torna alla pagina prima; dalla prima pagina si chiude tutto. */
  async #back(session?: string): Promise<void> {
    if (!session) { this.close(); return; }
    if (this.#pages.length > 1) { await this.#send('Page.close', {}, session); return; }
    if (await this.#inPage('document.fullscreenElement ? document.exitFullscreen().then(() => true) : false', session).catch(() => false)) return;
    const { currentIndex, entries } = await this.#send('Page.getNavigationHistory', {}, session) as { currentIndex: number; entries: { id: number; url: string }[] };
    const previous = entries[currentIndex - 1];
    if (!previous || previous.url === 'about:blank') this.close();
    else await this.#send('Page.navigateToHistoryEntry', { entryId: previous.id }, session);
  }

  /** Lo script si inserisce da solo se la pagina è cambiata; dopo la prima volta non fa nulla. */
  async #inPage(expression: string, session: string): Promise<unknown> {
    const { frameTree } = await this.#send('Page.getFrameTree', {}, session) as { frameTree: { frame: { id: string } } };
    const { executionContextId } = await this.#send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: WORLD }, session);
    const { result } = await this.#send('Runtime.evaluate', {
      expression: `${this.#script};\n${expression}`, contextId: executionContextId, userGesture: true, awaitPromise: true, returnByValue: true,
    }, session) as { result?: { value?: unknown } };
    return result?.value;
  }

  // --- Collegamento ---

  #send(method: string, params: Json = {}, sessionId?: string): Promise<Json> {
    return new Promise((resolve, reject) => {
      const id = this.#nextId++;
      const timer = setTimeout(() => { this.#replies.delete(id); reject(new Error('nessuna risposta')); }, REPLY_TIMEOUT_MS);
      const end = <T>(done: (v: T) => void) => (v: T) => { clearTimeout(timer); done(v); };
      this.#replies.set(id, { resolve: end(resolve), reject: end(reject) });
      this.#pipe?.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }

  #listen(stream: Readable): void {
    let parts: Buffer[] = [];
    stream.on('error', () => {});
    stream.on('data', (data: Buffer) => {
      let from = 0;
      for (let end = data.indexOf(0); end >= 0; end = data.indexOf(0, from)) {
        this.#receive(JSON.parse(Buffer.concat([...parts, data.subarray(from, end)]).toString('utf8')) as Json);
        parts = [];
        from = end + 1;
      }
      if (from < data.length) parts.push(data.subarray(from));
    });
  }

  #receive(msg: Json): void {
    if (typeof msg.id === 'number') {
      const reply = this.#replies.get(msg.id);
      this.#replies.delete(msg.id);
      if (msg.error) reply?.reject(new Error((msg.error as { message?: string }).message));
      else reply?.resolve((msg.result ?? {}) as Json);
      return;
    }
    const params = (msg.params ?? {}) as { sessionId?: string; targetInfo?: { type: string; targetId: string } };
    if (msg.method === 'Target.attachedToTarget' && params.targetInfo?.type === 'page') {
      const session = params.sessionId!;
      this.#pages.push({ target: params.targetInfo.targetId, session });
      void this.#send('Page.enable', {}, session).catch(() => {});
      void this.#fullScreen(params.targetInfo.targetId).catch(() => {});
      this.#ringSoon(session);
    }
    if (msg.method === 'Target.detachedFromTarget') {
      this.#pages = this.#pages.filter((p) => p.session !== params.sessionId);
      // Chiusa anche l'ultima finestra: il browser sta per finire da solo.
      if (this.#pages.length === 0) this.#closing = true;
    }
    if (msg.method === 'Page.loadEventFired' && typeof msg.sessionId === 'string') this.#ringSoon(msg.sessionId);
  }

  /** La cornice compare appena la pagina è pronta, senza aspettare il primo tasto. */
  #ringSoon(session: string): void {
    void this.#inPage('0', session).catch(() => {});
  }

  async #fullScreen(targetId: string): Promise<void> {
    const { windowId, bounds } = await this.#send('Browser.getWindowForTarget', { targetId }) as { windowId: number; bounds: { windowState?: string } };
    if (bounds.windowState !== 'fullscreen') await this.#send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } });
  }

  #gone(child: ChildProcess, error: string | null): void {
    if (this.#child !== child) return;
    this.#child = this.#pipe = null;
    this.#pages = [];
    this.#closing = false;
    for (const r of this.#replies.values()) r.reject(new Error('browser chiuso'));
    this.#replies.clear();
    const next = this.#next;
    this.#next = null;
    if (next && !error) this.open(next.url, next.name);
    else this.#onClosed(error);
  }
}
