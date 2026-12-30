import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { diagnose, failingChannels, fullReport, QR_BYTES, runChecks, summary, type Parts } from '../src/main/diagnosis.ts';
import { MpvMissing } from '../src/main/mpv.ts';
import { whyFrom } from '../src/main/player.ts';
import type { Check, LogLine } from '../src/shared/protocol.ts';

const NOW = Date.parse('2026-12-31T12:00:00');
const HOUR = 3_600_000;
const line = (area: string, text: string, hoursAgo = 1, bad = true): LogLine => ({ at: NOW - hoursAgo * HOUR, bad, area, text });
const parts = (change: Partial<Parts> = {}): Parts => ({
  version: '1.5.0', network: async () => 'ok', phones: () => ({ paired: 1, connected: 1, error: null }), mpv: async () => 'mpv v0.41.0-2-gabc', lastVideo: () => null, onAir: async () => null,
  firefox: () => 'Firefox 140.5.0', games: () => true, lists: () => ({ lists: 2, channels: 300, oldest: NOW - 50 * HOUR }), guide: () => ({ channels: 33, at: NOW - 2 * HOUR }), folder: tmpdir(), ...change,
});
const states = (checks: Check[]) => Object.fromEntries(checks.map((c) => [c.name, c.state]));

test('tutto a posto', async () => {
  const checks = await runChecks(parts(), [], NOW);
  // Lo spazio su disco è quello vero di questo PC.
  assert.deepEqual(checks.filter((c) => c.name !== 'Disco' && c.state !== 'ok'), []);
  assert.equal(checks.find((c) => c.name === 'Video')!.text, 'mpv 0.41.0');
});

test('ogni guasto si vede', async () => {
  const s = states(await runChecks(parts({
    network: async () => 'niente-internet', phones: () => ({ paired: 1, connected: 0, error: null }), mpv: async () => { throw new MpvMissing('x'); }, firefox: () => null,
    games: () => null, lists: () => ({ lists: 1, channels: 10, oldest: NOW - 20 * 24 * HOUR }), guide: () => ({ channels: 3, at: 0 }), folder: '/cartella/che/non/esiste',
  }), [line('canale', 'Rai 4: bloccato (403)')], NOW));
  assert.deepEqual(s, { Internet: 'errore', Telefono: 'attenzione', Video: 'errore', Browser: 'errore', Liste: 'attenzione', 'Guida TV': 'attenzione', Canali: 'attenzione', Disco: 'errore' });
});

test('canali che non vanno: contati per nome, con l\'ultimo motivo, solo gli ultimi sette giorni', () => {
  assert.deepEqual(failingChannels([
    line('canale', 'La7: spento', 24 * 8), line('canale', 'Rai 4: non risponde', 5), line('canale', 'Rai 4: bloccato (403)', 4),
    line('canale', 'TG: notte: non si apre', 3), line('canale', 'Rai 1: si apre', 2, false), line('internet', 'Scaricamento: 404', 1),
  ], NOW), [{ name: 'Rai 4', times: 2, why: 'bloccato (403)' }, { name: 'TG: notte', times: 1, why: 'non si apre' }]);
});

test('perché un canale non si apre', () => {
  for (const [text, why] of [
    ['ffmpeg: https: HTTP error 403 Forbidden', 'bloccato (403)'], ['ffmpeg: http: HTTP error 404 Not Found', 'non c\'è più (404)'], ['ffmpeg: http: HTTP error 503 Service', 'server guasto (503)'],
    ['ffmpeg: tcp: Failed to resolve hostname [server]: Name or service not known', 'indirizzo non trovato'], ['ffmpeg: tcp: Connection to [indirizzo] failed: Connection refused', 'server spento'],
    ['ffmpeg: tcp: Connection timed out', 'non risponde'], ['cplayer: Failed to recognize file format.', 'non è un video'], ['ffmpeg/video: h264: error while decoding MB 1 2', null],
  ] as const) assert.equal(whyFrom(text), why, text);
});

test('il riassunto sta nel QR: prima i guai, poi gli ultimi errori, ognuno una volta', async () => {
  const checks: Check[] = [{ name: 'Internet', state: 'errore', text: 'Non funziona' }, { name: 'Video', state: 'ok', text: 'mpv' }];
  const lines = [...Array.from({ length: 40 }, (_, i) => line('video', `errore numero ${i} piuttosto lungo, perché così è`, 40 - i)), line('programma', 'ENOSPC'), line('programma', 'ENOSPC', 0.5)];
  const text = summary('Streambox 1.5.0', checks, lines, NOW);
  assert.ok(Buffer.byteLength(text) <= QR_BYTES && Buffer.byteLength(text) > QR_BYTES - 90);
  assert.deepEqual(text.split('\n').slice(0, 4), ['Streambox 1.5.0, 31/12 12:00', 'NO Internet: Non funziona', 'Ok: Video', '31/12 11:30 programma: ENOSPC (x2)']);
  assert.match(text.split('\n')[4]!, /errore numero 39/);
  const { qr, checks: sorted } = await diagnose(parts({ firefox: () => null }));
  assert.ok(qr.startsWith('data:image/svg+xml,'));
  assert.equal(sorted[0]!.name, 'Browser');
});

test('il testo da mandare: tutti i controlli, quello che è in onda e gli ultimi errori', async () => {
  const checks = await runChecks(parts({ onAir: async () => 'Rai 1: h264 1920x1080' }), [], NOW);
  assert.equal(checks.find((c) => c.name === 'In onda')!.text, 'Rai 1: h264 1920x1080');
  const text = fullReport('Streambox 1.6.0', [{ name: 'Internet', state: 'errore', text: 'Non funziona' }, { name: 'Video', state: 'ok', text: 'mpv' }], [
    line('canale', 'Rai 4: bloccato (403)'), ...Array.from({ length: 30 }, (_, i) => line('mpv', `errore ${i}`)), line('avvio', 'Chiuso', 0, false),
  ], NOW).split('\n');
  assert.deepEqual(text.slice(0, 6), ['Streambox 1.6.0, 31/12 12:00', 'NO Internet: Non funziona', 'ok Video: mpv', '', 'Ultimi errori:', '31/12 11:00 mpv: errore 29']);
  assert.equal(text.length, 17);
});
