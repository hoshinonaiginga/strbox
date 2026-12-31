// Il telefono come controller: tasti veri della console aperta sulla TV, più dita insieme.
// Si manda sempre l'elenco completo dei tasti giù: se un messaggio si perde, il successivo rimette tutto a posto.
import { buzz } from './native.ts';
import { CONSOLES, padBit, type PadButton, type PadKey, type PadLayout } from '../shared/consoles.ts';
import type { Playing } from '../shared/protocol.ts';

/** Quello che un dito sta facendo. Resta legato alla zona in cui si è appoggiato, anche se ne esce. */
interface Finger {
  zone: HTMLElement;
  /** Centro da cui si misura la direzione: per la levetta è il punto toccato. */
  x: number;
  y: number;
  held: number;
}

const DIRECTIONS: [up: PadKey, down: PadKey, left: PadKey, right: PadKey][] = [['up', 'down', 'left', 'right'], ['lUp', 'lDown', 'lLeft', 'lRight'], ['rUp', 'rDown', 'rLeft', 'rRight']];
/** Metà di 45 gradi: otto direzioni uguali. */
const DIAGONAL = Math.sin(Math.PI / 8);
const EXIT_MS = 3000;

const make = (className: string, text = '') => Object.assign(document.createElement('div'), { className, textContent: text });

function key([label, name]: PadButton, className = ''): HTMLElement {
  const b = make(`tasto ${className}`, label);
  b.dataset.pad = String(padBit(name));
  return b;
}

/** Zona in cui conta la direzione del dito: 0 croce, 1 e 2 le levette. */
function compass(which: 0 | 1 | 2): HTMLElement {
  const zone = make(which ? 'zona levetta' : 'zona croce');
  zone.dataset.zona = String(which);
  zone.append(...(which ? [make('pomello')] : [make('braccio v'), make('braccio o')]));
  return zone;
}

function keys(className: string, buttons: PadButton[]): HTMLElement {
  const zone = make(`zona ${className}`);
  zone.dataset.zona = 'tasti';
  zone.append(...buttons.map((b, i) => key(b, `t${i + 1}`)));
  return zone;
}

export class Controller {
  #root: HTMLElement;
  #send: (held: number) => boolean;
  #exit: () => void;
  #fingers = new Map<number, Finger>();
  #held = 0;
  #console = '';

  constructor(root: HTMLElement, send: (held: number) => boolean, more: () => void, exit: () => void) {
    this.#root = root;
    this.#send = send;
    this.#exit = exit;
    root.addEventListener('pointerdown', (e) => this.#down(e));
    root.addEventListener('pointermove', (e) => this.#move(e));
    for (const type of ['pointerup', 'pointercancel'] as const) root.addEventListener(type, (e) => { if (this.#fingers.delete(e.pointerId)) this.#update(); });
    document.addEventListener('visibilitychange', () => this.release());
    root.addEventListener('click', (e) => {
      const name = (e.target as HTMLElement).dataset.fai;
      if (name === 'altro') more();
      if (name === 'esci') this.#askExit(e.target as HTMLElement);
    });
  }

  show({ console }: Playing): void {
    if (this.#console === console) return;
    this.release();
    this.#console = console;
    const pad: PadLayout = CONSOLES[console].pad;
    const centre = make('centro');
    const action = (label: string, name: string) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
      b.dataset.fai = name;
      return b;
    };
    centre.append(keys('piccoli', [...(pad.small ?? []), ['Start', 'start']]), action('Altri tasti', 'altro'), action('Esci', 'esci'));
    this.#root.dataset.levette = String(Number(pad.stick ?? false) + Number(Boolean(pad.second)));
    this.#root.replaceChildren(
      keys('dorsali sinistri', pad.left ?? []), keys('dorsali destri', pad.right ?? []),
      compass(0), keys(`frontali n${pad.face.length}`, pad.face), centre,
      ...(pad.stick ? [compass(1)] : []),
      ...(pad.second === 'stick' ? [compass(2)] : []),
      // Sul Nintendo 64 i tasti C fanno le veci della seconda levetta.
      ...(pad.second === 'c' ? [keys('frontali n4 c', [['▲', 'rUp'], ['◀', 'rLeft'], ['▶', 'rRight'], ['▼', 'rDown']])] : []),
    );
  }

  hide(): void {
    this.release();
    this.#console = '';
  }

  release(): void {
    this.#fingers.clear();
    this.#update();
  }

  /** Dopo un collegamento caduto la TV ha lasciato andare tutto. */
  resend(): void {
    if (this.#held) this.#send(this.#held);
  }

  /** Il gioco si chiude e si torna alla lista: con un tocco solo si rischierebbe di perdere la partita. */
  #askExit(b: HTMLElement): void {
    if (b.classList.contains('sicuro')) { this.#exit(); return; }
    b.classList.add('sicuro');
    b.textContent = 'Sicuro?';
    setTimeout(() => { b.classList.remove('sicuro'); b.textContent = 'Esci'; }, EXIT_MS);
  }

  #down(e: PointerEvent): void {
    const zone = (e.target as HTMLElement).closest<HTMLElement>('.zona');
    if (!zone) return;
    e.preventDefault();
    this.#root.setPointerCapture(e.pointerId);
    const box = zone.getBoundingClientRect();
    const floating = zone.classList.contains('levetta');
    this.#fingers.set(e.pointerId, { zone, x: floating ? e.clientX : box.x + box.width / 2, y: floating ? e.clientY : box.y + box.height / 2, held: 0 });
    this.#move(e);
  }

  #move(e: PointerEvent): void {
    const finger = this.#fingers.get(e.pointerId);
    if (!finger) return;
    const { zone } = finger;
    if (zone.dataset.zona === 'tasti') finger.held = this.#pressed(zone, e.clientX, e.clientY);
    else {
      const size = zone.clientWidth;
      const dx = e.clientX - finger.x;
      const dy = e.clientY - finger.y;
      const length = Math.hypot(dx, dy);
      const [up, down, left, right] = DIRECTIONS[Number(zone.dataset.zona)]!;
      finger.held = 0;
      if (length > size * 0.1) {
        if (Math.abs(dx) > length * DIAGONAL) finger.held |= padBit(dx > 0 ? right : left);
        if (Math.abs(dy) > length * DIAGONAL) finger.held |= padBit(dy > 0 ? down : up);
      }
      const knob = zone.querySelector<HTMLElement>('.pomello');
      const reach = Math.min(1, size * 0.28 / (length || 1));
      if (knob) knob.style.translate = `${dx * reach}px ${dy * reach}px`;
    }
    this.#update();
  }

  /** Il tasto sotto il dito, o i due tra cui sta: in tanti giochi si corre con uno e si salta con l'altro. */
  #pressed(zone: HTMLElement, x: number, y: number): number {
    const near = [...zone.children].map((el) => {
      const box = el.getBoundingClientRect();
      // Quanto si è fuori dal tasto, in proporzione alla sua grandezza: 0 al centro, 1 sul bordo.
      const away = Math.max(Math.abs(x - box.x - box.width / 2) / (box.width / 2), Math.abs(y - box.y - box.height / 2) / (box.height / 2));
      return { bit: Number((el as HTMLElement).dataset.pad), away };
    }).sort((a, b) => a.away - b.away);
    if (!near[0] || near[0].away > 1.8) return 0;
    const second = near[1] && near[0].away > 0.85 && near[1].away < 1.25 ? near[1].bit : 0;
    return near[0].bit | second;
  }

  #update(): void {
    let held = 0;
    for (const f of this.#fingers.values()) held |= f.held;
    const active = new Set([...this.#fingers.values()].map((f) => f.zone));
    for (const knob of this.#root.querySelectorAll<HTMLElement>('.pomello')) if (!active.has(knob.parentElement!)) knob.style.translate = '';
    if (held === this.#held) return;
    if (held & ~this.#held) buzz(8);
    this.#held = held;
    for (const b of this.#root.querySelectorAll<HTMLElement>('[data-pad]')) b.classList.toggle('giu', (held & Number(b.dataset.pad)) !== 0);
    const cross = this.#root.querySelector<HTMLElement>('.croce');
    if (cross) cross.dataset.verso = DIRECTIONS[0]!.filter((k) => held & padBit(k)).join(' ');
    this.#send(held);
  }
}
