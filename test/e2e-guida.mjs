// Prova completa del palinsesto: elenco canali, Home e Guida TV. Uso: npm run build && node test/e2e-guida.mjs [cartella schermate]
import assert from 'node:assert/strict';
import { bench } from './banco.mjs';

const NAMES = ['Rai 1', 'Rai 2', 'Senza Guida', 'Canale 5', 'La7', ...Array.from({ length: 100 }, (_, i) => `Canale ${i + 10}`)];
const MINUTE = 60_000;
/** Mezz'ora fa, poi un programma ogni 60 minuti (45 su Rai 2), con titoli corti e lunghissimi. */
function guideFor(channels) {
  const titles = ['L\'Eredità', 'Tg1', 'Un titolo lunghissimo che non può stare in un riquadro solo, nemmeno sulla TV più larga', 'Affari tuoi', 'Il lupo e il leone', 'Che tempo fa'];
  const start = Math.floor(Date.now() / MINUTE) * MINUTE - 30 * MINUTE;
  return Object.fromEntries(channels.filter((c) => c.name !== 'Senza Guida').map((c, n) => {
    const long = c.name === 'Rai 2' ? 45 : 60;
    return [c.id, Array.from({ length: 12 }, (_, i) => ({
      start: start + i * long * MINUTE, end: start + (i + 1) * long * MINUTE, title: titles[(i + n) % titles.length], note: i % 2 ? 'Intrattenimento' : '',
      description: 'Il popolare gioco a premi condotto da Marco Liorni: sette concorrenti si sfidano tra parole, date e indovinelli, e chi arriva in fondo prova a vincere il montepremi con la ghigliottina. '.repeat(1 + n % 3).trim(),
    }))];
  }));
}

/** Il palinsesto che l'app scarica da sé: finché è chiuso le prove usano quello qui sopra. */
let open = false;
function listings() {
  const stamp = (t) => `${new Date(t).toISOString().slice(0, 19).replace(/\D/g, '')} +0000`;
  const start = Math.floor(Date.now() / MINUTE) * MINUTE - 30 * MINUTE;
  const shows = { 'Rai 1': ['L\'Eredità', 'Tg1', 'Affari tuoi'], 'Rai 2': ['Tg2', 'Un titolo lunghissimo che non può stare in una riga sola, nemmeno sulla TV più larga che ci sia'], 'Canale 5': ['Striscia', 'Il film della sera'] };
  return `<tv>${Object.keys(shows).map((c) => `<channel id="${c}"><display-name>${c}</display-name></channel>`).join('')}${Object.entries(shows).flatMap(([c, titles]) => titles.map((t, i) => `<programme start="${stamp(start + i * 60 * MINUTE)}" stop="${stamp(start + (i + 1) * 60 * MINUTE)}" channel="${c}"><title>${t}</title></programme>`)).join('')}</tv>`;
}

const pages = (name, res, at) => {
  if (name === 'palinsesto' && open) { res.end(listings()); return true; }
  if (name === 'lista.m3u') res.end(['#EXTM3U', ...NAMES.map((n) => `#EXTINF:-1 group-title="Principali",${n}\n${at}/${n === 'La7' ? 'manca' : 'uno'}.m3u8`)].join('\n'));
  else return false;
  return true;
};

await bench({ port: 8811, pages }, async ({ app, tv, phone, step, wait, shot, screenshot, focusIs, key, pair, onAir, site, errors }) => {
  const send = async () => {
    const guide = guideFor((await tv.evaluate(() => window.streambox.getLibrary())).channels);
    await app.evaluate(({ BrowserWindow }, g) => BrowserWindow.getAllWindows()[0].webContents.send('guide', g), guide);
  };
  const text = (id) => tv.locator(`#${id}`).innerText();
  const textIs = (id, part) => wait(async () => { const t = await text(id); return t.includes(part) || t; }, `${id} con «${part}»`);
  /** Il canale della riga scelta nella guida, e una sola cosa a fuoco. */
  const lineIs = (name) => wait(() => tv.evaluate((n) => {
    const now = document.activeElement?.closest('.guida-riga')?.querySelector('.nome')?.textContent;
    return now === n || String(now);
  }, name), `riga della guida ${name}`);

  await step('elenco canali: programma sotto il nome, adesso e dopo del canale scelto', async () => {
    // Le proporzioni di una TV: senza gestore di finestre lo schermo intero non le prende.
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setFullScreen(false); w.setBounds({ x: 0, y: 0, width: 1920, height: 1080 }); });
    await pair();
    await tv.evaluate((u) => window.streambox.addList(u, 'tv'), `${site}/lista.m3u`);
    await focusIs('TV');
    await key('ok');
    assert.equal(await tv.locator('#apri-guida').isHidden(), true, 'senza palinsesto niente pulsante');
    assert.equal(await tv.locator('#canali-adesso').isHidden(), true);
    await send();
    await tv.locator('#apri-guida').waitFor();
    await tv.evaluate(() => document.querySelector('.canale').focus());
    await textIs('adesso-nome', 'L\'Eredità');
    await textIs('dopo-nome', 'Tg1');
    await textIs('dopo-ora', 'Dopo, alle');
    await shot(tv, 'guida-canali');
    for (const k of ['right', 'right']) await key(k);
    await textIs('adesso-nome', 'Senza Guida');
    assert.equal(await tv.locator('#adesso-dopo').isHidden(), true);
    await key('up');
  });

  await step('Guida TV: righe allineate alla stessa ora, avanti e indietro, mai due focus', async () => {
    // Dalla casella di ricerca, con le frecce come dal divano.
    await key('right');
    await focusIs('Guida');
    await key('ok');
    await lineIs('Rai 1');
    await textIs('guida-ora', 'Adesso');
    await textIs('guida-nome', 'L\'Eredità');
    await textIs('guida-nota', 'Rai 1 · Adesso, fino alle');
    await tv.waitForTimeout(300);
    await shot(tv, 'guida-adesso');
    await key('right');
    await textIs('guida-nome', 'Tg1');
    await textIs('guida-ora', 'lle ');
    await key('down');
    await lineIs('Rai 2');
    await tv.waitForTimeout(250);
    await shot(tv, 'guida-dopo');
    // «Senza Guida» non c'è.
    await key('down');
    await lineIs('Canale 5');
    await key('left');
    await textIs('guida-ora', 'Adesso');
    for (let i = 0; i < 30; i++) await key('down');
    const seen = await tv.evaluate(() => {
      const [r, b] = [document.activeElement, document.querySelector('#guida-elenco')].map((e) => e.getBoundingClientRect());
      return { inside: r.top >= b.top - 1 && r.bottom <= b.bottom + 1, rows: document.querySelectorAll('.guida-riga').length };
    });
    assert.ok(seen.inside && seen.rows <= 10, JSON.stringify(seen));
    await shot(tv, 'guida-in-fondo');
  });

  await step('dalla guida: OK apre il canale e Indietro riporta alla sua riga; guasto col messaggio; poi alla TV', async () => {
    for (let i = 0; i < 33; i++) await key('up');
    await lineIs('Rai 1');
    await key('ok');
    await onAir('Rai 1');
    await textIs('video-titolo', 'L\'Eredità, fino alle').catch(async () => { throw new Error(await tv.locator('#video').innerHTML()); });
    await key('back');
    await lineIs('Rai 1');
    await key('right');
    await textIs('guida-nome', 'Tg1');
    await key('ok');
    await onAir('Rai 1');
    await key('back');
    await lineIs('Rai 1');
    await textIs('guida-nome', 'Tg1');
    await textIs('guida-nota', 'Rai 1 · Alle');
    await key('left');
    await textIs('guida-ora', 'Adesso');
    for (let i = 0; i < 3; i++) await key('down');
    await lineIs('La7');
    await key('ok');
    await textIs('guida-messaggio', '«La7» non è disponibile');
    await lineIs('La7');
    await key('back');
    await focusIs('Guida');
    await key('down');
    await wait(() => tv.evaluate(() => document.activeElement.classList.contains('canale')), 'dalla barra si scende sui canali');
  });

  await step('Home: che cosa c\'è adesso, e il minuto dopo non sposta il focus', async () => {
    await key('home');
    await key('right');
    await focusIs('riquadro Rai 1');
    await textIs('home-stato', 'Adesso: L\'Eredità');
    await textIs('home-stato', 'fino alle');
    await tv.waitForTimeout(500);
    await shot(tv, 'guida-home');
    await send();
    await focusIs('riquadro Rai 1');
  });

  await step('stile Televideo', async () => {
    await tv.evaluate(() => { document.documentElement.dataset.stile = 'televideo'; });
    await key('home');
    await tv.waitForTimeout(200);
    await shot(tv, 'guida-tele-home');
    await key('ok');
    await tv.locator('#canali').waitFor();
    for (const k of ['down', 'down']) await key(k);
    await tv.waitForTimeout(300);
    await shot(tv, 'guida-tele-canali');
    await tv.evaluate(() => document.querySelector('#apri-guida').click());
    await tv.waitForTimeout(200);
    await shot(tv, 'guida-tele-adesso');
  });

  await step('sopra il video si scorre la guida: canali con su e giù, ore con sinistra e destra; il canale resta', async () => {
    const rowIs = (...parts) => wait(async () => { const t = await tv.locator('#video-guida li.scelta').innerText(); return parts.every((p) => t.includes(p)) || t; }, `guida: ${parts.join(' ')}`);
    await tv.evaluate(() => { document.documentElement.dataset.stile = 'carosello'; });
    open = true;
    await phone.evaluate(() => document.querySelector('[data-repair=lists]').click());
    await wait(async () => (await tv.evaluate(async () => JSON.stringify(await window.streambox.getGuide()))).includes('Striscia'), 'palinsesto scaricato');
    await key('home');
    await tv.locator('#home').waitFor();
    await tv.evaluate(() => document.querySelector('#apri-tv').click());
    await tv.locator('.canale').first().waitFor();
    await tv.evaluate(() => document.querySelector('.canale').focus());
    await key('ok');
    await onAir('Rai 1');
    await tv.waitForTimeout(700);
    screenshot('video-fascia');
    await key('right');
    await rowIs('1   Rai 1', 'Tg1');
    await textIs('video-guida-ora', 'lle ');
    await key('left');
    await rowIs('L\'Eredità');
    await textIs('video-guida-ora', 'Adesso');
    await key('down');
    await rowIs('2   Rai 2', 'Tg2');
    await tv.waitForTimeout(400);
    screenshot('video-guida');
    await shot(tv, 'video-guida-app');
    await key('right');
    await rowIs('Un titolo lunghissimo');
    for (const k of ['down', 'down']) await key(k);
    await rowIs('4   Canale 5', 'Il film della sera');
    await tv.waitForTimeout(400);
    screenshot('video-guida-dopo');
    await onAir('Rai 1');
    // Lasciata stare si chiude da sola, e si resta dove si era.
    await tv.waitForTimeout(8500);
    assert.equal(await tv.locator('#video-guida').isVisible(), false);
    await onAir('Rai 1');
    for (const k of ['down', 'ok']) await key(k);
    await onAir('Rai 2');
    await key('back');
  });

  await step('nessun errore nelle pagine', () => assert.deepEqual(errors.filter((e) => !/404|503/.test(e)), []));
});
