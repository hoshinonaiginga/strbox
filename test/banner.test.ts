import assert from 'node:assert/strict';
import { test } from 'node:test';
import { banner } from '../src/main/banner.ts';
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

test('i titoli lunghi finiscono con i puntini, le faccine si tolgono', () => {
  assert.match(banner({ ...programme, title: 'Un titolo lunghissimo, che non può stare in un riquadro solo' }, 'carosello'), /Un titolo lunghissimo.*[^\s,]…\n/);
  assert.match(banner({ name: '9   🤼 Lotta 🇺🇸' }, 'carosello'), /9 {4}Lotta$/);
});
