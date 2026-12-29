import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DeviceStore } from '../src/main/devices.ts';
import { Pairing } from '../src/main/pairing.ts';

const wrongFor = (code: string) => (code === '000000' ? '111111' : '000000');

test('il codice vale solo a schermata aperta e una volta sola', () => {
  const p = new Pairing();
  assert.equal(p.currentCode(), null);
  assert.deepEqual(p.check('123456'), { ok: false, reason: 'closed' });
  p.open();
  const code = p.currentCode()!;
  assert.match(code, /^\d{6}$/);
  assert.deepEqual(p.check(code), { ok: true });
  assert.notEqual(p.currentCode(), code);
  const next = p.currentCode()!;
  p.close();
  assert.equal(p.check(next).ok, false);
});

test('il codice scade dopo 5 minuti', () => {
  let now = 0;
  const p = new Pairing(() => now);
  p.open();
  const code = p.currentCode()!;
  now = 5 * 60_000;
  assert.equal(p.check(code).ok, false);
});

test('dopo 5 errori blocca un minuto anche il codice giusto, riaprendo pure la schermata', () => {
  let now = 0;
  const p = new Pairing(() => now);
  p.open();
  const code = p.currentCode()!;
  for (let i = 0; i < 4; i++) assert.deepEqual(p.check(wrongFor(code)), { ok: false, reason: 'wrong' });
  assert.deepEqual(p.check(wrongFor(code)), { ok: false, reason: 'locked', retryInSeconds: 60 });
  p.close();
  p.open();
  assert.equal(p.currentCode(), null);
  assert.equal(p.check(code).ok, false);
  now = 60_000;
  assert.deepEqual(p.check(p.currentCode()!), { ok: true });
});

test('i telefoni restano salvati senza il token in chiaro e si possono togliere', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'streambox-')), 'telefoni.json');
  const { device, token } = new DeviceStore(file).add('Telefono Android');
  assert.ok(!readFileSync(file, 'utf8').includes(token));

  const reopened = new DeviceStore(file);
  assert.equal(reopened.find(token)?.id, device.id);
  assert.equal(reopened.find('altro'), undefined);
  assert.equal(reopened.add('Telefono Android').device.name, 'Telefono Android 2');
  reopened.remove(device.id);
  assert.equal(new DeviceStore(file).find(token), undefined);
});

test('un file rovinato non blocca l\'avvio', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'streambox-')), 'telefoni.json');
  writeFileSync(file, '{rotto');
  assert.deepEqual(new DeviceStore(file).list(), []);
});
