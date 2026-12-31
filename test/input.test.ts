import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { encodeKey, encodeText, INPUT_SIZE, splitText, WindowsInput } from '../src/main/input.ts';
import { isPrivateAddress, lanAddresses } from '../src/main/network.ts';
import { prepareRetroArch } from '../src/main/retroarch.ts';
import { PAD } from '../src/shared/consoles.ts';

/** Ricostruisce il testo dai soli eventi "tasto giù". */
function decode(inputs: Buffer): string {
  let text = '';
  for (let i = 0; i < inputs.length; i += INPUT_SIZE) {
    assert.equal(inputs.readUInt32LE(i), 1);
    assert.equal(inputs.readUInt16LE(i + 8), 0);
    const flags = inputs.readUInt32LE(i + 12);
    if (flags === 0x4) text += String.fromCharCode(inputs.readUInt16LE(i + 10));
    else assert.equal(flags, 0x6);
  }
  return text;
}

const SAMPLE = 'Perché no? È così: 5 € 👍🏽 👨‍👩‍👧 日本';

test('accenti ed emoji arrivano come unità UTF-16', () => {
  assert.equal(decode(encodeText(SAMPLE)), SAMPLE);
});

test('la divisione in pezzi non spezza le coppie delle emoji', () => {
  const text = 'a' + '😀'.repeat(100);
  const chunks = splitText(text, 7);
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every((c) => c.isWellFormed()));
});

test('testi inviati insieme non si mescolano', async () => {
  let typed = '';
  const input = new WindowsInput((count, buffer) => { typed += decode(buffer); return count; });
  const a = 'a'.repeat(100);
  const b = 'b'.repeat(100);
  assert.deepEqual(await Promise.all([input.text(a), input.text(b)]), [true, true]);
  assert.equal(typed, a + b);
});

test('se Windows accetta meno eventi del previsto si segnala', async () => {
  const input = new WindowsInput(() => 0);
  assert.equal(input.key('up'), false);
  assert.equal(await input.text('ciao'), false);
});

test('Home non è un tasto da inviare a Windows', () => {
  assert.equal(encodeKey('home'), null);
  assert.equal(encodeKey('up')!.down.length, INPUT_SIZE);
});

test('il controller preme proprio i tasti che RetroArch si aspetta', () => {
  const dir = mkdtempSync(join(tmpdir(), 'streambox-'));
  prepareRetroArch(join(dir, 'retroarch'), 'nes', false, 'x.nes', { work: dir, bios: join(dir, 'b'), saves: join(dir, 's') });
  const config = readFileSync(join(dir, 'retroarch.cfg'), 'utf8');
  const sent: Buffer[] = [];
  const input = new WindowsInput((count, buffer) => { sent.push(Buffer.from(buffer)); return count; });
  const analog: Record<string, string> = { Up: 'y_minus', Down: 'y_plus', Left: 'x_minus', Right: 'x_plus' };
  const special: Record<string, number> = { enter: 0x0d, space: 0x20, left: 0x25, up: 0x26, right: 0x27, down: 0x28 };
  for (const key of PAD) {
    const [, side, way] = /^([lr])([A-Z]\w+)$/.exec(key) ?? [];
    const name = config.match(new RegExp(`^input_player1_${way ? `${side}_${analog[way]}` : key} = "(.+)"$`, 'm'))![1]!;
    sent.length = 0;
    assert.ok(input.pad(key, true) && input.pad(key, false));
    const expected = special[name] ?? name.replace('num', '').toUpperCase().charCodeAt(0);
    const extended = name in special && name !== 'enter' && name !== 'space' ? 1 : 0;
    assert.deepEqual(sent.map((b) => [b.readUInt16LE(8), b.readUInt32LE(12)]), [[expected, extended], [expected, extended | 2]], key);
  }
});

test('solo indirizzi di casa, con le schede vere prima di quelle virtuali', () => {
  for (const ip of ['192.168.1.4', '10.0.0.1', '172.20.1.1', '127.0.0.1', '::ffff:192.168.1.4']) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.1.1', '', undefined, '2001:db8::1']) assert.ok(!isPrivateAddress(ip), ip);
  const card = (address: string) => [{ address, family: 'IPv4' as const, internal: false, netmask: '', mac: '', cidr: null }];
  assert.deepEqual(
    lanAddresses({ 'vEthernet (WSL)': card('172.20.0.1'), 'Wi-Fi': card('192.168.1.9'), Pubblica: card('8.8.8.8') }),
    ['192.168.1.9', '172.20.0.1'],
  );
});

test('in primo piano decide Windows, non Electron', () => {
  const handle = Buffer.alloc(8);
  handle.writeBigInt64LE(722066n);
  let front: number | bigint = 590654;
  const input = new WindowsInput((count) => count, () => front);
  assert.equal(input.isForeground(handle), false);
  front = 722066;
  assert.equal(input.isForeground(handle), true);
  front = 722066n;
  assert.equal(input.isForeground(handle), true);
});

test('clic in un punto dello schermo: posizione assoluta, poi giù e su', () => {
  const sent: Buffer[] = [];
  const input = new WindowsInput((count, inputs) => { sent.push(Buffer.from(inputs)); return count; });
  assert.ok(input.clickAt(0.5, 2));
  const [move, press] = sent;
  assert.deepEqual([move!.readInt32LE(8), move!.readInt32LE(12), move!.readUInt32LE(20)], [32768, 65535, 0x8001]);
  assert.deepEqual([press!.readUInt32LE(20), press!.readUInt32LE(INPUT_SIZE + 20)], [0x2, 0x4]);
});

test('mouse: rotella nel verso del dito, clic destro, trascinamento', () => {
  const sent: number[][] = [];
  const input = new WindowsInput((count, b) => {
    for (let i = 0; i < b.length; i += INPUT_SIZE) sent.push([b.readUInt32LE(i), b.readInt32LE(i + 16), b.readUInt32LE(i + 20)]);
    return count;
  });
  input.scroll(-50, 100);
  input.scroll(0, 0);
  input.click('right');
  input.hold(true);
  input.hold(false);
  assert.deepEqual(sent, [[0, 120, 0x800], [0, 60, 0x1000], [0, 0, 0x8], [0, 0, 0x10], [0, 0, 0x2], [0, 0, 0x4]]);
});

const strokes = (b: Buffer) => Array.from({ length: b.length / INPUT_SIZE }, (_, i) => `${b.readUInt32LE(i * INPUT_SIZE + 12) & 2 ? '-' : '+'}${b.readUInt16LE(i * INPUT_SIZE + 8).toString(16)}`).join(' ');

test('i tasti con Alt e Ctrl restano giù un attimo, poi si rilasciano da soli', async () => {
  const sent: string[] = [];
  const input = new WindowsInput((count, b) => { sent.push(strokes(b)); return count; });
  assert.ok(input.key('f5'));
  assert.ok(input.key('altLeft'));
  assert.deepEqual(sent, ['+74 -74', '+12 +25']);
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(sent.slice(2), ['-25 -12']);
});

test('quello che arriva intanto non finisce insieme ad Alt o Ctrl', async () => {
  const sent: string[] = [];
  const input = new WindowsInput((count, b) => { sent.push(strokes(b)); return count; });
  input.key('ctrlPlus');
  input.key('ctrlPlus');
  input.key('enter');
  assert.deepEqual(sent, ['+11 +6b', '-6b -11', '+11 +6b', '-6b -11', '+d -d']);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(sent.length, 5, 'rilasciati una volta sola');
});

test('se Windows rifiuta la combinazione, Alt si rilascia lo stesso', async () => {
  const sent: string[] = [];
  const input = new WindowsInput((_, b) => { sent.push(strokes(b)); return 0; });
  assert.equal(input.key('closeWindow'), false);
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(sent, ['+12 +73', '-73 -12']);
});
