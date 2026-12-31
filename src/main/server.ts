// Server del telecomando: consegna la pagina al telefono e riceve i comandi via WebSocket.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { PAD_ALL } from '../shared/consoles.ts';
import {
  BROWSER_ACTIONS, KEYS, MAX_NAME, MAX_TEXT, MAX_URL, REPAIRS, WINDOWS_ACTIONS,
  type Applied, type BrowserAction, type Diagnosis, type Field, type FieldSet, type Key, type NavAction, type PhoneMessage, type Playing, type Repair,
  type ServerMessage, type Style, type Watching, type WindowsAction,
} from '../shared/protocol.ts';
import { isOpener } from './desktop.ts';
import type { Device, DeviceStore } from './devices.ts';
import type { InputDriver } from './input.ts';
import { log, logSeldom } from './log.ts';
import { isPrivateAddress, lanAddresses } from './network.ts';
import type { Pairing } from './pairing.ts';

const AUTH_TIMEOUT_MS = 5 * 60_000; // tempo per leggere il codice sulla TV e scriverlo
/** Il telefono si fa sentire ogni 5 secondi: se tace più a lungo, i tasti del controller si lasciano andare. */
const PAD_SILENCE_MS = 8000;
const HEARTBEAT_MS = 15_000;
const MAX_UNPAIRED = 20;
const NAV_KEYS = new Set<Key>(['up', 'down', 'left', 'right', 'ok', 'back', 'home']);
const WRITING_KEYS = new Set<Key>(['enter', 'backspace', 'tab', 'escape']);

const FILES: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/phone.js': { file: 'phone.js', type: 'text/javascript; charset=utf-8' },
  '/phone.css': { file: 'phone.css', type: 'text/css; charset=utf-8' },
};

/** Quello che il server chiede alla schermata TV. */
export interface Tv {
  style(): Style;
  /** Vero anche mentre si guarda un canale, qualunque finestra abbia il focus. */
  isInFront(): boolean;
  watching(): Watching | null;
  /** Sito aperto nel browser in cui quello che si scrive è una ricerca, o null. */
  page(): string | null;
  pageText(text: string): void;
  /** Apre un indirizzo web nel browser. */
  open(url: string, secret: boolean): void;
  /** Vero se il sito aperto accetta i comandi del browser. */
  browser(): boolean;
  browserAction(action: BrowserAction): void;
  /** Gioco aperto, o null. */
  game(): Playing | null;
  /** Tasti del controller tenuti giù, un bit ciascuno. */
  pad(held: number): void;
  /** Sito o gioco aperto: frecce, OK e Indietro vanno a lui. Falso se non c'è o il tasto non è per lui. */
  otherKey(key: Key): boolean;
  /** Falso se Windows non accetta il comando. */
  windows(action: WindowsAction): boolean;
  diagnose(): Promise<Diagnosis>;
  /** Restituisce quello che il telefono deve mostrare. */
  repair(what: Repair): Promise<string>;
  /** Falso se non c'è nulla da mettere in pausa nella nostra app. */
  playPause(): boolean;
  nav(action: NavAction): void;
  setField(msg: FieldSet): void;
  bringToFront(): void;
}

export interface RemoteServerOptions {
  port: number;
  phoneDir: string;
  devices: DeviceStore;
  pairing: Pairing;
  tv: Tv;
  input: InputDriver;
  onPhonesChanged?: () => void;
  onPaired?: (name: string) => void;
  /** Per le prove: dopo quanto silenzio un telefono non tiene più giù i tasti. */
  padSilenceMs?: number;
}

interface Client {
  conn: number;
  socket: WebSocket;
  kind: string;
  device: Device | null;
  ack: number;
  alive: boolean;
  /** Sta trascinando: il tasto del mouse è giù. */
  holding: boolean;
  /** Tasti del controller che questo telefono tiene giù. */
  pad: number;
  padTimer: NodeJS.Timeout | undefined;
  /** Ha chiesto una diagnosi che non è ancora pronta. */
  asking: boolean;
  authTimer: NodeJS.Timeout;
}

function deviceKind(userAgent = ''): string {
  if (/android/i.test(userAgent)) return 'Telefono Android';
  if (/iphone|ipad/i.test(userAgent)) return 'iPhone o iPad';
  return 'Computer';
}

const isInt = (v: unknown): v is number => Number.isInteger(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_TEXT;

/** Controlla forma e tipi. Restituisce null senza dettagli: il contenuto non deve finire nei log. */
export function parseMessage(raw: string): PhoneMessage | null {
  let m: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    m = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (m.t) {
    case 'ping': return { t: 'ping' };
    case 'click': return m.button === 'left' || m.button === 'right' ? { t: 'click', button: m.button } : null;
    case 'hold': return typeof m.down === 'boolean' ? { t: 'hold', down: m.down } : null;
    case 'rename': return typeof m.name === 'string' && m.name.length <= MAX_NAME ? { t: 'rename', name: m.name } : null;
    case 'open': return typeof m.url === 'string' && m.url.length <= MAX_URL && URL.canParse(m.url) && /^https?:$/.test(new URL(m.url).protocol) ? { t: 'open', url: m.url, secret: m.secret === true } : null;
    case 'browser': return BROWSER_ACTIONS.includes(m.action as BrowserAction) ? { t: 'browser', action: m.action as BrowserAction } : null;
    case 'windows': return WINDOWS_ACTIONS.includes(m.action as WindowsAction) ? { t: 'windows', action: m.action as WindowsAction } : null;
    case 'diagnose': return { t: 'diagnose' };
    case 'repair': return REPAIRS.includes(m.what as Repair) ? { t: 'repair', what: m.what as Repair } : null;
    case 'auth': return typeof m.token === 'string' ? { t: 'auth', token: m.token } : null;
    case 'pair': return typeof m.code === 'string' ? { t: 'pair', code: m.code } : null;
    case 'key': return KEYS.includes(m.key as Key) ? { t: 'key', key: m.key as Key } : null;
    case 'type': return isInt(m.id) && isText(m.text) ? { t: 'type', id: m.id, text: m.text } : null;
    case 'field':
      return isInt(m.session) && isInt(m.seq) && isText(m.value)
        ? { t: 'field', session: m.session, seq: m.seq, value: m.value } : null;
    case 'pad': return isInt(m.held) && m.held >= 0 && m.held <= PAD_ALL ? { t: 'pad', held: m.held } : null;
    case 'move': case 'scroll':
      return isInt(m.dx) && isInt(m.dy) && Math.abs(m.dx) <= 2000 && Math.abs(m.dy) <= 2000
        ? { t: m.t, dx: m.dx, dy: m.dy } : null;
    default: return null;
  }
}

/** Il testo va in una riga sola: niente a capo o caratteri di controllo digitati per sbaglio. */
export const cleanText = (text: string) => text.replace(/\r\n|[\r\n\t]/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '');

export class RemoteServer {
  #o: RemoteServerOptions;
  #http: Server;
  #wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  #clients = new Set<Client>();
  #nextConn = 1;
  #field: Field | null = null;
  #heartbeat: NodeJS.Timeout | undefined;

  constructor(options: RemoteServerOptions) {
    this.#o = options;
    this.#http = createServer((req, res) => void this.#serve(req, res));
    this.#http.on('upgrade', (req, socket, head) => this.#upgrade(req, socket, head));
  }

  get port(): number {
    const address = this.#http.address();
    return typeof address === 'object' && address ? address.port : this.#o.port;
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#http.once('error', reject);
      this.#http.listen(this.#o.port, '0.0.0.0', () => {
        this.#http.off('error', reject);
        resolve();
      });
    });
    this.#heartbeat = setInterval(() => this.#checkAlive(), HEARTBEAT_MS);
  }

  async stop(): Promise<void> {
    clearInterval(this.#heartbeat);
    for (const c of this.#clients) c.socket.terminate();
    await new Promise<void>((resolve) => this.#http.close(() => resolve()));
  }

  isConnected(deviceId: string): boolean {
    return [...this.#clients].some((c) => c.device?.id === deviceId);
  }

  revoke(deviceId: string): void {
    this.#o.devices.remove(deviceId);
    for (const c of this.#clients) {
      if (c.device?.id !== deviceId) continue;
      c.device = null;
      this.#send(c, { t: 'need-pairing' });
      c.socket.close();
    }
    this.#o.onPhonesChanged?.();
  }

  /** La TV riferisce il campo attivo, e quale modifica del telefono contiene già. */
  fieldChanged(field: Field | null, applied?: Applied): void {
    this.#field = field;
    if (applied) {
      for (const c of this.#clients) if (c.conn === applied.conn) c.ack = applied.seq;
    }
    this.broadcastState();
  }

  broadcastState(): void {
    for (const c of this.#clients) if (c.device) this.#sendState(c);
  }

  // --- HTTP ---

  /** Host tra i nostri indirizzi: blocca i siti che puntano un loro nome verso questo PC. */
  #isOurHost(host: string | undefined): boolean {
    return ['127.0.0.1', 'localhost', ...lanAddresses()].some((a) => host === `${a}:${this.port}`);
  }

  async #serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = req.headers.host;
    if (!isPrivateAddress(req.socket.remoteAddress) || !this.#isOurHost(host)) {
      res.writeHead(403).end();
      return;
    }
    const entry = FILES[req.url?.split('?')[0] ?? ''];
    if (req.method !== 'GET' || !entry) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(join(this.#o.phoneDir, entry.file));
      res.writeHead(200, {
        'Content-Type': entry.type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          `default-src 'none'; script-src 'self'; style-src 'self'; connect-src ws://${host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      });
      res.end(body);
    } catch {
      res.writeHead(500).end();
    }
  }

  // --- WebSocket ---

  #upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const { host, origin } = req.headers;
    const unpaired = [...this.#clients].filter((c) => !c.device).length;
    const allowed = req.url === '/ws' && isPrivateAddress(req.socket.remoteAddress)
      && this.#isOurHost(host) && origin === `http://${host}` && unpaired < MAX_UNPAIRED;
    if (!allowed) {
      logSeldom('telefono', 'Rifiutato un collegamento che non viene dalla nostra pagina', true);
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    this.#wss.handleUpgrade(req, socket, head, (ws) => this.#connected(ws, req));
  }

  #connected(socket: WebSocket, req: IncomingMessage): void {
    const client: Client = {
      conn: this.#nextConn++,
      socket,
      kind: deviceKind(req.headers['user-agent']),
      device: null,
      ack: 0,
      alive: true,
      holding: false,
      pad: 0,
      padTimer: undefined,
      asking: false,
      authTimer: setTimeout(() => socket.close(), AUTH_TIMEOUT_MS),
    };
    this.#clients.add(client);
    socket.on('pong', () => { client.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearTimeout(client.authTimer);
      clearTimeout(client.padTimer);
      this.#clients.delete(client);
      // Telefono sparito mentre trascinava: il tasto non deve restare premuto.
      if (client.holding) this.#o.input.hold(false);
      if (client.pad) this.#pad();
      if (!client.device) return;
      log('telefono', `${client.device.name}: scollegato`);
      this.#o.onPhonesChanged?.();
    });
    socket.on('message', (data, isBinary) => {
      const msg = isBinary ? null : parseMessage(data.toString());
      if (!msg) return;
      client.alive = true;
      if (client.pad) this.#watchPad(client);
      if (msg.t === 'ping') this.#send(client, { t: 'pong' });
      else if (client.device) this.#command(client, msg);
      else this.#authenticate(client, msg);
    });
  }

  /** Senza token valido si può solo presentare il token o provare il codice. */
  #authenticate(client: Client, msg: PhoneMessage): void {
    if (msg.t === 'auth') {
      const device = this.#o.devices.find(msg.token);
      if (device) this.#welcome(client, device);
      else this.#send(client, { t: 'need-pairing' });
      return;
    }
    if (msg.t !== 'pair') return;

    const check = this.#o.pairing.check(msg.code);
    if (check.ok) {
      const { device, token } = this.#o.devices.add(client.kind);
      this.#send(client, { t: 'paired', token });
      this.#welcome(client, device);
      this.#o.onPaired?.(device.name);
    } else {
      log('telefono', check.reason === 'locked' ? 'Troppi codici sbagliati' : 'Codice sbagliato o scaduto', true);
      this.#send(client, { t: 'pair-failed', reason: check.reason, retryInSeconds: check.retryInSeconds });
      this.#o.onPhonesChanged?.();
    }
  }

  #welcome(client: Client, device: Device): void {
    clearTimeout(client.authTimer);
    client.device = device;
    // Lo stesso telefono, ricollegato: il collegamento di prima può sembrare ancora vivo, ma i suoi tasti non valgono più.
    for (const c of this.#clients) if (c !== client && c.device?.id === device.id && c.pad) this.#release(c);
    log('telefono', `${device.name}: collegato`);
    this.#send(client, { t: 'welcome', name: device.name });
    this.#sendState(client);
    this.#o.onPhonesChanged?.();
  }

  #command(client: Client, msg: PhoneMessage): void {
    const { tv, input } = this.#o;
    switch (msg.t) {
      case 'key':
        this.#key(client, msg.key);
        break;
      case 'field':
        if (tv.isInFront() && this.#field?.session === msg.session) {
          tv.setField({ session: msg.session, value: cleanText(msg.value), conn: client.conn, seq: msg.seq });
        } else {
          this.#sendState(client);
        }
        break;
      case 'type':
        void this.#type(client, msg.id, cleanText(msg.text));
        break;
      case 'move':
        this.#report(client, input.move(msg.dx, msg.dy));
        break;
      case 'click':
        this.#report(client, input.click(msg.button));
        break;
      case 'hold':
        client.holding = msg.down;
        this.#report(client, input.hold(msg.down));
        break;
      case 'scroll':
        this.#report(client, input.scroll(msg.dx, msg.dy));
        break;
      case 'pad':
        client.pad = msg.held;
        this.#watchPad(client);
        this.#pad();
        break;
      case 'open':
        tv.open(msg.url, msg.secret);
        break;
      case 'browser':
        // Un attimo prima di tornare alla TV il telefono può avere ancora davanti questi tasti.
        if (!tv.isInFront() && tv.browser()) tv.browserAction(msg.action);
        break;
      case 'windows':
        // Chiudi finestra chiuderebbe Streambox, e con lui il telecomando.
        if (isOpener(msg.action) || !tv.isInFront()) this.#report(client, tv.windows(msg.action));
        break;
      case 'diagnose':
        void this.#diagnose(client);
        break;
      case 'repair':
        void tv.repair(msg.what).then((text) => this.#send(client, { t: 'repaired', text }));
        break;
      case 'rename': {
        const name = cleanText(msg.name).trim();
        const id = client.device?.id;
        if (!name || !id) break;
        this.#o.devices.rename(id, name);
        for (const c of this.#clients) {
          if (c.device?.id !== id) continue;
          c.device = { ...c.device, name };
          this.#send(c, { t: 'renamed', name });
        }
        this.#o.onPhonesChanged?.();
        break;
      }
    }
  }

  async #diagnose(client: Client): Promise<void> {
    if (client.asking) return;
    client.asking = true;
    try {
      const { about, checks, lines, report } = await this.#o.tv.diagnose();
      // Intanto il telefono può essere stato tolto.
      if (client.device) this.#send(client, { t: 'diagnosis', about, checks, lines, report });
    } finally {
      client.asking = false;
    }
  }

  #watchPad(client: Client): void {
    clearTimeout(client.padTimer);
    if (client.pad) client.padTimer = setTimeout(() => this.#release(client), this.#o.padSilenceMs ?? PAD_SILENCE_MS);
  }

  #release(client: Client): void {
    clearTimeout(client.padTimer);
    client.pad = 0;
    this.#pad();
  }

  /** Con due telefoni collegati i tasti si sommano. */
  #pad(): void {
    let held = 0;
    for (const c of this.#clients) if (c.device) held |= c.pad;
    this.#o.tv.pad(held);
  }

  #key(client: Client, key: Key): void {
    const { tv, input } = this.#o;
    if (key === 'playPause' && tv.playPause()) return;
    if (key === 'home') {
      if (!tv.isInFront()) tv.bringToFront();
      tv.nav('home');
    } else if (tv.isInFront() && NAV_KEYS.has(key)) {
      tv.nav(key as NavAction);
    } else if (tv.isInFront() && WRITING_KEYS.has(key)) {
      return; // nei nostri campi il testo si modifica direttamente nella casella
    } else if (!tv.otherKey(key)) {
      this.#report(client, input.key(key));
    }
  }

  async #type(client: Client, id: number, text: string): Promise<void> {
    const { tv, input } = this.#o;
    let result: 'ok' | 'app-in-front' | 'unavailable' | 'failed';
    if (tv.isInFront() || tv.game()) result = 'app-in-front';
    else if (tv.page()) { tv.pageText(text); result = 'ok'; }
    else if (!input.available) result = 'unavailable';
    else result = (await input.text(text)) ? 'ok' : 'failed';
    if (result === 'failed') this.#refused();
    this.#send(client, { t: 'typed', id, result });
  }

  #report(client: Client, ok: boolean): void {
    if (ok) return;
    if (this.#o.input.available) this.#refused();
    this.#send(client, { t: 'input-failed' });
  }

  /** Senza dire quale tasto o quale testo. */
  #refused(): void {
    logSeldom('telefono', 'Windows non ha accettato un comando: davanti c\'è una sua finestra protetta?', true);
  }

  #sendState(client: Client): void {
    const appInFront = this.#o.tv.isInFront();
    const page = appInFront ? null : this.#o.tv.page();
    this.#send(client, {
      t: 'state', style: this.#o.tv.style(), appInFront, field: appInFront ? this.#field : null, watching: this.#o.tv.watching(),
      page, browser: !appInFront && this.#o.tv.browser(), game: this.#o.tv.game(), ack: client.ack, canControlPc: this.#o.input.available,
    });
  }

  #send(client: Client, msg: ServerMessage): void {
    if (client.socket.readyState === client.socket.OPEN) client.socket.send(JSON.stringify(msg));
  }

  #checkAlive(): void {
    for (const c of this.#clients) {
      if (!c.alive) {
        c.socket.terminate();
        continue;
      }
      c.alive = false;
      c.socket.ping();
    }
  }
}
