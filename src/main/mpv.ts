// Processo mpv: un solo processo riutilizzato, comandato con messaggi JSON su named pipe.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { delimiter, join } from 'node:path';
import { log } from './log.ts';

const START_TIMEOUT_MS = 8000;
/** mpv risponde subito a ogni comando: se tace così a lungo si è piantato, e la sua finestra coprirebbe tutto. */
const REPLY_TIMEOUT_MS = 8000;

export type MpvEvent = { event: string } & Record<string, unknown>;

/** Quello che serve al lettore; nei test si sostituisce con uno finto. */
export interface MpvLike {
  onEvent: (event: MpvEvent) => void;
  onExit: () => void;
  /** `onReply` viene chiamata prima di qualunque evento successivo alla risposta. */
  command(args: unknown[], onReply?: (data: unknown) => void): Promise<unknown>;
  quit(): void;
}

export class MpvMissing extends Error {}

export function findMpv(env = process.env): string | null {
  const exe = process.platform === 'win32' ? 'mpv.exe' : 'mpv';
  const candidates = [
    env.STREAMBOX_MPV,
    ...(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, exe)),
    ...[env.ProgramFiles, env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')]
      .flatMap((dir) => (dir ? [join(dir, 'mpv', exe), join(dir, 'MPV Player', exe)] : [])),
  ];
  return candidates.find((path) => path && existsSync(path)) ?? null;
}

// Su Windows la finestra del video può prendere il focus: i tasti della tastiera fisica tornano al lettore.
const INPUT_CONF = [
  ...Object.entries({
    UP: 'up', DOWN: 'down', LEFT: 'left', RIGHT: 'right', ENTER: 'ok', KP_ENTER: 'ok', ESC: 'back', SPACE: 'playPause', PLAYPAUSE: 'playPause',
  }).map(([key, action]) => `${key} script-message streambox ${action}`),
  'CLOSE_WIN quit', '',
].join('\n');

const windows = process.platform === 'win32';

export class Mpv implements MpvLike {
  onEvent: (event: MpvEvent) => void = () => {};
  onExit: () => void = () => {};

  #dataDir: string;
  #extraArgs: string[];
  #child: ChildProcess | null = null;
  #socket: Socket | null = null;
  #starting: Promise<void> | null = null;
  #replies = new Map<number, { resolve: (data: unknown) => void; reject: (e: Error) => void; onReply?: (data: unknown) => void; late: NodeJS.Timeout }>();
  #nextId = 1;
  /** Lo si sta chiudendo noi. */
  #leaving = false;

  constructor(dataDir: string, extraArgs: string[] = []) {
    this.#dataDir = dataDir;
    this.#extraArgs = extraArgs;
  }

  async command(args: unknown[], onReply?: (data: unknown) => void): Promise<unknown> {
    if (!this.#socket) {
      this.#starting ??= this.#start().finally(() => { this.#starting = null; });
      await this.#starting;
    }
    return this.#request(args, onReply);
  }

  quit(): void {
    this.#leaving = true;
    this.#child?.kill();
  }

  #request(args: unknown[], onReply?: (data: unknown) => void): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.#socket) {
        reject(new Error('mpv non collegato'));
        return;
      }
      const id = this.#nextId++;
      const child = this.#child;
      const late = setTimeout(() => {
        log('video', 'mpv non risponde più: lo si chiude', true);
        // Le altre risposte in attesa non arriveranno: un avviso basta.
        for (const r of this.#replies.values()) clearTimeout(r.late);
        child?.kill('SIGKILL');
      }, REPLY_TIMEOUT_MS);
      this.#replies.set(id, { resolve, reject, onReply, late });
      this.#socket.write(`${JSON.stringify({ command: args, request_id: id })}\n`);
    });
  }

  async #start(): Promise<void> {
    const path = findMpv();
    if (!path) throw new MpvMissing('mpv non trovato');
    const pipe = windows ? `\\\\.\\pipe\\streambox-${randomUUID()}` : join(this.#dataDir, `mpv-${process.pid}.sock`);
    const inputConf = join(this.#dataDir, 'mpv-tasti.conf');
    writeFileSync(inputConf, INPUT_CONF);

    const child = spawn(path, [
      '--no-config', '--load-scripts=no', '--ytdl=no', '--osc=no', '--no-terminal',
      `--input-ipc-server=${pipe}`, '--input-default-bindings=no', `--input-conf=${inputConf}`, '--input-media-keys=no',
      // Resta acceso senza finestra: quella del video compare solo quando c'è un'immagine.
      '--idle=yes', '--force-window=no', '--fullscreen', '--ontop', '--no-border', '--title=Streambox video',
      // Meglio se il focus resta alla nostra app; Windows non sempre lo rispetta.
      windows ? '--focus-on=never' : '--focus-on-open=no',
      '--hwdec=auto-safe', '--network-timeout=10', '--alang=it,ita', '--slang=it,ita', '--sid=no',
      // La copertina di una radio non deve aprire la finestra del video.
      '--audio-display=no',
      ...this.#extraArgs,
    ], { stdio: 'ignore', windowsHide: false });
    this.#child = child;

    const exited = new Promise<never>((_, reject) => {
      child.once('error', () => reject(new MpvMissing('mpv non si avvia')));
      child.once('exit', () => reject(new Error('mpv si è chiuso')));
    });
    exited.catch(() => {});
    child.once('exit', (code, signal) => {
      // Con Alt+F4 si chiude da solo, e va bene così.
      if (!this.#leaving) log('video', `mpv si è chiuso (${signal ?? `codice ${code}`})`, code !== 0);
      this.#gone(child);
    });
    try {
      this.#attach(await Promise.race([this.#connect(pipe), exited]));
      await this.#request(['request_log_messages', 'warn']);
      await this.#request(['observe_property', 1, 'paused-for-cache']);
      await this.#request(['observe_property', 2, 'metadata/by-key/icy-title']);
    } catch (error) {
      this.#leaving = true;
      child.kill();
      this.#leaving = false;
      throw error;
    }
  }

  async #connect(pipe: string): Promise<Socket> {
    const end = Date.now() + START_TIMEOUT_MS;
    for (;;) {
      try {
        return await new Promise<Socket>((resolve, reject) => {
          const socket = connect(pipe);
          socket.once('connect', () => resolve(socket));
          socket.once('error', reject);
        });
      } catch (error) {
        if (Date.now() > end) throw error;
        await new Promise((r) => setTimeout(r, 50));
      }
    }
  }

  #attach(socket: Socket): void {
    this.#socket = socket;
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('data', (data: string) => {
      buffer += data;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line) this.#receive(line);
    });
    // Senza collegamento non lo si può più comandare: meglio chiuderlo e ripartire.
    socket.on('close', () => { if (this.#socket === socket) this.#child?.kill(); });
  }

  #receive(line: string): void {
    const msg = JSON.parse(line) as { event?: string; request_id?: number; error?: string; data?: unknown };
    if (msg.event) {
      this.onEvent(msg as MpvEvent);
      return;
    }
    const reply = this.#replies.get(msg.request_id ?? -1);
    if (!reply) return;
    this.#replies.delete(msg.request_id!);
    clearTimeout(reply.late);
    if (msg.error === 'success') {
      reply.onReply?.(msg.data);
      reply.resolve(msg.data);
    } else {
      reply.reject(new Error(msg.error));
    }
  }

  #gone(child: ChildProcess): void {
    if (this.#child !== child) return;
    this.#child = null;
    this.#socket?.destroy();
    this.#socket = null;
    const waiting = [...this.#replies.values()];
    this.#replies.clear();
    for (const r of waiting) {
      clearTimeout(r.late);
      r.reject(new Error('mpv si è chiuso'));
    }
    this.onExit();
  }
}
