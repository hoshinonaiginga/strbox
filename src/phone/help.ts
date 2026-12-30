// Assistenza: comandi di Windows, Diagnosi e riparazioni, per capire cosa non va senza una tastiera attaccata al PC.
import { WINDOWS_ACTIONS, WINDOWS_OPENERS, type LogLine, type PhoneMessage, type Repair, type ServerMessage, type WindowsAction } from '../shared/protocol.ts';

type Answer = Extract<ServerMessage, { t: 'diagnosis' }>;

const SURE_MS = 3000;
/** Il controllo più lento è quello del lettore video, che aspetta 10 secondi. */
const ANSWER_MS = 20_000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const make = (tag: string, className: string, title: string, text: string) => {
  const el = Object.assign(document.createElement(tag), { className });
  el.append(Object.assign(document.createElement('b'), { textContent: title }), text);
  return el;
};

export interface HelpOptions {
  /** Falso se il collegamento non c'è. */
  send: (msg: PhoneMessage) => boolean;
  /** Manda un testo a qualcuno; manca nelle versioni dell'app che non lo sanno fare. */
  share: ((text: string) => void) | undefined;
  native: boolean;
  /** Si è aperta una finestra in cui si scrive subito. */
  willWrite: () => void;
}

export class Help {
  #o: HelpOptions;
  #report = '';
  #lines: LogLine[] = [];
  #waiting: number | undefined;
  #sure: { button: HTMLElement; label: string; timer: number } | null = null;

  constructor(options: HelpOptions) {
    this.#o = options;
    $('share').textContent = options.native ? 'Manda a chi aiuta' : 'Manda su WhatsApp';
    for (const b of document.querySelectorAll<HTMLElement>('[data-windows]')) b.addEventListener('click', () => this.#windows(b.dataset.windows as WindowsAction));
    for (const b of document.querySelectorAll<HTMLElement>('[data-repair]')) b.addEventListener('click', () => this.#repair(b));
    $('check').addEventListener('click', () => this.#check());
    $('share').addEventListener('click', () => options.share?.(this.#report));
    $('copy-report').addEventListener('click', () => { $('check-message').textContent = this.#copy() ? 'Copiato: ora incollalo in un messaggio.' : 'Il telefono non ha voluto copiare.'; });
    $('show-log').addEventListener('click', () => this.#showLog($('log').hidden !== false));
  }

  /** Chiudi finestra, Copia e Incolla valgono solo se davanti non c'è Streambox. */
  setWindow(open: boolean): void {
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-windows]')) {
      const { windows } = b.dataset;
      b.disabled = !open && WINDOWS_ACTIONS.some((a) => a === windows) && !WINDOWS_OPENERS.some((a) => a === windows);
    }
  }

  show({ about, checks, lines, report }: Answer): void {
    this.#stopWaiting();
    this.#report = report;
    this.#lines = lines;
    $('check-message').textContent = about;
    $('checks').replaceChildren(...checks.map((c) => make('li', c.state, c.name, c.text)));
    $('checks').hidden = false;
    $('check').textContent = 'Controlla di nuovo';
    $('share').hidden = !this.#o.share;
    $('copy-report').hidden = $('show-log').hidden = false;
    if (!$('log').hidden) this.#showLog(true);
    $('come-sta').scrollIntoView();
  }

  repaired(text: string): void {
    $('repair-message').textContent = text;
  }

  lost(): void {
    if (this.#waiting === undefined) return;
    this.#stopWaiting();
    $('check-message').textContent = 'Collegamento caduto. Riprova.';
  }

  /** Cambiando scheda le conferme a metà non valgono più. */
  reset(): void {
    if (!this.#sure) return;
    const { button, label, timer } = this.#sure;
    clearTimeout(timer);
    button.classList.remove('sicuro');
    button.textContent = label;
    this.#sure = null;
  }

  #windows(action: WindowsAction): void {
    if (this.#o.send({ t: 'windows', action }) && (action === 'run' || action === 'search')) this.#o.willWrite();
  }

  /** Riavviare interrompe chi sta guardando: serve un secondo tocco. */
  #repair(button: HTMLElement): void {
    const what = button.dataset.repair as Repair;
    if (what !== 'lists' && this.#sure?.button !== button) {
      this.reset();
      this.#sure = { button, label: button.textContent, timer: window.setTimeout(() => this.reset(), SURE_MS) };
      button.classList.add('sicuro');
      button.textContent = 'Sicuro?';
      return;
    }
    this.reset();
    $('repair-message').textContent = this.#o.send({ t: 'repair', what }) ? 'Un momento…' : 'TV non raggiungibile.';
  }

  #check(): void {
    if (!this.#o.send({ t: 'diagnose' })) { $('check-message').textContent = 'TV non raggiungibile.'; return; }
    this.#stopWaiting();
    ($('check') as HTMLButtonElement).disabled = true;
    $('check-message').textContent = 'Controllo…';
    this.#waiting = window.setTimeout(() => { this.#stopWaiting(); $('check-message').textContent = 'Nessuna risposta. Riprova.'; }, ANSWER_MS);
  }

  #stopWaiting(): void {
    clearTimeout(this.#waiting);
    this.#waiting = undefined;
    ($('check') as HTMLButtonElement).disabled = false;
  }

  #showLog(open: boolean): void {
    $('log').hidden = !open;
    $('show-log').setAttribute('aria-pressed', String(open));
    const at = (time: number) => new Date(time).toLocaleString('it-IT', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    $('log').replaceChildren(...this.#lines.map((l) => make('li', l.bad ? 'errore' : '', `${at(l.at)}, ${l.area}`, l.text)));
  }

  /** In HTTP il browser non dà gli appunti nel modo nuovo: si copia da una casella. */
  #copy(): boolean {
    const box = Object.assign(document.createElement('textarea'), { value: this.#report, readOnly: true });
    document.body.append(box);
    box.select();
    const done = document.execCommand('copy');
    box.remove();
    return done;
  }
}
