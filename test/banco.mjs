// Banco delle prove complete: Electron vero, pagina del telefono in un Chrome che imita un S23, canali e siti finti serviti da qui.
// Servono Playwright (non è tra le dipendenze), mpv, ffmpeg e un PC collegato a una rete domestica. Nessun canale vero viene aperto.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, createReadStream, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { _electron, chromium } = require('playwright');
const shots = process.argv[2];
export const linux = process.platform === 'linux';

/** Video di prova di `seconds` secondi, uno per nome. */
function makeVideos(work, seconds) {
  for (const [name, picture] of [['uno', 'testsrc2'], ['due', 'smptebars']]) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `${picture}=size=640x360:rate=25`, '-f', 'lavfi', '-i', 'sine',
      '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-c:a', 'aac', '-hls_time', '2', '-hls_list_size', '0', join(work, `${name}.m3u8`)]);
  }
}

/** `pages(nome, risposta, indirizzo)` serve le pagine finte della prova e restituisce vero se ci ha pensato lei. */
export async function bench({ port, pages, env = () => ({}) }, run) {
  const work = mkdtempSync(join(tmpdir(), 'streambox-'));
  makeVideos(work, 90);
  const web = createServer((req, res) => {
    const name = req.url.slice(1);
    if (pages(name, res, `http://127.0.0.1:${web.address().port}`)) return;
    if (/^\w+\.(m3u8|ts)$/.test(name) && existsSync(join(work, name))) createReadStream(join(work, name)).pipe(res);
    else res.writeHead(404).end();
  }).listen(0, '127.0.0.1');
  await new Promise((r) => web.once('listening', r));
  const site = `http://127.0.0.1:${web.address().port}`;

  // Senza scheda video né audio (Linux di prova) mpv ha bisogno di uscite più semplici.
  let mpvPath = process.env.STREAMBOX_MPV ?? '';
  if (linux && !mpvPath) {
    mpvPath = join(work, 'mpv.sh');
    writeFileSync(mpvPath, '#!/bin/sh\nexec mpv "$@" --vo=x11 --ao=null\n');
    chmodSync(mpvPath, 0o755);
  }

  // Il PC delle prove non si deve spegnere: un comando finto scrive che cosa gli è stato chiesto, e al primo giro rifiuta.
  const off = join(work, 'spento.txt');
  const shutdown = join(work, 'spegni.sh');
  writeFileSync(shutdown, `#!/bin/sh\n[ -f '${off}' ]; r=$?\necho "$@" >> '${off}'\nexit $r\n`);
  chmodSync(shutdown, 0o755);

  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [...(linux ? ['--no-sandbox'] : []), `--user-data-dir=${join(work, 'dati')}`, '.'],
    // Il catalogo vero non si chiama mai: se la prova non ne dà uno finto, non risponde nessuno.
    env: { ...process.env, NODE_OPTIONS: '', STREAMBOX_PORT: String(port), STREAMBOX_MPV: mpvPath, STREAMBOX_CINEMETA: `${site}/manifest.json`, STREAMBOX_PROBE: `${site}/uno.m3u8`, STREAMBOX_TMDB: `${site}/3`, STREAMBOX_SITES: `${site}/sito`, STREAMBOX_SPORTSDB: `${site}/calendario`, STREAMBOX_SHUTDOWN: shutdown,
      // Il browser delle prove è lo stesso Chromium di Playwright, con un profilo a parte.
      STREAMBOX_BROWSER: chromium.executablePath(), STREAMBOX_BROWSER_ARGS: '--no-sandbox --no-proxy-server', ...env(site) },
  });
  let output = '';
  app.process().stdout.on('data', (d) => { output += d; });
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  let failed = false;
  // I passi dipendono l'uno dall'altro: al primo errore ci si ferma.
  const step = async (name, action) => {
    if (failed) return;
    try {
      await action();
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
          if (/"t":"(move|click|hold|scroll)"/.test(data)) window.mouse.push(JSON.parse(data));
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
    const focused = () => tv.evaluate(() => {
      const f = document.activeElement;
      return f?.dataset.tile === '' ? `riquadro ${f.getAttribute('aria-label')}` : f?.textContent || f?.id;
    });
    const focusIs = (name) => wait(async () => { const f = await focused(); return f === name || f; }, `focus atteso su ${name}`);
    const key = (k) => phone.locator(`[data-key="${k}"]`).tap();
    const tab = (t) => phone.locator(`[data-tab="${t}"]`).tap();
    const front = (isFront) => app.evaluate(({ BrowserWindow }, f) => {
      const w = BrowserWindow.getAllWindows()[0];
      if (f) w.focus(); else w.blur();
    }, isFront);
    /** Abbina il telefono con il codice mostrato sulla TV. */
    const pair = async () => {
      await tv.locator('#code').filter({ hasText: /^\d{3} \d{3}$/ }).waitFor();
      await phone.goto(await tv.locator('#url').innerText());
      await phone.locator('#pair-code').fill((await tv.locator('#code').innerText()).replace(' ', ''));
      await phone.getByRole('button', { name: 'Collega' }).tap();
      await phone.getByText('Collegato come Telefono Android').waitFor();
    };
    const windowOpen = () => {
      try { return execFileSync('xdotool', ['search', '--onlyvisible', '--name', 'Streambox video']).toString().trim() !== ''; } catch { return false; }
    };
    const onAir = (name, status = 'In onda') => wait(async () => {
      const now = await tv.locator('#video').innerText().catch(() => '');
      return (now.includes(name) && now.includes(status)) || now;
    }, `in onda ${name}`);
    /** Fotografa tutto lo schermo, finestra del video compresa. */
    const screenshot = (name) => {
      if (linux && shots) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'x11grab', '-video_size', '1920x1080', '-i', process.env.DISPLAY, '-frames:v', '1', join(shots, `${name}.png`)]);
    };
    await run({ app, tv, phone, context, step, wait, shot, screenshot, focused, focusIs, key, tab, front, pair, windowOpen, onAir, site, work, errors, output: () => output,
      spent: () => (existsSync(off) ? readFileSync(off, 'utf8').trim().split('\n') : []) });
  } finally {
    await browser.close();
    await app.close();
    web.close();
    web.closeAllConnections();
  }
  process.exit(failed ? 1 : 0);
}
