// Tastiera e mouse fuori dalla nostra app, con l'API Windows SendInput.
import type { Key } from '../shared/protocol.ts';

export interface InputDriver {
  readonly available: boolean;
  key(key: Key): boolean;
  text(text: string): Promise<boolean>;
  move(dx: number, dy: number): boolean;
  click(): boolean;
  /** Permette alla nostra finestra di tornare davanti alle altre. */
  allowForeground(): void;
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

interface VirtualKey {
  vk: number;
  scan?: number;
  extended?: boolean;
}

const VIRTUAL_KEYS: Partial<Record<Key, VirtualKey>> = {
  up: { vk: 0x26, scan: 0x48, extended: true },
  down: { vk: 0x28, scan: 0x50, extended: true },
  left: { vk: 0x25, scan: 0x4b, extended: true },
  right: { vk: 0x27, scan: 0x4d, extended: true },
  ok: { vk: 0x0d, scan: 0x1c },
  enter: { vk: 0x0d, scan: 0x1c },
  backspace: { vk: 0x08, scan: 0x0e },
  tab: { vk: 0x09, scan: 0x0f },
  back: { vk: 0xa6, extended: true }, // "Indietro" del browser
  mute: { vk: 0xad, extended: true },
  volumeDown: { vk: 0xae, extended: true },
  volumeUp: { vk: 0xaf, extended: true },
  playPause: { vk: 0xb3, extended: true },
};

function keyboardInput(vk: number, scan: number, flags: number): Buffer {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeUInt32LE(INPUT_KEYBOARD, 0);
  b.writeUInt16LE(vk, 8);
  b.writeUInt16LE(scan, 10);
  b.writeUInt32LE(flags, 12);
  return b;
}

function mouseInput(dx: number, dy: number, flags: number): Buffer {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeUInt32LE(INPUT_MOUSE, 0);
  b.writeInt32LE(dx, 8);
  b.writeInt32LE(dy, 12);
  b.writeUInt32LE(flags, 20);
  return b;
}

export function encodeKey(key: Key): Buffer | null {
  const k = VIRTUAL_KEYS[key];
  if (!k) return null;
  const flags = k.extended ? KEYEVENTF_EXTENDEDKEY : 0;
  return Buffer.concat([
    keyboardInput(k.vk, k.scan ?? 0, flags),
    keyboardInput(k.vk, k.scan ?? 0, flags | KEYEVENTF_KEYUP),
  ]);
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

export class WindowsInput implements InputDriver {
  readonly available = true;
  #sendInput: SendInput;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(sendInput: SendInput) {
    this.#sendInput = sendInput;
  }

  #send(inputs: Buffer): boolean {
    const count = inputs.length / INPUT_SIZE;
    return this.#sendInput(count, inputs, INPUT_SIZE) === count;
  }

  key(key: Key): boolean {
    const inputs = encodeKey(key);
    return inputs !== null && this.#send(inputs);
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

  click(): boolean {
    return this.#send(Buffer.concat([mouseInput(0, 0, MOUSEEVENTF_LEFTDOWN), mouseInput(0, 0, MOUSEEVENTF_LEFTUP)]));
  }

  allowForeground(): void {
    // Windows lascia venire in primo piano solo chi ha prodotto l'ultimo input:
    // un movimento nullo del mouse basta, e non si vede.
    this.#send(mouseInput(0, 0, 0));
  }
}

/** Fuori da Windows (sviluppo) la nostra app funziona, il comando del PC no. */
class NoInput implements InputDriver {
  readonly available = false;
  key() { return false; }
  text() { return Promise.resolve(false); }
  move() { return false; }
  click() { return false; }
  allowForeground() {}
}

export async function createInput(): Promise<InputDriver> {
  if (process.platform !== 'win32') return new NoInput();
  const { default: koffi } = await import('koffi');
  const user32 = koffi.load('user32.dll');
  return new WindowsInput(user32.func('uint32_t __stdcall SendInput(uint32_t cInputs, void *pInputs, int cbSize)'));
}
