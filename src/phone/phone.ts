import { MAX_TEXT, type Key, type PhoneMessage, type ServerMessage, type TypeResult } from '../shared/protocol.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const box = $<HTMLTextAreaElement>('box');
const boxLabel = $('box-label');
const boxMessage = $('box-message');
const sendButton = $<HTMLButtonElement>('send');
const pairForm = $<HTMLFormElement>('pair');
const pairCode = $<HTMLInputElement>('pair-code');
const pairMessage = $('pair-message');

const TOKEN_KEY = 'streambox-token';

// --- Collegamento ---

const RETRY_MS = [300, 1000, 2000, 4000];
const ANSWER_MS = 2000;
const HEARTBEAT_MS = 5000;

let socket: WebSocket | null = null;
let ready = false; // token accettato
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

function setReady(value: boolean, name = ''): void {
  ready = value;
  document.body.classList.toggle('connected', value);
  $('status').textContent = value ? `Collegato come ${name}` : 'Collegamento alla TV…';
  if (value) {
    retries = 0;
    pairForm.hidden = true;
    $('remote').hidden = false;
  } else {
    stopRepeat();
    if (pending) finishTyping('Collegamento caduto: controlla sulla TV se il testo è arrivato.');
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
      break;
    case 'state':
      applyState(msg);
      break;
    case 'typed':
      if (pending?.id === msg.id) typed(msg.result);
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
// pc:    un'altra finestra è davanti, si scrive e si preme Invia.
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

function applyState(s: Extract<ServerMessage, { t: 'state' }>): void {
  const next: Mode = s.field ? 'field' : s.appInFront ? 'none' : 'pc';
  canControlPc = s.canControlPc;
  ack = s.ack;

  if (s.field) {
    const sameField = mode === 'field' && session === s.field.session;
    session = s.field.session;
    if (!sameField) {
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

  if (next !== mode) boxMessage.textContent = '';
  mode = next;
  box.disabled = mode === 'none';
  if (mode === 'pc') boxLabel.textContent = 'Scrivi nella finestra aperta sul PC';
  if (mode === 'none') boxLabel.textContent = 'Seleziona un campo sulla TV per scrivere';
  sendButton.textContent = mode === 'pc' ? 'Invia' : 'OK';
  for (const b of $('pc-keys').querySelectorAll('button')) b.disabled = mode !== 'pc';
  updateSendButton();
}

function updateSendButton(): void {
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
  if (!box.value) return;
  const id = nextId++;
  if (!send({ t: 'type', id, text: box.value })) return;
  pending = {
    id,
    text: box.value,
    timer: window.setTimeout(() => finishTyping('Nessuna conferma dal PC: controlla sulla TV se il testo è arrivato.'), 15_000),
  };
  boxMessage.textContent = 'Invio…';
  updateSendButton();
}

function typed(result: TypeResult): void {
  if (result === 'ok' && mode === 'pc' && box.value === pending?.text) box.value = draft = '';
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

function pressKey(key: Key): boolean {
  return ready && send({ t: 'key', key });
}

function stopRepeat(): void {
  clearTimeout(repeatTimer);
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-key]')) {
  const key = button.dataset.key as Key;
  button.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    stopRepeat();
    if (!pressKey(key) || !('repeat' in button.dataset)) return;
    const again = () => {
      if (pressKey(key)) repeatTimer = window.setTimeout(again, 120);
    };
    repeatTimer = window.setTimeout(again, 450);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, stopRepeat);
  // Attivazione senza dito (lettore di schermo, tastiera): nessun pointerdown prima.
  button.addEventListener('click', (e) => { if (e.detail === 0) pressKey(key); });
}
document.addEventListener('visibilitychange', stopRepeat);
document.addEventListener('contextmenu', (e) => { if (e.target !== box && e.target !== pairCode) e.preventDefault(); });

// --- Touchpad ---

const touchpad = $('touchpad');
const TAP_MS = 250;
const TAP_PX = 8;
let finger: { id: number; x: number; y: number; startX: number; startY: number; at: number; moved: boolean } | null = null;
let moveX = 0;
let moveY = 0;
let frame = 0;

/** Un messaggio per fotogramma; il resto sotto il pixel si tiene per il successivo. */
function flushMove(): void {
  frame = 0;
  const dx = Math.trunc(moveX);
  const dy = Math.trunc(moveY);
  moveX -= dx;
  moveY -= dy;
  if (ready && (dx || dy)) send({ t: 'move', dx, dy });
}

touchpad.addEventListener('pointerdown', (e) => {
  if (finger) return;
  touchpad.setPointerCapture(e.pointerId);
  finger = { id: e.pointerId, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, at: e.timeStamp, moved: false };
  moveX = moveY = 0;
});
touchpad.addEventListener('pointermove', (e) => {
  if (finger?.id !== e.pointerId) return;
  const dx = e.clientX - finger.x;
  const dy = e.clientY - finger.y;
  finger.x = e.clientX;
  finger.y = e.clientY;
  if (Math.hypot(e.clientX - finger.startX, e.clientY - finger.startY) > TAP_PX) finger.moved = true;
  if (!finger.moved) return;
  // Lento = preciso, veloce = attraversa lo schermo con un gesto.
  const gain = Math.min(4, 1.3 + Math.hypot(dx, dy) * 0.12);
  moveX += dx * gain;
  moveY += dy * gain;
  frame ||= requestAnimationFrame(flushMove);
});
touchpad.addEventListener('pointerup', (e) => {
  if (finger?.id !== e.pointerId) return;
  if (!finger.moved && e.timeStamp - finger.at < TAP_MS && ready) send({ t: 'click' });
  finger = null;
});
touchpad.addEventListener('pointercancel', () => { finger = null; });
$('click').addEventListener('click', () => { if (ready) send({ t: 'click' }); });

// --- Schede ---

const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-tab]')];
for (const tab of tabs) {
  tab.addEventListener('click', () => {
    stopRepeat();
    for (const t of tabs) {
      t.setAttribute('aria-pressed', String(t === tab));
      $(`p-${t.dataset.tab}`).hidden = t !== tab;
    }
  });
}

connect();
