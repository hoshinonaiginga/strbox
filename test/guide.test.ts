import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { channelKey, parseGuide, parseTime, TvGuide } from '../src/main/guide.ts';
import type { ChannelInfo } from '../src/shared/protocol.ts';

const HOUR = 3_600_000;
const stamp = (ms: number) => `${new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14)} +0000`;
const programme = (channel: string, start: number, end: number, title: string, rest = '') =>
  `<programme start="${stamp(start)}" stop="${stamp(end)}" channel="${channel}">\n<title lang="it">${title}</title>${rest}\n</programme>`;
const file = (names: Record<string, string>, ...programmes: string[]) =>
  `<?xml version="1.0"?><tv>${Object.entries(names).map(([id, n]) => `<channel id="${id}"><display-name>${n}</display-name></channel>`).join('')}${programmes.join('\n')}</tv>`;
const channel = (id: string, name: string, section: ChannelInfo['section'] = 'tv'): ChannelInfo => ({ id, section, name, group: '', logo: null });

test('orari con e senza fuso', () => {
  assert.equal(parseTime('20261230203000 +0100'), Date.UTC(2026, 11, 30, 19, 30));
  assert.equal(parseTime('20261230203000 -0330'), Date.UTC(2026, 11, 31, 0, 0));
  assert.equal(parseTime('202612302030'), Date.UTC(2026, 11, 30, 20, 30));
  assert.ok(Number.isNaN(parseTime('domani')));
});

test('lo stesso canale con nomi diversi si riconosce, uno simile no', () => {
  for (const [ours, theirs] of [
    ['Rai 1', 'Rai 1 HD  101'], ['Rai 4', 'Rai 4  5021'], ['20 Mediaset', '20'], ['27 Twentyseven', 'IT - Mediaset 27 Twentyseven'], ['TGCOM 24', 'TGCom'],
    ['Rai News 24', 'IT - Rai News'], ['Sportitalia', 'IT - Sport Italia'], ['TV 2000', 'IT - TV2000'], ['La7', 'LA7 HD'], ['La5', 'IT - La 5'], ['Giallo', 'Giallo TV'],
  ]) assert.equal(channelKey(ours!), channelKey(theirs!), ours);
  for (const [ours, theirs] of [
    ['Rai 3 Friuli Venezia Giulia', 'Rai 3'], ['Rai 4K', 'Rai 4'], ['Sport', 'Rai Sport'], ['Super! POP', 'Super!'], ['Supertv', 'Super!'], ['Italia2TV', 'Italia 2'],
    ['Discovery', 'Discovery +1'], ['Sportitalia Plus', 'Sportitalia'], ['Radio 105', 'Radio'], ['Canale 8', 'Canale 5'],
  ]) assert.notEqual(channelKey(ours!), channelKey(theirs!), ours);
});

test('legge i programmi dei canali chiesti e scarta il resto', async () => {
  const t = Date.UTC(2026, 11, 30, 20);
  const xml = file({ 'a&amp;b': 'IT - Rai 1', due: 'Rai 2', tre: 'Canale 5' },
    programme('a&amp;b', t + HOUR, t + 2 * HOUR, 'Dopo'),
    programme('a&amp;b', t - HOUR, t + 2 * HOUR, 'Tom &amp; Jerry &#232; &quot;qui&quot;', '<sub-title>Ep.1</sub-title><category>Film</category><desc>'.concat('parola '.repeat(80), '</desc>')),
    programme('a&amp;b', t + HOUR, t + HOUR, 'Durata zero'),
    programme('a&amp;b', t - 3 * HOUR, t - 2 * HOUR, 'Già finito'),
    programme('a&amp;b', t + 90 * HOUR, t + 91 * HOUR, 'Troppo in là'),
    programme('due', t, t + HOUR, 'Film di là', '<category>Intrattenimento</category><category>Fiction</category>'),
    programme('tre', t, t + HOUR, 'Non chiesto'));
  const found = await parseGuide(xml, new Set(['rai1', 'rai2']), t, t + 72 * HOUR);
  assert.deepEqual(Object.keys(found), ['rai1', 'rai2']);
  assert.deepEqual(found.rai1!.map((p) => [p.title, p.note, p.end]), [['Tom & Jerry è "qui"', 'Ep.1', t + HOUR], ['Dopo', '', t + 2 * HOUR]]);
  assert.match(found.rai1![0]!.description, /parola…$/);
  assert.ok(found.rai1![0]!.description.length <= 261);
  assert.equal(found.rai2![0]!.note, 'Fiction');
});

async function site(pages: Record<string, () => Buffer | string | null>) {
  const server = createServer((req, res) => {
    const body = pages[req.url!]?.() ?? null;
    if (body === null) res.writeHead(500).end();
    else res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: (path: string) => `http://127.0.0.1:${port}${path}`, close: () => { server.close(); server.closeAllConnections(); } };
}

test('la prima raccolta vale, la seconda riempie i buchi, e la copia resta', async () => {
  const now = Date.now();
  let broken = false;
  let asked = 0;
  const s = await site({
    '/uno': () => { asked++; return broken ? 'non è un palinsesto' : gzipSync(file({ r1: 'Rai 1' }, programme('r1', now - HOUR, now + HOUR, 'Dalla prima'), programme('r1', now + HOUR, now + 2 * HOUR, 'Poi'))); },
    '/due': () => (broken ? null : gzipSync(file({ r1: 'Rai1', rt: 'Real Time', tv8: 'TV8 HD' }, programme('r1', now - HOUR, now + HOUR, 'Dalla seconda'), programme('rt', now - HOUR, now + HOUR, 'Solo qui'), programme('tv8', now, now + HOUR, 'MasterChef')))),
  });
  const saved = join(mkdtempSync(join(tmpdir(), 'guida-')), 'palinsesto.json');
  // La lista "m" è di altri paesi: il suo TV8 non è quello italiano. La radio non c'entra.
  let channels = [channel('i-1', 'Rai 1'), channel('i-2', 'Real Time'), channel('i-3', 'Rai 3 Friuli'), channel('m-1', 'TV8'), channel('x-1', 'Rai 1', 'radio')];
  let changes = 0;
  const make = () => new TvGuide(saved, () => channels, () => { changes++; }, [s.url('/uno'), s.url('/due')]);
  const guide = make();
  assert.deepEqual(guide.current(), {});
  await guide.refresh();
  assert.deepEqual(Object.entries(guide.current()).map(([id, list]) => [id, list[0]!.title]), [['i-1', 'Dalla prima'], ['i-2', 'Solo qui']]);
  const titles = (id: string, at?: number) => { const p = guide.onAir(id, at); return p && [p.now?.title, p.next?.title]; };
  assert.deepEqual(titles('i-1'), ['Dalla prima', 'Poi']);
  assert.deepEqual(titles('i-1', now - 2 * HOUR), [undefined, 'Dalla prima']);
  assert.deepEqual(titles('i-2'), ['Solo qui', undefined]);
  assert.equal(titles('i-3'), null);
  assert.equal(titles('i-1', now + 30 * HOUR), null);
  assert.equal(changes, 1);
  await guide.refresh(true);
  assert.equal(asked, 1, 'fresco: non si riscarica');

  // Un preferito non cambia nulla; un canale nuovo sì.
  guide.channelsChanged();
  assert.equal(changes, 1);
  channels = channels.filter((c) => c.id !== 'i-2');
  guide.channelsChanged();
  assert.equal(changes, 2);

  // Riaperta senza rete: vale la copia.
  broken = true;
  channels = [...channels, channel('i-9', 'Nove')];
  const later = make();
  await later.refresh();
  assert.equal(asked, 2);
  assert.equal(later.current()['i-1']![0]!.title, 'Dalla prima');
  await later.refresh();
  assert.equal(asked, 2, 'dopo un errore si aspetta');
  await later.refresh(true);
  assert.equal(asked, 3, 'tornato internet si riprova subito');
  assert.ok(existsSync(saved));
  s.close();
});

test('se la prima raccolta non risponde si usa la seconda, e un file enorme non passa', async () => {
  const now = Date.now();
  const s = await site({ '/bomba': () => gzipSync(Buffer.alloc(130 * 1024 * 1024)), '/due': () => file({ r1: 'Rai 1' }, programme('r1', now - HOUR, now + HOUR, 'Riserva')) });
  const guide = new TvGuide(join(mkdtempSync(join(tmpdir(), 'guida-')), 'p.json'), () => [channel('i-1', 'Rai 1')], () => {}, [s.url('/bomba'), s.url('/due')]);
  await guide.refresh();
  assert.equal(guide.current()['i-1']![0]!.title, 'Riserva');
  s.close();
});
