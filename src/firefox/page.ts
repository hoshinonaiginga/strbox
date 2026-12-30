// La parte del nostro componente che gira in ogni pagina: riceve i tasti del telecomando e tiene a posto la cornice.
import { fullscreen, turnPage } from './actions.ts';
import { firefox, type PageAction, type PageReply, type ToPage } from './api.ts';
import { siteKey, siteRing, siteTick } from './sites.ts';
import { isYouTube, youtubeKey, youtubeRing, youtubeTick } from './youtube.ts';

const youtube = isYouTube();
/** Diverso da zero se questa pagina la comanda il telecomando, con la cornice. */
let timer = 0;

// Con le frecce il puntatore dà solo fastidio; torna appena si usa il touchpad.
const noPointer = document.createElement('style');
noPointer.textContent = '*, *::before, *::after { cursor: none !important; }';
let lastKey = 0;
addEventListener('mousemove', () => { if (Date.now() - lastKey > 700) noPointer.remove(); }, { capture: true, passive: true });

/** Valgono anche navigando liberi, dove la cornice non c'è. */
async function act(action: PageAction): Promise<PageReply> {
  switch (action) {
    case 'fullscreen': return fullscreen();
    case 'pageUp': case 'pageDown':
      turnPage(action === 'pageDown' ? 1 : -1, () => { if (timer) (youtube ? youtubeRing : siteRing).land(); });
      return true;
    case 'back': return history.length > 1;
    default: return null;
  }
}

(firefox.runtime.onMessage.addListener as (f: (m: ToPage) => Promise<PageReply>) => void)((m) => {
  if ('action' in m) return act(m.action);
  lastKey = Date.now();
  if (!noPointer.isConnected) document.documentElement.append(noPointer);
  // Se davanti c'è un'altra finestra, tasti e clic veri andrebbero a lei.
  return Promise.resolve(youtube ? youtubeKey(m.key) : siteKey(m.key, m.native && document.hasFocus()));
});

let place = '';
function tick(): void {
  const arrived = location.href !== place;
  place = location.href;
  (youtube ? youtubeTick : siteTick)(arrived);
}

async function begin(): Promise<void> {
  if (!await firefox.runtime.sendMessage({ youtube }) || timer) return;
  document.documentElement.append(noPointer);
  // Subito, non al primo giro: un tasto può arrivare appena la pagina si vede.
  tick();
  timer = window.setInterval(tick, 400);
}
void begin();
// Tornando indietro la pagina può ricomparire com'era, senza ripartire da capo.
addEventListener('pageshow', (e) => { if (e.persisted) void begin(); });
