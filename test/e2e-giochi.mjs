// Prova completa dei Giochi con RetroArch vero e giochi liberi.
// Uso: npm run build && STREAMBOX_RETROARCH=… GIOCHI_PROVA=cartella node test/e2e-giochi.mjs [cartella schermate] [elenco|n64|gb|condiviso]
// STREAMBOX_BROWSER dice dov'è Firefox. La cartella contiene Game Boy/*.gb e Nintendo 64/*.z64. Su Linux Streambox non preme i tasti: lo fa xdotool, con quelli di retroarch.ts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bench } from './banco.mjs';

const games = join(mkdtempSync(join(tmpdir(), 'streambox-')), 'giochi');
cpSync(process.env.GIOCHI_PROVA, games, { recursive: true });
mkdirSync(join(games, 'NES'));
writeFileSync(join(games, 'NES', 'Rotto (Europe).nes'), 'non è un gioco');
mkdirSync(join(games, 'PlayStation 2'));
writeFileSync(join(games, 'PlayStation 2', 'Prova.iso'), 'x');

const part = process.argv[3];
const PARTS = { elenco: 8796, n64: 8797, gb: 8798, condiviso: 8799 };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const pages = (name, res) => name === 'pagina' && (res.writeHead(200, { 'Content-Type': 'text/html' }), res.end('<!doctype html><title>Pagina condivisa</title><h1>Pagina condivisa</h1>'), true);
await bench({ port: PARTS[part] ?? 8796, pages, env: () => ({ STREAMBOX_GAMES: games }) }, async ({ tv, phone, step, wait, shot, screenshot, focusIs, key, tab, pair, site, work, errors }) => {
  const running = () => { try { return execFileSync('pgrep', ['-f', `${work}/dati/giochi/retroarch.cfg`]).toString().trim() !== ''; } catch { return false; } };
  const only = async (name, run) => { if (!part || part === name) await run(); };
  const pad = () => phone.evaluate(() => document.body.classList.contains('gioco'));
  const opened = async () => { await wait(running, 'RetroArch aperto'); await wait(pad, 'controller sul telefono'); await pause(6000); };
  const closed = async () => { await phone.waitForFunction(() => !document.body.classList.contains('gioco')); await wait(() => !running(), 'RetroArch chiuso'); };
  const isHome = () => wait(async () => (await tv.locator('#home').isVisible()) || 'non la Home', 'Home');
  /** Dalla Home alla console scelta, col focus sul suo primo gioco. */
  const choose = async (console, game) => {
    await tv.locator('#apri-giochi').focus();
    await key('ok');
    await tv.locator('.gioco:focus').waitFor();
    await tv.locator('#giochi-console').getByRole('button', { name: console, exact: true }).focus();
    await key('ok');
    await focusIs(game);
  };

  await step('abbinamento', async () => {
    await pair();
    await phone.evaluate(() => { window.pads = []; const send = window.sockets.at(-1).send; window.sockets.at(-1).send = function (d) { const m = JSON.parse(d); if (m.t === 'pad') window.pads.push(m.held); send.call(this, d); }; });
    await key('home');
  });

  await only('elenco', async () => {
    await step('dalla Home alla lista dei giochi', async () => {
      await tv.locator('#apri-giochi').focus();
      await key('ok');
      await focusIs('Rotto');
      await shot(tv, 'giochi');
      assert.deepEqual(await tv.locator('#giochi-console button').allInnerTexts(), ['NES', 'Super Nintendo', 'Mega Drive', 'Game Boy', 'Game Boy Advance', 'PlayStation', 'Nintendo 64', 'Dreamcast', 'PSP', 'PlayStation 2']);
    });
    await step('una console senza giochi dice dove metterli, e le frecce non si perdono', async () => {
      await key('left'); await focusIs('NES');
      for (const [name, k] of [['Super Nintendo', 'down'], ['Super Nintendo', 'right'], ['Super Nintendo', 'ok']]) { await key(k); await focusIs(name); }
      await tv.locator('#giochi-elenco').getByText(join(games, 'Super Nintendo')).waitFor();
      await shot(tv, 'giochi-vuota');
      await key('up'); await key('ok'); await focusIs('Rotto');
    });
    await step('un gioco rovinato dà un messaggio e non blocca', async () => {
      await key('ok');
      await tv.getByText('«Rotto» non parte').waitFor({ timeout: 15_000 });
      await focusIs('Rotto');
      await closed();
    });
    await step('PlayStation 2: Leggero, e avviso se manca il BIOS', async () => {
      await key('left');
      for (let i = 0; i < 9; i++) await key('down');
      await focusIs('PlayStation 2');
      await key('ok'); await focusIs('Prova');
      await key('right'); await focusIs('Leggero');
      await key('ok');
      await wait(async () => (await tv.locator('.leggero').getAttribute('aria-pressed')) === 'true', 'Leggero acceso');
      await shot(tv, 'giochi-ps2');
      await key('left'); await key('ok');
      await tv.getByText('serve il BIOS').waitFor();
      assert.equal(running(), false);
    });
    await step('uscendo e rientrando si ritrova l\'ultimo gioco', async () => {
      await key('back'); await isHome();
      await key('ok'); await focusIs('Prova');
      await key('home'); await isHome();
    });
  });

  await only('n64', async () => {
    await step('Nintendo 64: parte, il telefono diventa il suo controller', async () => {
      await choose('Nintendo 64', 'Prova controller');
      await key('ok');
      await opened();
      await shot(phone, 'controller-n64');
      screenshot('gioco-n64');
    });
    await step('i tasti del controller partono e si rilasciano', async () => {
      const box = await phone.locator('.frontali.c .t1').boundingBox();
      await phone.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await wait(async () => { const s = await phone.evaluate(() => window.pads); return (s.length === 2 && s[0] === 1 << 20 && s[1] === 0) || s; }, 'C su premuto e lasciato');
    });
    await step('Esci chiede conferma, poi si torna alla lista', async () => {
      await phone.getByRole('button', { name: 'Esci' }).tap();
      assert.equal(running(), true);
      await phone.getByRole('button', { name: 'Sicuro?' }).tap();
      await closed();
      await focusIs('Prova controller');
      await key('home'); await isHome();
    });
  });

  await only('gb', () => step('Game Boy: RetroArch riceve i tasti; Altri tasti e Home chiudono il gioco', async () => {
    await choose('Game Boy', 'Prova Game Boy');
    await key('ok');
    await opened();
    screenshot('gioco-gb-1');
    execFileSync('xdotool', ['keydown', 'Return']); await pause(200); execFileSync('xdotool', ['keyup', 'Return']);
    await pause(1500);
    screenshot('gioco-gb-2');
    await phone.getByRole('button', { name: 'Altri tasti' }).tap();
    await shot(phone, 'gioco-altri-tasti');
    await tab('pad');
    await phone.getByRole('button', { name: 'Altri tasti' }).tap();
    await key('home');
    await closed();
    await isHome();
    await wait(async () => (await phone.locator('[data-tab=pad]').isHidden()) || 'scheda ancora lì', 'scheda Controller sparita');
  }));

  await only('condiviso', () => step('un collegamento condiviso durante un gioco: il gioco si chiude e la pagina resta davanti', async () => {
    await choose('Game Boy', 'Prova Game Boy');
    await key('ok');
    await opened();
    await phone.evaluate((url) => window.streamboxOpen(url), `${site}/pagina`);
    await closed();
    await pause(6000);
    screenshot('gioco-poi-pagina');
    assert.match(execFileSync('xdotool', ['getactivewindow', 'getwindowname']).toString(), /Pagina condivisa/);
    await key('home');
    await isHome();
  }));

  await step('nessun errore nelle pagine', async () => assert.deepEqual(errors, []));
});
