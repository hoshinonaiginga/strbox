// Frecce e OK su pagine pensate per il mouse: una cornice si sposta da una scelta all'altra. Gira dentro la pagina.
export type Direction = 'up' | 'down' | 'left' | 'right';

export const shown = (e: HTMLElement) => {
  const r = e.getBoundingClientRect();
  return r.width > 24 && r.height > 20 && e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
};

export const area = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return r.width * r.height; };

export class Ring {
  current: HTMLElement | null = null;
  #ring: HTMLElement | null = null;
  #choices: () => HTMLElement[];

  /** `hidden` dice quando la cornice non deve vedersi, per esempio mentre si guarda un video. */
  #hidden: () => boolean;

  constructor(choices: () => HTMLElement[], hidden: () => boolean) {
    this.#choices = choices;
    this.#hidden = hidden;
    window.addEventListener('scroll', this.draw, { passive: true, capture: true });
    window.addEventListener('resize', this.draw);
    document.addEventListener('fullscreenchange', this.draw);
  }

  draw = (): void => {
    if (!this.current?.isConnected || this.#hidden()) {
      if (this.#ring) this.#ring.style.display = 'none';
      return;
    }
    // A tutto schermo si vede solo ciò che sta dentro l'elemento ingrandito.
    const home = document.fullscreenElement ?? document.body;
    if (this.#ring?.parentElement !== home) {
      this.#ring?.remove();
      this.#ring = document.createElement('div');
      this.#ring.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:5px solid #fff;outline:3px solid #000;border-radius:14px;box-sizing:border-box;';
      home.append(this.#ring);
    }
    const r = this.current.getBoundingClientRect();
    Object.assign(this.#ring!.style, { display: 'block', left: `${r.left - 9}px`, top: `${r.top - 9}px`, width: `${r.width + 18}px`, height: `${r.height + 18}px` });
  };

  focus(e: HTMLElement | undefined): void {
    if (!e) return;
    this.current = e;
    e.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    this.draw();
  }

  /** La pagina è scorsa da sola: la cornice va su una scelta che si vede, senza muoverla di nuovo. */
  land(): void {
    const inside = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; };
    if (this.current?.isConnected && inside(this.current)) return;
    this.current = this.#choices().find(inside) ?? this.current;
    this.draw();
  }

  move(dir: Direction): void {
    const all = this.#choices();
    const { current } = this;
    if (!current?.isConnected || !all.includes(current)) {
      this.focus(all.find((e) => e.getBoundingClientRect().top >= 0) ?? all[0]);
      return;
    }
    const a = current.getBoundingClientRect();
    const across = dir === 'left' || dir === 'right';
    let best: HTMLElement | undefined;
    let bestScore = Infinity;
    for (const e of all) {
      if (e === current) continue;
      const b = e.getBoundingClientRect();
      const ahead = { up: a.top - b.bottom, down: b.top - a.bottom, left: a.left - b.right, right: b.left - a.right }[dir];
      if (ahead < -2) continue;
      const aside = across ? Math.max(0, b.top - a.bottom, a.top - b.bottom) : Math.max(0, b.left - a.right, a.left - b.right);
      if (across && aside > 0) continue;
      const score = ahead + aside * 3 + (across ? Math.abs(a.top - b.top) : Math.abs(a.left - b.left)) / 10;
      if (score < bestScore) { best = e; bestScore = score; }
    }
    if (best) this.focus(best);
    // In fondo all'elenco si scorre: la pagina ne carica altri.
    else if (!across) window.scrollBy({ top: dir === 'down' ? 500 : -500, behavior: 'smooth' });
  }
}
