// Prova completa: Electron vero + pagina del telefono in un Chrome che imita un S23.
// Serve Playwright (non è tra le dipendenze) e un PC collegato a una rete domestica. Uso: npm run build && node test/e2e.mjs [cartella schermate]
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { _electron, chromium } = require('playwright');
const shots = process.argv[2];
const PORT = 8899;
const linux = process.platform === 'linux';

const app = await _electron.launch({
  executablePath: require('electron'),
  args: [...(linux ? ['--no-sandbox'] : []), `--user-data-dir=${mkdtempSync(join(tmpdir(), 'streambox-'))}`, '.'],
  env: { ...process.env, NODE_OPTIONS: '', STREAMBOX_PORT: String(PORT) },
});
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
let failed = false;
// I passi dipendono l'uno dall'altro: al primo errore ci si ferma.
const step = async (name, run) => {
  if (failed) return;
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed = true;
    console.log(`NO   ${name}\n     ${error.message.split('\n').slice(0, 12).join('\n     ')}`);
  }
};

try {
  const tv = await app.firstWindow();
  tv.setDefaultTimeout(5000);
  const errors = [];
  tv.on('pageerror', (e) => errors.push(`TV: ${e.message}`));
  tv.on('console', (m) => m.type() === 'error' && errors.push(`TV: ${m.text()}`));
  const s23 = {
    viewport: { width: 384, height: 700 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'it-IT',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  };
  const context = await browser.newContext(s23);
  // Permette di "congelare" un collegamento: sembra aperto ma non passa più nulla, come a schermo bloccato.
  await context.addInitScript(() => {
    window.sockets = [];
    window.mouse = [];
    window.WebSocket = class extends WebSocket {
      constructor(url) { super(url); window.sockets.push(this); }
      send(data) {
        if (/"t":"(move|click)"/.test(data)) window.mouse.push(JSON.parse(data));
        if (!this.frozen) super.send(data);
      }
      set onmessage(f) { super.onmessage = f && ((e) => { if (!this.frozen) f(e); }); }
    };
  });
  const phone = await context.newPage();
  phone.setDefaultTimeout(5000);
  phone.on('pageerror', (e) => errors.push(`Telefono: ${e.message}`));
  phone.on('console', (m) => m.type() === 'error' && errors.push(`Telefono: ${m.text()}`));
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
  const wait = async (check, message) => {
    const end = Date.now() + 5000;
    let last;
    do {
      last = await check();
      if (last === true) return;
      await new Promise((r) => setTimeout(r, 40));
    } while (Date.now() < end);
    assert.fail(`${message}: ${JSON.stringify(last)}`);
  };
  const focused = () => tv.evaluate(() => document.activeElement?.textContent || document.activeElement?.id);
  const focusIs = (name) => wait(async () => { const f = await focused(); return f === name || f; }, `focus atteso su ${name}`);
  const tvValue = () => tv.locator('#campo').inputValue();
  const valueIs = (v) => wait(async () => { const x = await tvValue(); return x === v || x; }, `campo TV atteso "${v}"`);
  const key = (k) => phone.locator(`[data-key="${k}"]`).tap();
  const tab = (t) => phone.locator(`[data-tab="${t}"]`).tap();
  const front = (isFront) => app.evaluate(({ BrowserWindow }, f) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (f) w.focus(); else w.blur();
  }, isFront);

  await step('senza telefoni la TV mostra QR e codice', async () => {
    await tv.locator('#code').filter({ hasText: /^\d{3} \d{3}$/ }).waitFor();
    assert.match(await tv.locator('#url').innerText(), /^http:\/\/[\d.]+:8899$/);
    await shot(tv, 'tv-abbinamento');
  });

  await step('codice sbagliato rifiutato, codice giusto accettato', async () => {
    await phone.goto(await tv.locator('#url').innerText());
    const code = (await tv.locator('#code').innerText()).replace(' ', '');
    await phone.locator('#pair-code').fill(code === '000000' ? '111111' : '000000');
    await phone.getByRole('button', { name: 'Collega' }).tap();
    await phone.getByText('Codice sbagliato').waitFor();
    await shot(phone, 'telefono-abbinamento');
    await phone.locator('#pair-code').fill(code);
    await phone.getByRole('button', { name: 'Collega' }).tap();
    await phone.getByText('Collegato come Telefono Android').waitFor();
    await tv.locator('#prova').waitFor();
  });

  await step('le frecce muovono il focus, OK preme, il campo compare sul telefono', async () => {
    await focusIs('campo');
    await key('down');
    await focusIs('Uno');
    await shot(phone, 'telefono-tasti');
    await key('right');
    await focusIs('Due');
    await key('ok');
    await tv.getByText('Hai premuto: Due').waitFor();
    assert.equal(await phone.locator('#box').isDisabled(), true);
    await key('left');
    await key('up');
    await focusIs('campo');
    await phone.getByText('Scrivi sulla TV: Campo di prova').waitFor();
  });

  await step('tenendo premuto il tasto ripete, e si ferma al rilascio', async () => {
    await key('down');
    await focusIs('Uno');
    await phone.locator('[data-key="right"]').dispatchEvent('pointerdown', { button: 0 });
    await focusIs('Quattro');
    await phone.locator('[data-key="right"]').dispatchEvent('pointerup', { button: 0 });
    await key('left');
    await focusIs('Tre');
    await phone.waitForTimeout(700);
    await focusIs('Tre');
    await key('up');
    await focusIs('campo');
  });

  const cdp = await context.newCDPSession(phone);
  await step('scrittura con accenti ed emoji, lettera per lettera', async () => {
    await phone.locator('#box').tap();
    await phone.locator('#box').pressSequentially('Perché è così? ', { delay: 5 });
    await cdp.send('Input.insertText', { text: '👍🏽👨‍👩‍👧' });
    await valueIs('Perché è così? 👍🏽👨‍👩‍👧');
    await shot(tv, 'tv-prova');
    await shot(phone, 'telefono-campo');
  });

  await step('correttore: parola in composizione sostituita', async () => {
    await phone.locator('#box').fill('');
    await cdp.send('Input.imeSetComposition', { text: 'perche', selectionStart: 6, selectionEnd: 6 });
    await valueIs('perche');
    await cdp.send('Input.imeSetComposition', { text: 'perché', selectionStart: 6, selectionEnd: 6 });
    await cdp.send('Input.insertText', { text: 'perché ' });
    await valueIs('perché ');
    assert.equal(await phone.locator('#box').inputValue(), 'perché ');
  });

  await step('incolla su più righe diventa una riga sola', async () => {
    await phone.locator('#box').fill('');
    await cdp.send('Input.insertText', { text: 'prima\nseconda' });
    await valueIs('prima seconda');
  });

  await step('modifica in mezzo al testo senza perdere il cursore', async () => {
    await phone.locator('#box').evaluate((b) => b.setSelectionRange(5, 5));
    await phone.locator('#box').pressSequentially(' e poi', { delay: 0 });
    await valueIs('prima e poi seconda');
    assert.equal(await phone.locator('#box').inputValue(), 'prima e poi seconda');
  });

  await step('scrittura sulla TV riportata sul telefono; limite del campo rispettato', async () => {
    await tv.locator('#campo').fill('dalla TV');
    await wait(async () => (await phone.locator('#box').inputValue()) === 'dalla TV', 'casella telefono');
    await phone.locator('#box').fill('x'.repeat(499) + '😀');
    await valueIs('x'.repeat(499));
    await wait(async () => (await phone.locator('#box').inputValue()).length === 499, 'casella telefono tagliata');
  });

  await step('Invio della tastiera del telefono conferma', async () => {
    await phone.locator('#box').fill('fatto');
    await phone.locator('#box').press('Enter');
    await tv.getByText('Hai scritto: fatto').waitFor();
    assert.equal(await phone.evaluate(() => document.activeElement.id), 'box');
  });

  await step('telefono addormentato mentre si scrive: al risveglio si ricollega e recupera il testo', async () => {
    await phone.evaluate(() => { for (const s of window.sockets) s.frozen = true; });
    await phone.locator('#box').fill('scritto nel sonno');
    await phone.waitForTimeout(300);
    assert.equal(await tvValue(), 'fatto');
    await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await valueIs('scritto nel sonno');
    assert.equal(await phone.evaluate(() => window.sockets.length), 2);
    await phone.locator('#box').fill('ancora in pari');
    await valueIs('ancora in pari');
  });

  await step('altra finestra davanti: il telefono passa a Invia, la bozza resta', async () => {
    await front(false);
    await phone.getByText('Scrivi nella finestra aperta sul PC').waitFor();
    await tab('keyboard');
    await phone.locator('#box').fill('bozza');
    await phone.getByRole('button', { name: 'Invia' }).tap();
    await phone.getByText(linux ? 'non è disponibile' : 'Inviato.').waitFor();
    await shot(phone, 'telefono-tastiera');
    await tab('touchpad');
    await shot(phone, 'telefono-touchpad');
  });

  await step('touchpad: il dito muove senza fare clic, il tocco fa clic senza muovere', async () => {
    const area = await phone.locator('#touchpad').boundingBox();
    const [x, y] = [area.x + 60, area.y + 60];
    const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    const mouse = async () => { await phone.waitForTimeout(80); return phone.evaluate(() => window.mouse.splice(0)); };
    await touch('touchStart', { x, y });
    for (let i = 1; i <= 10; i++) await touch('touchMove', { x: x + i * 10, y: y + i * 5 });
    await touch('touchEnd');
    const moves = await mouse();
    const sum = (axis) => moves.reduce((t, m) => t + (m[axis] ?? 0), 0);
    assert.ok(moves.length > 0 && moves.every((m) => m.t === 'move'), JSON.stringify(moves));
    assert.ok(sum('dx') >= 100 && sum('dy') >= 50 && sum('dx') > sum('dy'), JSON.stringify(moves));
    await phone.locator('#touchpad').tap();
    assert.deepEqual(await mouse(), [{ t: 'click' }]);
    await phone.getByRole('button', { name: 'Clic' }).tap();
    assert.deepEqual(await mouse(), [{ t: 'click' }]);
    await tab('keys');
  });

  await step('Home riporta davanti Streambox con il campo ancora a posto', async () => {
    await key('home');
    await phone.getByText('Scrivi sulla TV: Campo di prova').waitFor();
    assert.equal(await phone.locator('#box').inputValue(), await tvValue());
  });

  await step('Indietro ricorda il focus; rimuovere il telefono lo scollega', async () => {
    for (const k of ['down', 'down']) await key(k);
    await focusIs('Telefoni');
    await key('ok');
    await tv.getByText('Collegato', { exact: true }).waitFor();
    await key('back');
    await focusIs('Telefoni');
    await key('ok');
    await focusIs('Indietro');
    await key('up');
    await focusIs('Rimuovi');
    await shot(tv, 'tv-telefoni');
    await key('ok');
    await phone.getByText('Telefono non abbinato').waitFor();
    await tv.getByText('Ancora nessuno.').waitFor();
    await focusIs('Indietro');
    await phone.reload();
    await phone.getByText('Telefono non abbinato').waitFor();
  });

  await step('nessun errore nelle pagine', async () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  await app.close();
}
process.exit(failed ? 1 : 0);
