// Canale, radio o film in onda: apertura, cambio, errori. Non resta mai fermo su uno schermo nero.
import type { NavAction, PlayerInfo } from '../shared/protocol.ts';
import { log, logSeldom } from './log.ts';
import { MpvMissing, type MpvEvent, type MpvLike } from './mpv.ts';

/** Quello che si può aprire. Un canale di una lista va bene così com'è. */
export interface Playable {
  id: string;
  name: string;
  logo: string | null;
  url: string;
  userAgent: string | null;
  referrer: string | null;
  /** I film si spostano avanti e indietro e ripartono da dove si era rimasti. */
  kind?: 'film';
  headers?: Record<string, string>;
  /** Secondi da cui ripartire. */
  from?: number;
  subtitles?: { url: string; lang: string }[];
}

export interface PlayerTimes {
  /** Tempo massimo perché il canale parta. */
  start: number;
  /** Lo stesso per i film, che spesso arrivano da server più lenti. */
  filmStart: number;
  /** Tempo massimo fermo ad aspettare dati a canale già partito. */
  stall: number;
  /** Attesa prima di aprire il canale, per non aprirli tutti quando si salta di fretta. */
  zap: number;
  /** Quanto si deve guardare un canale perché finisca nei recenti: chi salta di canale in canale non li riempie. */
  seen: number;
  /** Ogni quanto si segna a che punto è il film. */
  progress: number;
}

const TIMES: PlayerTimes = { start: 15_000, filmStart: 30_000, stall: 20_000, zap: 300, seen: 20_000, progress: 5000 };
const SEEK_SECONDS = 10;
/** mpv spiega perché non riesce ad aprire un canale un attimo dopo aver detto che non ci riesce. */
const WHY_MS = 300;

/** Un messaggio di mpv tradotto in un motivo, o null se non lo è. */
export function whyFrom(text: string): string | null {
  const status = Number(/HTTP error (\d{3})/.exec(text)?.[1]);
  if ([401, 403, 451].includes(status)) return `bloccato (${status})`;
  if (status === 404 || status === 410) return `non c'è più (${status})`;
  if (status >= 500) return `server guasto (${status})`;
  if (status) return `rifiutato (${status})`;
  if (/resolve hostname|not known|no such host/i.test(text)) return 'indirizzo non trovato';
  if (/timed? ?out/i.test(text)) return 'non risponde';
  if (/refused|unreachable|no route/i.test(text)) return 'server spento';
  if (/recognize file format|Invalid data found/i.test(text)) return 'non è un video';
  return null;
}

/** mpv scrive nomi di server che la pulizia del registro, da sola, non riconoscerebbe. */
const hideHosts = (text: string) => text.replace(/\b(?:[\w-]+\.)+(?!(?:dll|so|exe)\b)[a-z]{2,}\b|\b\d+(?:\.\d+){3}\b/gi, '[server]');
/** Dei film non si segna quale. */
const label = (item: Playable) => (item.kind === 'film' ? 'Film' : item.name);

export class Player {
  #mpv: MpvLike;
  #onChange: (info: PlayerInfo) => void;
  #times: PlayerTimes;
  #queue: Playable[] = [];
  #index = 0;
  #step = 0;
  #active = false;
  #playing = false;
  /** Brano o programma annunciato dalla radio. */
  #title: string | null = null;
  /** Cresce a ogni apertura: le risposte di quelle superate si ignorano. */
  #attempt = 0;
  #entry: unknown = null;
  #started: unknown = null;
  /** Perché quello che si sta aprendo non va, se mpv lo dice. */
  #hint: { why: string | null } = { why: null };
  /** Formato dell'ultimo video partito, e se lo decodifica la scheda grafica. */
  lastVideo: string | null = null;
  #startTimer: NodeJS.Timeout | undefined;
  #stallTimer: NodeJS.Timeout | undefined;
  #zapTimer: NodeJS.Timeout | undefined;
  #seenTimer: NodeJS.Timeout | undefined;
  #progressTimer: NodeJS.Timeout | undefined;
  /** Canale guardato abbastanza a lungo da contare come visto. */
  onSeen: (id: string) => void = () => {};
  /** Cosa c'è in onda su un canale, da scrivere sotto al suo nome. */
  about: (id: string) => string | null = () => null;
  /** A che punto è il film, in secondi; `duration` è 0 se non si conosce. Alla fine arriva `position` uguale a `duration`. */
  onProgress: (id: string, position: number, duration: number) => void = () => {};

  constructor(mpv: MpvLike, onChange: (info: PlayerInfo) => void, times: Partial<PlayerTimes> = {}) {
    this.#mpv = mpv;
    this.#onChange = onChange;
    this.#times = { ...TIMES, ...times };
    mpv.onEvent = (e) => this.#event(e);
    // mpv chiuso mentre si guardava: o è caduto, o l'ha chiuso la tastiera. In ogni caso si torna alla lista.
    mpv.onExit = () => { if (this.#active && this.#entry !== null) this.#end(null, false); };
  }

  get channel(): Playable | null {
    return this.#active ? this.#queue[this.#index] ?? null : null;
  }

  play(queue: Playable[], index: number): void {
    if (!queue[index]) return;
    this.#queue = queue;
    this.#index = index;
    this.#step = 0;
    this.#active = true;
    this.#open();
  }

  stop(): void {
    if (this.#active) this.#end(null);
  }

  key(action: NavAction | 'playPause'): void {
    if (!this.#active) return;
    if (this.channel?.kind === 'film' && this.#playing) {
      switch (action) {
        case 'left': this.#send(['osd-msg-bar', 'seek', -SEEK_SECONDS]); return;
        case 'right': this.#send(['osd-msg-bar', 'seek', SEEK_SECONDS]); return;
        case 'up': this.#send(['osd-msg', 'cycle', 'audio']); return;
        case 'down': this.#send(['osd-msg', 'cycle', 'sub']); return;
        case 'ok': this.#send(['osd-msg-bar', 'cycle', 'pause']); return;
      }
    }
    switch (action) {
      case 'up': this.#zap(1); break;
      case 'down': this.#zap(-1); break;
      case 'back': case 'home': this.stop(); break;
      case 'ok': this.#showName(); break;
      case 'playPause': if (this.#playing) this.#send(['cycle', 'pause']); break;
    }
  }

  #zap(step: number): void {
    if (this.#queue.length < 2) return;
    this.#index = (this.#index + step + this.#queue.length) % this.#queue.length;
    this.#step = step;
    this.#clearTimers();
    this.#attempt++;
    this.#playing = false;
    this.#title = null;
    this.#entry = null;
    this.#showName();
    this.#notify();
    this.#zapTimer = setTimeout(() => this.#open(), this.#times.zap);
  }

  #open(): void {
    const channel = this.channel;
    if (!channel) return;
    this.#clearTimers();
    const attempt = ++this.#attempt;
    const film = channel.kind === 'film';
    this.#playing = false;
    this.#title = null;
    this.#entry = null;
    this.#hint = { why: null };
    log('canale', `${label(channel)}: si apre`);
    this.#notify();
    this.#startTimer = setTimeout(
      () => this.#fail(`«${channel.name}» non risponde. Può essere spento o non raggiungibile.`, 'non risponde'), film ? this.#times.filmStart : this.#times.start);

    void (async () => {
      await this.#mpv.command(['set_property', 'user-agent', channel.userAgent ?? 'libmpv']);
      await this.#mpv.command(['set_property', 'referrer', channel.referrer ?? '']);
      await this.#mpv.command(['set_property', 'http-header-fields', Object.entries(channel.headers ?? {}).map(([k, v]) => `${k}: ${v}`)]);
      await this.#mpv.command(['set_property', 'start', channel.from ? String(channel.from) : 'none']);
      await this.#mpv.command(['set_property', 'pause', false]);
      if (attempt !== this.#attempt) return;
      await this.#mpv.command(['loadfile', channel.url, 'replace'], (data) => {
        if (attempt === this.#attempt) this.#entry = (data as { playlist_entry_id?: number } | null)?.playlist_entry_id ?? null;
      });
      this.#showName();
    })().catch((error: unknown) => {
      if (attempt !== this.#attempt) return;
      if (error instanceof MpvMissing) this.#fail('Manca mpv, il programma che riproduce i video.', 'manca mpv', false);
      else this.#fail('Il lettore video si è chiuso. Riprova.', 'mpv non va', false);
    });
  }

  #event(e: MpvEvent): void {
    if (e.event === 'log-message') {
      const text = hideHosts(`${e.prefix}: ${e.text}`);
      const why = whyFrom(text);
      this.#hint.why ??= why;
      // Se spiega perché un canale non si apre, l'errore è già quello del canale.
      logSeldom('mpv', text, e.level !== 'warn' && why === null && !/Failed to open/.test(text));
    }
    if (e.event === 'start-file') this.#started = e.playlist_entry_id;
    // Tasto premuto con la finestra del video in primo piano.
    if (e.event === 'client-message' && Array.isArray(e.args) && e.args[0] === 'streambox') this.key(e.args[1]);
    if (!this.#active || this.#entry === null) return;
    const name = this.channel?.name;
    switch (e.event) {
      case 'playback-restart':
        if (this.#started !== this.#entry || this.#playing) break;
        clearTimeout(this.#startTimer);
        this.#playing = true;
        if (this.channel?.kind === 'film') this.#filmStarted(this.channel);
        this.#seenTimer = setTimeout(() => { if (this.channel) this.onSeen(this.channel.id); }, this.#times.seen);
        this.#notify();
        if (this.channel) void this.#logDecoder(label(this.channel));
        break;
      case 'end-file':
        if (e.playlist_entry_id !== this.#entry) break;
        // Il canale rimanda a un'altra playlist: si segue quella.
        if (e.reason === 'redirect') this.#entry = e.playlist_insert_id;
        else if (e.reason === 'error') this.#fail(`«${name}» non è disponibile in questo momento.`, 'non si apre');
        else if (e.reason === 'eof' && this.channel?.kind === 'film') {
          this.onProgress(this.channel.id, 1, 1);
          this.#playing = false;
          this.#end(null, true, true);
        } else if (e.reason === 'eof') this.#fail(`«${name}» ha smesso di trasmettere.`, 'ha smesso di trasmettere');
        break;
      case 'property-change':
        if (e.name === 'metadata/by-key/icy-title') {
          const title = typeof e.data === 'string' && e.data.trim() ? e.data.trim() : null;
          if (title === this.#title) break;
          this.#title = title;
          this.#notify();
        }
        if (e.name !== 'paused-for-cache') break;
        clearTimeout(this.#stallTimer);
        if (e.data === true && this.#playing) {
          this.#stallTimer = setTimeout(() => this.#fail(`«${name}» si è interrotto.`, 'si è interrotto'), this.#times.stall);
        }
        break;
    }
  }

  #fail(error: string, why: string, stopMpv = true): void {
    const channel = this.channel;
    const hint = this.#hint;
    if (channel) setTimeout(() => log('canale', `${label(channel)}: ${hint.why ?? why}`, true), WHY_MS).unref();
    this.#end(error, stopMpv);
  }

  #end(error: string | null, stopMpv = true, finished = false): void {
    this.#clearTimers();
    this.#attempt++;
    const lastId = this.channel?.id ?? null;
    // Prima di chiudere si chiede a che punto si era: mpv risponde nell'ordine.
    if (stopMpv && this.#playing && this.channel?.kind === 'film') void this.#markProgress(this.channel);
    this.#active = this.#playing = false;
    this.#entry = null;
    if (stopMpv) this.#send(['stop']);
    this.#onChange({ channel: null, playing: false, step: 0, lastId, error, finished });
  }

  #notify(): void {
    const c = this.channel;
    if (!c) return;
    this.#onChange({
      channel: { id: c.id, name: c.name, image: c.logo, kind: c.kind ?? 'diretta', title: this.#title }, playing: this.#playing, step: this.#step, lastId: c.id, error: null, finished: false,
    });
  }

  #showName(): void {
    // Senza finestra video il comando non fa nulla: il nome lo mostra già la nostra schermata.
    if (!this.channel) return;
    const film = this.channel.kind === 'film';
    const about = film ? null : this.about(this.channel.id);
    const text = `${film ? '' : `${this.#index + 1}  `}${this.channel.name}${about ? `\n${about}` : ''}`;
    // C'è di più da leggere: resta di più.
    this.#send(['show-text', text.replaceAll('$', () => '$$'), about ? 5000 : 3000]);
  }

  #filmStarted(film: Playable): void {
    for (const s of film.subtitles ?? []) this.#send(['sub-add', s.url, 'auto', s.lang, s.lang]);
    this.#progressTimer = setInterval(() => void this.#markProgress(film), this.#times.progress);
  }

  async #markProgress(film: Playable): Promise<void> {
    const get = (name: string) => this.#mpv.command(['get_property', name]).catch(() => 0);
    const [position, duration] = await Promise.all([get('time-pos'), get('duration')]);
    if (typeof position === 'number' && position > 0) this.onProgress(film.id, position, Number(duration) || 0);
  }

  /** Dice se la decodifica passa dalla scheda grafica. */
  async #logDecoder(name: string): Promise<void> {
    const get = (name: string) => this.#mpv.command(['get_property', name]).catch(() => '-');
    const [hwdec, codec, width, height] = await Promise.all([get('hwdec-current'), get('video-format'), get('width'), get('height')]);
    // Una radio non ha immagine.
    if (typeof width === 'number') this.lastVideo = `${codec} ${width}x${height}, decodifica hardware: ${hwdec}`;
    log('canale', `${name}: in onda${typeof width === 'number' ? `, ${this.lastVideo}` : ''}`);
  }

  /** Come va il video in questo momento, o null se non c'è. */
  async vitals(): Promise<string | null> {
    const { channel } = this;
    if (!channel || !this.#playing) return null;
    const get = (name: string) => this.#mpv.command(['get_property', name]).catch(() => null);
    const [codec, width, height, hwdec, fps, late, lost, spare] = await Promise.all(
      ['video-format', 'width', 'height', 'hwdec-current', 'estimated-vf-fps', 'frame-drop-count', 'decoder-frame-drop-count', 'demuxer-cache-duration'].map(get));
    const number = (value: unknown, unit: string) => (typeof value === 'number' ? [`${Math.round(value)} ${unit}`] : []);
    return `${label(channel)}: ${[
      ...(typeof width === 'number' ? [
        `${codec} ${width}x${height}`, `decodifica hardware: ${hwdec ?? 'no'}`,
        ...number(fps, 'fotogrammi al secondo'), ...number(Number(late) + Number(lost), 'persi'),
      ] : ['solo audio']),
      ...number(spare, 'secondi di scorta'),
    ].join(', ')}`;
  }

  #send(args: unknown[]): void {
    this.#mpv.command(args).catch(() => {});
  }

  #clearTimers(): void {
    clearTimeout(this.#startTimer);
    clearTimeout(this.#stallTimer);
    clearTimeout(this.#zapTimer);
    clearTimeout(this.#seenTimer);
    clearInterval(this.#progressTimer);
  }
}
