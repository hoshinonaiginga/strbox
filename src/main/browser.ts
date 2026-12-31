// Siti che vogliono un browser vero, YouTube compreso: si aprono in Firefox, comandato dal nostro componente.
// I due si parlano dentro questo PC, su una porta a caso che accetta solo chi conosce la parola segreta di quell'avvio.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Order, PageAction, PageReply, Report, View } from '../firefox/api.ts';
import type { BrowserAction, Key } from '../shared/protocol.ts';
import { findFirefox, prepareFirefox } from './firefox.ts';
import type { InputDriver, InputKey } from './input.ts';
import { describe, log } from './log.ts';

const SITE_KEYS = new Set<Key>(['up', 'down', 'left', 'right', 'ok', 'back', 'playPause']);
/** Senza il componente si premono i tasti che Firefox ha per le stesse cose. */
const ALONE_KEYS: Record<PageAction, InputKey> = {
  reload: 'f5', fullscreen: 'f11', back: 'altLeft', forward: 'altRight', zoomIn: 'ctrlPlus', zoomOut: 'ctrlMinus', pageUp: 'pageUp', pageDown: 'pageDown',
};
const REPLY_MS = 4000;
/** Quanto si aspetta che Firefox si chiuda da solo, salvando gli accessi, prima di chiuderlo noi. */
const CLOSE_MS = 4000;
/** Firefox finito senza essersi mai collegato: può essere solo il primo dei suoi processi. */
const LOST_MS = 10_000;
/** Se il componente non parte il sito si apre lo stesso, da usare col touchpad: mai una pagina ferma. */
const FALLBACK_S = 20;

/** Il numero lo mette chi lo manda. */
type NewOrder = Order extends infer O ? O extends Order ? Omit<O, 'id'> : never : never;

interface Wanted {
  url: string;
  name: string;
  view: View;
  /** In una finestra privata: alla chiusura Firefox dimentica tutto, e gli accessi fatti di solito lì non ci sono. */
  secret: boolean;
}

/** Un avvio di Firefox, dall'apertura alla chiusura. */
interface Run {
  wanted: Wanted;
  token: string;
  server: Server | null;
  child: ChildProcess | null;
  link: WebSocket | null;
  /** Si è collegato, o ha aperto il sito senza di noi. */
  arrived: boolean;
  alone: boolean;
  closing: boolean;
  youtube: boolean;
  replies: Map<number, (reply: PageReply) => void>;
}

export interface SiteBrowserOptions {
  appDir: string;
  profile: string;
  extension: string;
  input: InputDriver;
  /** YouTube si è aperto o non è più davanti. */
  onChange: () => void;
  onClosed: (error: string | null) => void;
}

/** Un servizio si scrive per nome, l'indirizzo di un sito no; una finestra privata nel registro è un sito come un altro. */
const label = ({ name, secret }: Wanted) => (secret || /\.\w+$/.test(name) ? 'un sito' : name);

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export class SiteBrowser {
  #o: SiteBrowserOptions;
  #run: Run | null = null;
  /** Chiesto mentre si stava chiudendo: si apre subito dopo. */
  #next: Wanted | null = null;
  #nextId = 1;

  constructor(options: SiteBrowserOptions) {
    this.#o = options;
  }

  get isOpen(): boolean {
    return this.#run !== null;
  }

  /** Firefox sta partendo: davanti c'è ancora la nostra app. */
  get isOpening(): boolean {
    return this.#run !== null && !this.#run.arrived;
  }

  /** Vero se il sito è aperto e ne accetta i comandi: Ricarica, Schermo intero e gli altri. */
  get takesCommands(): boolean {
    const run = this.#run;
    return run !== null && !run.closing && (run.link !== null || (run.alone && this.#o.input.available));
  }

  /** Vero se davanti c'è YouTube: quello che si scrive dal telefono è una ricerca. */
  get onYouTube(): boolean {
    return this.#run?.link != null && this.#run.wanted.view !== 'free' && this.#run.youtube;
  }

  /** Falso se la nostra copia di Firefox non c'è. */
  open(url: string, name: string, view: View = 'full', secret = false): boolean {
    return this.#open({ url, name, view, secret });
  }

  #open(wanted: Wanted): boolean {
    const run = this.#run;
    if (!run) return this.#start(wanted);
    if (run.closing) this.#next = wanted;
    // Senza il componente non si può mandare Firefox a un altro indirizzo, e una finestra privata non diventa normale: si riapre.
    else if (run.alone || run.wanted.view !== wanted.view || run.wanted.secret !== wanted.secret) {
      this.close();
      if (!this.isOpen) return this.#start(wanted);
      this.#next = wanted;
    } else {
      run.wanted = wanted;
      if (run.link) void this.#ask(run, { t: 'go', url: wanted.url, view: wanted.view });
    }
    return true;
  }

  close(): void {
    this.#next = null;
    const run = this.#run;
    if (!run || run.closing) return;
    run.closing = true;
    this.#o.onChange();
    if (run.link) void this.#ask(run, { t: 'close' });
    else this.#kill(run);
    setTimeout(() => this.#kill(run), CLOSE_MS).unref();
  }

  /** Falso se il tasto non è di quelli che si gestiscono qui. */
  key(key: Key): boolean {
    const run = this.#run;
    if (!run || run.wanted.view === 'free' || run.alone || !SITE_KEYS.has(key)) return false;
    if (run.link) void this.#tell(run, { t: 'key', key, native: this.#o.input.available });
    // Si sta ancora aprendo: si può solo cambiare idea.
    else if (key === 'back') this.close();
    return true;
  }

  /** Un comando del browser. Vale in tutte le viste, anche navigando liberi. */
  command(action: BrowserAction): void {
    const run = this.#run;
    if (!run || !this.takesCommands) return;
    if (action === 'close') this.close();
    else if (run.link) void this.#tell(run, { t: 'do', action });
    else this.#o.input.key(ALONE_KEYS[action]);
  }

  async #tell(run: Run, order: NewOrder): Promise<void> {
    const { input } = this.#o;
    const reply = await this.#ask(run, order);
    if (!reply || typeof reply !== 'object') return;
    if ('press' in reply) input.key(reply.press);
    else input.clickAt(reply.at.x, reply.at.y);
  }

  // --- Avvio e fine ---

  #start(wanted: Wanted): boolean {
    const exe = findFirefox(this.#o.appDir);
    if (!exe) return false;
    const run: Run = {
      wanted, token: randomBytes(32).toString('base64url'), server: null, child: null, link: null,
      arrived: false, alone: false, closing: false, youtube: false, replies: new Map(),
    };
    this.#run = run;
    log('browser', `${label(wanted)}: si apre`);
    void this.#launch(run, exe).catch((error: unknown) => {
      log('browser', `Firefox non parte: ${describe(error)}`, true);
      this.#gone(run, true);
    });
    return true;
  }

  async #launch(run: Run, exe: string): Promise<void> {
    prepareFirefox(exe, this.#o.profile, this.#o.extension);
    const port = await this.#listen(run);
    if (run.closing) { this.#gone(run, false); return; }
    const child = spawn(exe, [
      ...(run.wanted.view === 'full' ? ['--kiosk'] : []), '--no-remote', '--profile', this.#o.profile,
      ...(process.platform === 'win32' ? ['--wait-for-browser'] : []), ...(run.wanted.secret ? ['--private-window'] : []), `http://127.0.0.1:${port}/${run.token}`,
    ], { stdio: 'ignore' });
    run.child = child;
    child.once('error', (error) => {
      log('browser', `Firefox non parte: ${describe(error)}`, true);
      this.#gone(run, true);
    });
    child.once('exit', (code, signal) => {
      run.child = null;
      if (!run.closing) log('browser', `Firefox si è chiuso (${signal ?? `codice ${code}`})`, code !== 0);
      if (run.link) return;
      if (run.arrived || run.closing) this.#gone(run, false);
      else setTimeout(() => { if (!run.link && !run.arrived) this.#gone(run, !run.closing); }, LOST_MS).unref();
    });
  }

  #kill(run: Run): void {
    if (this.#run !== run) return;
    if (!run.child) { if (!run.link) this.#gone(run, false); return; }
    // Su Windows Firefox è fatto di più processi, e il primo aspetta soltanto gli altri.
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(run.child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
    else run.child.kill();
  }

  #gone(run: Run, failed: boolean): void {
    if (this.#run !== run) return;
    this.#run = null;
    run.link?.terminate();
    run.server?.close();
    run.server?.closeAllConnections();
    for (const done of run.replies.values()) done(null);
    const next = this.#next;
    this.#next = null;
    if (next && !failed) { this.#open(next); return; }
    this.#o.onChange();
    if (failed) log('browser', `${label(run.wanted)}: non si è aperto`, true);
    this.#o.onClosed(failed ? `Non riesco ad aprire ${run.wanted.name}.` : null);
  }

  // --- Collegamento ---

  async #listen(run: Run): Promise<number> {
    let host = '';
    const server = createServer((req, res) => {
      const known = req.headers.host === host && req.method === 'GET';
      if (known && req.url === `/${run.token}`) {
        // Aperto senza il componente, e con Indietro si è tornati qui: è finita, e nessun altro se ne accorgerebbe.
        if (run.alone) setImmediate(() => this.close());
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        });
        res.end(`<!doctype html><title>Streambox</title>${run.arrived ? '' : `<meta http-equiv="refresh" content="${FALLBACK_S};url=/${run.token}/vai">`}
          <style>body{background:#2f3237;color:#fff;font:600 44px system-ui;display:grid;place-items:center;height:100vh;margin:0;cursor:none}</style>
          <p>${run.arrived ? '' : `Apro ${escapeHtml(run.wanted.name)}…`}</p>`);
      } else if (known && req.url === `/${run.token}/vai`) {
        run.arrived = run.alone = true;
        log('browser', 'Il componente di Streambox non risponde: Firefox si comanda solo con tastiera e touchpad', true);
        res.writeHead(302, { Location: run.wanted.url, 'Referrer-Policy': 'no-referrer' }).end();
        this.#o.onChange();
      } else res.writeHead(404).end();
    });
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    server.on('upgrade', (req, socket, head) => {
      const allowed = req.headers.host === host && req.url === `/${run.token}` && req.headers.origin?.startsWith('moz-extension://') && !run.link;
      if (allowed) sockets.handleUpgrade(req, socket, head, (ws) => this.#connected(run, ws));
      else socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    });
    run.server = server;
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const { port } = server.address() as AddressInfo;
    host = `127.0.0.1:${port}`;
    return port;
  }

  #connected(run: Run, link: WebSocket): void {
    run.link = link;
    run.arrived = true;
    run.alone = false;
    link.on('error', () => link.terminate());
    link.on('message', (data) => {
      const report = JSON.parse(data.toString()) as Report;
      if ('youtube' in report) {
        if (run.youtube === report.youtube) return;
        run.youtube = report.youtube;
        this.#o.onChange();
      } else run.replies.get(report.id)?.(report.reply);
    });
    link.on('close', () => {
      run.link = null;
      if (this.#run !== run) return;
      if (!run.child) { this.#gone(run, false); return; }
      // Firefox si sta chiudendo: finché non ha finito il suo profilo è occupato.
      run.closing = true;
      setTimeout(() => this.#kill(run), CLOSE_MS).unref();
    });
    this.#o.onChange();
    if (run.closing) void this.#ask(run, { t: 'close' });
    else void this.#ask(run, { t: 'go', url: run.wanted.url, view: run.wanted.view });
  }

  #ask(run: Run, order: NewOrder): Promise<PageReply> {
    return new Promise((resolve) => {
      const id = this.#nextId++;
      const done = (reply: PageReply) => { clearTimeout(timer); run.replies.delete(id); resolve(reply); };
      const timer = setTimeout(() => done(null), REPLY_MS);
      run.replies.set(id, done);
      run.link?.send(JSON.stringify({ id, ...order }));
    });
  }
}
