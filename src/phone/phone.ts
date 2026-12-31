import { Help } from './help.ts';
import { Controller } from './pad.ts';
import { MAX_NAME, MAX_TEXT, type BrowserAction, type Key, type MouseButton, type PhoneMessage, type Playing, type ServerMessage, type TypeResult } from '../shared/protocol.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const box = $<HTMLTextAreaElement>('box');
const boxLabel = $('box-label');
const boxMessage = $('box-message');
const sendButton = $<HTMLButtonElement>('send');
const pairForm = $<HTMLFormElement>('pair');
const pairCode = $<HTMLInputElement>('pair-code');
const pairMessage = $('pair-message');

const TOKEN_KEY = 'streambox-token';
const controller = new Controller($('p-pad'), (held) => ready && send({ t: 'pad', held }), () => openTab('keys'), () => pressKey('back'));

// --- Collegamento ---

const RETRY_MS = [300, 1000, 2000, 4000];
const ANSWER_MS = 2000;
const HEARTBEAT_MS = 5000;

let socket: WebSocket | null = null;
let ready = false; // token accettato
let deviceName = '';
let retries = 0;
let retryTimer: number | undefined;
let answerTimer: number | undefined;

function connect(): void {
  clearTimeout(retryTimer);
  drop();
  const ws = new WebSocket(`ws://${location.host}/ws`);
  socket = ws;
  // Dopo il risveglio il Wi-Fi può non esserci ancora: non si aspetta il timeout lungo del sistema.
  answerTimer = window.setTimeout(lost, 4000);
  ws.onopen = () => {
    clearTimeout(answerTimer);
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) send({ t: 'auth', token });
    else showPairing();
  };
  ws.onmessage = (e) => {
    clearTimeout(answerTimer);
    receive(JSON.parse(e.data as string) as ServerMessage);
  };
  ws.onclose = lost;
}

/** Abbandona il socket attuale senza aspettare la sua chiusura, che da addormentato può non arrivare. */
function drop(): void {
  clearTimeout(answerTimer);
  if (!socket) return;
  socket.onopen = socket.onmessage = socket.onclose = null;
  socket.close();
  socket = null;
}

function lost(): void {
  drop();
  setReady(false);
  const wait = RETRY_MS[Math.min(retries++, RETRY_MS.length - 1)];
  clearTimeout(retryTimer);
  retryTimer = window.setTimeout(connect, wait);
}

/** Al risveglio il socket può sembrare aperto ma essere morto: si chiede una risposta. */
function check(): void {
  if (document.visibilityState !== 'visible') return;
  if (socket?.readyState === WebSocket.OPEN) {
    clearTimeout(answerTimer);
    answerTimer = window.setTimeout(() => { retries = 0; lost(); }, ANSWER_MS);
    send({ t: 'ping' });
  } else if (socket?.readyState !== WebSocket.CONNECTING) {
    retries = 0;
    if (lostTimer) waitForTv();
    connect();
  }
}
document.addEventListener('visibilitychange', check);
window.addEventListener('pageshow', check);
window.addEventListener('online', check);
setInterval(() => { if (socket?.readyState === WebSocket.OPEN) check(); }, HEARTBEAT_MS);

/** Senza collegamento i comandi si perdono di proposito: non devono partire tutti insieme dopo. */
function send(msg: PhoneMessage): boolean {
  if (socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(msg));
  return true;
}

/** Il PC può aver cambiato indirizzo, per esempio in un'altra casa: da qui non si può sapere, ma dalla TV se ne esce. */
const LOST_MS = 20_000;
const LOST = 'Non trovo la TV. Riaccendi la scatoletta: dopo un minuto compare un codice da inquadrare.';
let lostTimer = 0;

/** Al risveglio si riparte da capo: mentre il telefono dormiva non si è provato niente. */
function waitForTv(): void {
  clearTimeout(lostTimer);
  $('status').textContent = 'Collegamento alla TV…';
  lostTimer = window.setTimeout(() => { if (!ready && pairForm.hidden) $('status').textContent = LOST; }, LOST_MS);
}

function setReady(value: boolean, name = ''): void {
  if (!value && (ready || !lostTimer)) waitForTv();
  ready = value;
  document.body.classList.toggle('connected', value);
  if (value) { $('status').textContent = `Collegato come ${name}`; clearTimeout(lostTimer); lostTimer = 0; }
  deviceName = name;
  if (value) {
    retries = 0;
    pairForm.hidden = true;
    $('remote').hidden = false;
    controller.resend();
  } else {
    stopRepeat();
    release();
    if (pending) finishTyping('Collegamento caduto: controlla sulla TV se il testo è arrivato.');
    help.lost();
  }
  updateSendButton();
}

function showPairing(): void {
  setReady(false);
  $('status').textContent = 'Telefono non abbinato';
  $('remote').hidden = true;
  pairForm.hidden = false;
}

function receive(msg: ServerMessage): void {
  switch (msg.t) {
    case 'need-pairing':
      localStorage.removeItem(TOKEN_KEY);
      showPairing();
      break;
    case 'paired':
      localStorage.setItem(TOKEN_KEY, msg.token);
      break;
    case 'pair-failed':
      pairCode.value = '';
      pairMessage.textContent = {
        wrong: 'Codice sbagliato. Riprova con quello che vedi ora sulla TV.',
        closed: 'Sulla TV apri «Telefoni» per vedere il codice, poi riprova.',
        locked: `Troppi tentativi. Aspetta ${msg.retryInSeconds ?? 60} secondi e usa il nuovo codice.`,
      }[msg.reason];
      break;
    case 'welcome':
      // Conteggio nuovo per ogni collegamento; le modifiche rimaste indietro si rimandano.
      resend = seq > ack;
      seq = ack = 0;
      pairMessage.textContent = '';
      setReady(true, msg.name);
      openOnTv();
      break;
    case 'renamed':
      deviceName = msg.name;
      $('status').textContent = `Collegato come ${msg.name}`;
      break;
    case 'state':
      applyState(msg);
      break;
    case 'pong':
      openOnTv();
      break;
    case 'typed':
      if (pending?.id === msg.id) typed(msg.result);
      break;
    case 'diagnosis':
      help.show(msg);
      break;
    case 'repaired':
      help.repaired(msg.text);
      break;
    case 'input-failed':
      boxMessage.textContent = canControlPc
        ? 'Windows non ha accettato il comando.'
        : 'Su questo computer il comando fuori dall\'app non è disponibile.';
      break;
  }
}

pairForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = pairCode.value.replace(/\D/g, '');
  if (code.length !== 6) pairMessage.textContent = 'Il codice ha 6 cifre.';
  else if (!send({ t: 'pair', code })) pairMessage.textContent = 'TV non raggiungibile. Riprova tra poco.';
});

// --- Casella di testo ---
// field: rispecchia il campo attivo sulla TV, a ogni modifica passa il valore intero.
// pc:    un'altra finestra è davanti: si scrive e si preme Invia. Su YouTube diventa una ricerca.
// none:  la nostra app è davanti ma nessun campo è selezionato.

type Mode = 'field' | 'pc' | 'none';
let mode: Mode = 'none';
let session = 0;
let seq = 0; // ultima modifica fatta qui
let ack = 0; // ultima modifica già presente sulla TV
let resend = false;
let draft = ''; // testo per "pc", conservato mentre si passa da un campo della TV
let canControlPc = true;
let pending: { id: number; text: string; timer: number } | null = null;
let nextId = 1;

box.maxLength = MAX_TEXT;

// Casella a pallini per le password: la tastiera del telefono non le suggerisce e non le impara.
const secret = $<HTMLInputElement>('secret');
const hideButton = $('hide');
let hidden = false;
secret.maxLength = MAX_TEXT;

function setHidden(value: boolean): void {
  if (value && !hidden) secret.value = box.value;
  // Rimettendo la casella normale il testo nascosto si butta: non deve comparire in chiaro.
  if (value !== hidden) box.value = draft = '';
  if (!value) secret.value = '';
  hidden = value;
  box.hidden = value;
  secret.hidden = !value;
  hideButton.setAttribute('aria-pressed', String(value));
}
hideButton.addEventListener('click', () => {
  const typing = document.activeElement === box || document.activeElement === secret;
  setHidden(!hidden);
  if (typing) (hidden ? secret : box).focus();
});
secret.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });

/** Solo nell'app Android: la tastiera si apre e si chiude da sola, e per giocare lo schermo si mette in orizzontale e resta acceso. */
const nativeApp = (window as { StreamboxApp?: { keyboard(show: boolean): void; game?(on: boolean): void; share?(text: string): void; bars?(color: string, light: boolean): void } }).StreamboxApp;

function nativeKeyboard(show: boolean): void {
  clearTimeout(keyboardTimer);
  if (!nativeApp) return;
  if (show) box.focus();
  else box.blur();
  nativeApp.keyboard(show);
}

/** Con le frecce si passa sopra una casella per andare altrove: la tastiera si apre solo se ci si ferma. */
const STOPPED_MS = 700;
let keyboardTimer: number | undefined;
let lastArrow = -Infinity;
function fieldOpened(): void {
  clearTimeout(keyboardTimer);
  if (performance.now() - lastArrow > STOPPED_MS) nativeKeyboard(true);
  else keyboardTimer = window.setTimeout(() => nativeKeyboard(true), STOPPED_MS);
}

/** Dopo Esegui e Cerca si scrive: la casella si prepara appena la finestra di Windows è davanti. */
let writeUntil = 0;
function readyToWrite(): void {
  if (mode !== 'pc' || Date.now() > writeUntil) return;
  writeUntil = 0;
  box.focus();
  nativeKeyboard(true);
}
const help = new Help({
  send: (msg) => ready && send(msg),
  share: nativeApp ? nativeApp.share && ((text) => nativeApp.share!(text)) : (text) => window.open(`https://wa.me/?text=${encodeURIComponent(text)}`),
  native: Boolean(nativeApp),
  willWrite: () => { writeUntil = Date.now() + 4000; },
});

// I tasti del volume del telefono, passati dall'app Android.
// E i collegamenti condivisi dalle altre app, YouTube per prima. Il telefono si è appena risvegliato e il collegamento può essere
// morto senza che si sappia: si manda solo dopo che la TV ha risposto.
const OPENING = 'Apro sulla TV…';
let toOpen: { url: string; secret: boolean } | null = null;
function openOnTv(): void {
  if (!toOpen || !ready || !send({ t: 'open', ...toOpen })) return;
  toOpen = null;
  setTimeout(() => { if (boxMessage.textContent === OPENING) boxMessage.textContent = ''; }, 5000);
}
function openLink(url: string, secret = false): void {
  toOpen = { url, secret };
  boxMessage.textContent = OPENING;
  check();
}
Object.assign(window, {
  streamboxKey: (key: Key) => { if (ready) send({ t: 'key', key }); },
  streamboxOpen: (url: string) => (localStorage.getItem(SECRET_KEY) ? askWhere(url) : openLink(url)),
});

// La finestra privata non si vede da nessuna parte finché non la si sblocca: sette tocchi di fila sulla scritta in alto, e altri sette
// per nasconderla di nuovo. Resta sbloccata anche a telefono riavviato: un collegamento non deve finire per sbaglio nella finestra normale.
const SECRET_KEY = 'streambox-privata';
const TAPS = 7;
const BETWEEN_TAPS_MS = 600;
const linkDialog = $<HTMLDialogElement>('link-dialog');
let shared = '';
function askWhere(url: string): void {
  shared = url;
  $('link-site').textContent = new URL(url).hostname.replace(/^www\./, '');
  if (!linkDialog.open) linkDialog.showModal();
}
linkDialog.addEventListener('close', () => {
  if (linkDialog.returnValue) openLink(shared, linkDialog.returnValue === 'privata');
  linkDialog.returnValue = shared = '';
});
let taps = 0;
let lastTap = 0;
$('state').addEventListener('click', () => {
  const now = Date.now();
  taps = now - lastTap < BETWEEN_TAPS_MS ? taps + 1 : 1;
  lastTap = now;
  if (taps < TAPS) return;
  taps = 0;
  const on = !localStorage.getItem(SECRET_KEY);
  if (on) localStorage.setItem(SECRET_KEY, '1');
  else localStorage.removeItem(SECRET_KEY);
  boxMessage.textContent = on ? 'Finestra privata sbloccata: quando condividi un collegamento scegli dove aprirlo.' : 'Finestra privata nascosta.';
});

function applyState(s: Extract<ServerMessage, { t: 'state' }>): void {
  setGame(s.game);
  setBrowser(s.browser);
  setStyle(s.style);
  const next: Mode = s.field ? 'field' : s.appInFront || s.game ? 'none' : 'pc';
  if (next !== 'pc') setHidden(false);
  let opened = false;
  canControlPc = s.canControlPc;
  ack = s.ack;

  if (s.field) {
    const sameField = mode === 'field' && session === s.field.session;
    session = s.field.session;
    if (!sameField) {
      opened = true;
      box.value = s.field.value;
      seq = ack;
    } else if (resend) {
      if (box.value !== s.field.value) sendField();
    } else if (ack === seq && box.value !== s.field.value) {
      // Solo se la TV è alla pari: altrimenti si cancellerebbero le lettere appena scritte.
      box.value = s.field.value;
    }
    boxLabel.textContent = `Scrivi sulla TV: ${s.field.label}`;
  } else if (next !== mode) {
    box.value = next === 'pc' ? draft : '';
    seq = ack;
  }
  resend = false;
  const closed = mode === 'field' && next !== 'field';

  if (next !== mode) boxMessage.textContent = '';
  mode = next;
  box.disabled = mode === 'none';
  if (mode === 'pc') boxLabel.textContent = s.page ? `Cerca su ${s.page}, o incolla un collegamento` : 'Scrivi nella finestra aperta sul PC';
  hideButton.hidden = mode !== 'pc' || s.page !== null;
  if (mode === 'none') {
    boxLabel.textContent = s.game ? 'Indietro chiude il gioco'
      : !s.watching ? 'Seleziona un campo sulla TV per scrivere'
      : s.watching.kind === 'diretta' ? `${s.watching.name}: su e giù cambiano canale`
        : `${s.watching.name}: sinistra e destra spostano di 10 secondi, su cambia lingua, giù i sottotitoli`;
  }
  if (opened) fieldOpened();
  else if (closed) nativeKeyboard(false);
  sendButton.textContent = mode === 'pc' ? 'Invia' : 'OK';
  for (const b of document.querySelectorAll<HTMLButtonElement>('#pc-keys button, #p-help [data-key]:not([data-key=home])')) b.disabled = mode !== 'pc' || s.page !== null;
  help.setWindow(mode === 'pc');
  if (!s.page) readyToWrite();
  updateSendButton();
}

function updateSendButton(): void {
  // Senza niente da scrivere resta un solo OK, quello tra le frecce.
  sendButton.classList.toggle('via', mode === 'none');
  sendButton.disabled = !ready || mode === 'none' || pending !== null;
}

function sendField(): void {
  seq++;
  send({ t: 'field', session, seq, value: box.value });
}

function submit(): void {
  if (sendButton.disabled) return;
  if (mode === 'field') {
    pressKey('ok');
    return;
  }
  const { value } = hidden ? secret : box;
  if (!value) return;
  const id = nextId++;
  if (!send({ t: 'type', id, text: value })) return;
  pending = {
    id,
    text: value,
    timer: window.setTimeout(() => finishTyping('Nessuna conferma dal PC: controlla sulla TV se il testo è arrivato.'), 15_000),
  };
  boxMessage.textContent = 'Invio…';
  updateSendButton();
}

function typed(result: TypeResult): void {
  if (result === 'ok' && mode === 'pc' && box.value === pending?.text) box.value = draft = '';
  if (secret.value === pending?.text) secret.value = '';
  finishTyping({
    ok: 'Inviato.',
    'app-in-front': 'Non inviato: davanti c\'è Streambox. Seleziona un campo sulla TV.',
    unavailable: 'Non inviato: su questo computer la digitazione fuori dall\'app non è disponibile.',
    failed: 'Windows non ha accettato tutto il testo.',
  }[result]);
}

function finishTyping(message: string): void {
  clearTimeout(pending?.timer);
  pending = null;
  boxMessage.textContent = message;
  updateSendButton();
}

box.addEventListener('beforeinput', (e) => {
  // Il tasto Invio della tastiera vale come il pulsante accanto alla casella.
  if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
    e.preventDefault();
    submit();
  }
});
box.addEventListener('input', () => {
  if (/[\r\n]/.test(box.value)) {
    const caret = box.selectionStart;
    box.value = box.value.replace(/[\r\n]/g, ' ');
    box.setSelectionRange(caret, caret);
  }
  if (mode === 'field') sendField();
  else {
    draft = box.value;
    if (!pending) boxMessage.textContent = '';
  }
});
sendButton.addEventListener('click', submit);

// Toccare un pulsante non deve chiudere la tastiera del telefono.
document.addEventListener('mousedown', (e) => {
  if ((e.target as Element).closest('button')) e.preventDefault();
});

// --- Tasti ---

let repeatTimer: number | undefined;
const ARROWS: Key[] = ['up', 'down', 'left', 'right'];

function pressKey(key: Key): boolean {
  if (ARROWS.includes(key)) lastArrow = performance.now();
  return ready && send({ t: 'key', key });
}

const pressBrowser = (action: BrowserAction) => ready && send({ t: 'browser', action });

function stopRepeat(): void {
  clearTimeout(repeatTimer);
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-key], [data-browser]')) {
  const { key, browser } = button.dataset as { key?: Key; browser?: BrowserAction };
  const press = () => (key ? pressKey(key) : pressBrowser(browser!));
  // Una pagina è un salto più grande di una freccia: tenendo premuto si va più piano.
  const every = key ? 120 : 400;
  /** OK su una casella vuota della TV vuol dire «voglio scrivere»: apre la tastiera, e lo può fare solo il tocco intero. */
  let toWrite = false;
  button.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    stopRepeat();
    toWrite = key === 'ok' && ready && mode === 'field' && !box.value;
    const sent = toWrite || press();
    // Senza guardare il telefono si sente che il tasto è partito; prima del primo tocco il browser non lo permette.
    if (sent && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(10);
    if (toWrite || !sent || !('repeat' in button.dataset)) return;
    const again = () => {
      if (press()) repeatTimer = window.setTimeout(again, every);
    };
    repeatTimer = window.setTimeout(again, 450);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, stopRepeat);
  // Attivazione senza dito (lettore di schermo, tastiera): nessun pointerdown prima.
  button.addEventListener('click', (e) => {
    if (e.detail === 0) press();
    else if (toWrite) { box.focus(); nativeKeyboard(true); }
    toWrite = false;
  });
}
document.addEventListener('visibilitychange', stopRepeat);
document.addEventListener('contextmenu', (e) => { if (!(e.target as Element).matches('input, textarea')) e.preventDefault(); });

// --- Touchpad ---
// Un dito muove, un tocco fa clic, due dita scorrono, due dita che toccano fanno clic destro,
// dito fermo e poi mosso trascina.

const touchpad = $('touchpad');
const TAP_MS = 250;
const TAP_PX = 8;
const HOLD_MS = 450;

const fingers = new Map<number, { x: number; y: number }>();
/** Dal primo dito appoggiato all'ultimo sollevato. */
let gesture: { at: number; startX: number; startY: number; most: number; moved: boolean } | null = null;
let holding = false;
let holdTimer: number | undefined;
const travel = { move: { x: 0, y: 0 }, scroll: { x: 0, y: 0 } };
let frame = 0;

/** Un messaggio per fotogramma; il resto sotto il pixel si tiene per il successivo. */
function flush(): void {
  frame = 0;
  for (const t of ['move', 'scroll'] as const) {
    const dx = Math.trunc(travel[t].x);
    const dy = Math.trunc(travel[t].y);
    travel[t].x -= dx;
    travel[t].y -= dy;
    if (ready && (dx || dy)) send({ t, dx, dy });
  }
}

function hold(down: boolean): void {
  if (holding === down) return;
  holding = down;
  touchpad.classList.toggle('holding', down);
  if (ready) send({ t: 'hold', down });
}

function release(): void {
  clearTimeout(holdTimer);
  hold(false);
  fingers.clear();
  gesture = null;
}

touchpad.addEventListener('pointerdown', (e) => {
  touchpad.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  clearTimeout(holdTimer);
  if (!gesture) {
    gesture = { at: e.timeStamp, startX: e.clientX, startY: e.clientY, most: 1, moved: false };
    travel.move = { x: 0, y: 0 };
    travel.scroll = { x: 0, y: 0 };
    holdTimer = window.setTimeout(() => {
      hold(true);
      navigator.vibrate?.(20);
    }, HOLD_MS);
  }
  gesture.most = Math.max(gesture.most, fingers.size);
});
touchpad.addEventListener('pointermove', (e) => {
  const finger = fingers.get(e.pointerId);
  if (!finger || !gesture) return;
  const dx = e.clientX - finger.x;
  const dy = e.clientY - finger.y;
  finger.x = e.clientX;
  finger.y = e.clientY;
  if (gesture.most > 1 ? Math.hypot(dx, dy) > 1.5 : Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY) > TAP_PX) gesture.moved = true;
  if (!gesture.moved) return;
  clearTimeout(holdTimer);
  if (gesture.most === 1) {
    // Lento = preciso, veloce = attraversa lo schermo con un gesto.
    const gain = Math.min(4, 1.3 + Math.hypot(dx, dy) * 0.12);
    travel.move.x += dx * gain;
    travel.move.y += dy * gain;
  } else if (fingers.size > 1) {
    // Media degli spostamenti delle dita, al doppio della velocità: la TV è più grande del telefono.
    travel.scroll.x += dx * 2 / fingers.size;
    travel.scroll.y += dy * 2 / fingers.size;
  }
  frame ||= requestAnimationFrame(flush);
});
touchpad.addEventListener('pointerup', (e) => {
  if (!fingers.delete(e.pointerId) || !gesture || fingers.size > 0) return;
  const tap = !gesture.moved && !holding && e.timeStamp - gesture.at < TAP_MS;
  const button = gesture.most === 1 ? 'left' : 'right';
  if (tap && gesture.most <= 2 && ready) send({ t: 'click', button });
  release();
});
touchpad.addEventListener('pointercancel', release);
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-click]')) {
  button.addEventListener('click', () => { if (ready) send({ t: 'click', button: button.dataset.click as MouseButton }); });
}

// --- Nome del telefono ---

const nameDialog = $<HTMLDialogElement>('name-dialog');
const nameBox = $<HTMLInputElement>('name');
nameBox.maxLength = MAX_NAME;
$('rename').addEventListener('click', () => {
  nameBox.value = deviceName;
  nameDialog.showModal();
  nameBox.select();
});
$('name-cancel').addEventListener('click', () => nameDialog.close());
$('name-form').addEventListener('submit', () => send({ t: 'rename', name: nameBox.value }));

// --- Schede ---

let current = 'keys';
const lowPhone = matchMedia('(max-height: 760px)');
/** Dove i tasti sono tanti, la casella si fa piccola. */
const shorten = () => document.body.classList.toggle('corta', current === 'help' || (current === 'browser' && lowPhone.matches));
lowPhone.addEventListener('change', shorten);
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-tab]')];
function openTab(name: string): void {
  stopRepeat();
  controller.release();
  for (const t of tabs) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-pressed', String(on));
    $(`p-${t.dataset.tab}`).hidden = !on;
  }
  help.reset();
  // Il controller prende tutto lo schermo.
  document.body.classList.toggle('gioco', name === 'pad');
  current = name;
  shorten();
  nativeApp?.game?.(name === 'pad');
  paintBars();
}
// Assistenza sta in alto, non tra le schede: toccata di nuovo, torna ai tasti.
for (const tab of tabs) tab.addEventListener('click', () => openTab(tab.dataset.tab === 'help' && !$('p-help').hidden ? 'keys' : tab.dataset.tab!));

// --- Browser ---

const browserTab = document.querySelector<HTMLElement>('[data-tab=browser]')!;
/** Aperto un sito compaiono i suoi tasti, ma solo a chi ha davanti quelli normali e non sta scrivendo. */
function setBrowser(open: boolean): void {
  if (browserTab.hidden === !open) return;
  browserTab.hidden = !open;
  const typing = document.activeElement === box || document.activeElement === secret;
  if (open && current === 'keys' && !typing) openTab('browser');
  if (!open && current === 'browser') openTab('keys');
}

// --- Controller ---

const padTab = document.querySelector<HTMLElement>('[data-tab=pad]')!;
/** Aperto un gioco compare il suo controller; chiuso, si torna ai tasti. */
function setGame(game: Playing | null): void {
  if (game) controller.show(game);
  if (padTab.hidden === !game) return;
  padTab.hidden = !game;
  if (game) openTab('pad');
  else {
    if (document.body.classList.contains('gioco')) openTab('keys');
    controller.hide();
  }
}

// --- Colori ---

const STYLE_KEY = 'stile';
/** Il telefono prende i colori dello stile scelto sulla TV, e se li ricorda per la prossima apertura. */
function setStyle(style: string): void {
  if (document.documentElement.dataset.stile === style) return;
  document.documentElement.dataset.stile = style;
  localStorage.setItem(STYLE_KEY, style);
  paintBars();
}

/** Le barre del telefono, sopra e sotto alla pagina, seguono il suo fondo. */
function paintBars(): void {
  const rgb = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.slice(0, 3).map(Number);
  const color = `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = color;
  nativeApp?.bars?.(color, rgb.reduce((a, b) => a + b) > 382);
}

setStyle(localStorage.getItem(STYLE_KEY) ?? 'carosello');
connect();
