// Scheda di un titolo (trama, stagioni, episodi) e scelta del link da aprire.
import type { Episode, Offer, Resume, Title, TitleDetail } from '../shared/protocol.ts';
import { plate } from './logo.ts';
import { $, button, currentScreen, onShow, open, show, tv } from './ui.ts';

const actions = $('scheda-azioni');
const offersBox = $('scheda-dove');
const elsewhere = $('scheda-altrove');
const episodesBox = $('scheda-episodi');
const message = $('link-messaggio');
const pointBox = $('link-punto');
const linksBox = $('link-elenco');

/** Tempo per fermarsi prima che parta l'episodio dopo. */
const COUNTDOWN = 8;
/** Dopo tanti episodi partiti da soli si chiede conferma: può darsi che nessuno stia più guardando. */
const MAX_AUTO = 4;

let title: Title;
let episodes: Episode[] = [];
let video = '';
let fromStart = false;
/** Cresce a ogni titolo o video aperto: le risposte arrivate tardi si scartano. */
let request = 0;
let countdown: ReturnType<typeof setInterval> | undefined;
let automatic = 0;

const two = (n: number) => String(n).padStart(2, '0');
const clock = (s: number) => `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(Math.floor(s) % 60)}`;

/** Riga di un elenco: testo principale e, sotto o accanto, un dettaglio. */
function item(text: string, detail: string, click: () => void): HTMLButtonElement {
  const b = button(text, click);
  if (detail) {
    const small = document.createElement('small');
    small.textContent = detail;
    b.append(small);
  }
  return b;
}

function choice(label: string, on: boolean, click: () => void): HTMLButtonElement {
  const b = button(label, click);
  b.classList.toggle('scelta', on);
  return b;
}

// --- Scheda ---

const scene = $('fondale');
/** Quanto dura la dissolvenza in tv.css. */
const FADE_MS = 400;

let picture: string | null = null;

/** L'immagine del film dietro alla scheda, ai link e all'apertura del video, e in Vetrina anche nella Home. Senza, nella scheda resta la locandina. */
export function backdrop(url: string | null): void {
  if (url && url === picture) return;
  picture = url;
  $('scheda').classList.toggle('senza-fondale', url === null);
  if (!url) {
    scene.classList.remove('pronto');
    scene.replaceChildren();
    return;
  }
  const img = document.createElement('img');
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  // Decodificata prima di mostrarla: compare tutta insieme, sopra a quella di prima.
  img.decode().then(() => {
    if (picture !== url) return;
    for (const old of scene.children) setTimeout(() => old.remove(), FADE_MS);
    scene.append(img);
    scene.classList.add('pronto');
  }, () => { if (picture === url) backdrop(null); });
}

function drawHead(t: Title, description: string): void {
  $('scheda-nome').textContent = t.name;
  $('scheda-nota').textContent = t.note;
  $('scheda-trama').textContent = description;
}

export function openDetail(next: Title): Promise<TitleDetail | null> {
  const mine = ++request;
  title = next;
  episodes = [];
  drawHead(next, '');
  $('scheda-immagine').replaceChildren(plate({ logo: next.image }, next.name));
  actions.replaceChildren();
  episodesBox.replaceChildren();
  drawOffers(next.name, []);
  backdrop(next.wide);
  $('scheda').classList.remove('senza-fondale');
  open('scheda');
  $('scheda-nota').textContent = 'Carico la scheda…';
  return tv.getDetail(next.type, next.id).then((detail) => {
    if (mine !== request) return null;
    backdrop(detail?.wide ?? next.wide);
    // Serve anche a chi riprende il film da un'altra parte: le voci vecchie non ce l'hanno.
    title = { ...next, wide: detail?.wide ?? next.wide };
    episodes = detail?.episodes ?? [];
    drawHead(detail ?? next, detail?.description ?? '');
    const services = detail ? drawOffers(detail.name, detail.offers) : 0;
    if (detail && detail.episodes.length > 0) drawSeasons(detail);
    // Anche senza scheda un film si può aprire: basta il suo codice. Se si vede solo su un servizio, di link non se ne cercano.
    else if (detail ? detail.links || services === 0 : next.type !== 'series') {
      actions.replaceChildren(button(services > 0 ? 'Altri link' : 'Guarda', () => openLinks(detail?.video ?? next.id, next.name)));
    }
    else if (!detail) $('scheda-nota').textContent = 'Nessun add-on ha la scheda di questa serie.';
    if (currentScreen() === 'scheda') (offersBox.querySelector('button') ?? actions.querySelector<HTMLElement>('.scelta') ?? actions.querySelector('button'))?.focus();
    return detail;
  });
}

/** Un pulsante per i servizi che si hanno; gli altri si nominano soltanto. Restituisce quanti pulsanti ci sono. */
function drawOffers(name: string, offers: Offer[]): number {
  // Finché non si è detto quali abbonamenti ci sono, valgono tutti.
  const known = offers.some((o) => o.mine);
  const usable = offers.filter((o) => o.how === 'gratis' || (known ? o.mine : o.how === 'incluso'));
  const others = offers.filter((o) => !usable.includes(o));
  offersBox.replaceChildren(...usable.map((o) => button(`Guarda su ${o.name}${o.how === 'incluso' ? '' : ` (${o.how})`}`, () => tv.openService(o.service, name))));
  offersBox.hidden = usable.length === 0;
  const list = (how: Offer['how']) => others.filter((o) => o.how === how).map((o) => o.name).join(', ');
  const [included, rent] = [list('incluso'), list('a noleggio')];
  elsewhere.textContent = [included && `Anche su ${included}.`, rent && `A noleggio su ${rent}.`].filter(Boolean).join(' ');
  elsewhere.hidden = !elsewhere.textContent;
  return usable.length;
}

const code = (e: Episode) => (e.season > 0 ? `${e.season}×${two(e.number)}` : `Speciale ${e.number}`);

/** L'episodio che viene dopo, speciali esclusi. */
function following(id: string): Episode | undefined {
  const regular = episodes.filter((e) => e.season > 0);
  const i = regular.findIndex((e) => e.id === id);
  return i >= 0 ? regular[i + 1] : undefined;
}

function drawSeasons({ name }: TitleDetail): void {
  // Gli speciali stanno per ultimi.
  const seasons = [...new Set(episodes.map((e) => e.season))].sort((a, b) => (a || Infinity) - (b || Infinity));
  const choose = (season: number) => {
    for (const b of actions.querySelectorAll<HTMLElement>('button')) b.classList.toggle('scelta', b.dataset.season === String(season));
    episodesBox.scrollTop = 0;
    episodesBox.replaceChildren(...episodes.filter((e) => e.season === season)
      .map((e) => item(`${e.number}  ${e.name}`, '', () => openLinks(e.id, `${name} ${code(e)}`))));
  };
  actions.replaceChildren(...seasons.map((s) => {
    const b = button(s > 0 ? `Stagione ${s}` : 'Speciali', () => episodesBox.querySelector('button')?.focus());
    b.dataset.season = String(s);
    // Passandoci sopra se ne vedono subito gli episodi.
    b.addEventListener('focus', () => { if (!b.classList.contains('scelta')) choose(s); });
    return b;
  }));
  choose(seasons[0]!);
}

/** Da "Continua a guardare": la scheda resta sotto, per tornarci con Indietro. */
export function resumeVideo(resume: Resume): void {
  void openDetail(resume).then((detail) => {
    if (currentScreen() !== 'scheda') return;
    const episode = detail?.episodes.find((e) => e.id === resume.video);
    openLinks(resume.video, episode ? `${resume.name} ${code(episode)}` : resume.name);
  });
}

// --- Link ---

/** Finito un episodio si prepara quello dopo, con lo stesso tipo di link. Falso se non ce n'è un altro. */
export function playNext(finished: string | null): boolean {
  const next = finished !== null && finished === video ? following(finished) : undefined;
  if (!next) return false;
  openLinks(next.id, `${title.name} ${code(next)}`, true);
  return true;
}

function startCountdown(b: HTMLButtonElement): void {
  if (automatic >= MAX_AUTO) {
    message.textContent = 'Premi OK per continuare con questo episodio.';
    return;
  }
  let left = COUNTDOWN;
  const tick = () => {
    // Basta spostarsi o tornare indietro per fermare tutto.
    if (currentScreen() !== 'link' || document.activeElement !== b) { clearInterval(countdown); message.textContent = ''; return; }
    if (left === 0) { automatic++; b.click(); return; }
    message.textContent = `L'episodio parte tra ${left--}. Premi Indietro per fermarti.`;
  };
  countdown = setInterval(tick, 1000);
  tick();
}

function openLinks(id: string, name: string, afterAnother = false): void {
  const mine = ++request;
  clearInterval(countdown);
  if (!afterAnother) automatic = 0;
  video = id;
  $('link-nome').textContent = name;
  message.textContent = 'Cerco i link…';
  linksBox.replaceChildren();
  $('link-torrent').hidden = true;
  pointBox.hidden = true;
  show('link');
  void drawPoint(mine);
  void tv.getStreams(title.type, id).then(({ streams, torrents, asked }) => {
    if (mine !== request) return;
    linksBox.replaceChildren(...streams.map((s) => item(s.name, s.detail, () => {
      message.textContent = '';
      clearInterval(countdown);
      tv.playStream(s.key, title, id, name, fromStart, following(id)?.id ?? null);
    })));
    message.textContent = streams.length > 0 ? ''
      : asked === 0 ? 'Nessun add-on dà i link per questo titolo. Se ne aggiunge uno da Fonti, nella schermata dei titoli.'
        : torrents > 0 ? 'Qui ci sono solo torrent, e Streambox apre solo link diretti.' : 'Nessun link per questo titolo.';
    $('link-torrent').hidden = streams.length === 0 || torrents === 0;
    $('link-torrent').textContent = torrents === 1 ? 'Una voce è un torrent e non compare.' : `${torrents} voci sono torrent e non compaiono.`;
    if (currentScreen() !== 'link') return;
    const usual = streams.findIndex((s) => s.same);
    const b = linksBox.querySelectorAll('button')[Math.max(0, usual)];
    b?.focus();
    if (b && afterAnother && usual >= 0) startCountdown(b);
  });
}

async function drawPoint(mine: number): Promise<void> {
  const position = await tv.getPosition(video);
  if (mine !== request) return;
  fromStart = false;
  const draw = () => {
    const focused = pointBox.contains(document.activeElement);
    pointBox.replaceChildren(
      choice(`Riparti da ${clock(position)}`, !fromStart, () => { fromStart = false; draw(); }),
      choice('Dall\'inizio', fromStart, () => { fromStart = true; draw(); }),
    );
    if (focused) pointBox.querySelector<HTMLElement>('.scelta')!.focus();
  };
  pointBox.hidden = position === 0;
  if (position > 0) draw();
}

// Di ritorno dal video il punto in cui si era rimasti è cambiato; mpv lo comunica un attimo dopo la chiusura.
onShow((screen) => { if (screen === 'link') setTimeout(() => void drawPoint(request), 500); });
