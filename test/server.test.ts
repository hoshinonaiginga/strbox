import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import WebSocket from 'ws';
import { DeviceStore } from '../src/main/devices.ts';
import { Pairing } from '../src/main/pairing.ts';
import { cleanText, parseMessage, RemoteServer } from '../src/main/server.ts';
import type { PhoneMessage, ServerMessage, Watching } from '../src/shared/protocol.ts';

let server: RemoteServer;
let pairing: Pairing;
let devices: DeviceStore;
let calls: unknown[][];
let inFront: boolean;
let page: string | null;
let watching: Watching | null;
let site: boolean;
let browser: boolean;
const phones: Phone[] = [];

class Phone {
  ws: WebSocket;
  inbox: ServerMessage[] = [];
  constructor(origin = `http://127.0.0.1:${server.port}`, path = '/ws') {
    this.ws = new WebSocket(`ws://127.0.0.1:${server.port}${path}`, { origin });
    this.ws.on('message', (d) => this.inbox.push(JSON.parse(d.toString()) as ServerMessage));
    this.ws.on('error', () => {});
    phones.push(this);
  }
  async open() { await once(this.ws, 'open'); return this; }
  send(m: PhoneMessage) { this.ws.send(JSON.stringify(m)); }
  async until(type: ServerMessage['t']): Promise<ServerMessage[]> {
    let end: number;
    while ((end = this.inbox.findIndex((m) => m.t === type)) < 0) await once(this.ws, 'message');
    return this.inbox.splice(0, end + 1);
  }
  /** Il pong arriva dopo le risposte immediate ai messaggi precedenti: niente attese a tempo. */
  sync(): Promise<ServerMessage[]> {
    this.send({ t: 'ping' });
    return this.until('pong');
  }
}

async function paired(): Promise<{ phone: Phone; token: string }> {
  const phone = await new Phone().open();
  phone.send({ t: 'pair', code: pairing.currentCode()! });
  const answer = (await phone.sync()).find((m) => m.t === 'paired');
  assert.ok(answer?.t === 'paired');
  return { phone, token: answer.token };
}

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'streambox-'));
  writeFileSync(join(dir, 'index.html'), 'pagina');
  calls = [];
  inFront = true;
  watching = page = null;
  site = browser = false;
  pairing = new Pairing();
  pairing.open();
  devices = new DeviceStore(join(dir, 'telefoni.json'));
  const log = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); return true; };
  server = new RemoteServer({
    port: 0, phoneDir: dir, pairing, padSilenceMs: 200,
    devices,
    tv: {
      style: () => 'vetrina', isInFront: () => inFront, watching: () => watching, page: () => page, game: () => null, pad: log('pad'), otherKey: (k) => site && (k === 'up' || k === 'back') && (log('siteKey')(k), true), pageText: log('pageText'), windows: log('windows'), repair: async (what) => { log('repair')(what); return 'Fatto.'; },
      diagnose: async () => { log('diagnose')(); return { about: 'Streambox', checks: [], lines: [], qr: 'qr', report: 'testo' }; }, browser: () => browser, browserAction: log('browser'), open: log('open'), playPause: () => watching !== null && log('pausa')(),
      nav: log('nav'), setField: log('setField'), bringToFront: log('front') },
    input: {
      available: true, key: log('key'), pad: log('tasto'), move: log('move'), click: log('click'), clickAt: log('clickAt'), hold: log('hold'), scroll: log('scroll'), allowForeground: log('allow'), isForeground: () => null, foreground: () => null,
      text: async (t) => log('text')(t),
    },
  });
  await server.start();
});
afterEach(async () => {
  for (const p of phones.splice(0)) p.ws.terminate();
  await server.stop();
});

const ALL_COMMANDS: PhoneMessage[] = [
  { t: 'key', key: 'up' }, { t: 'key', key: 'home' }, { t: 'type', id: 1, text: 'x' },
  { t: 'windows', action: 'run' }, { t: 'windows', action: 'paste' }, { t: 'diagnose' }, { t: 'repair', what: 'reboot' },
  { t: 'browser', action: 'reload' }, { t: 'move', dx: 1, dy: 1 }, { t: 'click', button: 'left' }, { t: 'click', button: 'right' }, { t: 'hold', down: true }, { t: 'scroll', dx: 0, dy: 9 }, { t: 'rename', name: 'x' }, { t: 'open', url: 'https://x.example/', secret: true }, { t: 'field', session: 1, seq: 1, value: 'x' },
];

test('un telefono non abbinato non comanda nulla e non riceve lo stato', async () => {
  for (const front of [true, false]) {
    inFront = front;
    const phone = await new Phone().open();
    for (const m of ALL_COMMANDS) phone.send(m);
    phone.send({ t: 'auth', token: 'inventato' });
    for (const m of ALL_COMMANDS) phone.send(m);
    server.fieldChanged({ session: 1, label: 'Campo', value: 'segreto', maxLength: 10 });
    assert.deepEqual((await phone.sync()).map((m) => m.t), ['need-pairing', 'pong']);
  }
  assert.deepEqual(calls, []);
});

test('origine sbagliata, assente o percorso diverso: collegamento rifiutato', async () => {
  for (const [origin, path] of [['http://sito-cattivo.example', '/ws'], ['', '/ws'], [`http://127.0.0.1:${server.port}`, '/altro']] as const) {
    const phone = new Phone(origin, path);
    const [error] = (await once(phone.ws, 'error')) as [Error];
    assert.match(error.message, /403/);
  }
});

test('la pagina risponde solo ai nostri indirizzi e solo per i file previsti', async () => {
  const get = (path: string, host = `127.0.0.1:${server.port}`) => new Promise<number>((resolve, reject) => {
    request({ host: '127.0.0.1', port: server.port, path, headers: { host } }, (res) => { res.resume(); resolve(res.statusCode!); })
      .on('error', reject).end();
  });
  assert.equal(await get('/'), 200);
  assert.equal(await get('/', 'sito-cattivo.example'), 403);
  assert.equal(await get('/telefoni.json'), 404);
  assert.equal(await get('/../telefoni.json'), 404);
});

test('controller: i tasti si lasciano andare se il telefono tace o si ricollega', async () => {
  const held = () => calls.filter(([n]) => n === 'pad').map(([, v]) => v);
  const { phone, token } = await paired();
  phone.send({ t: 'pad', held: 128 });
  await phone.sync();
  const again = await new Phone().open();
  again.send({ t: 'auth', token });
  await again.sync();
  assert.deepEqual(held(), [128, 0], 'il collegamento di prima sembra vivo, ma non conta più');
  again.send({ t: 'pad', held: 64 });
  await again.sync();
  for (let i = 0; i < 100 && held().length < 4; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(held(), [128, 0, 64, 0], 'silenzio');
});

test('abbinamento, ritorno con il token, revoca', async () => {
  const { phone, token } = await paired();
  phone.ws.close();

  const again = await new Phone().open();
  again.send({ t: 'auth', token });
  assert.deepEqual((await again.sync()).map((m) => m.t), ['welcome', 'state', 'pong']);

  server.revoke(devices.list()[0]!.id);
  await once(again.ws, 'close');
  assert.equal(again.inbox[0]?.t, 'need-pairing');
  const last = await new Phone().open();
  last.send({ t: 'auth', token });
  assert.equal((await last.sync())[0]?.t, 'need-pairing');
});

test('i tasti vanno alla nostra app se è davanti, altrimenti a Windows', async () => {
  const { phone } = await paired();
  for (const key of ['up', 'ok', 'volumeUp', 'backspace'] as const) phone.send({ t: 'key', key });
  await phone.sync();
  assert.deepEqual(calls.splice(0), [['nav', 'up'], ['nav', 'ok'], ['key', 'volumeUp']]);

  inFront = false;
  for (const key of ['up', 'backspace', 'home'] as const) phone.send({ t: 'key', key });
  await phone.sync();
  assert.deepEqual(calls, [['key', 'up'], ['key', 'backspace'], ['front'], ['nav', 'home']]);
});

test('play/pausa va al canale in onda, se c\'è', async () => {
  const { phone } = await paired();
  phone.send({ t: 'key', key: 'playPause' });
  await phone.sync();
  watching = { name: 'Rai 1', kind: 'diretta' };
  phone.send({ t: 'key', key: 'playPause' });
  await phone.sync();
  assert.deepEqual(calls, [['key', 'playPause'], ['pausa']]);
});

test('il testo libero si digita solo fuori dalla nostra app', async () => {
  const { phone } = await paired();
  phone.send({ t: 'type', id: 1, text: 'no' });
  assert.deepEqual((await phone.sync())[0], { t: 'typed', id: 1, result: 'app-in-front' });
  inFront = false;
  phone.send({ t: 'type', id: 2, text: 'Perché 👍' });
  assert.deepEqual((await phone.until('typed')).at(-1), { t: 'typed', id: 2, result: 'ok' });
  assert.deepEqual(calls, [['text', 'Perché 👍']]);
});

test('con YouTube davanti quello che si scrive è una ricerca, e il campo che sta dietro non si vede', async () => {
  const { phone } = await paired();
  inFront = false;
  page = 'YouTube';
  server.fieldChanged({ session: 1, label: 'Campo', value: '', maxLength: 10 });
  phone.send({ t: 'type', id: 1, text: 'gatti' });
  phone.send({ t: 'key', key: 'escape' });
  const answers = await phone.sync();
  const state = answers.findLast((m) => m.t === 'state');
  assert.ok(state?.t === 'state' && state.page === 'YouTube' && state.field === null);
  assert.deepEqual(calls, [['pageText', 'gatti'], ['key', 'escape']]);
});

test('sito di un servizio davanti: frecce e Indietro vanno a lui, il resto al PC, Home lo dice alla TV', async () => {
  const { phone } = await paired();
  inFront = false;
  site = true;
  for (const key of ['up', 'back', 'volumeUp', 'tab', 'home'] as const) phone.send({ t: 'key', key });
  await phone.sync();
  assert.deepEqual(calls, [['siteKey', 'up'], ['siteKey', 'back'], ['key', 'volumeUp'], ['key', 'tab'], ['front'], ['nav', 'home']]);
});

test('collegamento condiviso dal telefono: si apre, ma solo se è un indirizzo web', async () => {
  const { phone } = await paired();
  for (const url of ['https://youtu.be/abc?si=1', 'file:///C:/Windows', 'javascript:alert(1)', 'ms-settings:', 'https://', `https://x.example/${'a'.repeat(2000)}`]) phone.send({ t: 'open', url, secret: false });
  phone.send({ t: 'open', url: 'https://x.example/', secret: true });
  await phone.sync();
  assert.deepEqual(calls, [['open', 'https://youtu.be/abc?si=1', false], ['open', 'https://x.example/', true]]);
});

test('nome del telefono: ripulito, salvato, comunicato', async () => {
  const { phone, token } = await paired();
  phone.send({ t: 'rename', name: '  ' });
  phone.send({ t: 'rename', name: ' Divano\n' });
  assert.deepEqual((await phone.sync()).filter((m) => m.t === 'renamed'), [{ t: 'renamed', name: 'Divano' }]);
  assert.equal(devices.list()[0]!.name, 'Divano');
  const again = await new Phone().open();
  again.send({ t: 'auth', token });
  assert.deepEqual((await again.sync()).find((m) => m.t === 'welcome'), { t: 'welcome', name: 'Divano' });
});

test('telefono sparito mentre trascina: il tasto del mouse si rilascia', async () => {
  const { phone } = await paired();
  phone.send({ t: 'hold', down: true });
  await phone.sync();
  phone.ws.terminate();
  for (let i = 0; i < 50 && calls.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, [['hold', true], ['hold', false]]);
});

test('ogni telefono riceve la conferma solo delle proprie modifiche', async () => {
  const a = (await paired()).phone;
  const b = (await paired()).phone;
  const field = { session: 7, label: 'Campo', value: '', maxLength: 100 };
  server.fieldChanged(field);
  await Promise.all([a.sync(), b.sync()]);

  a.send({ t: 'field', session: 6, seq: 1, value: 'campo vecchio' });
  a.send({ t: 'field', session: 7, seq: 2, value: 'ciao' });
  await a.sync();
  const [[name, set]] = calls as [[string, { conn: number; seq: number; value: string }]];
  assert.equal(calls.length, 1);
  assert.equal(name, 'setField');
  assert.equal(set.value, 'ciao');

  server.fieldChanged({ ...field, value: 'ciao' }, { conn: set.conn, seq: set.seq });
  const acks = await Promise.all([a, b].map(async (p) => {
    const state = (await p.sync()).findLast((m) => m.t === 'state');
    return state?.t === 'state' && [state.ack, state.field?.value];
  }));
  assert.deepEqual(acks, [[2, 'ciao'], [0, 'ciao']]);
});

test('messaggi malformati scartati, testo ripulito', () => {
  for (const raw of ['', '{', 'null', '[]', '{"t":"key","key":"format"}', '{"t":"move","dx":1e9,"dy":0}',
    '{"t":"move","dx":"1","dy":0}', `{"t":"type","id":1,"text":"${'x'.repeat(5001)}"}`]) assert.equal(parseMessage(raw), null, raw.slice(0, 40));
  assert.equal(cleanText('a\r\nb\tc\u0007'), 'a b c');
});

test('i comandi del browser arrivano solo col browser davanti, e solo quelli previsti', async () => {
  const { phone } = await paired();
  const state = async () => { server.broadcastState(); const m = (await phone.sync()).findLast((x) => x.t === 'state'); assert.ok(m?.t === 'state'); return m.browser; };
  browser = true;
  assert.equal(await state(), false, 'davanti c\'è ancora la nostra app');
  phone.send({ t: 'browser', action: 'reload' });
  await phone.sync();
  assert.deepEqual(calls, []);
  inFront = false;
  assert.equal(await state(), true);
  phone.send({ t: 'browser', action: 'reload' });
  phone.send({ t: 'browser', action: 'close' });
  await phone.sync();
  assert.deepEqual(calls, [['browser', 'reload'], ['browser', 'close']]);
  browser = false;
  phone.send({ t: 'browser', action: 'reload' });
  await phone.sync();
  assert.equal(calls.length, 2);
  for (const bad of ['quit', '', 1, null]) assert.equal(parseMessage(JSON.stringify({ t: 'browser', action: bad })), null);
});

test('Assistenza: comandi di Windows, diagnosi senza QR, riparazioni; Chiudi finestra non chiude Streambox', async () => {
  const { phone } = await paired();
  inFront = true;
  for (const action of ['closeWindow', 'paste', 'run'] as const) phone.send({ t: 'windows', action });
  await phone.sync();
  assert.deepEqual(calls, [['windows', 'run']]);
  inFront = false;
  phone.send({ t: 'windows', action: 'closeWindow' });
  phone.send({ t: 'diagnose' });
  phone.send({ t: 'repair', what: 'lists' });
  const answers = [...await phone.until('diagnosis'), ...await phone.until('repaired')];
  assert.deepEqual(answers.find((m) => m.t === 'diagnosis'), { t: 'diagnosis', about: 'Streambox', checks: [], lines: [], report: 'testo' });
  assert.deepEqual(answers.at(-1), { t: 'repaired', text: 'Fatto.' });
  assert.deepEqual(calls.slice(1), [['windows', 'closeWindow'], ['diagnose'], ['repair', 'lists']]);
  for (const raw of ['{"t":"windows","action":"format"}', '{"t":"windows"}', '{"t":"repair","what":"tutto"}']) assert.equal(parseMessage(raw), null, raw);
});
