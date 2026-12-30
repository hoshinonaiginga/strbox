import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Library } from '../src/main/library.ts';
import { parseM3u } from '../src/main/m3u.ts';
import { cleanSource } from '../src/main/source.ts';

const LIST = `\uFEFF#EXTM3U url-tvg="http://guida.example"
#EXTINF:-1 tvg-id="uno" tvg-logo="https://loghi.example/uno.png" group-title="Nazionali;HD",Canale, Uno
http://canali.example/uno.m3u8

#EXTINF:-1 group-title="A, B" tvg-logo="file:///c:/segreto.png",Due
#EXTVLCOPT:http-user-agent=Prova/1.0
#EXTVLCOPT:http-referrer=https://sito.example/
https://canali.example/due.m3u8\r
#EXTINF:-1,Due
https://canali.example/due-bis.m3u8|User-Agent=Altro%2F2&Referer=https://x.example/
#EXTGRP:Radio
#EXTINF:0 tvg-name="Tre"
rtmp://canali.example/tre
#EXTINF:-1,Quattro
udp://@239.0.0.1:1234
#EXTINF:-1,File del PC
file:///c:/Windows/win.ini
#EXTINF:-1,Percorso
C:\\film\\casa.mp4
#EXTINF:-1,Speciale
av://lavfi:testsrc
`;

test('legge nomi, gruppi, loghi e intestazioni; scarta ciò che non è un flusso di rete', () => {
  const c = parseM3u(LIST, 'l');
  assert.deepEqual(c.map((x) => [x.name, x.group, x.logo, x.url, x.userAgent, x.referrer]), [
    ['Canale, Uno', 'Nazionali', 'https://loghi.example/uno.png', 'http://canali.example/uno.m3u8', null, null],
    ['Due', 'A, B', null, 'https://canali.example/due.m3u8', 'Prova/1.0', 'https://sito.example/'],
    ['Due', 'Altri', null, 'https://canali.example/due-bis.m3u8', 'Altro/2', 'https://x.example/'],
    ['Tre', 'Radio', null, 'rtmp://canali.example/tre', null, null],
    ['Quattro', 'Radio', null, 'udp://@239.0.0.1:1234', null, null],
  ]);
  assert.equal(new Set(c.map((x) => x.id)).size, 5);
});

test('altre intestazioni, nei tre modi in cui le liste le scrivono; valgono solo per il loro canale', () => {
  const c = parseM3u(`#EXTM3U
#EXTINF:-1,Uno
#EXTHTTP:{"Origin":"https://tv.example","user-agent":"Prova/2.0","Male:":"x","Vuota":"","Numero":3,"Spezzata":"a\\r\\nHost: altro"}
#EXTVLCOPT:http-cookie=a=1; b=2
https://canali.example/uno.m3u8|X-Chiave=due+tre&Referer=https://x.example/
#EXTINF:-1,Due
#EXTHTTP:non è json
#EXTVLCOPT:http-reconnect=true
https://canali.example/due.m3u8
#EXTINF:-1,Tre
#EXTHTTP:null
https://canali.example/tre.m3u8`, 'l');
  assert.deepEqual(c.map((x) => [x.name, x.userAgent, x.referrer, x.headers]), [
    ['Uno', 'Prova/2.0', 'https://x.example/', { Origin: 'https://tv.example', cookie: 'a=1; b=2', 'X-Chiave': 'due tre' }],
    ['Due', null, null, {}],
    ['Tre', null, null, {}],
  ]);
});

test('se cambia l\'indirizzo del canale il suo identificativo resta', () => {
  const ids = (text: string) => parseM3u(text, 'l').map((c) => c.id);
  assert.deepEqual(ids(LIST.replaceAll('canali.example', 'nuovo.example')), ids(LIST));
});

test('indirizzi incollati', () => {
  assert.equal(cleanSource('  Https://a.it/x.m3u \n'), 'https://a.it/x.m3u');
  assert.equal(cleanSource('a.it/x.m3u'), 'https://a.it/x.m3u');
  assert.equal(cleanSource('"C:\\Liste\\tv.m3u"'), 'C:\\Liste\\tv.m3u');
});

test('aggiunta, preferiti, aggiornamento, lista irraggiungibile, rimozione', async () => {
  let body: string | Buffer = LIST;
  let status = 200;
  const web = createServer((_req, res) => res.writeHead(status).end(body)).listen(0, '127.0.0.1');
  await once(web, 'listening');
  const url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/tv.m3u`;
  const dir = mkdtempSync(join(tmpdir(), 'streambox-'));
  try {
    let changes = 0;
    const library = new Library(dir, () => changes++);
    status = 404;
    assert.match((await library.add(url))!, /404/);
    status = 200;
    body = '<html>ciao</html>';
    assert.match((await library.add(url))!, /non c'è una lista/);
    body = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttp://a.example/v.m3u8';
    assert.match((await library.add(url))!, /un solo canale/);
    assert.equal(library.info().lists.length, 0);
    assert.equal(changes, 0);

    body = Buffer.from('#EXTM3U\n#EXTINF:-1,Perché\nhttp://a.example/1\n#EXTINF:-1,Due\nhttp://a.example/2', 'latin1');
    assert.equal(await library.add(url), null);
    assert.match((await library.add(url))!, /c'è già/);
    const [first, second] = library.info().channels;
    assert.equal(first!.name, 'Perché');
    library.toggleFavorite(second!.id);
    library.toggleFavorite(first!.id);
    library.toggleFavorite(first!.id);

    for (const c of [first!, second!, first!, first!]) library.addRecent(c.id);
    library.addRecent('altra-lista');
    for (let i = 0; i < 9; i++) library.addRecent(`x${i}`);
    assert.deepEqual(library.info().recents.slice(-3), ['altra-lista', first!.id, second!.id], 'dal più recente, senza doppioni');
    library.addRecent('x9');
    assert.equal(library.info().recents.length, 12, 'i più vecchi escono');
    library.addRecent(second!.id);

    // Al riavvio tutto c'è ancora, anche se il sito non risponde più.
    web.close();
    web.closeAllConnections();
    const again = new Library(dir);
    await again.refreshAll();
    assert.deepEqual(again.info().channels.map((c) => c.name), ['Perché', 'Due']);
    assert.deepEqual(again.info().favorites, [second!.id]);
    assert.equal(again.info().recents[0], second!.id);
    assert.deepEqual(again.find([second!.id, 'inesistente']).map((c) => c.url), ['http://a.example/2']);

    again.remove(again.info().lists[0]!.id);
    const empty = new Library(dir).info();
    assert.deepEqual([empty.lists, empty.channels, empty.favorites, empty.recents.includes(second!.id)], [[], [], [], false]);
    assert.deepEqual(readdirSync(join(dir, 'liste')), []);
  } finally {
    web.close();
  }
});

test('lista da file del PC; file rovinato messo da parte', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'streambox-'));
  writeFileSync(join(dir, 'tv.m3u'), LIST);
  writeFileSync(join(dir, 'canali.json'), '{rotto');
  const library = new Library(dir);
  assert.ok(existsSync(join(dir, 'canali.json.rovinato')));
  assert.match((await library.add(join(dir, 'manca.m3u')))!, /non trovato/);
  assert.equal(await library.add(join(dir, 'tv.m3u')), null);
  assert.equal(library.info().lists[0]!.name, 'tv.m3u');
  assert.equal(library.info().lists[0]!.count, 5);
});
