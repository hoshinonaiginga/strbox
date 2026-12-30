import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkIn, youtubeLink, youtubeSearch } from '../src/main/youtube.ts';

test('collegamenti di YouTube: ogni forma condivisa diventa la pagina del video', () => {
  const video = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  for (const [shared, page] of [
    ['https://youtu.be/dQw4w9WgXcQ?si=traccia', video],
    ['https://youtu.be/dQw4w9WgXcQ?si=traccia&t=42', `${video}&t=42`],
    ['https://youtube.com/shorts/dQw4w9WgXcQ?feature=share', video],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', video],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&pp=x', `${video}&list=PL1`],
    ['https://youtube.com/@canale?si=x', 'https://www.youtube.com/@canale?si=x'],
    ['https://www.raiplay.it/video/1', null],
    ['https://youtube.com.finto.example/watch?v=a', null],
  ] as const) assert.equal(youtubeLink(shared), page, shared);
});

test('nella casella vanno bene parole o un collegamento con del testo intorno', () => {
  assert.equal(linkIn('Titolo del video https://youtu.be/abc?t=1 guarda!'), 'https://youtu.be/abc?t=1');
  assert.equal(linkIn('come fare http in casa'), null);
  assert.equal(youtubeSearch('gatti è'), 'https://www.youtube.com/results?search_query=gatti%20%C3%A8');
});
