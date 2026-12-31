import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Desktop } from '../src/main/desktop.ts';
import { encodeKey, INPUT_SIZE, WindowsInput } from '../src/main/input.ts';
import { WINDOWS_ACTIONS, type WindowsAction } from '../src/shared/protocol.ts';

/** I tasti di un invio: "+5b" giù, "-5b" su. */
const strokes = (b: Buffer) => Array.from({ length: b.length / INPUT_SIZE }, (_, i) => `${b.readUInt32LE(i * INPUT_SIZE + 12) & 2 ? '-' : '+'}${b.readUInt16LE(i * INPUT_SIZE + 8).toString(16)}`).join(' ');

test('ogni comando di Windows preme e rilascia i suoi tasti, quello di Windows per ultimo', () => {
  const expected: Partial<Record<WindowsAction, string>> = {
    start: '+5b -5b', run: '+5b +52 -52 -5b', search: '+5b +53 -53 -5b', files: '+5b +45 -45 -5b', settings: '+5b +49 -49 -5b', desktop: '+5b +44 -44 -5b',
    switch: '+12 +9 -9 -12', closeWindow: '+12 +73 -73 -12', copy: '+11 +43 -43 -11', paste: '+11 +56 -56 -11', selectAll: '+11 +41 -41 -11',
  };
  for (const action of WINDOWS_ACTIONS) {
    const keys = encodeKey(action);
    assert.equal(keys && strokes(Buffer.concat([keys.down, keys.up])), expected[action] ?? null, action);
  }
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(accepts = true) {
  const s = { front: 1n, calls: [] as string[] };
  const input = new WindowsInput((count, b) => { s.calls.push(strokes(b)); return accepts ? count : 0; }, () => s.front);
  const desktop = new Desktop({ input, clear: () => s.calls.push('video via'), openClaude: () => s.calls.push('claude'), onChange: () => s.calls.push('cambio') });
  return { s, desktop };
}

test('Esegui: prima si toglie il video, e finché la finestra è aperta testo e tasti sono suoi', async () => {
  const { s, desktop } = setup();
  assert.equal(desktop.run('run'), true);
  assert.deepEqual(s.calls, ['video via', '+5b +52', 'cambio']);
  await pause(900);
  assert.equal(desktop.open, true, 'la finestra non è ancora comparsa');
  s.front = 2n;
  await pause(1200);
  assert.equal(desktop.open, true);
  // Un secondo comando non fa dimenticare da dove si era partiti.
  desktop.run('files');
  s.front = 3n;
  await pause(500);
  s.front = 1n;
  await pause(1800);
  assert.equal(desktop.open, false);
  assert.equal(s.calls.at(-1), 'cambio');
});

test('i comandi per la finestra davanti non cambiano nulla; Claude si apre senza tasti; un rifiuto si dice', () => {
  const { s, desktop } = setup();
  assert.equal(desktop.run('paste'), true);
  assert.deepEqual([desktop.open, s.calls], [false, ['+11 +56']]);
  assert.equal(desktop.run('claude'), true);
  assert.deepEqual(s.calls.slice(1).filter((c) => /^\w/.test(c)), ['video via', 'claude', 'cambio']);
  desktop.leave();
  assert.equal(desktop.open, false);
  const refused = setup(false);
  assert.equal(refused.desktop.run('run'), false);
  assert.equal(refused.desktop.open, false);
});
