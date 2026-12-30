// Prova completa del registro e della Diagnosi. Uso: npm run build && node test/e2e-diagnosi.mjs [cartella schermate]
import assert from 'node:assert/strict';
import { bench } from './banco.mjs';

const pages = (name, res, at) => {
  if (name === 'lista.m3u') res.end(['#EXTM3U', ...[['Rai 1', 'uno.m3u8'], ['Bloccato', 'vietato'], ['Sparito', 'manca.m3u8'], ['Senza server', 'x']]
    .map(([n, path]) => `#EXTINF:-1 group-title="Principali",${n}\n${n === 'Senza server' ? 'http://non-esiste.invalid' : at}/${path}`)].join('\n'));
  else if (name === 'vietato') res.writeHead(403).end();
  else return false;
  return true;
};

await bench({ port: 8812, pages }, async ({ app, tv, phone, step, wait, shot, focusIs, key, tab, front, pair, onAir, site, output, spent, errors }) => {
  const press = async (label) => {
    await tv.evaluate((l) => [...document.querySelectorAll('.screen:not([hidden]) button')].find((b) => b.textContent === l).focus(), label);
    await key('ok');
  };
  const checks = () => tv.evaluate(() => Object.fromEntries([...document.querySelectorAll('#diagnosi-voci li')].map((li) => [li.querySelector('b').textContent, `${li.className} ${li.querySelector('span').textContent}`])));
  const lines = () => tv.evaluate(() => [...document.querySelectorAll('#registro-righe button')].map((b) => b.textContent));
  const logged = (pattern) => wait(() => pattern.test(output()) || output().split('\n').slice(-6), `nel registro ${pattern}`);

  await step('nel registro: avvio, telefono, canale in onda e perché gli altri non si aprono', async () => {
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setFullScreen(false); w.setBounds({ x: 0, y: 0, width: 1920, height: 1080 }); });
    await logged(/avvio: Streambox \d/);
    await pair();
    await logged(/telefono: Telefono Android: collegato/);
    await tv.evaluate((u) => window.streambox.addList(u, 'tv'), `${site}/lista.m3u`);
    const play = (i) => tv.evaluate(async (n) => { const { channels } = await window.streambox.getLibrary(); window.streambox.play(channels.map((c) => c.id), n); }, i);
    await play(0);
    await logged(/canale: Rai 1: in onda, h264 640x360, decodifica hardware: \w+/);
    await key('back');
    for (const [i, why] of [[1, /ERRORE canale: Bloccato: bloccato \(403\)/], [2, /ERRORE canale: Sparito: non c'è più \(404\)/], [3, /ERRORE canale: Senza server: indirizzo non trovato/]]) { await play(i); await logged(why); }
  });

  await step('Impostazioni → Diagnosi: i controlli, prima quello che non va', async () => {
    await key('home');
    await tv.locator('#home').waitFor();
    await tv.evaluate(() => document.querySelector('#apri-impostazioni').focus());
    await key('ok');
    await shot(tv, 'diagnosi-impostazioni');
    await press('Diagnosi');
    await wait(async () => (await checks()).Video?.startsWith('ok mpv ') || checks(), 'video ok');
    const c = await checks();
    assert.equal(c.Internet, 'ok Funziona');
    assert.equal(c.Telefono, 'ok Collegato');
    assert.match(c.Video, /Ultimo: h264 640x360/);
    assert.match(c.Canali, /^attenzione 3 non si sono aperti .*Bloccato, bloccato \(403\); Sparito, non c'è più \(404\); Senza server/);
    assert.match(c['Guida TV'], /^attenzione Mai scaricata/);
    await focusIs('Controlla di nuovo');
    await phone.waitForTimeout(400);
    await shot(tv, 'diagnosi');
    await tv.evaluate(() => { document.documentElement.dataset.stile = 'televideo'; });
    await shot(tv, 'diagnosi-televideo');
    await tv.evaluate(() => { document.documentElement.dataset.stile = 'carosello'; });
  });

  await step('Registro: errori, poi tutto; le frecce scorrono, Indietro torna alla Diagnosi', async () => {
    await press('Registro');
    await wait(async () => (await lines()).some((l) => l.includes('Bloccato: bloccato')) || lines(), 'errori');
    assert.ok((await lines()).every((l) => l.startsWith('Errore')));
    await phone.waitForTimeout(400);
    await shot(tv, 'registro');
    await press('Tutto');
    assert.ok((await lines()).some((l) => l.includes('Rai 1: in onda')));
    for (let i = 0; i < 12; i++) await key('down');
    assert.equal(await tv.evaluate(() => { const b = document.activeElement.getBoundingClientRect(); return document.activeElement.closest('#registro-righe') !== null && b.bottom <= innerHeight; }), true);
    await shot(tv, 'registro-tutto');
    await key('back');
    await tv.locator('#diagnosi').waitFor();
    await focusIs('Registro');
  });

  await step('telefono, Assistenza: si controlla mentre va il video, e il testo si manda', async () => {
    await key('home');
    await tv.evaluate(async () => { const { channels } = await window.streambox.getLibrary(); window.streambox.play(channels.map((c) => c.id), 0); });
    await onAir('Rai 1');
    await tab('help');
    await shot(phone, 'telefono-assistenza');
    await phone.getByRole('button', { name: 'Controlla' }).tap();
    const found = () => phone.evaluate(() => Object.fromEntries([...document.querySelectorAll('#checks li')].map((li) => [li.querySelector('b').textContent, `${li.className} ${li.lastChild.textContent}`])));
    await wait(async () => (await found())['In onda']?.startsWith('ok Rai 1: h264 640x360, decodifica hardware: ') || found(), 'in onda');
    await shot(phone, 'telefono-controllo');
    await phone.evaluate(() => { window.open = (url) => { window.opened = url; }; });
    await phone.getByRole('button', { name: 'Manda su WhatsApp' }).tap();
    const sent = new URL(await phone.evaluate(() => window.opened));
    assert.equal(sent.origin + sent.pathname, 'https://wa.me/');
    assert.match(sent.searchParams.get('text'), /^Streambox \d.*\n(NO|!|ok) [\s\S]*ok In onda: Rai 1/);
    assert.doesNotMatch(sent.searchParams.get('text'), /https?:|127\.0/);
    await phone.getByRole('button', { name: 'Copia il testo' }).tap();
    await phone.getByText('Copiato: ora incollalo').waitFor();
    await phone.getByRole('button', { name: 'Registro' }).tap();
    assert.ok((await phone.locator('#log li.errore').allInnerTexts()).some((t) => t.includes('Bloccato: bloccato (403)')));
    await shot(phone, 'telefono-registro');
    await phone.getByRole('button', { name: 'Registro' }).tap();
  });

  await step('telefono, Assistenza: Esegui prepara la casella; Chiudi finestra solo se davanti c\'è altro', async () => {
    const usable = (name) => phone.getByRole('button', { name }).isEnabled();
    await phone.getByRole('button', { name: 'Torna a Streambox' }).tap();
    await phone.getByText('Seleziona un campo sulla TV').waitFor();
    assert.deepEqual([await usable('Esegui'), await usable('Chiudi finestra'), await usable('Incolla')], [true, false, false]);
    await phone.getByRole('button', { name: 'Esegui' }).tap();
    // Qui non c'è Windows: si dice, e la finestra che compare la fa la prova.
    await phone.getByText('non è disponibile').waitFor();
    await front(false);
    await phone.waitForFunction(() => document.activeElement.id === 'box');
    assert.deepEqual([await usable('Chiudi finestra'), await usable('Incolla'), await phone.locator('#p-help [data-key=enter]').isEnabled()], [true, true, true]);
    await front(true);
    await phone.getByText('Seleziona un campo sulla TV').waitFor();
  });

  await step('telefono, Assistenza: riavviare chiede conferma, e la conferma scade', async () => {
    await phone.getByRole('button', { name: 'Riavvia il PC' }).tap();
    await shot(phone, 'telefono-sicuro');
    await tab('keys'); await tab('help');
    await phone.getByRole('button', { name: 'Riavvia Streambox' }).tap();
    assert.equal(await phone.getByRole('button', { name: 'Riavvia il PC' }).count(), 1);
    await phone.getByRole('button', { name: 'Riavvia Streambox' }).waitFor();
    assert.deepEqual(spent(), []);
    await phone.getByRole('button', { name: 'Riavvia il PC' }).tap();
    await phone.getByRole('button', { name: 'Sicuro?' }).tap();
    await phone.getByText('Windows non ha accettato il riavvio.').waitFor();
    assert.deepEqual(spent(), ['/r /t 1']);
    await phone.getByRole('button', { name: 'Rifai liste e guida' }).tap();
    await phone.getByText('ci vuole qualche minuto').waitFor();
    // Toccata di nuovo, si torna ai tasti.
    await tab('help');
    assert.equal(await phone.locator('#p-keys').isVisible(), true);
  });

  await step('errore nel programma: niente finestre, resta scritto', async () => {
    await app.evaluate(() => { setTimeout(() => { throw new TypeError('guasto di prova'); }, 0); });
    await logged(/ERRORE programma: TypeError: guasto di prova/);
    await tv.evaluate(() => { setTimeout(() => { throw new Error('guasto della pagina'); }, 0); });
    await logged(/ERRORE schermata: Uncaught Error: guasto della pagina/);
  });

  await step('la schermata cade: si ricarica da sola e resta scritto', async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
    await logged(/ERRORE schermata: La schermata si è chiusa \(/);
  });

  await step('nessun indirizzo nel registro', async () => {
    assert.deepEqual(output().split('\n').filter((l) => /https?:\/\/|127\.0\.0\.1|m3u|\.invalid|vietato/.test(l)), []);
    assert.deepEqual(errors.filter((e) => !/guasto della pagina|404|403/.test(e)), []);
    console.log(output().split('\n').map((l) => `     ${l}`).join('\n'));
  });
});
