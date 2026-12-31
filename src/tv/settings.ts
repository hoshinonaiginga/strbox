// Schermata "Impostazioni".
import { STYLES, type MenuId, type SettingsInfo, type Style } from '../shared/protocol.ts';
import { openSection } from './channels.ts';
import { openSources } from './sources.ts';
import { $, button, careful, currentScreen, nav, onMove, onShow, show, tv } from './ui.ts';

const box = $('impostazioni-voci');
let settings: SettingsInfo;
/** Cresce a ogni scelta: una lettura partita prima non deve rimettere il valore vecchio. */
let changes = 0;

const MENU: [MenuId, string][] = [['tv', 'TV'], ['film', 'Film e serie'], ['sport', 'Sport'], ['youtube', 'YouTube'], ['radio', 'Radio'], ['giochi', 'Giochi'], ['browser', 'Browser']];
const STYLE_NAMES: Record<Style, string> = { carosello: 'Carosello', primopiano: 'Primo piano', vetrina: 'Vetrina', mosaico: 'Mosaico', scaffale: 'Scaffale', televideo: 'Televideo' };

function applyStyle(style: Style): void {
  settings.style = style;
  document.documentElement.dataset.stile = style;
}

function applyHidden(hidden: MenuId[]): void {
  settings.hidden = hidden;
  for (const [id] of MENU) $(`apri-${id}`).hidden = hidden.includes(id);
}

function row(label: string, ...buttons: HTMLButtonElement[]): HTMLElement {
  const line = document.createElement('div');
  line.className = 'line scelte';
  const name = document.createElement('p');
  name.textContent = label;
  line.append(name, ...buttons);
  return line;
}

function choice(label: string, on: boolean, click: () => void): HTMLButtonElement {
  const b = button(label, () => { changes++; click(); });
  b.classList.toggle('scelta', on);
  return b;
}

/** Ridisegna lasciando il focus sul pulsante con lo stesso posto. */
function draw(): void {
  const index = [...box.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement);
  const startup = (open: boolean) => () => void tv.setOpenAtLogin(open).then((next) => { settings = next; draw(); });
  box.replaceChildren(
    row('Stile', ...STYLES.map((style) => choice(STYLE_NAMES[style], settings.style === style, () => {
      applyStyle(style);
      tv.setStyle(style);
      draw();
    }))),
    row('Sulla Home', ...MENU.map(([id, name]) => choice(name, !settings.hidden.includes(id), () => {
      applyHidden(settings.hidden.includes(id) ? settings.hidden.filter((h) => h !== id) : [...settings.hidden, id]);
      tv.setHidden(settings.hidden);
      draw();
    }))),
    row('Liste', button('Canali TV', () => openSection('tv', true)), button('Radio', () => openSection('radio', true))),
    row('Fonti', button('Film e serie', () => openSources('film')), button('Sport', () => openSources('sport'))),
    row('Abbonamenti', button('Scegli i servizi', () => show('servizi'))),
    row('Telefoni', button('Collega o rimuovi', () => show('telefoni'))),
    row('Problemi', button('Diagnosi', () => show('diagnosi'))),
    row('Windows',
      ...(settings.openAtLogin === null ? [] : [choice("Apri Streambox all'accensione", settings.openAtLogin, startup(!settings.openAtLogin))]),
      careful('Chiudi Streambox', 'Per riaprirlo si riavvia la scatoletta. Premi ancora OK', () => tv.quit())),
  );
  const notes = [
    `Streambox ${settings.version}. Trame, locandine e «Dove si vede» in italiano: TMDB, con dati di JustWatch.`,
    'This product uses the TMDB API but is not endorsed or certified by TMDB.',
  ];
  $('informazioni-testo').replaceChildren(...notes.map((text) => Object.assign(document.createElement('p'), { textContent: text })));
  if (index >= 0 && currentScreen() === 'impostazioni') box.querySelectorAll('button')[index]?.focus();
}

/** Su e giù vanno alla riga accanto, sul pulsante più vicino: le righe hanno lunghezze diverse e non se ne salta nessuna. */
onMove((from, dir) => {
  const line = from.closest('#impostazioni-voci .line');
  if (!line || dir === 'left' || dir === 'right') return false;
  const next = dir === 'up' ? line.previousElementSibling : line.nextElementSibling;
  if (!next) return false;
  const left = from.getBoundingClientRect().left;
  const away = (b: HTMLElement) => Math.abs(b.getBoundingClientRect().left - left);
  [...next.querySelectorAll('button')].reduce((a, b) => (away(b) < away(a) ? b : a)).focus();
  return true;
});

function drawServices(): void {
  const box = $('servizi-elenco');
  const index = [...box.children].indexOf(document.activeElement!);
  box.replaceChildren(...settings.services.map((s) => choice(s.name, s.mine, () => {
    s.mine = !s.mine;
    tv.setServices(settings.services.filter((x) => x.mine).map((x) => x.id));
    drawServices();
  })));
  if (index >= 0) (box.children[index] as HTMLElement).focus();
}
$('servizi-indietro').addEventListener('click', () => nav('back'));

export const allServices = () => settings.services;
export const myServices = () => settings.services.filter((s) => s.mine);

export async function loadSettings(): Promise<void> {
  const before = changes;
  const next = await tv.getSettings();
  if (before !== changes) return;
  settings = next;
  applyStyle(settings.style);
  applyHidden(settings.hidden);
  draw();
  drawServices();
}

// L'avvio automatico si può cambiare anche da Windows.
onShow((screen) => { if (screen === 'impostazioni') void loadSettings(); });
