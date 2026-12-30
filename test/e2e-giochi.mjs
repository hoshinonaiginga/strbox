// Prova completa dei Giochi con RetroArch vero e giochi liberi.
// Uso: npm run build && STREAMBOX_RETROARCH=… GIOCHI_PROVA=cartella node test/e2e-giochi.mjs [cartella schermate]
// La cartella contiene Game Boy/*.gb e Nintendo 64/*.z64. Su Linux Streambox non preme i tasti: lo fa xdotool, con quelli di retroarch.ts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bench } from './banco.mjs';

const games = join(mkdtempSync(join(tmpdir(), 'streambox-')), 'giochi');
cpSync(process.env.GIOCHI_PROVA, games, { recursive: true });
mkdirSync(join(games, 'NES'));
writeFileSync(join(games, 'NES', 'Rotto (Europe).nes'), 'non è un gioco');
mkdirSync(join(games, 'PlayStation 2'));
writeFileSync(join(games, 'PlayStation 2', 'Prova.iso'), 'x');

const running = () => { try { return execFileSync('pgrep', ['-f', 'retroarch.cfg']).toString().trim().split('\n').length > 0; } catch { return false; } };

await bench({ port: 8796, pages: () => false, env: () => ({ STREAMBOX_GAMES: games }) }, async ({ tv, phone, step, wait, shot, screenshot, focusIs, key, tab, pair, errors }) => {
  const pad = () => phone.evaluate(() => document.body.classList.contains('gioco'));
  const opened = async () => { await wait(running, 'RetroArch aperto'); await wait(pad, 'controller sul telefono'); await new Promise((r) => setTimeout(r, 6000)); };
  const closed = async () => { await phone.waitForFunction(() => !document.body.classList.contains('gioco')); await wait(() => !running(), 'RetroArch chiuso'); };
  const sent = () => phone.evaluate(() => window.pads);

  await step('abbinamento', async () => {
    await pair();
    await phone.evaluate(() => { window.pads = []; const send = window.sockets.at(-1).send; window.sockets.at(-1).send = function (d) { const m = JSON.parse(d); if (m.t === 'pad') window.pads.push(m.held); send.call(this, d); }; });
    await key('home');
  });
  await step('dalla Home alla lista dei giochi', async () => {
    await tv.locator('#apri-giochi').focus();
    await key('ok');
    await focusIs('Rotto');
    await shot(tv, 'giochi');
    assert.deepEqual(await tv.locator('#giochi-console button').allInnerTexts(), ['NES', 'Game Boy', 'Nintendo 64', 'PlayStation 2']);
  });
  await step('un gioco rovinato dà un messaggio e non blocca', async () => {
    await key('ok');
    await tv.getByText('«Rotto» non parte').waitFor({ timeout: 15_000 });
    await focusIs('Rotto');
    await closed();
  });
  await step('PlayStation 2: Leggero, e avviso se manca il BIOS', async () => {
    await key('left'); await key('down'); await key('down'); await key('down');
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
  await step('Nintendo 64: parte, il telefono diventa il suo controller', async () => {
    await key('left'); await key('up'); await focusIs('Nintendo 64');
    await key('ok'); await key('ok');
    await opened();
    await shot(phone, 'controller-n64');
    screenshot('gioco-n64');
  });
  await step('i tasti del controller partono e si rilasciano', async () => {
    const box = await phone.locator('.frontali.c .t1').boundingBox();
    await phone.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await wait(async () => { const s = await sent(); return (s.length === 2 && s[0] === 1 << 20 && s[1] === 0) || s; }, 'C su premuto e lasciato');
  });
  await step('Esci chiede conferma, poi si torna alla lista', async () => {
    await phone.getByRole('button', { name: 'Esci' }).tap();
    assert.equal(running(), true);
    await phone.getByRole('button', { name: 'Sicuro?' }).tap();
    await closed();
    await wait(async () => (await tv.evaluate(() => document.activeElement?.closest('#giochi') !== null)) || 'fuori', 'focus nella lista');
  });
  await step('Game Boy: RetroArch riceve i tasti; Altri tasti e Home chiudono il gioco', async () => {
    await key('left'); await key('up'); await focusIs('Game Boy');
    await key('ok'); await key('ok');
    await opened();
    screenshot('gioco-gb-1');
    execFileSync('xdotool', ['keydown', 'Return']); await new Promise((r) => setTimeout(r, 200)); execFileSync('xdotool', ['keyup', 'Return']);
    await new Promise((r) => setTimeout(r, 1500));
    screenshot('gioco-gb-2');
    await phone.getByRole('button', { name: 'Altri tasti' }).tap();
    await shot(phone, 'gioco-altri-tasti');
    await tab('pad');
    await phone.getByRole('button', { name: 'Altri tasti' }).tap();
    await key('home');
    await closed();
    await wait(async () => (await tv.locator('#home').isVisible()) || 'non la Home', 'Home');
    await wait(async () => (await phone.locator('[data-tab=pad]').isHidden()) || 'scheda ancora lì', 'scheda Controller sparita');
  });
  await step('nessun errore nelle pagine', async () => { assert.deepEqual(errors, []); assert.ok(existsSync(join(games, 'BIOS'))); });
});
