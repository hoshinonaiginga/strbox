// Loghi dei canali: ognuno sta su una targhetta chiara o scura, quella su cui si vede meglio,
// e dà il colore allo sfondo mentre il suo canale si apre.

interface Picture {
  logo: string | null;
}

const SIZE = 32;
/** All'accensione del PC il Wi-Fi può arrivare dopo l'app: un logo mancato si riprova. */
const RETRY_MS = [4_000, 15_000, 60_000];

interface Look {
  /** Null se il logo è in bianco e nero: vale il colore della schermata. */
  color: string | null;
  /** Logo chiaro su trasparente: sulla targhetta bianca sparirebbe. */
  dark: boolean;
}

const looks = new Map<string, Look>();
const backdrop = document.getElementById('sfondo')!;
let wanted: string | null = null;

const canvas = document.createElement('canvas');
canvas.width = canvas.height = SIZE;
const context = canvas.getContext('2d', { willReadFrequently: true })!;

/** OKLab: distanze e luminosità come le vede l'occhio. */
function oklab(r: number, g: number, b: number): [number, number, number] {
  const [lr, lg, lb] = [r, g, b].map((v) => (v <= 10 ? v / 3295 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  const l = Math.cbrt(0.4122 * lr + 0.5363 * lg + 0.0515 * lb);
  const m = Math.cbrt(0.2119 * lr + 0.6807 * lg + 0.1074 * lb);
  const s = Math.cbrt(0.0883 * lr + 0.2817 * lg + 0.63 * lb);
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
}

/** Tinta più presente nel logo, portata sempre alla stessa luminosità: il testo bianco sopra resta leggibile. */
function analyse(img: HTMLImageElement): Look {
  context.clearRect(0, 0, SIZE, SIZE);
  context.drawImage(img, 0, 0, SIZE, SIZE);
  const { data } = context.getImageData(0, 0, SIZE, SIZE);
  const hues = Array.from({ length: 12 }, () => ({ weight: 0, a: 0, b: 0 }));
  let opaque = 0;
  let light = 0;
  const [xs, ys] = [new Set<number>(), new Set<number>()];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    const [l, a, b] = oklab(data[i]!, data[i + 1]!, data[i + 2]!);
    opaque++;
    xs.add((i / 4) % SIZE);
    ys.add(Math.floor(i / 4 / SIZE));
    light += l;
    const chroma = Math.hypot(a, b);
    if (chroma < 0.05) continue;
    const hue = hues[Math.floor((Math.atan2(b, a) / Math.PI + 1) * 6) % 12]!;
    hue.weight += chroma;
    hue.a += a * chroma;
    hue.b += b * chroma;
  }
  const main = hues.reduce((x, y) => (y.weight > x.weight ? y : x));
  const chroma = Math.min(0.12, Math.hypot(main.a, main.b) / (main.weight || 1) * 0.8);
  return {
    color: main.weight < opaque * 0.012 ? null : `oklch(0.4 ${chroma.toFixed(3)} ${(Math.atan2(main.b, main.a) * 180 / Math.PI).toFixed(1)})`,
    // Un rettangolo pieno ha già il suo fondo: resta sulla targhetta chiara.
    dark: opaque < xs.size * ys.size * 0.85 && light > opaque * 0.8,
  };
}

/** Targhetta con il logo, o con una locandina; se manca ci va il testo indicato. */
export function plate(channel: Picture, fallback: string): HTMLElement {
  const box = document.createElement('span');
  box.className = 'targa';
  const text = () => {
    box.classList.add('testo');
    box.textContent = fallback;
  };
  const { logo } = channel;
  if (!logo) {
    text();
    return box;
  }
  load(0);
  return box;

  function load(attempt: number): void {
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    // Serve per poter leggere i colori; il permesso lo aggiunge il processo principale.
    img.crossOrigin = 'anonymous';
    img.addEventListener('error', () => {
      text();
      const wait = RETRY_MS[attempt];
      if (wait) setTimeout(() => { if (box.isConnected) load(attempt + 1); }, wait);
    });
    img.addEventListener('load', () => {
      if (!looks.has(logo!)) {
        try {
          looks.set(logo!, analyse(img));
        } catch {
          looks.set(logo!, { color: null, dark: false });
        }
      }
      box.classList.remove('testo');
      box.classList.toggle('scura', looks.get(logo!)!.dark);
      box.replaceChildren(img);
      if (wanted === logo) paint();
    });
    img.src = logo!;
  }
}

const paint = () => { backdrop.style.backgroundColor = (wanted && looks.get(wanted)?.color) || ''; };

/** Colora lo sfondo con la tinta del canale, o lo riporta al colore della schermata. */
export function tint(channel: Picture | null | undefined): void {
  wanted = channel?.logo ?? null;
  paint();
}
