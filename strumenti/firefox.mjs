// Scarica Firefox ESR in italiano e lo mette nella cartella "firefox" di Streambox. Non lo installa: Windows non cambia, e per
// toglierlo basta cancellare la cartella. Rilanciato, lo aggiorna se ne è uscito uno nuovo. Streambox lo fa da solo, quando nessuno guarda.
// Uso: npm run firefox
import { createWriteStream, existsSync, readFileSync, renameSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { folder, succeeds } from './comune.mjs';

const root = process.argv.some((a) => a.startsWith('--cartella=')) ? join(folder, '..') : join(import.meta.dirname, '..');
const current = join(root, 'firefox');
const work = join(root, 'firefox.nuovo');
const old = join(root, 'firefox.vecchio');
const info = join(current, 'application.ini');

const stop = (message) => { console.log(message); process.exit(1); };
/** Da qui in poi, fino al prossimo controllo, va bene quello che c'è. */
const checked = () => utimesSync(info, new Date(), new Date());

if (process.platform !== 'win32') stop('Questo strumento serve solo su Windows.');

const answer = await fetch('https://product-details.mozilla.org/1.0/firefox_versions.json').catch(() => null);
const version = answer?.ok ? (await answer.json()).FIREFOX_ESR : null;
if (!/^[\d.]+esr$/.test(version ?? '')) stop('Il sito di Mozilla non risponde. Riprova più tardi.');
const installed = existsSync(info) ? /^Version=(.+)$/m.exec(readFileSync(info, 'utf8'))?.[1].trim() : null;
if (`${installed}esr` === version) {
  checked();
  console.log(`Firefox ${installed} è già l'ultimo.`);
  process.exit(0);
}

for (const dir of [work, old]) rmSync(dir, { recursive: true, force: true });
const installer = join(root, 'firefox-scaricato.exe');
console.log(`Scarico Firefox ${version}, circa 90 MB...`);
const file = await fetch(`https://releases.mozilla.org/pub/firefox/releases/${version}/win64/it/${encodeURIComponent(`Firefox Setup ${version}.exe`)}`).catch(() => null);
if (!file?.ok) stop('Lo scaricamento non è partito. Riprova più tardi.');
await pipeline(Readable.fromWeb(file.body), createWriteStream(installer)).catch(() => stop('Lo scaricamento si è interrotto. Riprova più tardi.'));

// La firma digitale dice che il file è proprio di Mozilla e che non è stato cambiato per strada.
const path = installer.replaceAll("'", "''");
const signed = await succeeds('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  `$s = Get-AuthenticodeSignature -LiteralPath '${path}'; if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match 'O=Mozilla Corporation') { exit 0 } else { exit 1 }`], 60_000);
if (!signed) {
  rmSync(installer, { force: true });
  stop('La firma di Mozilla non torna: file cancellato, non cambio nulla.');
}
console.log('Firma di Mozilla valida. Estraggo...');
const extracted = await succeeds(installer, [`/ExtractDir=${work}`], 180_000);
rmSync(installer, { force: true });
if (!extracted || !existsSync(join(work, 'core', 'firefox.exe'))) stop('L\'estrazione non è riuscita. Non cambio nulla.');

try {
  if (existsSync(current)) renameSync(current, old);
} catch {
  stop('Firefox è aperto: riprovo più tardi.');
}
try {
  renameSync(join(work, 'core'), current);
} catch (error) {
  if (existsSync(old)) renameSync(old, current);
  stop(`Non riesco a mettere al suo posto il Firefox nuovo (${error.code}). Rimesso quello di prima.`);
}
for (const dir of [work, old]) rmSync(dir, { recursive: true, force: true });
checked();
console.log(`Firefox ${version} è pronto.`);
