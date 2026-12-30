// Schermate "Diagnosi" e "Registro".
import type { Diagnosis, LogLine } from '../shared/protocol.ts';
import { $, nav, onShow, show, tv } from './ui.ts';

const again = $<HTMLButtonElement>('diagnosi-ancora');
const SIGN = { ok: '✓', attenzione: '!', errore: '✕' };
let lines: LogLine[] = [];
let onlyBad = true;
let running = false;

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text: string) =>
  Object.assign(document.createElement(tag), { className, textContent: text });

function draw({ checks, about, qr, lines: all }: Diagnosis): void {
  lines = all;
  $('diagnosi-voci').replaceChildren(...checks.map(({ name, state, text }) => {
    const li = element('li', state, '');
    li.append(element('i', '', SIGN[state]), element('b', '', name), element('span', '', text));
    return li;
  }));
  $<HTMLImageElement>('diagnosi-qr').src = qr;
  $('diagnosi-foto').hidden = false;
  $('diagnosi-info').textContent = about;
}

async function check(): Promise<void> {
  if (running) return;
  running = true;
  again.textContent = 'Controllo…';
  try {
    draw(await tv.getDiagnosis());
  } finally {
    again.textContent = 'Controlla di nuovo';
    running = false;
  }
}

function drawLines(): void {
  const chosen = onlyBad ? lines.filter((l) => l.bad) : lines;
  $('registro-tutto').classList.toggle('scelta', !onlyBad);
  $('registro-errori').classList.toggle('scelta', onlyBad);
  $('registro-vuoto').hidden = chosen.length > 0;
  $('registro-righe').replaceChildren(...chosen.map(({ at, bad, area, text }) => {
    const when = new Date(at).toLocaleString('it-IT', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).replace(',', '');
    // Un pulsante, così le frecce fanno scorrere l'elenco.
    const row = element('button', bad ? 'errore' : '', text);
    row.type = 'button';
    row.prepend(element('small', '', `${bad ? 'Errore · ' : ''}${when} · ${area}`));
    return row;
  }));
}
const filter = (bad: boolean) => () => { onlyBad = bad; drawLines(); };

again.addEventListener('click', () => void check());
$('diagnosi-registro').addEventListener('click', () => show('registro'));
$('registro-tutto').addEventListener('click', filter(false));
$('registro-errori').addEventListener('click', filter(true));
for (const id of ['diagnosi-indietro', 'registro-indietro']) $(id).addEventListener('click', () => nav('back'));

onShow((screen) => {
  if (screen === 'registro') drawLines();
  if (screen === 'diagnosi') void check();
});
