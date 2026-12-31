// Quello che si scrive sopra il video, in basso: la fascia con il canale e i suoi programmi, o a che punto è il film, e la guida da sfogliare.
// La disegna mpv, così non serve una finestra in più davanti al video. Misure per uno schermo 1920×1080, che mpv adatta.
import type { Browse, Style } from '../shared/protocol.ts';

export const SCREEN = [1920, 1080] as const;

export interface Banner {
  /** Il canale con il suo numero, o il nome del film. */
  name: string;
  /** Il programma in onda; senza, si vede solo il nome. */
  title?: string;
  /** Da 0 a 1, con che cosa scrivere ai due lati. */
  progress?: { done: number; from: string; to: string };
  next?: { when: string; title: string };
}

/** Le stesse tinte che lo stile ha nell'elenco dei canali (tv.css). */
interface Look { back: string; name: string; title: string; quiet: string; bar: string; square?: true }
const LOOKS: Record<Style, Look> = {
  carosello: { back: '8c2a12', name: 'f7b733', title: 'fff3da', quiet: 'fff3da', bar: 'f7b733' },
  primopiano: { back: '173f72', name: 'ffffff', title: 'ffffff', quiet: 'dde5f0', bar: 'ffffff' },
  vetrina: { back: '0b448d', name: 'ffffff', title: 'ffffff', quiet: 'dbe5f3', bar: 'ffffff' },
  mosaico: { back: '10206b', name: 'ffc21a', title: 'ffffff', quiet: 'e2e4f0', bar: 'ffc21a' },
  scaffale: { back: '1b1d22', name: 'ffb02e', title: 'f6f4ef', quiet: 'c3c1bb', bar: 'ffb02e' },
  televideo: { back: '000000', name: '4fe3ff', title: 'ffe500', quiet: 'ffffff', bar: 'ffe500', square: true },
};

// Il margine di sicurezza della TV, come nelle altre schermate.
const LEFT = 96;
const RIGHT = SCREEN[0] - 96;
const BOTTOM = SCREEN[1] - 54;
const PAD = 48;
/** Dove comincia il programma dopo. */
const NEXT = 1220;

/** Il colore come lo vuole mpv: blu, verde, rosso. */
const colour = (hex: string) => `\\1c&H${hex.slice(4)}${hex.slice(2, 4)}${hex.slice(0, 2)}&`;

/** Le faccine il carattere non le ha. Gli spazi doppi separano il numero dal nome. */
const plain = (text: string) => text.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u200d\ufe0f]/gu, '').replace(/[\r\n\t]+/g, ' ').trim();
/** Un titolo non deve poter dare comandi a mpv. */
const escape = (text: string) => text.replaceAll('\\', '\\\u2060').replaceAll('{', '\\{');

function box(x0: number, y0: number, x1: number, y1: number, r: number, hex: string, alpha = '00'): string {
  const c = r * 0.45;
  return `{\\an7\\pos(0,0)\\bord0\\shad0${colour(hex)}\\1a&H${alpha}&\\p1}${[
    `m ${x0 + r} ${y0} l ${x1 - r} ${y0}`, `b ${x1 - c} ${y0} ${x1} ${y0 + c} ${x1} ${y0 + r}`,
    `l ${x1} ${y1 - r}`, `b ${x1} ${y1 - c} ${x1 - c} ${y1} ${x1 - r} ${y1}`,
    `l ${x0 + r} ${y1}`, `b ${x0 + c} ${y1} ${x0} ${y1 - c} ${x0} ${y1 - r}`,
    `l ${x0} ${y0 + r}`, `b ${x0} ${y0 + c} ${x0 + c} ${y0} ${x0 + r} ${y0}`,
  ].join(' ')}{\\p0}`;
}

/** Come scrive uno stile: una riga sola, che se non ci sta finisce con i puntini. */
function writer(look: Look) {
  const font = process.platform !== 'win32' ? '' : look.square ? '\\fnConsolas' : '\\fnSegoe UI';
  /** Quanto è larga una lettera, più o meno, rispetto alla sua altezza. */
  const letter = look.square ? 0.47 : 0.43;
  return (text: string, x: number, y: number, size: number, hex: string, room: number, bold = true) => {
    const max = Math.floor(room / (size * letter));
    const whole = plain(text);
    const short = whole.length > max ? `${whole.slice(0, max - 1).replace(/[\s,;:.·-]+$/, '')}…` : whole;
    return `{\\an4\\pos(${x},${y})\\q2${font}\\fs${size}\\b${bold ? 1 : 0}\\bord0\\shad0${colour(hex)}\\clip(${LEFT},0,${x + room},${SCREEN[1]})}${escape(short)}`;
  };
}
const alphaOf = (look: Look) => (look.square ? '00' : '12');

export function banner(b: Banner, style: Style): string {
  const look = LOOKS[style];
  const write = writer(look);
  const radius = look.square ? 0 : 26;
  const alpha = alphaOf(look);

  if (!b.title && !b.progress && !b.next) {
    const width = Math.min(RIGHT - LEFT, Math.round(plain(b.name).length * 58 * 0.46) + 2 * PAD);
    const top = BOTTOM - 112;
    return [box(LEFT, top, LEFT + width, BOTTOM, radius, look.back, alpha), write(b.name, LEFT + PAD, top + 56, 58, look.name, RIGHT - LEFT - 2 * PAD)].join('\n');
  }

  const top = BOTTOM - (b.title && b.progress ? 224 : 168);
  const room = (b.next ? NEXT - PAD : RIGHT - PAD) - LEFT - PAD;
  const x = LEFT + PAD;
  const lines = [box(LEFT, top, RIGHT, BOTTOM, radius, look.back, alpha)];
  lines.push(b.title ? write(b.name, x, top + 48, 42, look.name, room) : write(b.name, x, b.progress ? top + 58 : (top + BOTTOM) / 2, 58, look.name, room));
  if (b.title) lines.push(write(b.title, x, top + 106, 62, look.title, room));
  if (b.progress) {
    const y = BOTTOM - 48;
    const { done, from, to } = b.progress;
    const hour = Math.max(from.length, to.length) * 20 + 30;
    const [start, end] = [x + hour, Math.min(x + room, b.next ? x + 760 : RIGHT - PAD) - hour];
    const middle = Math.round(start + (end - start) * Math.min(1, Math.max(0, done)));
    const round = look.square ? 0 : 5;
    lines.push(
      write(from, x, y, 40, look.quiet, hour, false), write(to, end + 22, y, 40, look.quiet, hour, false),
      box(start, y - 5, end, y + 5, round, look.title, 'B0'),
      ...(middle - start > 2 * round ? [box(start, y - 5, middle, y + 5, round, look.bar)] : []),
    );
  }
  if (b.next) {
    lines.push(write(b.next.when, NEXT, top + 48, 40, look.quiet, RIGHT - PAD - NEXT, false), write(b.next.title, NEXT, top + 106, 50, look.title, RIGHT - PAD - NEXT));
  }
  return lines.join('\n');
}

const ROW = 78;
const HEAD = 72;

/** La guida sopra il video: canali uno sotto l'altro, con quello che danno a quell'ora. */
export function browser(b: Browse, style: Style): string {
  const look = LOOKS[style];
  const write = writer(look);
  const top = BOTTOM - HEAD - b.rows.length * ROW - 20;
  const [x, end] = [LEFT + PAD, RIGHT - PAD];
  const listings = b.rows.some((r) => r.title);
  /** Dove comincia l'ora, e dove il titolo. */
  const [hour, title] = [x + 620, x + 760];
  return [
    box(LEFT, top, RIGHT, BOTTOM, look.square ? 0 : 26, look.back, alphaOf(look)),
    write(b.hint, x, top + HEAD / 2 + 4, 38, look.quiet, 600, false),
    ...(b.when ? [write(b.when, hour, top + HEAD / 2 + 4, 38, look.name, end - hour)] : []),
    ...b.rows.flatMap((r, i) => {
      const y = top + HEAD + i * ROW;
      const middle = y + ROW / 2;
      const chosen = i === b.selected;
      const ink = chosen ? look.back : look.title;
      return [
        ...(chosen ? [box(LEFT + 16, y + 3, RIGHT - 16, y + ROW - 3, look.square ? 0 : 16, look.bar)] : []),
        // Il canale in onda ha un segno, così si ritrova.
        ...(r.onAir ? [box(LEFT + 26, y + 17, LEFT + 34, y + ROW - 17, look.square ? 0 : 4, chosen ? look.back : look.bar)] : []),
        write(`${r.number}   ${r.name}`, x, middle, 44, ink, (listings ? hour : end) - x - 24),
        ...(r.title ? [write(r.start, hour, middle, 40, ink, title - hour - 10, false), write(r.title, title, middle, 44, ink, end - title, chosen)] : []),
      ];
    }),
  ].join('\n');
}
