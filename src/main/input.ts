// Tastiera e mouse fuori dalla nostra app, con l'API Windows SendInput.
import type { PadKey } from '../shared/consoles.ts';
import type { Key, MouseButton, WindowsAction } from '../shared/protocol.ts';

/** I tasti del telecomando, più la barra spaziatrice, che è la pausa di quasi tutti i siti, e quelli con cui si comandano un browser e Windows. */
export type InputKey = Key | WindowsAction | 'space' | 'f5' | 'f11' | 'pageUp' | 'pageDown' | 'altLeft' | 'altRight' | 'ctrlPlus' | 'ctrlMinus';

export interface InputDriver {
  readonly available: boolean;
  key(key: InputKey): boolean;
  /** Tasto del controller, dato a RetroArch come tasto della tastiera: giù o su. */
  pad(key: PadKey, down: boolean): boolean;
  text(text: string): Promise<boolean>;
  move(dx: number, dy: number): boolean;
  click(button: MouseButton): boolean;
  /** Clic sinistro in un punto dello schermo: da 0 a 1, dall'angolo in alto a sinistra. */
  clickAt(x: number, y: number): boolean;
  /** Tiene giù o rilascia il tasto sinistro. */
  hold(down: boolean): boolean;
  /** Scorrimento in pixel, nel verso del dito. */
  scroll(dx: number, dy: number): boolean;
  /** Permette alla nostra finestra di tornare davanti alle altre. */
  allowForeground(): void;
  /** Se la finestra è davvero quella in primo piano; null dove non si può sapere. */
  isForeground(handle: Buffer): boolean | null;
  /** La finestra in primo piano, solo per sapere se è cambiata; null dove non si può sapere. */
  foreground(): bigint | null;
}

// Struttura INPUT a 64 bit: 40 byte, unione a partire dal byte 8.
export const INPUT_SIZE = 40;
const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;
const KEYEVENTF_EXTENDEDKEY = 0x1;
const KEYEVENTF_KEYUP = 0x2;
const KEYEVENTF_UNICODE = 0x4;
const MOUSEEVENTF_MOVE = 0x1;
const MOUSEEVENTF_LEFTDOWN = 0x2;
const MOUSEEVENTF_LEFTUP = 0x4;
const MOUSEEVENTF_RIGHTDOWN = 0x8;
const MOUSEEVENTF_RIGHTUP = 0x10;
const MOUSEEVENTF_WHEEL = 0x800;
const MOUSEEVENTF_HWHEEL = 0x1000;
const MOUSEEVENTF_ABSOLUTE = 0x8000;
/** Quanto restano giù le combinazioni: il Blocco note di Windows 11 guarda se Alt è ancora premuto, e con una pressione istantanea non lo trova. */
const HOLD_MS = 60;
/** Uno scatto di rotella vale 120 e scorre circa 100 pixel. */
const WHEEL_PER_PX = 1.2;

interface VirtualKey {
  vk: number;
  scan?: number;
  extended?: boolean;
  /** Da tenere giù insieme. */
  with?: VirtualKey;
}

const CTRL: VirtualKey = { vk: 0x11, scan: 0x1d };
const ALT: VirtualKey = { vk: 0x12, scan: 0x38 };
const WIN: VirtualKey = { vk: 0x5b, scan: 0x5b, extended: true };

const VIRTUAL_KEYS: Partial<Record<InputKey, VirtualKey>> = {
  up: { vk: 0x26, scan: 0x48, extended: true },
  down: { vk: 0x28, scan: 0x50, extended: true },
  left: { vk: 0x25, scan: 0x4b, extended: true },
  right: { vk: 0x27, scan: 0x4d, extended: true },
  ok: { vk: 0x0d, scan: 0x1c },
  enter: { vk: 0x0d, scan: 0x1c },
  backspace: { vk: 0x08, scan: 0x0e },
  tab: { vk: 0x09, scan: 0x0f },
  space: { vk: 0x20, scan: 0x39 },
  escape: { vk: 0x1b, scan: 0x01 },
  back: { vk: 0xa6, extended: true }, // "Indietro" del browser
  mute: { vk: 0xad, extended: true },
  volumeDown: { vk: 0xae, extended: true },
  volumeUp: { vk: 0xaf, extended: true },
  playPause: { vk: 0xb3, extended: true },
  f5: { vk: 0x74, scan: 0x3f },
  f11: { vk: 0x7a, scan: 0x57 },
  pageUp: { vk: 0x21, scan: 0x49, extended: true },
  pageDown: { vk: 0x22, scan: 0x51, extended: true },
  altLeft: { vk: 0x25, scan: 0x4b, extended: true, with: ALT },
  altRight: { vk: 0x27, scan: 0x4d, extended: true, with: ALT },
  // Più e meno del tastierino numerico: sono gli stessi con qualunque tastiera.
  ctrlPlus: { vk: 0x6b, scan: 0x4e, with: CTRL },
  ctrlMinus: { vk: 0x6d, scan: 0x4a, with: CTRL },
  start: WIN,
  run: { vk: 0x52, scan: 0x13, with: WIN },
  search: { vk: 0x53, scan: 0x1f, with: WIN },
  files: { vk: 0x45, scan: 0x12, with: WIN },
  settings: { vk: 0x49, scan: 0x17, with: WIN },
  desktop: { vk: 0x44, scan: 0x20, with: WIN },
  switch: { vk: 0x09, scan: 0x0f, with: ALT },
  closeWindow: { vk: 0x73, scan: 0x3e, with: ALT },
  copy: { vk: 0x43, scan: 0x2e, with: CTRL },
  paste: { vk: 0x56, scan: 0x2f, with: CTRL },
  selectAll: { vk: 0x41, scan: 0x1e, with: CTRL },
};

/** Gli stessi tasti scritti nelle impostazioni di RetroArch (retroarch.ts). */
const PAD_KEYS: Record<PadKey, VirtualKey> = {
  b: { vk: 0x5a, scan: 0x2c }, a: { vk: 0x58, scan: 0x2d }, y: { vk: 0x41, scan: 0x1e }, x: { vk: 0x53, scan: 0x1f }, // Z X A S
  l: { vk: 0x51, scan: 0x10 }, r: { vk: 0x57, scan: 0x11 }, l2: { vk: 0x45, scan: 0x12 }, r2: { vk: 0x52, scan: 0x13 }, // Q W E R
  l3: { vk: 0x44, scan: 0x20 }, r3: { vk: 0x46, scan: 0x21 }, // D F
  select: VIRTUAL_KEYS.space!, start: VIRTUAL_KEYS.enter!, up: VIRTUAL_KEYS.up!, down: VIRTUAL_KEYS.down!, left: VIRTUAL_KEYS.left!, right: VIRTUAL_KEYS.right!,
  lUp: { vk: 0x49, scan: 0x17 }, lDown: { vk: 0x4b, scan: 0x25 }, lLeft: { vk: 0x4a, scan: 0x24 }, lRight: { vk: 0x4c, scan: 0x26 }, // I K J L
  rUp: { vk: 0x31, scan: 0x02 }, rDown: { vk: 0x32, scan: 0x03 }, rLeft: { vk: 0x33, scan: 0x04 }, rRight: { vk: 0x34, scan: 0x05 }, // 1 2 3 4
};

function keyboardInput(vk: number, scan: number, flags: number): Buffer {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeUInt32LE(INPUT_KEYBOARD, 0);
  b.writeUInt16LE(vk, 8);
  b.writeUInt16LE(scan, 10);
  b.writeUInt32LE(flags, 12);
  return b;
}

function mouseInput(dx: number, dy: number, flags: number, data = 0): Buffer {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeUInt32LE(INPUT_MOUSE, 0);
  b.writeInt32LE(dx, 8);
  b.writeInt32LE(dy, 12);
  b.writeInt32LE(data, 16);
  b.writeUInt32LE(flags, 20);
  return b;
}

/** Cosa mandare per premere un tasto e cosa per rilasciarlo. */
export function encodeKey(key: InputKey): { down: Buffer; up: Buffer } | null {
  const k = VIRTUAL_KEYS[key];
  if (!k) return null;
  const event = (v: VirtualKey, up = 0) => keyboardInput(v.vk, v.scan ?? 0, (v.extended ? KEYEVENTF_EXTENDEDKEY : 0) | up);
  const pressed = k.with ? [k.with, k] : [k];
  return { down: Buffer.concat(pressed.map((v) => event(v))), up: Buffer.concat(pressed.toReversed().map((v) => event(v, KEYEVENTF_KEYUP))) };
}

/** Un tasto giù e uno su per ogni unità UTF-16: le emoji sono coppie di unità consecutive. */
export function encodeText(text: string): Buffer {
  const parts: Buffer[] = [];
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    parts.push(
      keyboardInput(0, unit, KEYEVENTF_UNICODE),
      keyboardInput(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
    );
  }
  return Buffer.concat(parts);
}

/** Pezzi di circa `size` caratteri, senza mai spezzare un'emoji in due invii. */
export function splitText(text: string, size = 40): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const char of text) {
    current += char;
    if (current.length >= size) {
      chunks.push(current);
      current = '';
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export type SendInput = (count: number, inputs: Buffer, size: number) => number;
export type GetForegroundWindow = () => number | bigint;

export class WindowsInput implements InputDriver {
  readonly available = true;
  #sendInput: SendInput;
  #getForeground: GetForegroundWindow;
  #queue: Promise<unknown> = Promise.resolve();
  /** Combinazione ancora premuta: quello che arriva dopo la rilascia prima, o finirebbe insieme ad Alt o Ctrl. */
  #held: { up: Buffer; timer: NodeJS.Timeout } | null = null;

  constructor(sendInput: SendInput, getForeground: GetForegroundWindow = () => 0) {
    this.#sendInput = sendInput;
    this.#getForeground = getForeground;
  }

  #release(): void {
    if (!this.#held) return;
    const { up, timer } = this.#held;
    clearTimeout(timer);
    this.#held = null;
    this.#send(up);
  }

  #send(inputs: Buffer): boolean {
    this.#release();
    const count = inputs.length / INPUT_SIZE;
    return this.#sendInput(count, inputs, INPUT_SIZE) === count;
  }

  key(key: InputKey): boolean {
    const inputs = encodeKey(key);
    if (!inputs) return false;
    if (inputs.down.length === INPUT_SIZE) return this.#send(Buffer.concat([inputs.down, inputs.up]));
    const ok = this.#send(inputs.down);
    // Anche se Windows ne ha accettata solo una parte: un Alt rimasto giù rovinerebbe tutto il resto.
    this.#held = { up: inputs.up, timer: setTimeout(() => this.#release(), HOLD_MS) };
    return ok;
  }

  pad(key: PadKey, down: boolean): boolean {
    const { vk, scan = 0, extended } = PAD_KEYS[key];
    return this.#send(keyboardInput(vk, scan, (extended ? KEYEVENTF_EXTENDEDKEY : 0) | (down ? 0 : KEYEVENTF_KEYUP)));
  }

  /** Testi lunghi a pezzi, uno alla volta: in un colpo solo alcuni programmi perdono caratteri. */
  text(text: string): Promise<boolean> {
    const run = async () => {
      const chunks = splitText(text);
      for (const [i, chunk] of chunks.entries()) {
        if (i > 0) await new Promise((r) => setTimeout(r, 15));
        if (!this.#send(encodeText(chunk))) return false;
      }
      return true;
    };
    const result = this.#queue.then(run);
    this.#queue = result.catch(() => {});
    return result;
  }

  move(dx: number, dy: number): boolean {
    return this.#send(mouseInput(dx, dy, MOUSEEVENTF_MOVE));
  }

  click(button: MouseButton): boolean {
    const [down, up] = button === 'right' ? [MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP] : [MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP];
    return this.#send(Buffer.concat([mouseInput(0, 0, down), mouseInput(0, 0, up)]));
  }

  clickAt(x: number, y: number): boolean {
    // Windows divide lo schermo principale in 65536 parti, qualunque sia la risoluzione.
    const [dx, dy] = [x, y].map((v) => Math.round(Math.min(Math.max(v, 0), 1) * 65535)) as [number, number];
    return this.#send(mouseInput(dx, dy, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE)) && this.click('left');
  }

  hold(down: boolean): boolean {
    return this.#send(mouseInput(0, 0, down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP));
  }

  scroll(dx: number, dy: number): boolean {
    // La pagina segue il dito, come sul telefono: dito in giù = rotella in su, dito a sinistra = si va a destra.
    const wheels = [
      ...(dy ? [mouseInput(0, 0, MOUSEEVENTF_WHEEL, Math.round(dy * WHEEL_PER_PX))] : []),
      ...(dx ? [mouseInput(0, 0, MOUSEEVENTF_HWHEEL, Math.round(-dx * WHEEL_PER_PX))] : []),
    ];
    return wheels.length === 0 || this.#send(Buffer.concat(wheels));
  }

  allowForeground(): void {
    // Windows lascia venire in primo piano solo chi ha prodotto l'ultimo input:
    // un movimento nullo del mouse basta, e non si vede.
    this.#send(mouseInput(0, 0, MOUSEEVENTF_MOVE));
  }

  isForeground(handle: Buffer): boolean {
    return this.foreground() === handle.readBigInt64LE();
  }

  foreground(): bigint {
    return BigInt(this.#getForeground());
  }
}

/** Fuori da Windows (sviluppo) la nostra app funziona, il comando del PC no. */
class NoInput implements InputDriver {
  readonly available = false;
  key() { return false; }
  pad() { return false; }
  text() { return Promise.resolve(false); }
  move() { return false; }
  click() { return false; }
  clickAt() { return false; }
  hold() { return false; }
  scroll() { return false; }
  allowForeground() {}
  isForeground() { return null; }
  foreground() { return null; }
}

export async function createInput(): Promise<InputDriver> {
  if (process.platform !== 'win32') return new NoInput();
  const { default: koffi } = await import('koffi');
  const user32 = koffi.load('user32.dll');
  return new WindowsInput(
    user32.func('uint32_t __stdcall SendInput(uint32_t cInputs, void *pInputs, int cbSize)'),
    user32.func('intptr_t __stdcall GetForegroundWindow()'),
  );
}
