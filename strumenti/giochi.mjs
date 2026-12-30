// Scarica RetroArch e gli emulatori nella cartella "retroarch" di Streambox e prepara la cartella "giochi". Non installa nulla:
// Windows non cambia, e per togliere tutto basta cancellare le due cartelle. Giochi e BIOS non li scarica: quelli li mette Riccardo.
// Rilanciato, aggiorna RetroArch e gli emulatori; giochi e salvataggi non li tocca.
// Uso: npm run giochi
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CONSOLE_IDS, CONSOLES } from '../src/shared/consoles.ts';
import { CORES } from '../src/main/retroarch.ts';

const SITE = 'https://buildbot.libretro.com';
const root = join(import.meta.dirname, '..');
const current = join(root, 'retroarch');
const work = join(root, 'retroarch.nuovo');
const old = join(root, 'retroarch.vecchio');
const games = join(root, 'giochi');
const bios = join(games, 'BIOS');

const stop = (message) => { console.log(message); process.exit(1); };
if (process.platform !== 'win32') stop('Questo strumento serve solo su Windows.');

/** Il tar di Windows apre anche .7z e .zip. */
function extract(archive, folder, ...options) {
  mkdirSync(folder, { recursive: true });
  return spawnSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', folder, ...options], { stdio: 'ignore' }).status === 0;
}

async function get(url, file) {
  const answer = await fetch(SITE + url).catch(() => null);
  if (!answer?.ok) return false;
  return pipeline(Readable.fromWeb(answer.body), createWriteStream(file)).then(() => true, () => false);
}

for (const dir of [work, old]) rmSync(dir, { recursive: true, force: true });
mkdirSync(work);

const page = await fetch(`${SITE}/stable/`).then((r) => (r.ok ? r.text() : ''), () => '');
const version = [...page.matchAll(/\/stable\/(\d+(?:\.\d+)+)\//g)].map((m) => m[1]).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
if (!version) stop('Il sito di RetroArch non risponde. Riprova più tardi.');

console.log(`Scarico RetroArch ${version}, circa 200 MB...`);
const archive = join(work, 'retroarch.7z');
if (!await get(`/stable/${version}/windows/x86_64/RetroArch.7z`, archive)) stop('Lo scaricamento si è interrotto. Riprova più tardi.');
console.log('Estraggo...');
if (!extract(archive, work) || !existsSync(join(work, 'RetroArch-Win64', 'retroarch.exe'))) stop('L\'estrazione non è riuscita. Non cambio nulla.');

const cores = join(work, 'RetroArch-Win64', 'cores');
const failed = [];
await Promise.all(CONSOLE_IDS.map(async (id) => {
  const file = `${CORES[id].core}_libretro.dll`;
  const zip = join(work, `${file}.zip`);
  const ok = await get(`/nightly/windows/x86_64/latest/${file}.zip`, zip) && extract(zip, cores) && existsSync(join(cores, file));
  console.log(`${ok ? 'ok  ' : 'NO  '}${CONSOLES[id].name}`);
  if (!ok) failed.push(CONSOLES[id].name);
}));

try {
  if (existsSync(current)) renameSync(current, old);
} catch {
  stop('RetroArch è aperto: chiudi il gioco e riprova.');
}
try {
  renameSync(join(work, 'RetroArch-Win64'), current);
} catch (error) {
  if (existsSync(old)) renameSync(old, current);
  stop(`Non riesco a mettere al suo posto il RetroArch nuovo (${error.code}). Rimesso quello di prima.`);
}

for (const id of CONSOLE_IDS) mkdirSync(join(games, CONSOLES[id].name), { recursive: true });
for (const dir of ['pcsx2/bios', 'dc']) mkdirSync(join(bios, dir), { recursive: true });
// Caratteri e tabelle dell'emulatore PSP, distribuiti insieme a lui.
const psp = join(work, 'psp.zip');
if (!await get('/assets/system/PPSSPP.zip', psp) || !extract(psp, bios)) failed.push('file di supporto della PSP');
for (const dir of [work, old]) rmSync(dir, { recursive: true, force: true });

console.log(`\nI giochi vanno in ${games}, ognuno nella cartella della sua console.`);
console.log(`BIOS della PlayStation 2 (obbligatorio): ${join(bios, 'pcsx2', 'bios')}`);
console.log(`BIOS della PlayStation (consigliato): ${bios}`);
console.log(`BIOS del Dreamcast (consigliato): ${join(bios, 'dc')}`);
if (failed.length > 0) stop(`\nNon scaricati: ${failed.join(', ')}. Rilancia più tardi.`);
