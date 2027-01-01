// Prova completa di telecomando, tastiera, canali e Home. Uso: npm run build && node test/e2e.mjs [cartella schermate]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { bench, linux } from './banco.mjs';

let logoRequests = 0;
function pages(name, res, at) {
  if (name === 'lista.m3u') {
    const line = (n, group, url, logo = '') => `#EXTINF:-1 tvg-logo="${logo}" group-title="${group}",${n}\n${url}`;
    res.end(['#EXTM3U',
      line('Prova Uno', 'Nazionali', `${at}/uno.m3u8`, `${at}/logo.svg`), line('Prova Due', 'Nazionali', `#EXTHTTP:{"Origin":"https://tv.example"}\n${at}/due.m3u8|Cookie=giro%3D1`),
      line('Guasto', 'Nazionali', `${at}/manca.m3u8`), line('Però Città', 'Locali', `${at}/uno.m3u8`, `${at}/manca.png`),
      ...Array.from({ length: 3000 }, (_, i) => line(`Riempitivo ${i + 1}`, `Gruppo ${i % 30}`, `${at}/manca.m3u8`)),
    ].join('\n'));
  } else if (name.startsWith('due') && (res.req.headers.origin !== 'https://tv.example' || res.req.headers.cookie !== 'giro=1')) {
    // Canale che risponde solo a chi manda le intestazioni scritte nella lista, anche per ogni pezzo di video.
    res.writeHead(403).end();
  } else if (name === 'logo.svg') {
    // Al primo tentativo manca, come quando il Wi-Fi non è ancora pronto.
    if (logoRequests++ === 0) return res.writeHead(503).end();
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#1f7a4d"/><circle cx="10" cy="5" r="4" fill="#fff"/></svg>');
  } else return false;
  return true;
}

await bench({ port: 8899, pages }, async ({ app, tv, phone, context, step, wait, shot, screenshot, focusIs, key, tab, front, windowOpen, onAir, site, work, errors, output }) => {
  const listUrl = `${site}/lista.m3u`;
  const tvValue = () => tv.locator('#indirizzo').inputValue();
  const valueIs = (v) => wait(async () => { const x = await tvValue(); return x === v || x; }, `campo TV atteso "${v}"`);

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
    await phone.locator('#pair-code').fill(code);
    await phone.getByRole('button', { name: 'Collega' }).tap();
    await phone.getByText('Collegato come Telefono Android').waitFor();
    await focusIs('TV');
    await shot(tv, 'tv-home');
  });

  await step('tenendo premuto il tasto ripete, e si ferma al rilascio', async () => {
    await phone.locator('#p-keys [data-key="down"]').dispatchEvent('pointerdown', { button: 0 });
    await focusIs('Sport');
    await phone.locator('#p-keys [data-key="down"]').dispatchEvent('pointerup', { button: 0 });
    await key('up');
    await focusIs('Film e serie');
    await phone.waitForTimeout(700);
    await focusIs('Film e serie');
    await key('up');
  });

  await step('senza liste la TV porta ad aggiungerne una; il campo compare sul telefono', async () => {
    await key('ok');
    await focusIs('Aggiungi una lista');
    assert.equal(await phone.locator('#box').isDisabled(), true);
    await key('ok');
    await phone.getByText('Scrivi sulla TV: Indirizzo della lista').waitFor();
  });

  const cdp = await context.newCDPSession(phone);
  await step('scrittura: accenti, emoji, correttore, incolla su più righe, modifica in mezzo', async () => {
    await phone.locator('#box').tap();
    await phone.locator('#box').pressSequentially('Perché è così? ', { delay: 5 });
    await cdp.send('Input.insertText', { text: '👍🏽👨‍👩‍👧' });
    await valueIs('Perché è così? 👍🏽👨‍👩‍👧');
    await phone.locator('#box').fill('');
    await cdp.send('Input.imeSetComposition', { text: 'perche', selectionStart: 6, selectionEnd: 6 });
    await valueIs('perche');
    await cdp.send('Input.insertText', { text: 'perché ' });
    await valueIs('perché ');
    await phone.locator('#box').fill('');
    await cdp.send('Input.insertText', { text: 'prima\nseconda' });
    await valueIs('prima seconda');
    await phone.locator('#box').evaluate((b) => b.setSelectionRange(5, 5));
    await phone.locator('#box').pressSequentially(' e poi', { delay: 0 });
    await valueIs('prima e poi seconda');
    assert.equal(await phone.locator('#box').inputValue(), 'prima e poi seconda');
  });

  await step('scrittura sulla TV riportata sul telefono; limite del campo rispettato', async () => {
    await tv.locator('#indirizzo').fill('dalla TV');
    await wait(async () => (await phone.locator('#box').inputValue()) === 'dalla TV', 'casella telefono');
    await phone.locator('#box').fill('x'.repeat(1999) + '😀');
    await valueIs('x'.repeat(1999));
    await wait(async () => (await phone.locator('#box').inputValue()).length === 1999, 'casella telefono tagliata');
  });

  await step('telefono addormentato mentre si scrive: al risveglio si ricollega e recupera il testo', async () => {
    await phone.locator('#box').fill('http://127.0.0.1:1/niente');
    await valueIs('http://127.0.0.1:1/niente');
    await phone.evaluate(() => { for (const s of window.sockets) s.frozen = true; });
    await phone.locator('#box').fill('scritto nel sonno');
    await phone.waitForTimeout(300);
    assert.equal(await tvValue(), 'http://127.0.0.1:1/niente');
    await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await valueIs('scritto nel sonno');
    assert.equal(await phone.evaluate(() => window.sockets.length), 2);
  });

  await step('lista irraggiungibile: messaggio; lista buona: aggiunta con Invio del telefono', async () => {
    await phone.locator('#box').fill('http://127.0.0.1:1/niente');
    await phone.locator('#box').press('Enter');
    await tv.getByText('Indirizzo non raggiungibile').waitFor();
    await phone.locator('#box').fill(listUrl);
    await phone.locator('#box').press('Enter');
    await tv.getByText('Lista aggiunta.').waitFor();
    await tv.getByText('3004 canali').waitFor();
    await focusIs('Indietro');
    await shot(tv, 'tv-liste');
  });

  const row = () => tv.evaluate(() => document.activeElement?.closest('.riga')?.querySelector('.nome')?.textContent ?? document.activeElement?.id);
  const rowIs = (name) => wait(async () => { const r = await row(); return r === name || r; }, `riga attesa ${name}`);
  /** Dalla prima riga: in alto, il pulsante, e di nuovo sul canale di prima; poi eventuali frecce e OK. */
  const star = async (from, ...moves) => {
    for (const k of ['up', 'right']) await key(k);
    await focusIs('Scegli preferiti');
    await key('ok');
    await rowIs(from);
    for (const k of [...moves, 'ok']) await key(k);
  };
  await step('elenco: gruppi, loghi, scorrimento lungo con poche righe nel documento', async () => {
    await key('back');
    await focusIs('Aggiungi una lista').catch(() => {});
    await tv.locator('#canali-pieno').waitFor();
    await tv.evaluate(() => document.querySelector('.canale').focus());
    await rowIs('Prova Uno');
    await wait(() => tv.evaluate(() => document.querySelector('.canale .targa img')?.naturalWidth > 0), 'logo');
    await wait(() => tv.evaluate(() => [...document.querySelectorAll('.riga')].some((r) => r.textContent.includes('Però') && r.querySelector('.targa.testo'))), 'iniziali al posto del logo guasto');
    await shot(tv, 'tv-canali');
    // Griglia: a destra fino al bordo, giù di una riga, e ritorno.
    for (const k of ['right', 'right', 'right', 'right', 'down', 'left']) await key(k);
    await rowIs('Riempitivo 3');
    for (const k of ['left', 'left', 'up']) await key(k);
    await rowIs('Prova Uno');
    await phone.locator('#p-keys [data-key="down"]').dispatchEvent('pointerdown', { button: 0 });
    await phone.waitForTimeout(2500);
    await phone.locator('#p-keys [data-key="down"]').dispatchEvent('pointerup', { button: 0 });
    await phone.waitForTimeout(100);
    const seen = await tv.evaluate(() => {
      const r = document.activeElement.getBoundingClientRect();
      const box = document.querySelector('#elenco').getBoundingClientRect();
      return { index: Number(document.activeElement.dataset.row), inside: r.top >= box.top - 1 && r.bottom <= box.bottom + 1, rows: document.querySelectorAll('.riga').length };
    });
    assert.ok(seen.index > 40 && seen.index % 4 === 0 && seen.inside && seen.rows <= 48, JSON.stringify(seen));
    await key('left');
    await focusIs('Tutti');
    for (const k of ['down', 'down']) await key(k);
    await focusIs('Nazionali');
    assert.equal(await tv.locator('.riga').count(), 3);
    await key('right');
    await rowIs('Prova Uno');
  });

  await step('«Scegli preferiti»: OK mette la stella, Indietro finisce; ricerca senza accenti dal telefono', async () => {
    await star('Prova Uno', 'right');
    await rowIs('Prova Due');
    await wait(async () => (await tv.locator('.stella.on').count()) === 1, 'stella accesa');
    await shot(tv, 'tv-scegli-preferiti');
    await key('back');
    await rowIs('Prova Due');
    assert.equal(await tv.locator('#scegli-preferiti').innerText(), 'Scegli preferiti');
    for (const k of ['left', 'left', 'up']) await key(k);
    await focusIs('Preferiti');
    assert.equal(await tv.locator('.riga').count(), 1);
    await key('right');
    await rowIs('Prova Due');
    await key('up');
    await phone.getByText('Scrivi sulla TV: Cerca un canale').waitFor();
    await phone.locator('#box').fill('citta pero');
    await wait(async () => (await tv.locator('.riga').allInnerTexts()).join().includes('Però Città'), 'ricerca');
    assert.equal(await tv.locator('.riga').count(), 1);
    await shot(tv, 'tv-ricerca');
    await phone.locator('#box').fill('prova');
    await wait(async () => (await tv.locator('.riga').count()) === 2, 'due risultati');
    await phone.locator('#box').press('Enter');
    await rowIs('Prova Uno');
  });

  const tint = () => tv.evaluate(() => document.getElementById('sfondo').style.backgroundColor);
  await step('OK apre il canale in mpv, le frecce sfogliano senza cambiarlo, OK lo cambia, la pausa funziona', async () => {
    await key('ok');
    await onAir('Prova Uno');
    await phone.getByText('Prova Uno: su e giù sfogliano la guida, OK cambia canale').waitFor();
    if (linux) await wait(windowOpen, 'finestra video');
    await wait(async () => /^oklch\(0\.4 0\.\d+ 15\d/.test(await tint()) || tint(), 'sfondo del verde del logo');
    screenshot('video-uno');
    await key('playPause');
    await key('playPause');
    const browsing = (name) => wait(async () => (await tv.locator('#video-guida li.scelta').innerText()).includes(name), `guida su ${name}`);
    await key('down');
    await browsing('Prova Due');
    await phone.waitForTimeout(700);
    await onAir('Prova Uno');
    screenshot('video-guida');
    await key('back');
    await tv.locator('#video-guida').waitFor({ state: 'hidden' });
    await onAir('Prova Uno');
    await key('down');
    await browsing('Prova Due');
    await key('ok');
    await onAir('Prova Due');
    await tv.locator('#video-guida').waitFor({ state: 'hidden' });
    screenshot('video-due');
    for (const k of ['up', 'ok']) await key(k);
    await onAir('Prova Uno');
  });

  await step('tastiera fisica con la finestra del video in primo piano', async () => {
    if (!linux) return;
    const press = (k) => execFileSync('xdotool', ['search', '--onlyvisible', '--name', 'Streambox video', 'windowfocus', '--sync', 'key', k]);
    press('Down');
    await tv.locator('#video-guida li.scelta').getByText('Prova Due').waitFor();
    press('Return');
    await onAir('Prova Due');
    press('Escape');
    await rowIs('Prova Due');
    await key('ok');
    await onAir('Prova Due');
    for (const k of ['up', 'ok']) await key(k);
    await onAir('Prova Uno');
  });

  await step('Indietro torna alla lista sul canale guardato e la finestra video sparisce', async () => {
    await key('back');
    await rowIs('Prova Uno');
    assert.equal(await tint(), '');
    if (linux) await wait(() => !windowOpen(), 'finestra video chiusa');
    await phone.getByText('Seleziona un campo sulla TV').waitFor();
  });

  await step('canale guasto: messaggio, elenco ancora usabile, il canale dopo si apre', async () => {
    await tv.evaluate(() => document.querySelector('[data-category="gruppo:Nazionali"]').focus());
    for (const k of ['right', 'right', 'right']) await key(k);
    await rowIs('Guasto');
    await key('ok');
    await tv.getByText('«Guasto» non è disponibile').waitFor();
    await shot(tv, 'tv-guasto');
    await rowIs('Guasto');
    await star('Guasto');
    for (const k of ['back', 'left', 'ok']) await key(k);
    await onAir('Prova Due');
  });

  await step('mpv caduto mentre si guarda: si torna alla lista e si può riaprire', async () => {
    if (!linux) return;
    execFileSync('pkill', ['-9', '-f', `input-ipc-server=${work}/dati/`]);
    await rowIs('Prova Due');
    await key('ok');
    await onAir('Prova Due');
  });

  await step('mpv piantato con il video davanti: viene chiuso da solo, e i canali ripartono', async () => {
    if (!linux) return;
    execFileSync('pkill', ['-STOP', '-f', `input-ipc-server=${work}/dati/`]);
    await key('back');
    await rowIs('Prova Due');
    await phone.waitForTimeout(8000);
    await wait(() => !windowOpen(), 'finestra video chiusa');
    await key('ok');
    await onAir('Prova Due');
  });

  await step('Home mentre si guarda: video chiuso e menu', async () => {
    await key('home');
    await focusIs('TV');
    if (linux) await wait(() => !windowOpen(), 'finestra video chiusa');
  });

  const awake = () => app.evaluate(({ powerSaveBlocker }) => Array.from({ length: 99 }, (_, i) => i).some((i) => powerSaveBlocker.isStarted(i)));
  await step('Home: i preferiti ci sono, la cornice segue il focus, un canale guasto dà il messaggio qui', async () => {
    assert.equal(await awake(), false, 'senza video il PC può riposare');
    await key('right');
    await focusIs('riquadro Prova Due');
    await key('right');
    await focusIs('riquadro Guasto');
    await wait(async () => (await tv.locator('#home-nome').innerText()) === 'Guasto', 'nome grande');
    await wait(() => tv.evaluate(() => {
      const [a, f] = [document.getElementById('anello'), document.activeElement].map((e) => e.getBoundingClientRect());
      const off = [a.left + a.width / 2 - f.left - f.width / 2, a.top + a.height / 2 - f.top - f.height / 2].map(Math.abs);
      return Math.max(...off) < 2 || off;
    }), 'cornice sul riquadro');
    await key('ok');
    await tv.locator('#home-stato').getByText('«Guasto» non è disponibile').waitFor();
    await focusIs('riquadro Guasto');
    await shot(tv, 'tv-home-guasto');
  });

  await step('dalla Home: video, PC sveglio, ritorno al riquadro e canale tra i recenti', async () => {
    await key('left');
    await focusIs('riquadro Prova Due');
    assert.equal(await tv.locator('#home-stato').innerText(), 'Premi OK per guardare');
    await key('ok');
    await onAir('Prova Due');
    assert.equal(await tv.locator('#attesa').isHidden(), true);
    assert.equal(await awake(), true);
    await phone.waitForTimeout(20_300);
    await key('back');
    await focusIs('riquadro Prova Due');
    assert.equal(await awake(), false);
    await tv.locator('#fila-recenti').getByRole('button', { name: 'Prova Due' }).waitFor();
    await key('down');
    await wait(() => tv.evaluate(() => document.getElementById('fila-recenti').contains(document.activeElement)), 'fila dei recenti');
    await tv.waitForTimeout(400);
    await shot(tv, 'tv-home-piena');
    await key('up');
    await key('left');
    await focusIs('TV');
  });

  await step('altra finestra davanti: Invia e touchpad; Home riporta davanti Streambox', async () => {
    await front(false);
    await phone.getByText('Scrivi nella finestra aperta sul PC').waitFor();
    await tab('touchpad');
    const area = await phone.locator('#touchpad').boundingBox();
    const [x, y] = [area.x + 60, area.y + 60];
    const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    const mouse = async () => { await phone.waitForTimeout(80); return phone.evaluate(() => window.mouse.splice(0)); };
    await touch('touchStart', { x, y });
    for (let i = 1; i <= 10; i++) await touch('touchMove', { x: x + i * 10, y: y + i * 5 });
    await touch('touchEnd');
    const moves = await mouse();
    assert.ok(moves.length > 0 && moves.every((m) => m.t === 'move'), JSON.stringify(moves));
    await phone.locator('#touchpad').tap();
    assert.deepEqual(await mouse(), [{ t: 'click', button: 'left' }]);
    await phone.getByRole('button', { name: 'Clic destro' }).tap();
    assert.deepEqual(await mouse(), [{ t: 'click', button: 'right' }]);

    // Due dita: scorrono; se toccano e basta, clic destro.
    const two = (dy) => [{ x, y: y + dy, id: 0 }, { x: x + 60, y: y + dy, id: 1 }];
    await touch('touchStart', ...two(0));
    for (let i = 1; i <= 10; i++) await touch('touchMove', ...two(i * 8));
    await touch('touchEnd');
    const scrolls = await mouse();
    assert.ok(scrolls.length > 0 && scrolls.every((m) => m.t === 'scroll' && m.dy > 0 && m.dx === 0), JSON.stringify(scrolls));
    await touch('touchStart', ...two(0));
    await touch('touchEnd');
    assert.deepEqual(await mouse(), [{ t: 'click', button: 'right' }]);

    // Dito fermo e poi mosso: trascina, e alla fine rilascia.
    await touch('touchStart', { x, y });
    await phone.waitForTimeout(550);
    await touch('touchMove', { x: x + 40, y });
    await phone.waitForTimeout(60);
    await touch('touchEnd');
    const drag = await mouse();
    assert.deepEqual([drag[0], drag.at(-1)], [{ t: 'hold', down: true }, { t: 'hold', down: false }]);
    assert.ok(drag.some((m) => m.t === 'move') && !drag.some((m) => m.t === 'click'), JSON.stringify(drag));
    await shot(phone, 'telefono-touchpad');

    await tab('keyboard');
    assert.equal(await phone.locator('#pc-keys [data-key="escape"]').isEnabled(), true);
    await phone.locator('#box').fill('bozza');
    await phone.getByRole('button', { name: 'Invia' }).tap();
    await phone.getByText(linux ? 'non è disponibile' : 'Inviato.').waitFor();
    await tab('keys');
    await key('home');
    await phone.getByText('Seleziona un campo sulla TV').waitFor();
  });

  await step('testo nascosto: casella a pallini, niente resta in chiaro', async () => {
    await front(false);
    await tab('keyboard');
    await phone.getByRole('button', { name: 'Nascondi' }).tap();
    assert.equal(await phone.locator('#secret').getAttribute('type'), 'password');
    await phone.locator('#secret').fill('segreto');
    await shot(phone, 'telefono-nascosto');
    await phone.getByRole('button', { name: 'Nascondi' }).tap();
    assert.deepEqual(await phone.evaluate(() => [document.querySelector('#box').value, document.querySelector('#secret').value]), ['', '']);
    await tab('keys');
    await key('home');
    await phone.getByText('Seleziona un campo sulla TV').waitFor();
    assert.equal(await phone.locator('#hide').isHidden(), true);
  });

  await step('nome del telefono cambiato: vale subito, sulla TV e dopo aver ricaricato', async () => {
    await tab('help');
    await phone.getByRole('button', { name: 'Cambia nome' }).tap();
    await phone.locator('#name').fill('S23 di prova');
    await shot(phone, 'telefono-nome');
    await phone.getByRole('button', { name: 'Salva' }).tap();
    await phone.getByText('Collegato come S23 di prova').waitFor();
    await tv.locator('#lista').getByText('S23 di prova').waitFor({ state: 'attached' });
    await phone.reload();
    await phone.getByText('Collegato come S23 di prova').waitFor();
  });

  await step('un minuto senza telefoni: la TV mostra il codice, e torna alla Home se se ne collega uno già abbinato', async () => {
    const address = phone.url();
    await tv.clock.install();
    await tv.reload();
    await tv.locator('#home').waitFor();
    await phone.getByText('Collegato come').waitFor();
    await tv.clock.runFor(61_000);
    await tv.locator('#home').waitFor();
    await phone.goto('about:blank');
    await tv.reload();
    await tv.locator('#home').waitFor();
    await tv.clock.runFor(61_000);
    await tv.locator('#telefoni').waitFor();
    await tv.locator('#code').getByText(/^\d{3} \d{3}$/).waitFor();
    await focusIs('Indietro');
    await phone.waitForTimeout(600);
    await shot(tv, 'tv-nessun-telefono');
    await phone.goto(address);
    await phone.getByText('Collegato come').waitFor();
    await tv.locator('#home').waitFor();
    await focusIs('TV').catch(() => tv.evaluate(() => document.querySelector('#apri-tv').focus()));
  });

  await step('TV introvabile: dopo un po\' il telefono dice che cosa fare, e al ritorno si ricollega', async () => {
    let unreachable = true;
    await phone.clock.install();
    await phone.routeWebSocket(/\/ws$/, (ws) => { if (unreachable) ws.close(); else ws.connectToServer(); });
    await phone.reload();
    await phone.getByText('Collegamento alla TV…').waitFor();
    await phone.clock.runFor(21_000);
    await phone.getByText('Non trovo la TV. Riaccendi').waitFor();
    await shot(phone, 'telefono-senza-tv');
    unreachable = false;
    await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await phone.getByText('Collegato come').waitFor();
  });

  /** Rimuovi vuole due OK, non attaccati. */
  const sure = async () => {
    await key('ok');
    await focusIs('Sicuro? Premi ancora OK');
    await phone.waitForTimeout(450);
    await key('ok');
  };
  await step('tolta la lista non restano canali; tolto il telefono non comanda più', async () => {
    await key('ok');
    await tv.locator('#canali').waitFor();
    await tv.evaluate(() => document.querySelector('#apri-liste').focus());
    await key('ok');
    await tv.locator('#liste').waitFor();
    await tv.evaluate(() => document.querySelector('[data-action="rimuovi"]').focus());
    await sure();
    await focusIs('Indietro');
    await key('back');
    await focusIs('Aggiungi una lista');
    await key('back');
    await focusIs('TV');
    await tv.evaluate(() => document.querySelector('#apri-impostazioni').focus());
    await key('ok');
    await tv.locator('#impostazioni').waitFor();
    await tv.evaluate(() => [...document.querySelectorAll('#impostazioni-voci button')].find((b) => b.textContent === 'Collega o rimuovi').focus());
    await key('ok');
    await focusIs('Indietro');
    await key('up');
    await focusIs('Rimuovi');
    await sure();
    await phone.getByText('Telefono non abbinato').waitFor();
    await phone.reload();
    await phone.getByText('Telefono non abbinato').waitFor();
  });

  await step('decodifica riportata nel registro, senza indirizzi; nessun errore nelle pagine', async () => {
    assert.match(output(), /in onda, h264 640x360, decodifica hardware: \w+/);
    assert.doesNotMatch(output(), /127\.0\.0\.1|m3u/);
    assert.deepEqual(errors.filter((e) => !/404|503/.test(e)), []);
  });
});
