import assert from 'node:assert/strict';
import { test } from 'node:test';
import { banner, browser } from '../src/main/banner.ts';
import { STYLES } from '../src/shared/protocol.ts';

const programme = { name: '1   Rai 1', title: 'Tg1', progress: { done: 0.5, from: '13:30', to: '14:00' }, next: { when: 'Dopo, alle 14:00', title: 'Il film' } };

test('la fascia resta nei margini della TV in ogni stile, e una riga per ogni pezzo', () => {
  for (const style of STYLES) {
    for (const b of [programme, { ...programme, next: undefined }, { name: '3   Rai 3', next: programme.next }, { name: 'x'.repeat(200) }, { name: 'Film', progress: programme.progress }]) {
      const lines = banner(b, style).split('\n');
      assert.ok(lines.every((l) => l.startsWith('{\\an')), style);
      const corners = lines.filter((l) => l.includes('\\p1')).flatMap((l) => [...l.slice(l.indexOf('}')).matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]));
      assert.ok(corners.length > 0 && corners.every(([x, y]) => x! >= 96 && x! <= 1824 && y! >= 790 && y! <= 1026), `${style}: ${JSON.stringify(corners)}`);
    }
  }
});

test('la guida sopra il video resta nei margini e lascia vedere metà immagine; i titoli non danno comandi', () => {
  const rows = [1, 2, 3, 4, 5].map((number) => ({ number, name: number === 2 ? 'Un canale dal nome lunghissimo, che non finisce più' : `Canale ${number}`, onAir: number === 1, start: '21:30', title: number === 3 ? '' : 'Il {\\an8}film' }));
  for (const style of STYLES) {
    const lines = browser({ rows, selected: 2, when: 'Alle 21:30', hint: 'Premi OK per cambiare' }, style).split('\n');
    const corners = lines.filter((l) => l.includes('\\p1')).flatMap((l) => [...l.slice(l.indexOf('}')).matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]));
    assert.ok(corners.every(([x, y]) => x! >= 96 && x! <= 1824 && y! >= 540 && y! <= 1026), `${style}: ${JSON.stringify(corners)}`);
    assert.equal(lines.filter((l) => l.includes('Il \\{\\\u2060an8}film')).length, 4);
    assert.ok(lines.some((l) => /Un canale dal.*…$/.test(l)));
  }
});

test('i titoli lunghi finiscono con i puntini, le faccine si tolgono', () => {
  assert.match(banner({ ...programme, title: 'Un titolo lunghissimo, che non può stare in un riquadro solo' }, 'carosello'), /Un titolo lunghissimo.*[^\s,]…\n/);
  assert.match(banner({ name: '9   🤼 Lotta 🇺🇸' }, 'carosello'), /9 {4}Lotta$/);
});
