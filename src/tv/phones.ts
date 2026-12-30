// Schermata "Telefoni": abbinamento e telefoni già abbinati.
import type { PhonesInfo } from '../shared/protocol.ts';
import { $, nav, onShow, show, tv } from './ui.ts';

onShow((screen) => {
  tv.setPairing(screen === 'telefoni');
  // Non su «Rimuovi»: un OK di troppo toglierebbe il telefono che si ha in mano.
  if (screen === 'telefoni') $('telefoni-indietro').focus();
});
$('telefoni-indietro').addEventListener('click', () => nav('back'));

export function renderPhones(info: PhonesInfo): void {
  const problem = info.serverError
    ?? (info.url ? null : 'Il PC non risulta collegato alla rete di casa: controlla il Wi-Fi o il cavo.');
  $('errore').hidden = problem === null;
  $('errore').textContent = problem;
  $('qr-box').hidden = $('steps').hidden = problem !== null;

  if (info.qr) $<HTMLImageElement>('qr').src = info.qr;
  $('url').textContent = info.url;
  $('altri').textContent = info.otherUrls.length ? `Se non si apre, prova: ${info.otherUrls.join(' · ')}` : '';
  const code = $('code');
  code.classList.toggle('message', info.code === null);
  code.textContent = info.code
    ? `${info.code.slice(0, 3)} ${info.code.slice(3)}`
    : info.lockedSeconds > 0 ? `Troppi codici sbagliati: nuovo codice tra ${info.lockedSeconds} secondi.` : '';

  const focusedId = (document.activeElement as HTMLElement | null)?.dataset.device;
  $('nessuno').hidden = info.devices.length > 0;
  $('lista').replaceChildren(...info.devices.map((d) => {
    const li = document.createElement('li');
    const text = document.createElement('div');
    const status = document.createElement('small');
    status.textContent = d.connected ? 'Collegato' : `Abbinato il ${new Date(d.pairedAt).toLocaleDateString('it-IT')}`;
    text.append(d.name, status);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Rimuovi';
    remove.dataset.device = d.id;
    remove.addEventListener('click', () => tv.revoke(d.id));
    li.append(text, remove);
    return li;
  }));
  if (focusedId) (document.querySelector<HTMLElement>(`[data-device="${focusedId}"]`) ?? $('telefoni-indietro')).focus();
}

tv.onPhones(renderPhones);
tv.onPaired(() => show('home'));
