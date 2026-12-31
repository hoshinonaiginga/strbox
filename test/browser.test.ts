import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import WebSocket from 'ws';
import { SiteBrowser } from '../src/main/browser.ts';
import type { InputDriver } from '../src/main/input.ts';
import { logLines } from '../src/main/log.ts';

// Al posto di Firefox un programma che scrive con quale indirizzo è stato aperto e aspetta di finire; al posto del componente, questa prova.
let dir: string;
let browser: SiteBrowser;
let closed: (string | null)[];
let pressed: unknown[][];
const windows = process.platform === 'win32';
const until = async (check: () => boolean) => { for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(check()); };
const opened = async (n: number) => { await until(() => existsSync(join(dir, 'aperto')) && readFileSync(join(dir, 'aperto'), 'utf8').trim().split('\n').length === n); return readFileSync(join(dir, 'aperto'), 'utf8').trim().split('\n').at(-1)!.split(' '); };

async function component(address: string): Promise<{ ws: WebSocket; orders: { id: number; t: string }[] }> {
  const orders: { id: number; t: string }[] = [];
  const ws = new WebSocket(address.replace('http', 'ws'), { origin: 'moz-extension://prova' });
  ws.on('message', (d) => orders.push(JSON.parse(d.toString())));
  await once(ws, 'open');
  return { ws, orders };
}

const quit = () => writeFileSync(join(dir, 'chiudi'), '');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'streambox-'));
  closed = [];
  pressed = [];
  writeFileSync(join(dir, 'componente.xpi'), 'zip');
  const exe = join(dir, 'firefox');
  writeFileSync(exe, `#!/bin/sh\necho "$@" >> '${dir}/aperto'\nwhile [ ! -f '${dir}/chiudi' ]; do sleep 0.02; done\nrm '${dir}/chiudi'\n`);
  chmodSync(exe, 0o755);
  process.env.STREAMBOX_BROWSER = exe;
  const log = (name: string) => (...args: unknown[]) => { pressed.push([name, ...args]); return true; };
  browser = new SiteBrowser({
    appDir: dir, profile: join(dir, 'profilo'), extension: join(dir, 'componente.xpi'), onChange: () => {}, onClosed: (e) => { closed.push(e); },
    input: { available: true, key: log('key'), clickAt: log('clickAt') } as unknown as InputDriver,
  });
});
afterEach(async () => {
  if (browser.isOpen) quit();
  await until(() => !browser.isOpen);
  delete process.env.STREAMBOX_BROWSER;
});

test('Firefox: comanda solo chi ha la parola segreta e arriva da un componente', { skip: windows }, async () => {
  assert.ok(browser.open('https://sito.example/', 'Sito <1>'));
  const args = await opened(1);
  assert.deepEqual([args[0], args.includes('--no-remote')], ['--kiosk', true]);
  const address = args.at(-1)!;
  const refused = async (url: string, origin: string) => {
    const ws = new WebSocket(url.replace('http', 'ws'), { origin });
    const [error] = await once(ws, 'error') as [Error];
    assert.match(error.message, /403/);
  };
  await refused(address, 'https://sito.example');
  await refused(`${new URL(address).origin}/${'a'.repeat(43)}`, 'moz-extension://prova');
  assert.equal((await fetch(new URL(address).origin)).status, 404);
  const page = await fetch(address);
  assert.match(await page.text(), /Apro Sito &#60;1&#62;…/);

  const { ws, orders } = await component(address);
  await until(() => orders.length === 1);
  assert.deepEqual({ ...orders[0], id: 0 }, { id: 0, t: 'go', url: 'https://sito.example/', view: 'full' });
  await refused(address, 'moz-extension://altro');
  ws.terminate();
});

test('Firefox: un tasto diventa un clic o un tasto vero, come dice la pagina; quelli di scrittura restano al PC', { skip: windows }, async () => {
  browser.open('https://sito.example/', 'Sito');
  assert.equal(browser.key('ok'), true, 'mentre si apre il tasto si perde, ma non finisce altrove');
  const { ws, orders } = await component((await opened(1)).at(-1)!);
  await until(() => orders.length === 1);
  const answer = async (reply: unknown) => { const n = pressed.length; browser.key('ok'); await until(() => orders.at(-1)!.t === 'key'); ws.send(JSON.stringify({ id: orders.pop()!.id, reply })); if (reply) await until(() => pressed.length > n); };
  await answer({ at: { x: 0.5, y: 0.25 } });
  await answer({ press: 'space' });
  await answer(null);
  assert.deepEqual(pressed, [['clickAt', 0.5, 0.25], ['key', 'space']]);
  assert.deepEqual([browser.key('enter'), browser.key('volumeUp')], [false, false]);
  assert.equal(browser.onYouTube, false);
  ws.send(JSON.stringify({ youtube: true }));
  await until(() => browser.onYouTube);
  ws.terminate();
});

test('Firefox: YouTube ha una finestra normale, comandata lo stesso; da un sito a YouTube si riapre', { skip: windows }, async () => {
  browser.open('https://sito.example/', 'Sito');
  const site = await component((await opened(1)).at(-1)!);
  await until(() => site.orders.length === 1);
  browser.open('https://video.example/', 'YouTube', 'window');
  await until(() => site.orders.at(-1)!.t === 'close');
  site.ws.close();
  quit();
  const args = await opened(2);
  assert.equal(args.includes('--kiosk'), false);
  const { ws, orders } = await component(args.at(-1)!);
  await until(() => orders.length === 1);
  assert.deepEqual({ ...orders[0], id: 0 }, { id: 0, t: 'go', url: 'https://video.example/', view: 'window' });
  assert.equal(browser.key('ok'), true);
  await until(() => orders.at(-1)!.t === 'key');
  assert.deepEqual(closed, [], 'nel mezzo non si torna alla TV');
  ws.terminate();
});

test('Firefox: la finestra privata è un avvio a sé, e nel registro è un sito come un altro', { skip: windows }, async () => {
  browser.open('https://sito.example/', 'Sito');
  const site = await component((await opened(1)).at(-1)!);
  await until(() => site.orders.length === 1);
  browser.open('https://altro.example/', 'la finestra privata', 'full', true);
  await until(() => site.orders.at(-1)!.t === 'close');
  site.ws.close();
  quit();
  const args = await opened(2);
  assert.equal(args.at(-2), '--private-window');
  assert.match(await (await fetch(args.at(-1)!)).text(), /Apro la finestra privata…/);
  assert.equal(logLines().at(-1)!.text, 'un sito: si apre');
  const hidden = await component(args.at(-1)!);
  await until(() => hidden.orders.length === 1);
  browser.open('https://terzo.example/', 'la finestra privata', 'full', true);
  await until(() => hidden.orders.length === 2);
  assert.equal(hidden.orders[1]!.t, 'go', 'da privata a privata resta quella');
  browser.open('https://sito.example/', 'Sito');
  await until(() => hidden.orders.at(-1)!.t === 'close');
  hidden.ws.close();
  quit();
  const last = await opened(3);
  assert.equal(last.includes('--private-window'), false);
  (await component(last.at(-1)!)).ws.terminate();
});

test('Firefox senza il componente: un altro sito lo riapre, e tornando alla pagina di avvio si chiude', { skip: windows }, async () => {
  browser.open('https://uno.example/', 'Uno');
  assert.equal(browser.isOpening, true);
  const first = (await opened(1)).at(-1)!;
  assert.equal((await fetch(`${first}/vai`, { redirect: 'manual' })).headers.get('location'), 'https://uno.example/');
  assert.deepEqual([browser.isOpening, browser.key('ok')], [false, false], 'i tasti vanno direttamente al sito');
  browser.open('https://due.example/', 'Due');
  const second = (await opened(2)).at(-1)!;
  assert.equal((await fetch(`${second}/vai`, { redirect: 'manual' })).headers.get('location'), 'https://due.example/');
  assert.deepEqual(closed, []);
  await fetch(second);
  await until(() => closed.length === 1);
  assert.deepEqual(closed, [null]);
});

test('Firefox: un sito chiesto mentre si chiude si apre subito dopo; senza la nostra copia non si apre nulla', { skip: windows }, async () => {
  browser.open('https://uno.example/', 'Uno');
  const { ws } = await component((await opened(1)).at(-1)!);
  // Il componente chiude: Firefox ci mette ancora un momento.
  ws.close();
  await new Promise((r) => setTimeout(r, 50));
  browser.open('https://due.example/', 'Due');
  quit();
  const second = await component((await opened(2)).at(-1)!);
  await until(() => second.orders.length === 1);
  assert.equal((second.orders[0] as unknown as { url: string }).url, 'https://due.example/');
  assert.deepEqual(closed, [], 'nel mezzo non si torna alla TV');
  second.ws.terminate();
  quit();
  await until(() => closed.length === 1);
  process.env.STREAMBOX_BROWSER = join(dir, 'manca');
  assert.equal(browser.open('https://tre.example/', 'Tre'), false);
});

test('Firefox: i comandi vanno al componente in ogni vista; senza, si premono i tasti di Firefox', { skip: windows }, async () => {
  browser.command('reload');
  assert.equal(browser.takesCommands, false);
  browser.open('https://sito.example/', 'Sito', 'free');
  const first = (await opened(1)).at(-1)!;
  assert.equal(browser.takesCommands, false, 'si sta ancora aprendo');
  const { ws, orders } = await component(first);
  await until(() => orders.length === 1 && browser.takesCommands);
  browser.command('zoomIn');
  await until(() => orders.at(-1)!.t === 'do');
  assert.equal((orders.at(-1) as unknown as { action: string }).action, 'zoomIn');
  browser.command('pageDown');
  await until(() => orders.length === 3);
  ws.send(JSON.stringify({ id: orders.at(-1)!.id, reply: { press: 'pageDown' } }));
  await until(() => pressed.length === 1);
  assert.deepEqual(pressed, [['key', 'pageDown']]);
  browser.command('close');
  await until(() => orders.at(-1)!.t === 'close');
  assert.equal(browser.takesCommands, false);
  ws.close();
  quit();
  await until(() => !browser.isOpen);
  browser.open('https://sito.example/', 'Sito');
  const second = (await opened(2)).at(-1)!;
  await fetch(`${second}/vai`, { redirect: 'manual' });
  assert.equal(browser.takesCommands, true);
  for (const a of ['reload', 'back', 'fullscreen'] as const) browser.command(a);
  assert.deepEqual(pressed.slice(1), [['key', 'f5'], ['key', 'altLeft'], ['key', 'f11']]);
});
