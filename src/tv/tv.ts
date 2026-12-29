import { MAX_TEXT, type Applied, type FieldSet, type NavAction, type PhonesInfo, type TvApi } from '../shared/protocol.ts';

const tv = (window as unknown as { streambox: TvApi }).streambox;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// --- Schermate e focus ---

type ScreenId = 'prova' | 'telefoni';
let screen: ScreenId = 'prova';
/** Ultimo elemento a fuoco di ogni schermata, per ritrovarlo tornando indietro. */
const remembered = new Map<ScreenId, HTMLElement>();

const focusables = () => [...$(screen).querySelectorAll<HTMLElement>('button, input')].filter((e) => e.offsetParent !== null);

function restoreFocus(): void {
  const last = remembered.get(screen);
  (last?.isConnected && last.offsetParent !== null ? last : focusables()[0])?.focus();
}

function show(next: ScreenId): void {
  screen = next;
  $('prova').hidden = next !== 'prova';
  $('telefoni').hidden = next !== 'telefoni';
  tv.setPairing(next === 'telefoni');
  restoreFocus();
}

/** Elemento più vicino nella direzione scelta: lo spostamento laterale pesa di più. */
function neighbour(from: HTMLElement, dir: 'up' | 'down' | 'left' | 'right'): HTMLElement | null {
  const a = from.getBoundingClientRect();
  const horizontal = dir === 'left' || dir === 'right';
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of focusables()) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const ahead = { up: a.top - b.bottom, down: b.top - a.bottom, left: a.left - b.right, right: b.left - a.right }[dir];
    if (ahead < -1) continue;
    const aside = horizontal
      ? Math.max(0, b.top - a.bottom, a.top - b.bottom)
      : Math.max(0, b.left - a.right, a.left - b.right);
    if (horizontal && aside > 0) continue;
    const centre = horizontal ? Math.abs(a.top + a.bottom - b.top - b.bottom) : Math.abs(a.left - b.left);
    const score = ahead * 4 + aside * 8 + centre / 100;
    if (score < bestScore) {
      best = el;
      bestScore = score;
    }
  }
  return best;
}

function nav(action: NavAction): void {
  const active = document.activeElement;
  const current = active instanceof HTMLElement && $(screen).contains(active) ? active : null;
  switch (action) {
    case 'home':
      show('prova');
      break;
    case 'back':
      if (screen !== 'prova') show('prova');
      break;
    case 'ok':
      if (!current) restoreFocus();
      else if (current instanceof HTMLInputElement) current.form?.requestSubmit();
      else current.click();
      break;
    default:
      if (!current) restoreFocus();
      else neighbour(current, action)?.focus();
  }
}

tv.onNav(nav);

// Tastiera fisica: stesse azioni. In un campo, sinistra e destra muovono il cursore.
const PHYSICAL: Record<string, NavAction> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Escape: 'back', BrowserBack: 'back', BrowserHome: 'home',
};
document.addEventListener('keydown', (e) => {
  const action = PHYSICAL[e.key];
  if (!action || e.isComposing) return;
  if ((action === 'left' || action === 'right') && e.target instanceof HTMLInputElement) return;
  e.preventDefault();
  nav(action);
});

// Un clic sullo sfondo non deve far sparire il focus.
document.addEventListener('mousedown', (e) => {
  if (!(e.target as Element).closest('button, input')) e.preventDefault();
});

// --- Campo di testo sincronizzato con il telefono ---

let fieldElement: HTMLInputElement | null = null;
// Parte dall'ora: dopo un ricaricamento della pagina non si riusano numeri vecchi.
let session = Date.now();

/** maxLength vale -1 se il campo non ha limite. */
const limit = (el: HTMLInputElement) => (el.maxLength >= 0 ? el.maxLength : MAX_TEXT);

function reportField(applied?: Applied): void {
  const el = document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
  if (el !== fieldElement) {
    fieldElement = el;
    session++;
  }
  tv.reportField(el && {
    session,
    label: el.labels?.[0]?.textContent ?? '',
    value: el.value,
    maxLength: limit(el),
  }, applied);
}

document.addEventListener('focusin', (e) => {
  remembered.set(screen, e.target as HTMLElement);
  reportField();
});
// Rimandato: se il focus passa a un altro campo si riferisce solo quello nuovo.
document.addEventListener('focusout', () => setTimeout(() => {
  if (fieldElement && document.activeElement !== fieldElement) reportField();
}));
document.addEventListener('input', () => reportField());

tv.onFieldSet((msg: FieldSet) => {
  if (!fieldElement || msg.session !== session) return;
  // Taglio al limite del campo senza lasciare mezza emoji in fondo.
  const value = msg.value.slice(0, limit(fieldElement)).replace(/[\uD800-\uDBFF]$/, '');
  if (value !== fieldElement.value) {
    fieldElement.value = value;
    fieldElement.scrollLeft = fieldElement.scrollWidth;
  }
  reportField({ conn: msg.conn, seq: msg.seq });
});

// --- Schermata di prova ---

const outcome = $('esito');
$('tiles').addEventListener('click', (e) => {
  const button = (e.target as Element).closest('button');
  if (button) outcome.textContent = `Hai premuto: ${button.textContent}`;
});
$<HTMLFormElement>('form').addEventListener('submit', (e) => {
  e.preventDefault();
  outcome.textContent = `Hai scritto: ${$<HTMLInputElement>('campo').value}`;
});
$('apri-telefoni').addEventListener('click', () => show('telefoni'));
$('apri-browser').addEventListener('click', () => tv.openBrowser());
$('chiudi').addEventListener('click', () => tv.quit());

// --- Schermata telefoni ---

$('indietro').addEventListener('click', () => nav('back'));

function renderPhones(info: PhonesInfo): void {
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
  if (focusedId) (document.querySelector<HTMLElement>(`[data-device="${focusedId}"]`) ?? $('indietro')).focus();
}

tv.onPhones(renderPhones);
tv.onPaired((name) => {
  outcome.textContent = `${name} collegato. Muoviti con le frecce e premi OK.`;
  show('prova');
});

void tv.getPhones().then((info) => {
  renderPhones(info);
  show(info.devices.length === 0 || info.serverError ? 'telefoni' : 'prova');
});
