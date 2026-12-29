// Server del telecomando: consegna la pagina al telefono e riceve i comandi via WebSocket.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  KEYS, MAX_TEXT,
  type Applied, type Field, type FieldSet, type Key, type NavAction, type PhoneMessage, type ServerMessage,
} from '../shared/protocol.ts';
import type { Device, DeviceStore } from './devices.ts';
import type { InputDriver } from './input.ts';
import { isPrivateAddress, lanAddresses } from './network.ts';
import type { Pairing } from './pairing.ts';

const AUTH_TIMEOUT_MS = 5 * 60_000; // tempo per leggere il codice sulla TV e scriverlo
const HEARTBEAT_MS = 15_000;
const MAX_UNPAIRED = 20;
const NAV_KEYS = new Set<Key>(['up', 'down', 'left', 'right', 'ok', 'back', 'home']);

const FILES: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/phone.js': { file: 'phone.js', type: 'text/javascript; charset=utf-8' },
  '/phone.css': { file: 'phone.css', type: 'text/css; charset=utf-8' },
};

/** Quello che il server chiede alla schermata TV. */
export interface Tv {
  isInFront(): boolean;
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
}

interface Client {
  conn: number;
  socket: WebSocket;
  kind: string;
  device: Device | null;
  ack: number;
  alive: boolean;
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
    case 'click': return { t: 'click' };
    case 'auth': return typeof m.token === 'string' ? { t: 'auth', token: m.token } : null;
    case 'pair': return typeof m.code === 'string' ? { t: 'pair', code: m.code } : null;
    case 'key': return KEYS.includes(m.key as Key) ? { t: 'key', key: m.key as Key } : null;
    case 'type': return isInt(m.id) && isText(m.text) ? { t: 'type', id: m.id, text: m.text } : null;
    case 'field':
      return isInt(m.session) && isInt(m.seq) && isText(m.value)
        ? { t: 'field', session: m.session, seq: m.seq, value: m.value } : null;
    case 'move':
      return isInt(m.dx) && isInt(m.dy) && Math.abs(m.dx) <= 2000 && Math.abs(m.dy) <= 2000
        ? { t: 'move', dx: m.dx, dy: m.dy } : null;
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
      authTimer: setTimeout(() => socket.close(), AUTH_TIMEOUT_MS),
    };
    this.#clients.add(client);
    socket.on('pong', () => { client.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearTimeout(client.authTimer);
      this.#clients.delete(client);
      if (client.device) this.#o.onPhonesChanged?.();
    });
    socket.on('message', (data, isBinary) => {
      const msg = isBinary ? null : parseMessage(data.toString());
      if (!msg) return;
      client.alive = true;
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
      this.#send(client, { t: 'pair-failed', reason: check.reason, retryInSeconds: check.retryInSeconds });
      this.#o.onPhonesChanged?.();
    }
  }

  #welcome(client: Client, device: Device): void {
    clearTimeout(client.authTimer);
    client.device = device;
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
        this.#report(client, input.click());
        break;
    }
  }

  #key(client: Client, key: Key): void {
    const { tv, input } = this.#o;
    if (key === 'home') {
      if (!tv.isInFront()) {
        input.allowForeground();
        tv.bringToFront();
      }
      tv.nav('home');
    } else if (tv.isInFront() && NAV_KEYS.has(key)) {
      tv.nav(key as NavAction);
    } else if (tv.isInFront() && (key === 'enter' || key === 'backspace' || key === 'tab')) {
      // Servono solo fuori dall'app: qui il testo si modifica direttamente nella casella.
    } else {
      this.#report(client, input.key(key));
    }
  }

  async #type(client: Client, id: number, text: string): Promise<void> {
    const { tv, input } = this.#o;
    let result: 'ok' | 'app-in-front' | 'unavailable' | 'failed';
    if (tv.isInFront()) result = 'app-in-front';
    else if (!input.available) result = 'unavailable';
    else result = (await input.text(text)) ? 'ok' : 'failed';
    this.#send(client, { t: 'typed', id, result });
  }

  #report(client: Client, ok: boolean): void {
    if (!ok) this.#send(client, { t: 'input-failed' });
  }

  #sendState(client: Client): void {
    const appInFront = this.#o.tv.isInFront();
    this.#send(client, {
      t: 'state', appInFront, field: appInFront ? this.#field : null,
      ack: client.ack, canControlPc: this.#o.input.available,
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
