// Comandi di Windows chiesti dal telefono: Esegui, Cerca, Impostazioni e gli altri che fanno comparire una sua finestra.
// Finché quella finestra è davanti, testo e tasti sono per lei, anche se sotto c'è YouTube o un gioco.
import { WINDOWS_OPENERS, type WindowsAction, type WindowsOpener } from '../shared/protocol.ts';
import type { InputDriver } from './input.ts';
import { log } from './log.ts';

/** La finestra di Windows ci mette un attimo a comparire: prima, davanti c'è ancora quella vecchia. */
const APPEAR_MS = 1500;
const LOOK_MS = 400;

const NAMES: Record<WindowsOpener, string> = {
  start: 'Start', run: 'Esegui', search: 'Cerca', files: 'Esplora file', settings: 'Impostazioni', desktop: 'Desktop', switch: 'Altra finestra', claude: 'Apri Claude',
};

export interface DesktopOptions {
  input: InputDriver;
  /** Toglie quello che coprirebbe la finestra: mpv sta sempre sopra a tutte. */
  clear: () => void;
  openClaude: () => void;
  onChange: () => void;
}

export const isOpener = (action: WindowsAction): action is WindowsOpener => WINDOWS_OPENERS.includes(action as WindowsOpener);

export class Desktop {
  #o: DesktopOptions;
  /** Finestra che c'era davanti quando si è chiesto il primo comando: tornata lei, è finita. */
  #before: bigint | null = null;
  #timer: NodeJS.Timeout | undefined;
  #since = 0;

  constructor(options: DesktopOptions) {
    this.#o = options;
  }

  /** Vero da quando il telefono ha chiesto una finestra di Windows finché non torna quella di prima. */
  get open(): boolean {
    return this.#timer !== undefined;
  }

  /** Falso se Windows non accetta il comando. */
  run(action: WindowsAction): boolean {
    const { input } = this.#o;
    if (action === 'closeWindow') log('telefono', 'Comando di Windows: Chiudi finestra');
    if (!isOpener(action)) return input.key(action);
    if (!input.available) return false;
    log('telefono', `Comando di Windows: ${NAMES[action]}`);
    this.#o.clear();
    if (!this.open) this.#before = input.foreground();
    if (action === 'claude') {
      input.allowForeground();
      this.#o.openClaude();
    } else if (!input.key(action)) return false;
    this.#since = Date.now();
    this.#timer ??= setInterval(() => {
      if (Date.now() - this.#since > APPEAR_MS && input.foreground() === this.#before) this.leave();
    }, LOOK_MS).unref();
    this.#o.onChange();
    return true;
  }

  leave(): void {
    if (!this.open) return;
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#o.onChange();
  }
}
