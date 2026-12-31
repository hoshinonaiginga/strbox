// Prova dell'uso da divano: quello che si preme per sbaglio non fa danni, e la tastiera del telefono si apre solo quando serve.
// Uso: node test/e2e-divano.mjs [cartella per le foto]   Serve quello che dice banco.mjs. Prima: npm run build.
import assert from 'node:assert/strict';
import { bench } from './banco.mjs';

const NAMES = ['Uno', 'Due', 'Tre', 'Quattro', 'Cinque', 'Sei', 'Sette', 'Otto', 'Nove'];
const pages = (name, res, at) => {
  const json = (d) => res.setHeader('Content-Type', 'application/json').end(JSON.stringify(d));
  if (name === 'lista.m3u') res.end(['#EXTM3U', ...NAMES.map((n) => `#EXTINF:-1 group-title="Prova",Canale ${n}\n${at}/uno.m3u8`)].join('\n'));
  else if (name === 'manifest.json') json({ id: 'c', name: 'Catalogo', resources: ['catalog', 'meta'], types: ['movie'], catalogs: [{ type: 'movie', id: 'top', name: 'Popular', extra: [{ name: 'search' }] }] });
  else if (name.startsWith('catalog/')) json({ metas: (name.includes('search') ? [9] : [1, 2, 3]).map((i) => ({ id: `tt${i}`, type: 'movie', name: `Film ${i}` })) });
  else return false;
  return true;
};

await bench({ port: 8833, pages }, async ({ app, tv, phone, context, step, wait, shot, focusIs, key, pair, site, errors }) => {
  // Come nell'app Android: si segna quando chiederebbe di aprire la tastiera, e quando il telefono vibra.
  await context.addInitScript(() => {
    window.keyboard = [];
    window.buzzes = 0;
    window.StreamboxApp = { keyboard: (on) => window.keyboard.push(on), vibrate: () => { window.buzzes++; } };
    // La vibrazione delle pagine web tace col telefono in silenzioso: nell'app non si deve usare.
    navigator.vibrate = () => { throw new Error('vibrazione del browser'); };
  });
  const opened = () => phone.evaluate(() => window.keyboard.splice(0).filter(Boolean).length);
  const pause = (ms) => tv.waitForTimeout(ms);
  const channels = () => tv.evaluate(() => document.querySelectorAll('#righe .canale').length);
  const openTv = async () => { await key('home'); await tv.evaluate(() => document.getElementById('apri-tv').focus()); await key('ok'); };
  const quits = () => app.evaluate(() => globalThis.quits);

  await step('preparazione', async () => {
    await pair();
    await tv.evaluate((u) => window.streambox.addList(u, 'tv'), `${site}/lista.m3u`);
    await openTv();
    await wait(async () => (await channels()) === 9 || channels(), 'canali');
    await opened();
  });

  await step('con le frecce la tastiera non si apre, nemmeno fermandosi sulla casella', async () => {
    await key('up'); await wait(() => tv.evaluate(() => document.activeElement.id === 'cerca'), 'ricerca');
    await phone.getByText('Scrivi sulla TV').waitFor();
    await pause(1500);
    await key('right'); await focusIs('Scegli preferiti');
    await key('left'); await phone.getByText('Scrivi sulla TV').waitFor();
    await pause(500);
    assert.equal(await opened(), 0);
  });

  await step('OK sulla casella apre la tastiera e non se ne va, vuota o già scritta', async () => {
    const ok = async () => {
      await key('ok');
      await wait(async () => (await opened()) === 1, 'aperta con OK');
      assert.equal(await tv.evaluate(() => document.activeElement.id), 'cerca');
      assert.equal(await phone.evaluate(() => document.activeElement.id), 'box');
    };
    await ok();
    await phone.locator('#box').fill('canale');
    await key('ok');
    await wait(() => tv.evaluate(() => /Canale Uno/.test(document.activeElement.textContent)), 'primo trovato');
    await key('up'); await phone.getByText('Scrivi sulla TV').waitFor();
    await ok();
  });

  await step('una schermata fatta per scrivere, aperta con OK, apre anche la tastiera; tornandoci con Indietro no', async () => {
    await key('home'); await tv.evaluate(() => document.getElementById('apri-youtube').focus()); await opened();
    await key('ok');
    await wait(async () => (await opened()) === 1, 'YouTube');
    await key('back');
    await openTv(); await tv.locator('#cerca').focus(); await phone.getByText('Scrivi sulla TV').waitFor();
    await opened();
  });

  await step('Indietro cancella la ricerca e resta sul canale trovato', async () => {
    await phone.locator('#box').fill('sette');
    await wait(async () => (await channels()) === 1 || channels(), 'filtrati');
    await key('ok'); await key('back');
    await wait(async () => (await channels()) === 9 || channels(), 'tutti di nuovo');
    assert.match(await tv.evaluate(() => document.activeElement.textContent), /Canale Sette/);
    await key('back');
    await wait(() => tv.locator('#home').isVisible(), 'Home');
  });

  await step('riaprendo TV la ricerca vecchia non c\'è più', async () => {
    await openTv(); await tv.locator('#cerca').focus();
    await phone.getByText('Scrivi sulla TV').waitFor();
    await phone.locator('#box').fill('nove');
    await wait(async () => (await channels()) === 1 || channels(), 'filtrati');
    await openTv();
    await wait(async () => (await channels()) === 9 || channels(), 'tutti');
  });

  await step('Rimuovi vuole due OK, e spostandosi non vale più', async () => {
    await tv.locator('#apri-liste').focus(); await key('ok');
    await tv.locator('[data-action=rimuovi]').focus();
    await key('ok'); await focusIs('Sicuro? Premi ancora OK');
    await shot(tv, 'divano-rimuovi');
    await key('left'); await focusIs('Aggiorna'); await key('right'); await focusIs('Rimuovi');
    await key('ok'); await focusIs('Sicuro? Premi ancora OK');
    await tv.evaluate(() => { document.activeElement.click(); }); // Subito dopo: il dito che rimbalza.
    await pause(500);
    assert.equal(await tv.locator('[data-action=rimuovi]').count(), 1, 'tolta troppo presto');
    await opened();
    await key('ok');
    await wait(async () => (await tv.locator('[data-action=rimuovi]').count()) === 0, 'tolta');
    await focusIs('Indietro');
    await pause(900);
    assert.equal(await opened(), 0, 'tastiera aperta dopo aver tolto');
  });

  await step('un film cercato: Indietro riporta ai cataloghi', async () => {
    await key('home'); await tv.evaluate(() => document.getElementById('apri-film').focus()); await key('ok');
    await focusIs('riquadro Film 1');
    await tv.locator('#titoli-testo').focus();
    await phone.getByText('Scrivi sulla TV').waitFor();
    await phone.locator('#box').fill('nove');
    await wait(() => tv.locator('[aria-label="Film 9"]').isVisible(), 'trovato');
    await key('ok'); await focusIs('riquadro Film 9');
    await key('back'); await focusIs('riquadro Film 1');
    assert.equal(await tv.locator('#titoli-testo').inputValue(), '');
    await key('back');
    await wait(() => tv.locator('#home').isVisible(), 'Home');
  });

  await step('Chiudi Streambox chiede conferma', async () => {
    await app.evaluate(({ app: a }) => { globalThis.quits = 0; globalThis.stay = (e) => { globalThis.quits++; e.preventDefault(); }; a.on('before-quit', globalThis.stay); });
    await tv.evaluate(() => document.getElementById('apri-impostazioni').focus()); await key('ok');
    await tv.getByRole('button', { name: 'Chiudi Streambox' }).focus();
    await key('ok'); await pause(500);
    assert.equal(await quits(), 0);
    await shot(tv, 'divano-chiudi');
    // Righe di lunghezza diversa: non se ne salta nessuna, né in su né in giù.
    for (const name of ['Diagnosi', 'Collega o rimuovi', 'Scegli i servizi']) { await key('up'); await focusIs(name); }
    await tv.getByRole('button', { name: 'Chiudi Streambox' }).focus();
    assert.equal(await quits(), 0);
    await key('ok'); await pause(500); await key('ok');
    await wait(async () => (await quits()) === 1 || quits(), 'chiuso al secondo OK');
    await app.evaluate(({ app: a }) => a.off('before-quit', globalThis.stay));
  });

  await step('ogni tasto si sente, ma non se la TV non risponde', async () => {
    const before = await phone.evaluate(() => window.buzzes);
    await key('home');
    assert.equal(await phone.evaluate(() => window.buzzes), before + 1);
    await shot(phone, 'divano-telefono');
    assert.equal(await phone.locator('#send').evaluate((e) => getComputedStyle(e).visibility), 'hidden');
    await phone.evaluate(() => { window.WebSocket = class { close() {} }; window.sockets.at(-1).close(); });
    await phone.getByText('Collegamento alla TV…').waitFor();
    await phone.locator('#p-keys [data-key=home]').dispatchEvent('pointerdown', { button: 0 });
    assert.equal(await phone.evaluate(() => window.buzzes), before + 1);
  });

  await step('nessun errore nelle pagine', async () => assert.deepEqual(errors, []));
});
