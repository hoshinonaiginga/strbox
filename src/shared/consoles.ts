// Le console della sezione Giochi e i loro controller. Servono al PC, alla TV e al telefono.

/** Tasti del controller, comprese le quattro direzioni delle due levette. Il posto nell'elenco è il bit nel numero mandato dal telefono. */
export const PAD = [
  'b', 'y', 'select', 'start', 'up', 'down', 'left', 'right', 'a', 'x', 'l', 'r', 'l2', 'r2', 'l3', 'r3',
  'lUp', 'lDown', 'lLeft', 'lRight', 'rUp', 'rDown', 'rLeft', 'rRight',
] as const;
export type PadKey = (typeof PAD)[number];
export const PAD_ALL = 2 ** PAD.length - 1;
export const padBit = (key: PadKey) => 1 << PAD.indexOf(key);

/** Quello che c'è scritto sul tasto vero della console, e il tasto a cui corrisponde nell'emulatore. */
export type PadButton = [label: string, key: PadKey];

export interface PadLayout {
  /** Due tasti in diagonale, sei in due file, oppure quattro a rombo: alto, sinistra, destra, basso. */
  face: PadButton[];
  /** Dorsali, da sinistra a destra. */
  left?: PadButton[];
  right?: PadButton[];
  /** Tasti piccoli accanto a Start. */
  small?: PadButton[];
  stick?: boolean;
  /** A destra una seconda levetta, o i quattro tasti C del Nintendo 64. */
  second?: 'stick' | 'c';
  /** Tasto che vale come OK dal telecomando. */
  ok: PadKey;
}

const SELECT: PadButton = ['Select', 'select'];
const SYMBOLS: PadButton[] = [['△', 'x'], ['□', 'y'], ['○', 'a'], ['✕', 'b']];

/** Il nome è anche quello della cartella in cui stanno i giochi. */
export const CONSOLES = {
  nes: { name: 'NES', pad: { face: [['B', 'b'], ['A', 'a']], small: [SELECT], ok: 'a' } },
  snes: { name: 'Super Nintendo', pad: { face: [['X', 'x'], ['Y', 'y'], ['A', 'a'], ['B', 'b']], left: [['L', 'l']], right: [['R', 'r']], small: [SELECT], ok: 'a' } },
  md: { name: 'Mega Drive', pad: { face: [['X', 'l'], ['Y', 'x'], ['Z', 'r'], ['A', 'y'], ['B', 'b'], ['C', 'a']], ok: 'y' } },
  gb: { name: 'Game Boy', pad: { face: [['B', 'b'], ['A', 'a']], small: [SELECT], ok: 'a' } },
  gba: { name: 'Game Boy Advance', pad: { face: [['B', 'b'], ['A', 'a']], left: [['L', 'l']], right: [['R', 'r']], small: [SELECT], ok: 'a' } },
  ps1: { name: 'PlayStation', pad: { face: SYMBOLS, left: [['L1', 'l'], ['L2', 'l2']], right: [['R2', 'r2'], ['R1', 'r']], small: [SELECT], stick: true, second: 'stick', ok: 'b' } },
  n64: { name: 'Nintendo 64', pad: { face: [['B', 'y'], ['A', 'b']], left: [['L', 'l'], ['Z', 'l2']], right: [['R', 'r']], stick: true, second: 'c', ok: 'b' } },
  dc: { name: 'Dreamcast', pad: { face: [['Y', 'x'], ['X', 'y'], ['B', 'a'], ['A', 'b']], left: [['L', 'l2']], right: [['R', 'r2']], stick: true, ok: 'b' } },
  psp: { name: 'PSP', pad: { face: SYMBOLS, left: [['L', 'l']], right: [['R', 'r']], small: [SELECT], stick: true, ok: 'b' } },
  ps2: { name: 'PlayStation 2', pad: { face: SYMBOLS, left: [['L1', 'l'], ['L2', 'l2']], right: [['R2', 'r2'], ['R1', 'r']], small: [SELECT, ['L3', 'l3'], ['R3', 'r3']], stick: true, second: 'stick', ok: 'b' } },
} satisfies Record<string, { name: string; pad: PadLayout }>;

export type ConsoleId = keyof typeof CONSOLES;
export const CONSOLE_IDS = Object.keys(CONSOLES) as ConsoleId[];
