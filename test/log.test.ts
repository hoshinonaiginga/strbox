import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { clean, closeLog, describe, log, logLines, logSeldom, openLog } from '../src/main/log.ts';

const dir = mkdtempSync(join(tmpdir(), 'registro-'));
const file = join(dir, 'registro.txt');
const text = () => readFileSync(file, 'utf8');

test('via indirizzi e cartelle personali, una riga sola', () => {
  assert.equal(clean('aperto https://a.example/get.php?user=io&password=segreta e basta'), 'aperto [indirizzo] e basta');
  assert.equal(clean("da 'rtmp://10.0.0.1/x'\n  due"), "da '[indirizzo] due");
  assert.equal(clean(`${homedir()}/dati/x.json`), '~/dati/x.json');
  assert.equal(clean('a'.repeat(2000)).length, 500);
});

test('un errore si descrive senza i dati che lo hanno causato', () => {
  const parse = () => { try { JSON.parse('la mia password'); return null; } catch (e) { return e; } };
  assert.equal(describe(parse()), 'dati non leggibili');
  assert.equal(describe(Object.assign(new Error('x'), { code: 'ENOSPC', path: '/a/b/film.json' })), 'ENOSPC film.json');
  assert.equal(describe(new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND tv.example'), { code: 'ENOTFOUND' }) })), 'ENOTFOUND');
  assert.equal(describe(new DOMException('scaduto', 'TimeoutError')), 'TimeoutError: scaduto');
  assert.equal(describe('testo qualsiasi'), 'errore sconosciuto');
});

test('si rileggono le accensioni passate, e si capisce se si era chiuso di colpo', () => {
  writeFileSync(file, '2026-12-30 21:40:12 ERRORE canale: Rai 4: bloccato (403)\nriga rovinata\n2026-12-30 21:41:00        telefono: S23: collegato\n');
  openLog(dir);
  const [first, second, third] = logLines();
  assert.deepEqual(first, { at: Date.parse('2026-12-30T21:40:12'), bad: true, area: 'canale', text: 'Rai 4: bloccato (403)' });
  assert.equal(second!.bad, false);
  assert.match(third!.text, /chiuso di colpo/);
  assert.equal(third!.bad, true);
});

test('le raffiche diventano una riga', () => {
  const before = logLines().length;
  for (let i = 0; i < 50; i++) logSeldom('mpv', `fotogramma ${i} rovinato`, true);
  assert.equal(logLines().length, before + 1);
});

test('troppo grande: si ricomincia tenendo quello vecchio', () => {
  for (let i = 0; i < 4200; i++) log('prova', 'x'.repeat(500));
  assert.ok(statSync(join(dir, 'registro-vecchio.txt')).size > 2 * 1024 * 1024);
  assert.ok(statSync(file).size < 300_000);
  assert.equal(logLines().length, 2000);
});

test('chiusura: è l\'ultima riga', () => {
  closeLog('Windows si spegne');
  log('video', 'arriva dopo');
  assert.match(text(), /avvio: Chiuso: Windows si spegne\n$/);
});
