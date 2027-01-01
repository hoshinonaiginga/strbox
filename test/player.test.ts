import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Channel } from '../src/main/m3u.ts';
import { MpvMissing, type MpvEvent, type MpvLike } from '../src/main/mpv.ts';
import { Player } from '../src/main/player.ts';
import type { PlayerInfo } from '../src/shared/protocol.ts';

const channel = (name: string): Channel => ({ id: name, name, group: '', logo: null, url: `http://x/${name}`, userAgent: null, referrer: null, headers: {} });
const queue = ['uno', 'due', 'tre'].map(channel);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

class FakeMpv implements MpvLike {
  onEvent: (e: MpvEvent) => void = () => {};
  onExit: () => void = () => {};
  sent: unknown[][] = [];
  entry = 0;
  fail: Error | null = null;
  values: Record<string, unknown> = {};
  async command(args: unknown[], onReply?: (data: unknown) => void) {
    if (this.fail) throw this.fail;
    this.sent.push(args);
    if (args[0] === 'loadfile') {
      onReply?.({ playlist_entry_id: ++this.entry });
      this.onEvent({ event: 'start-file', playlist_entry_id: this.entry });
    }
    return args[0] === 'get_property' ? this.values[args[1] as string] ?? null : null;
  }
  quit() {}
  /** L'ultima fascia mandata sopra il video; vuota se è stata tolta. */
  banner = () => String(this.sent.findLast((a) => a[0] === 'osd-overlay')?.[3] ?? '');
  loaded = () => this.sent.filter((a) => a[0] === 'loadfile').map((a) => a[1]);
}

function setup(times = {}) {
  const mpv = new FakeMpv();
  const log: PlayerInfo[] = [];
  const player = new Player(mpv, (i) => log.push(i), { start: 60, stall: 60, seen: 60, ...times });
  return { mpv, log, player, last: () => log.at(-1)! };
}

test('apre, va in onda, si ferma con Indietro ricordando il canale', async () => {
  const { mpv, player, last } = setup();
  player.play(queue, 1);
  await tick();
  assert.deepEqual([last().channel?.name, last().playing], ['due', false]);
  mpv.onEvent({ event: 'playback-restart' });
  assert.equal(last().playing, true);
  await tick(80);
  assert.equal(last().playing, true, 'il tempo massimo non deve scattare a canale partito');
  player.key('back');
  assert.deepEqual(last(), { channel: null, playing: false, step: 0, lastId: 'due', error: null, finished: false, browse: null });
  assert.deepEqual(mpv.sent.at(-1), ['stop']);
});

test('canale che non risponde o dà errore: messaggio e ritorno alla lista', async () => {
  const { mpv, player, last } = setup();
  player.play(queue, 0);
  await tick(90);
  assert.match(last().error!, /«uno» non risponde/);
  player.play(queue, 1);
  await tick();
  mpv.onEvent({ event: 'end-file', playlist_entry_id: 1, reason: 'error' });
  assert.equal(last().channel?.name, 'due', 'l\'errore del canale precedente non conta');
  mpv.onEvent({ event: 'end-file', playlist_entry_id: 2, reason: 'error' });
  assert.match(last().error!, /«due» non è disponibile/);
});

test('canale che si blocca a metà; una breve attesa invece è tollerata', async () => {
  const { mpv, player, last } = setup();
  player.play(queue, 0);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  mpv.onEvent({ event: 'property-change', name: 'paused-for-cache', data: true });
  await tick(20);
  mpv.onEvent({ event: 'property-change', name: 'paused-for-cache', data: false });
  await tick(80);
  assert.equal(last().playing, true);
  mpv.onEvent({ event: 'property-change', name: 'paused-for-cache', data: true });
  await tick(80);
  assert.deepEqual([last().channel?.name, last().error, mpv.loaded().length], ['uno', null, 2], 'la prima volta si riapre da solo');
  mpv.onEvent({ event: 'playback-restart' });
  mpv.onEvent({ event: 'property-change', name: 'paused-for-cache', data: true });
  await tick(80);
  assert.match(last().error!, /«uno» si è interrotto/);
});

test('le frecce sfogliano i canali e quello in onda resta; si cambia solo con OK', async () => {
  const { mpv, player, last } = setup({ browse: 40 });
  const rows = () => last().browse?.rows.map((r) => `${r.number} ${r.name}${r.onAir ? ' *' : ''}`);
  const chosen = () => last().browse?.rows[last().browse!.selected]!.name;
  player.play(queue, 0);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  player.key('down');
  assert.deepEqual([rows(), chosen(), last().browse!.hint], [['1 uno *', '2 due', '3 tre'], 'due', 'Premi OK per cambiare']);
  assert.match(mpv.banner(), /Premi OK per cambiare\n/);
  player.key('down');
  player.key('down');
  assert.deepEqual([chosen(), last().browse!.hint], ['uno', 'Sei qui'], 'dopo l\'ultimo si ricomincia');
  player.key('up');
  assert.deepEqual([chosen(), last().channel?.name, last().playing], ['tre', 'uno', true]);
  player.key('back');
  assert.deepEqual([last().browse, last().channel?.name, mpv.banner()], [null, 'uno', ''], 'Indietro chiude la guida, non il canale');

  player.key('up');
  await tick(60);
  assert.deepEqual([last().browse, last().channel?.name, mpv.banner()], [null, 'uno', ''], 'se non si tocca più niente si chiude da sola');
  player.key('down');
  player.key('up');
  player.key('ok');
  assert.deepEqual([last().browse, mpv.loaded()], [null, ['http://x/uno']], 'OK sul canale in onda non lo riapre');

  player.key('down');
  player.key('ok');
  assert.deepEqual([last().channel?.name, last().step, last().browse], ['due', 1, null]);
  await tick();
  assert.deepEqual(mpv.loaded(), ['http://x/uno', 'http://x/due']);
  // Si può sfogliare già mentre il canale si apre: quando parte, la guida non sparisce.
  player.key('down');
  mpv.onEvent({ event: 'playback-restart' });
  assert.match(mpv.banner(), /Premi OK per cambiare\n/);
  mpv.onEvent({ event: 'end-file', playlist_entry_id: 2, reason: 'error' });
  await tick();
  assert.deepEqual([last().channel?.name, chosen()], ['due', 'tre'], 'mentre il canale si riapre da solo la guida resta');
  mpv.onEvent({ event: 'end-file', playlist_entry_id: 3, reason: 'error' });
  assert.deepEqual([last().channel, last().browse], [null, null]);
});

test('sinistra e destra scorrono i programmi, tutti i canali alla stessa ora', async () => {
  const { mpv, player, last } = setup();
  const now = Date.now();
  const list = (...titles: string[]) => titles.map((title, i) => ({ start: now + (i - 0.5) * 3_600_000, end: now + (i + 0.5) * 3_600_000, title, note: '', description: '' }));
  const listings: Record<string, ReturnType<typeof list>> = { uno: list('A1', 'A2', 'A3'), due: list('B1', 'B2') };
  player.schedule = (ids) => ids.map((id) => listings[id] ?? []);
  const titles = () => last().browse!.rows.map((r) => r.title);
  player.play(queue, 0);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  player.key('left');
  assert.deepEqual([titles(), last().browse!.when], [['A1', 'B1', ''], 'Adesso'], 'prima di quello in onda non si va');
  player.key('right');
  assert.deepEqual(titles(), ['A2', 'B2', '']);
  assert.match(last().browse!.when, /^(Domani a|Stanotte a|A)lle \d\d:\d\d$/);
  player.key('right');
  assert.deepEqual(titles(), ['A3', '', '']);
  player.key('right');
  assert.deepEqual(titles(), ['A3', '', ''], 'dopo l\'ultimo conosciuto si resta lì');
  player.key('down');
  player.key('left');
  assert.deepEqual([titles(), last().channel?.name], [['A2', 'B2', ''], 'uno']);
  player.key('left');
  assert.equal(last().browse!.when, 'Adesso');
  player.stop();
});

test('liste lunghe: cinque righe, con quella scelta in mezzo tranne in cima e in fondo', async () => {
  const { player, last } = setup();
  player.play(Array.from({ length: 9 }, (_, i) => channel(`c${i + 1}`)), 3);
  const seen = () => [last().browse!.rows.map((r) => r.number), last().browse!.selected];
  player.key('down');
  assert.deepEqual(seen(), [[3, 4, 5, 6, 7], 2]);
  for (let i = 0; i < 4; i++) player.key('down');
  assert.deepEqual(seen(), [[5, 6, 7, 8, 9], 4]);
  player.key('down');
  assert.deepEqual(seen(), [[1, 2, 3, 4, 5], 0]);
  player.stop();
});

test('nei recenti va solo il canale guardato per un po\'', async () => {
  const { mpv, player } = setup({ seen: 40 });
  const seen: string[] = [];
  player.onSeen = (id) => seen.push(id);
  player.play(queue, 0);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  player.key('down');
  player.key('ok');
  await tick(30);
  mpv.onEvent({ event: 'playback-restart' });
  await tick(60);
  assert.deepEqual(seen, ['due']);
  player.key('back');
  player.play(queue, 2);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  player.key('back');
  await tick(60);
  assert.deepEqual(seen, ['due'], 'chiuso subito: non conta');
});

test('mpv assente, caduto o chiuso a mano: mai bloccati', async () => {
  const { mpv, player, last } = setup();
  mpv.fail = new MpvMissing();
  player.play(queue, 0);
  await tick();
  assert.match(last().error!, /Manca mpv/);
  mpv.fail = null;
  player.play(queue, 0);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  mpv.onExit();
  assert.deepEqual([last().channel, last().error], [null, null]);
  player.play(queue, 2);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  assert.deepEqual([last().channel?.name, last().playing], ['tre', true]);
});

test('tasti premuti nella finestra del video', async () => {
  const { mpv, player, last } = setup();
  const press = (...args: string[]) => mpv.onEvent({ event: 'client-message', args });
  press('streambox', 'up');
  player.play(queue, 0);
  await tick();
  press('altro', 'down');
  assert.equal(last().browse, null);
  press('streambox', 'down');
  press('streambox', 'ok');
  assert.equal(last().channel?.name, 'due');
  press('streambox', 'back');
  assert.equal(last().channel, null);
});

test('film: frecce spostano, lingua e sottotitoli, ripresa, punto segnato, fine senza errore', async () => {
  const { mpv, player, last } = setup({ filmStart: 60, progress: 20 });
  const marks: number[][] = [];
  player.onProgress = (_id, position, duration) => marks.push([position, duration]);
  const film = { ...channel('film'), kind: 'film' as const, from: 70, headers: { 'X-A': 'b' }, subtitles: [{ url: 'http://x/it.srt', lang: 'ita' }] };
  player.play([film], 0);
  await tick();
  const at = mpv.sent.findIndex((a) => a[0] === 'loadfile');
  assert.ok(mpv.sent.slice(0, at).some((a) => a[1] === 'start' && a[2] === '70'));
  assert.ok(mpv.sent.slice(0, at).some((a) => a[1] === 'http-header-fields' && JSON.stringify(a[2]) === '["X-A: b"]'));
  player.key('up');
  assert.equal(last().browse, null, 'mentre un film si apre non c\'è una guida da sfogliare');
  mpv.onEvent({ event: 'playback-restart' });
  assert.ok(mpv.sent.some((a) => a[0] === 'sub-add'));
  mpv.sent = [];
  for (const k of ['left', 'right', 'up', 'down', 'ok'] as const) player.key(k);
  assert.deepEqual(mpv.sent.filter((a) => a[0] === 'no-osd').map((a) => a.slice(1)), [['seek', -10], ['seek', 10], ['cycle', 'audio'], ['cycle', 'sub'], ['cycle', 'pause']]);
  mpv.values = { 'time-pos': 80, duration: 90, pause: true, sid: 2, 'track-list': [{ type: 'audio', id: 2, lang: 'eng' }, { type: 'sub', id: 2, lang: 'ita' }] };
  player.key('ok');
  await tick();
  assert.match(mpv.banner(), /film · In pausa.*0:01:20.*0:01:30/s);
  player.key('right');
  await tick();
  mpv.values = { ...mpv.values, 'time-pos': 85, pause: false };
  mpv.onEvent({ event: 'playback-restart' });
  await tick();
  assert.match(mpv.banner(), /film\n.*0:01:25/s, 'a spostamento finito il punto è quello nuovo');
  player.key('down');
  await tick();
  assert.match(mpv.banner(), /Sottotitoli: italiano$/);
  player.key('up');
  await tick();
  assert.match(mpv.banner(), /Audio: nessuno$/);
  await tick(30);
  assert.deepEqual(marks[0], [85, 90]);
  mpv.onEvent({ event: 'end-file', playlist_entry_id: 1, reason: 'eof' });
  assert.deepEqual([last().channel, last().error, last().finished], [null, null, true]);
  assert.deepEqual(marks.at(-1), [1, 1]);
});

test('radio: il brano annunciato si vede e sparisce cambiando', async () => {
  const { mpv, player, last } = setup();
  player.play(queue, 0);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  mpv.onEvent({ event: 'property-change', name: 'metadata/by-key/icy-title', data: 'Artista - Brano' });
  assert.equal(last().channel?.title, 'Artista - Brano');
  player.key('down');
  assert.equal(last().channel?.title, 'Artista - Brano');
  player.key('ok');
  assert.equal(last().channel?.title, null);
  player.stop();
});

test('come va il video: dati di quello che è in onda, niente se non c\'è; dei film non si dice il titolo', async () => {
  const { mpv, player } = setup();
  assert.equal(await player.vitals(), null);
  mpv.values = { 'video-format': 'h264', width: 1920, height: 1080, 'hwdec-current': 'd3d11va', 'estimated-vf-fps': 49.98, 'frame-drop-count': 2, 'decoder-frame-drop-count': 1, 'demuxer-cache-duration': 8.4 };
  player.play(queue, 0);
  await tick();
  assert.equal(await player.vitals(), null, 'si sta ancora aprendo');
  mpv.onEvent({ event: 'playback-restart' });
  assert.equal(await player.vitals(), 'uno: h264 1920x1080, decodifica hardware: d3d11va, 50 fotogrammi al secondo, 3 persi, 8 secondi di scorta');
  mpv.values = { 'demuxer-cache-duration': 5 };
  player.play([{ ...queue[1]!, kind: 'film' }], 0);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  assert.equal(await player.vitals(), 'Film: solo audio, 5 secondi di scorta');
  player.stop();
});

test('fascia sopra il video: compare a canale partito e con OK, poi si toglie; mai comandi dai titoli', async () => {
  const { mpv, player } = setup();
  const now = Date.now();
  const programme = (title: string, start: number) => ({ start: now + start, end: now + start + 60_000, title, note: '', description: '' });
  player.schedule = (ids) => ids.map((id) => (id === 'uno' ? [programme('Un {\\an8}titolo 🎬', -30_000), programme('Poi', 30_000)] : []));
  player.play(queue, 0);
  await tick();
  assert.equal(mpv.banner(), '', 'non prima dell\'immagine');
  mpv.onEvent({ event: 'playback-restart' });
  assert.match(mpv.banner(), /1 {3}uno.*Un \\\{\\\u2060an8}titolo\n.*Dopo, (?:domani |stanotte )?alle \d\d:\d\d\n.*Poi$/s);
  player.key('down');
  player.key('ok');
  assert.match(mpv.banner(), /2 {3}due$/, 'di questo non si conosce il programma');
  player.key('back');
  assert.deepEqual(mpv.sent.slice(-2), [['osd-overlay', 1, 'none', ''], ['stop']]);
});

test('canale che cade: si riapre una volta da solo, poi lo dice; passato del tempo ci riprova', async () => {
  const { mpv, player, last } = setup({ again: 40 });
  const drop = (reason: string) => mpv.onEvent({ event: 'end-file', playlist_entry_id: mpv.entry, reason });
  player.play(queue, 0);
  await tick();
  mpv.onEvent({ event: 'playback-restart' });
  drop('eof');
  await tick();
  assert.deepEqual([last().channel?.name, last().playing, mpv.loaded().length], ['uno', false, 2]);
  mpv.onEvent({ event: 'playback-restart' });
  await tick(50);
  drop('error');
  await tick();
  assert.equal(mpv.loaded().length, 3, 'era andato bene per un po\': si riprova');
  mpv.onEvent({ event: 'playback-restart' });
  drop('eof');
  assert.match(last().error!, /«uno» ha smesso di trasmettere/);
  assert.equal(mpv.loaded().length, 3);
});
