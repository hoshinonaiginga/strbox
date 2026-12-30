import type { PhonesInfo } from '../shared/protocol.ts';
import './field.ts';
import { openSection, renderLibrary } from './channels.ts';
import './diagnosis.ts';
import { openGames } from './games.ts';
import { renderHome } from './home.ts';
import { openListings, renderListings } from './listings.ts';
import { renderPhones } from './phones.ts';
import './power.ts';
import { loadSettings } from './settings.ts';
import { openSport } from './sport.ts';
import { openTitles } from './titles.ts';
import { $, currentScreen, nav, open, show, tv } from './ui.ts';
import { openYouTube } from './youtube.ts';

tv.onNav(nav);

const NETWORK = {
  ok: '',
  'niente-rete': 'La TV non è collegata alla rete di casa: controlla il cavo, o che il modem sia acceso.',
  'niente-internet': 'Internet non funziona. Spegni il modem, aspetta un minuto e riaccendilo.',
};
function renderNetwork(state: keyof typeof NETWORK): void {
  $('avviso').textContent = NETWORK[state];
  $('avviso').hidden = state === 'ok';
}
tv.onNetwork(renderNetwork);
void tv.getNetwork().then(renderNetwork);

tv.onLibrary((library) => {
  renderListings(library);
  renderLibrary(library);
  renderHome(library);
});

$('apri-tv').addEventListener('click', () => openSection('tv'));
$('apri-guida').addEventListener('click', openListings);
$('apri-film').addEventListener('click', () => openTitles('film'));
$('apri-sport').addEventListener('click', openSport);
$('apri-youtube').addEventListener('click', openYouTube);
$('apri-radio').addEventListener('click', () => openSection('radio'));
$('apri-giochi').addEventListener('click', () => void openGames());
$('giochi-indietro').addEventListener('click', () => nav('back'));
$('apri-browser').addEventListener('click', () => tv.openBrowser());
$('apri-impostazioni').addEventListener('click', () => open('impostazioni'));

void Promise.all([tv.getPhones(), tv.getLibrary(), loadSettings()]).then(([phones, library]) => {
  renderPhones(phones);
  renderListings(library);
  renderLibrary(library);
  renderHome(library);
  show(phones.devices.length === 0 || phones.serverError ? 'telefoni' : 'home');
});

/**
 * Accesa da un minuto e nessun telefono si è collegato: può essere cambiata la casa, o l'indirizzo del PC. Senza tastiera al codice
 * non ci si arriverebbe più, quindi lo si mostra. Se poi si collega un telefono già abbinato, si torna alla Home.
 */
const ALONE_MS = 60_000;
let alone = false;
let keyboard = false;
addEventListener('keydown', () => { keyboard = true; }, { capture: true, once: true });
const connected = (phones: PhonesInfo) => phones.devices.some((d) => d.connected);
setTimeout(async () => {
  if (keyboard || currentScreen() !== 'home' || connected(await tv.getPhones())) return;
  alone = true;
  show('telefoni');
}, ALONE_MS);
tv.onPhones((phones) => {
  if (!alone || !connected(phones)) return;
  alone = false;
  if (currentScreen() === 'telefoni') show('home');
});
