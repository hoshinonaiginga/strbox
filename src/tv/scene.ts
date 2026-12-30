// Il nome enorme di ciò che è scelto. Entra dal lato verso cui ci si muove.
export type From = 'up' | 'down' | 'left' | 'right';

/** Corpo, larghezza dei caratteri e righe: i nomi lunghi prima si stringono, poi rimpiccioliscono, poi vanno a capo. */
const FITS: [size: number, stretch: number, lines: number][] = [[21, 112, 1], [21, 90, 1], [18, 78, 1], [15, 70, 1], [12, 80, 2], [9.5, 70, 2]];
const EASE = 'cubic-bezier(.2, .8, .2, 1)';
/** Tenendo premuto un tasto i nomi si susseguono troppo in fretta per animarli. */
const HURRY_MS = 170;

const chosen = new Map<string, number>();
let last = 0;

function fit(title: HTMLElement, text: string): void {
  const apply = (i: number) => {
    const [size, stretch, lines] = FITS[i]!;
    title.style.fontSize = `${size}vh`;
    title.style.fontStretch = `${stretch}%`;
    title.style.whiteSpace = lines === 1 ? 'nowrap' : '';
  };
  let i = chosen.get(text) ?? 0;
  apply(i);
  if (chosen.has(text)) return;
  const fits = () => title.scrollWidth <= title.clientWidth && title.offsetHeight <= window.innerHeight * 0.25;
  while (!fits() && i < FITS.length - 1) apply(++i);
  // Finché il carattere non è pronto le misure non valgono.
  if (document.fonts.status === 'loaded') chosen.set(text, i);
}

export function setName(title: HTMLElement, text: string, from?: From): void {
  if (title.textContent === text) return;
  title.textContent = text;
  fit(title, text);
  const now = performance.now();
  const hurry = now - last < HURRY_MS;
  last = now;
  for (const a of title.getAnimations()) a.cancel();
  if (!from || hurry || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const shift = { left: '-5vw, 0', right: '5vw, 0', up: '0, -5vh', down: '0, 5vh' }[from];
  title.animate([{ transform: `translate(${shift})`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 280, easing: EASE });
}

void document.fonts.ready.then(() => {
  for (const t of document.querySelectorAll<HTMLElement>('.nome-grande')) if (t.textContent) fit(t, t.textContent);
});
