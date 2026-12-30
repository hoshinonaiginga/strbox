// Parti comuni agli strumenti che preparano le liste. Li usa anche Streambox da solo, per tenerle aggiornate.
// --piano: poche prove alla volta, mentre qualcuno sta guardando. --cartella=...: dove sta la lista da rifare.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
export const words = process.argv.slice(2).filter((a) => !a.startsWith('--'));
export const gentle = flags.includes('--piano');
export const folder = flags.find((f) => f.startsWith('--cartella='))?.slice(11) || join(import.meta.dirname, '..', 'canali');

const running = new Set();
/** Vero se il programma finisce bene entro il tempo dato. */
export function succeeds(command, args, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'ignore', windowsHide: true });
    running.add(child);
    const timer = setTimeout(() => child.kill(), timeoutMs);
    const done = (ok) => { clearTimeout(timer); running.delete(child); resolve(ok); };
    child.once('error', () => done(false));
    child.once('exit', (code) => done(code === 0));
  });
}
// Lanciato da Streambox: se si chiude, o se si comincia a guardare qualcosa, qui si smette senza lasciare nulla acceso.
process.on('disconnect', () => {
  for (const child of running) child.kill();
  process.exit(1);
});
// Il collegamento con Streambox da solo non deve tenere vivo il processo a lavoro finito.
process.channel?.unref();

const count = (text) => text.match(/^#EXTINF/gm)?.length ?? 0;

/** Una lista molto più corta di prima vuol dire che qualcosa è andato storto, non che i canali sono spariti. */
export function save(name, text) {
  const file = join(folder, `${name}.m3u`);
  let before = 0;
  try { before = count(readFileSync(file, 'utf8')); } catch { /* prima volta */ }
  if (count(text) < before * 0.6) {
    console.log(`${name}: solo ${count(text)} contro ${before} di prima. Tengo la lista vecchia; per rifarla comunque, prima cancellala.`);
    process.exit(2);
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}
