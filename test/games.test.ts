import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { Games, gameName } from '../src/main/games.ts';
import { CORES, corePath } from '../src/main/retroarch.ts';
import { CONSOLE_IDS, CONSOLES, PAD, padBit, type PadKey } from '../src/shared/consoles.ts';

// Al posto di RetroArch un programma che scrive con che cosa è stato aperto e aspetta di essere chiuso.
let dir: string;
let games: Games;
let keys: string[];
let closed: (string | null)[];
const put = (path: string, text = 'x') => { const file = join(dir, 'giochi', path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const until = async (check: () => boolean) => { for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(check()); };
const names = async () => (await games.list()).games.map((g) => g.id);

function retroarch(script: string): void {
  const exe = join(dir, 'programma', 'retroarch');
  mkdirSync(join(dir, 'programma', 'cores'), { recursive: true });
  writeFileSync(exe, `#!/bin/sh\n${script}\n`);
  chmodSync(exe, 0o755);
  for (const id of CONSOLE_IDS) writeFileSync(corePath(exe, id), '');
  process.env.STREAMBOX_RETROARCH = exe;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'streambox-'));
  keys = [];
  closed = [];
  process.env.STREAMBOX_GAMES = join(dir, 'giochi');
  retroarch(`echo "$@" > '${dir}/aperto'\ntrap 'exit 0' TERM\nwhile :; do sleep 0.02; done`);
  games = new Games({ appDir: dir, dataDir: dir, input: { pad: (key, down) => { keys.push(`${down ? '+' : '-'}${key}`); return true; } }, onChange: () => {}, onClosed: (e) => closed.push(e) });
});
afterEach(async () => {
  games.close();
  await until(() => !games.isOpen);
  delete process.env.STREAMBOX_GAMES;
  delete process.env.STREAMBOX_RETROARCH;
});

test('nomi puliti dalle sigle', () => {
  assert.equal(gameName('Sonic_Adventure (Europe) (En,Fr) [!].gdi'), 'Sonic Adventure');
  assert.equal(gameName('(prova).nes'), '(prova)');
});

test('file dal nome che non dice niente: vale la cartella; i .cue vecchi, non in UTF-8, si leggono lo stesso', async () => {
  put('Dreamcast/Crazy Taxi v1.004 (Europe)/disc.gdi'); put('Dreamcast/Shenmue_II/disc.gdi'); put('PSP/Patapon/EBOOT.PBP'); put('PSP/EBOOT.PBP');
  put('Super Nintendo/A/Mario.sfc'); put('Super Nintendo/B/Mario.sfc');
  put('PlayStation/Caffè.bin');
  writeFileSync(join(dir, 'giochi/PlayStation/Caffè.cue'), Buffer.from('FILE "Caffè.bin" BINARY', 'latin1'));
  assert.deepEqual((await games.list()).games.map((g) => g.name).sort(), ['A', 'B', 'Caffè', 'Crazy Taxi v1.004', 'EBOOT', 'Patapon', 'Shenmue II']);
});

test('ogni gioco salva in una cartella come la sua; se le impostazioni non si scrivono lo dice e si può riprovare', async () => {
  const config = () => readFileSync(join(dir, 'giochi/retroarch.cfg'), 'utf8');
  put('Mega Drive/Aladdin/Aladdin.zip');
  await names();
  mkdirSync(join(dir, 'giochi/retroarch.cfg'));
  assert.match(games.play('Mega Drive/Aladdin/Aladdin.zip')!, /spazio/);
  assert.equal(games.isOpen, false);
  rmdirSync(join(dir, 'giochi/retroarch.cfg'));
  assert.equal(games.play('Mega Drive/Aladdin/Aladdin.zip'), null);
  assert.ok(config().includes(`savefile_directory = "${join(dir, 'giochi/Salvataggi/Mega Drive/Aladdin')}"\n`));
  assert.ok(existsSync(join(dir, 'giochi/Salvataggi/Mega Drive/Aladdin')));
});

test('l\'elenco: solo i file di quella console, senza i pezzi dei dischi', async () => {
  put('NES/Uno.nes'); put('NES/leggimi.txt'); put('NES/sotto/Due.ZIP');
  put('PlayStation/Gioco/Gioco (Disc 1).cue', 'FILE "Gioco (Disc 1) (Track 1).bin" BINARY\nFILE "Gioco (Disc 1) (Track 2).bin" BINARY');
  put('PlayStation/Gioco/Gioco (Disc 1) (Track 1).bin'); put('PlayStation/Gioco/Gioco (Disc 1) (Track 2).bin');
  put('PlayStation/Lungo.m3u', 'Lungo CD1.chd\nLungo CD2.chd'); put('PlayStation/Lungo CD1.chd'); put('PlayStation/Lungo CD2.chd'); put('PlayStation/Solo.bin');
  put('PlayStation 2/Alfa (Europe).iso'); put('PlayStation 2/Alfa (USA).iso');
  put('Altro/Boh.nes'); put('Salvataggi/NES/Uno.srm');
  assert.deepEqual(await names(), [
    'NES/sotto/Due.ZIP', 'NES/Uno.nes', 'PlayStation/Gioco/Gioco (Disc 1).cue', 'PlayStation/Lungo.m3u', 'PlayStation/Solo.bin', 'PlayStation 2/Alfa (Europe).iso', 'PlayStation 2/Alfa (USA).iso',
  ]);
  const info = await games.list();
  assert.equal(info.ready, true);
  assert.deepEqual(info.games.slice(-2).map((g) => g.name), ['Alfa (Europe)', 'Alfa (USA)']);
  assert.deepEqual(info.games.map((g) => g.light), [null, null, null, null, null, false, false]);
});

test('apre il gioco con le sue impostazioni, passa i tasti e si chiude con Indietro', async () => {
  put('PlayStation/Crash.cue');
  await names();
  assert.equal(games.play('PlayStation/../../fuori'), 'Questo gioco non c\'è più.');
  assert.equal(games.play('PlayStation/Crash.cue'), null);
  await until(() => existsSync(join(dir, 'aperto')));
  assert.match(readFileSync(join(dir, 'aperto'), 'utf8'), /--libretro .*pcsx_rearmed_libretro\.\w+ --device=1:517 .*Crash\.cue/);
  const config = readFileSync(join(dir, 'giochi/retroarch.cfg'), 'utf8');
  for (const line of ['network_cmd_enable = "false"', 'network_remote_enable = "false"', 'input_enable_hotkey = "f15"', 'input_player1_l_x_plus = "l"', `system_directory = "${join(dir, 'giochi/BIOS')}"`]) assert.ok(config.includes(`${line}\n`), line);
  // Ogni tasto del controller ha il suo, diverso dagli altri.
  const bound = [...config.matchAll(/^input_player1_\w+ = "(.+)"$/gm)].map((m) => m[1]);
  assert.equal(new Set(bound).size, PAD.length);
  assert.deepEqual(games.playing, { name: 'Crash', console: 'ps1' });

  games.pad(padBit('b') | padBit('lUp'));
  games.pad(padBit('lUp') | padBit('rRight'));
  assert.deepEqual(keys, ['+b', '+lUp', '-b', '+rRight']);
  // OK dal telecomando è un tocco; il volume resta alla TV.
  assert.deepEqual([games.key('ok'), games.key('volumeUp'), games.key('enter')], [true, false, true]);
  await until(() => keys.at(-1) === '-b');
  assert.equal(games.key('back'), true);
  assert.deepEqual(keys.slice(-2), ['-lUp', '-rRight']);
  assert.equal(games.playing, null);
  await until(() => !games.isOpen);
  assert.deepEqual(closed, [null]);
});

test('PlayStation 2: senza BIOS lo dice, «Leggero» cambia le impostazioni e resta scelto', async () => {
  const id = 'PlayStation 2/Alfa.iso';
  put(id);
  await names();
  assert.match(games.play(id)!, /serve il BIOS.*pcsx2/);
  put('BIOS/pcsx2/bios/bios.bin');
  games.toggleLight(id);
  assert.equal((await games.list()).games[0]!.light, true);
  assert.equal(games.play(id), null);
  const options = readFileSync(join(dir, 'giochi/emulatori.cfg'), 'utf8');
  assert.match(options, /pcsx2_mtvu = "enabled"/);
  assert.match(options, /pcsx2_ee_cycle_rate = "75% \(Underclock\)"/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'giochi.json'), 'utf8')), { light: [id] });
});

test('un gioco che si chiude subito dà un messaggio; se manca l\'emulatore lo dice', async () => {
  retroarch('exit 1');
  put('NES/Rotto.nes');
  await names();
  assert.equal(games.play('NES/Rotto.nes'), null);
  await until(() => closed.length === 1);
  assert.match(closed[0]!, /«Rotto» non parte/);
  process.env.STREAMBOX_RETROARCH = join(dir, 'nulla');
  assert.equal((await games.list()).ready, false);
  assert.match(games.play('NES/Rotto.nes')!, /Manca il programma/);
});

test('ogni console ha il suo emulatore, e i tasti sul telefono esistono e non si ripetono', () => {
  for (const id of CONSOLE_IDS) {
    const { face, left = [], right = [], small = [], ok }: { face: [string, PadKey][]; left?: [string, PadKey][]; right?: [string, PadKey][]; small?: [string, PadKey][]; ok: PadKey } = CONSOLES[id].pad;
    const used = [...face, ...left, ...right, ...small].map(([, key]) => key);
    assert.ok(CORES[id].files.length > 0 && used.includes(ok), id);
    assert.equal(new Set(used).size, used.length, id);
    assert.ok(used.every((k) => PAD.includes(k)), id);
  }
});

test('di ogni console si dice dove vanno i giochi e che cosa manca, anche se è vuota', async () => {
  put('Game Boy/Tetris.gb');
  const { consoles } = await games.list();
  assert.deepEqual(Object.keys(consoles), CONSOLE_IDS);
  assert.ok(CONSOLE_IDS.every((id) => consoles[id].emulator && consoles[id].files.length > 0));
  assert.equal(consoles.ps2.folder, join(dir, 'giochi', 'PlayStation 2'));
  assert.deepEqual(CONSOLE_IDS.filter((id) => consoles[id].bios), ['ps2'], 'solo questa senza BIOS non parte');
  put('BIOS/pcsx2/bios/scph.bin');
  assert.equal((await games.list()).consoles.ps2.bios, null);
});
