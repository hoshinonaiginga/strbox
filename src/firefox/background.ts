// La parte del nostro componente sempre attiva in Firefox: si collega a Streambox e ne esegue gli ordini.
import { firefox, type FromPage, type Order, type PageAction, type PageReply, type Report, type Tab, type View } from './api.ts';

/** La pagina con cui Streambox apre Firefox: il suo indirizzo contiene la porta e la parola segreta. */
const START = /^http:\/\/127\.0\.0\.1:(\d+)\/([\w-]{43})$/;
/** Gli stessi passi di Firefox, senza quelli in cui dal divano non si legge o non ci sta più niente. */
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.2, 1.33, 1.5, 1.7, 2, 2.4, 3];
const UNDO_MS = 3000;

let link: WebSocket | null = null;
let start = '';
/** La scheda del sito. Le altre le apre il sito stesso, per esempio per l'accesso. */
let main = 0;
let view: View = 'full';
/** Navigazione libera: niente cornice, tasti e mouse vanno direttamente a Firefox. */
let free = false;
/** Il sito è stato aperto: se si torna alla pagina di avvio, è finita. */
let left = false;
/** Ultima «Pagina indietro». Se riporta alla pagina di avvio si torna al sito: per uscire ci sono Indietro e Chiudi. */
let turned = 0;
let undone = false;
const youtube = new Map<number, boolean>();

const front = async (): Promise<Tab | undefined> => (await firefox.tabs.query({ active: true, lastFocusedWindow: true }))[0];
const report = (r: Report) => { if (link?.readyState === WebSocket.OPEN) link.send(JSON.stringify(r)); };
const tellPage = async () => { const tab = await front(); report({ youtube: (tab && youtube.get(tab.id)) ?? false }); };

/** Chiusa l'ultima finestra Firefox finisce, salvando gli accessi. */
async function close(): Promise<void> {
  // Streambox lo deve sapere subito: quello che si chiede da qui in poi va aperto dopo.
  if (link) link.onclose = null;
  link?.close();
  for (const w of await firefox.windows.getAll()) void firefox.windows.remove(w.id);
}

async function back(native: boolean): Promise<void> {
  const tab = await front();
  if (!tab) return;
  if (tab.id !== main) { await firefox.tabs.remove(tab.id); return; }
  if (await toPage(tab.id, { key: 'back', native }) !== true) await firefox.tabs.goBack(tab.id);
}

/** Le pagine interne di Firefox, come quella di un sito che non risponde, non hanno la cornice: lì il tasto si perde. */
const toPage = (tab: number, message: Parameters<typeof firefox.tabs.sendMessage>[1]): Promise<PageReply> =>
  firefox.tabs.sendMessage(tab, message, { frameId: 0 }).catch(() => null);

async function zoom(tab: number, verse: 1 | -1): Promise<void> {
  const now = await firefox.tabs.getZoom(tab);
  // Il fattore torna indietro con qualche decimale in più.
  const next = verse > 0 ? ZOOMS.find((z) => z > now + 0.02) : ZOOMS.findLast((z) => z < now - 0.02);
  if (next) await firefox.tabs.setZoom(tab, next);
}

async function act(action: PageAction): Promise<PageReply> {
  const tab = await front();
  if (!tab || tab.url === start) return null;
  switch (action) {
    case 'reload': await firefox.tabs.reload(tab.id); return null;
    case 'forward': await firefox.tabs.goForward(tab.id); return null;
    case 'back':
      // Una scheda aperta dal sito, ancora alla prima pagina: la pagina di prima è quella da cui è nata.
      if (tab.id !== main && await toPage(tab.id, { action }) === false) { await firefox.tabs.remove(tab.id); return null; }
      turned = Date.now();
      undone = false;
      await firefox.tabs.goBack(tab.id);
      return null;
    case 'zoomIn': case 'zoomOut': await zoom(tab.id, action === 'zoomIn' ? 1 : -1); return null;
    case 'pageUp': case 'pageDown': return await toPage(tab.id, { action }) === true ? null : { press: action };
    case 'fullscreen': {
      // Nella vista tutta per il sito la finestra è già grande quanto lo schermo.
      if (await toPage(tab.id, { action }) === true || view === 'full') return null;
      const { id, state } = await firefox.windows.getLastFocused();
      await firefox.windows.update(id, { state: state === 'fullscreen' ? 'maximized' : 'fullscreen' });
      return null;
    }
  }
}

async function obey(order: Order): Promise<PageReply> {
  switch (order.t) {
    case 'go':
      view = order.view;
      free = view === 'free';
      for (const w of await firefox.windows.getAll()) await firefox.windows.update(w.id, { focused: true, ...(order.view === 'full' ? {} : { state: 'maximized' as const }) });
      // Navigando liberi la pagina di avvio non deve restare tra quelle a cui si può tornare.
      await firefox.tabs.update(main, { url: order.url, active: true, loadReplace: free });
      return null;
    case 'close':
      await close();
      return null;
    case 'do':
      return act(order.action);
    case 'key': {
      if (order.key === 'back') { await back(order.native); return null; }
      const tab = await front();
      return tab ? toPage(tab.id, { key: order.key, native: order.native }) : null;
    }
  }
}

function connect(tab: Tab): void {
  const found = START.exec(tab.url ?? '');
  if (link || !found) return;
  start = tab.url!;
  main = tab.id;
  link = new WebSocket(`ws://127.0.0.1:${found[1]}/${found[2]}`);
  link.onmessage = async (e) => {
    const order = JSON.parse(e.data as string) as Order;
    const reply = await obey(order).catch(() => null);
    report({ id: order.id, reply });
  };
  // Streambox non c'è più: un sito a schermo intero che nessuno può comandare non deve restare lì.
  link.onclose = () => { if (!free) void close(); };
}

firefox.tabs.onUpdated.addListener((id, _change, tab) => {
  connect(tab);
  if (id !== main) return;
  if (tab.url !== start) left = true;
  else if (Date.now() - turned < UNDO_MS) {
    if (!undone) void firefox.tabs.goForward(id);
    undone = true;
  } else if (left && !free) void close();
});
firefox.tabs.onActivated.addListener(() => void tellPage());
firefox.tabs.onRemoved.addListener((id) => {
  youtube.delete(id);
  if (id === main) void front().then((tab) => { if (tab) main = tab.id; });
  void tellPage();
});
firefox.runtime.onMessage.addListener((message: FromPage, { tab, url }) => {
  if (!tab) return undefined;
  youtube.set(tab.id, message.youtube);
  void tellPage();
  return Promise.resolve(link !== null && !free && url !== start);
});
void firefox.tabs.query({}).then((all) => all.forEach(connect));
