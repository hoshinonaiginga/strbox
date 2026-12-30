// RetroArch fa girare i giochi: una copia tutta di Streambox (la prepara strumenti/giochi.mjs), con le impostazioni riscritte a ogni avvio.
// Il telefono la comanda come se fosse una tastiera. RetroArch saprebbe ricevere i tasti dalla rete, ma da chiunque: quella porta resta chiusa.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ConsoleId, PadKey } from '../shared/consoles.ts';

const windows = process.platform === 'win32';

export interface Core {
  /** Emulatore, dal nome del suo file. */
  core: string;
  files: string[];
  /** Uscita video più adatta su Windows. */
  video: 'd3d11' | 'glcore' | 'vulkan';
  args?: string[];
  options?: Record<string, string>;
  /** Cosa cambia con «Leggero», per i giochi che vanno a scatti. */
  light?: Record<string, string>;
  /** Senza questi file non parte: cartella dentro BIOS. */
  bios?: string;
}

/** Le risoluzioni sono scelte per la grafica integrata del Ryzen 3 4300U. */
export const CORES: Record<ConsoleId, Core> = {
  nes: { core: 'fceumm', files: ['nes', 'unf', 'zip'], video: 'd3d11' },
  snes: { core: 'snes9x', files: ['sfc', 'smc', 'swc', 'fig', 'zip'], video: 'd3d11' },
  md: { core: 'genesis_plus_gx', files: ['md', 'smd', 'gen', 'bin', '68k', 'zip'], video: 'd3d11' },
  gb: { core: 'gambatte', files: ['gb', 'gbc', 'zip'], video: 'd3d11' },
  gba: { core: 'mgba', files: ['gba', 'zip'], video: 'd3d11' },
  ps1: {
    core: 'pcsx_rearmed', files: ['m3u', 'cue', 'chd', 'pbp', 'iso', 'img', 'bin'], video: 'd3d11',
    // Controller con le levette.
    args: ['--device=1:517'],
    options: { pcsx_rearmed_neon_enhancement_enable: 'enabled' },
  },
  n64: { core: 'mupen64plus_next', files: ['z64', 'n64', 'v64', 'zip'], video: 'glcore', options: { 'mupen64plus-43screensize': '1280x960' } },
  dc: {
    core: 'flycast', files: ['m3u', 'gdi', 'cue', 'chd', 'cdi'], video: 'vulkan',
    // Di suo aprirebbe porte sul router e cercherebbe avversari in rete.
    options: { reicast_upnp: 'disabled', reicast_dcnet: 'disabled', reicast_internal_resolution: '1280x960', reicast_region: 'Europe', reicast_language: 'Italian' },
  },
  psp: { core: 'ppsspp', files: ['iso', 'cso', 'chd', 'pbp'], video: 'vulkan', options: { ppsspp_internal_resolution: '1440x816', ppsspp_language: 'Italian' } },
  ps2: {
    core: 'pcsx2', files: ['m3u', 'iso', 'chd', 'cso', 'zso', 'gz'], video: 'vulkan', bios: join('pcsx2', 'bios'),
    options: { pcsx2_mtvu: 'enabled', pcsx2_analog_mode1: 'enabled', pcsx2_ilink: 'disabled' },
    light: {
      pcsx2_ee_cycle_rate: '75% (Underclock)', pcsx2_ee_cycle_skip: 'Mild Underclock', pcsx2_blending_accuracy: 'Minimum',
      pcsx2_hw_download_mode: 'Unsynchronized', pcsx2_fastcdvd: 'enabled',
    },
  },
};

/** Tasto della tastiera che fa le veci di ogni tasto del controller, col nome che gli dà RetroArch. */
const KEYBOARD: Record<PadKey, [config: string, key: string]> = {
  b: ['b', 'z'], a: ['a', 'x'], y: ['y', 'a'], x: ['x', 's'], l: ['l', 'q'], r: ['r', 'w'], l2: ['l2', 'e'], r2: ['r2', 'r'], l3: ['l3', 'd'], r3: ['r3', 'f'],
  select: ['select', 'space'], start: ['start', 'enter'], up: ['up', 'up'], down: ['down', 'down'], left: ['left', 'left'], right: ['right', 'right'],
  lUp: ['l_y_minus', 'i'], lDown: ['l_y_plus', 'k'], lLeft: ['l_x_minus', 'j'], lRight: ['l_x_plus', 'l'],
  rUp: ['r_y_minus', 'num1'], rDown: ['r_y_plus', 'num2'], rLeft: ['r_x_minus', 'num3'], rRight: ['r_x_plus', 'num4'],
};

/** `STREAMBOX_RETROARCH` serve alle prove. */
export function findRetroArch(appDir: string, env = process.env): string | null {
  const path = env.STREAMBOX_RETROARCH || join(appDir, 'retroarch', windows ? 'retroarch.exe' : 'retroarch');
  return existsSync(path) ? path : null;
}

export const corePath = (exe: string, console: ConsoleId) => join(dirname(exe), 'cores', `${CORES[console].core}_libretro.${windows ? 'dll' : 'so'}`);

export interface Places {
  /** Impostazioni e file provvisori. */
  work: string;
  bios: string;
  saves: string;
}

const lines = (values: Record<string, string>) => Object.entries(values).map(([k, v]) => `${k} = "${v}"\n`).join('');

/** Scrive le impostazioni e restituisce gli argomenti con cui aprire il gioco. */
export function prepareRetroArch(exe: string, console: ConsoleId, light: boolean, file: string, { work, bios, saves }: Places): string[] {
  const { video, options, light: lighter, args = [] } = CORES[console];
  const config = join(work, 'retroarch.cfg');
  const coreOptions = join(work, 'emulatori.cfg');
  for (const dir of [work, bios, saves]) mkdirSync(dir, { recursive: true });
  writeFileSync(coreOptions, lines({ ...options, ...(light ? lighter : {}) }));
  writeFileSync(config, lines({
    system_directory: bios,
    savefile_directory: saves,
    savestate_directory: saves,
    cache_directory: work,
    core_options_path: coreOptions,
    global_core_options: 'true',
    config_save_on_exit: 'false',
    // Una cartella di salvataggi per console. Si scrivono anche mentre si gioca: se va via la corrente si perde poco.
    sort_savefiles_enable: 'false',
    sort_savefiles_by_content_enable: 'true',
    autosave_interval: '10',
    video_driver: windows ? video : 'gl',
    video_fullscreen: 'true',
    video_windowed_fullscreen: 'true',
    video_font_enable: 'false',
    ...(windows ? { input_driver: 'dinput' } : { input_driver: 'x', audio_driver: 'null' }),
    pause_nonactive: 'false',
    ui_companion_start_on_boot: 'false',
    network_cmd_enable: 'false',
    network_remote_enable: 'false',
    // Le scorciatoie di RetroArch valgono solo tenendo premuto questo tasto, che nessuno ha: altrimenti L e Spazio accelerano il gioco.
    input_enable_hotkey: 'f15',
    ...Object.fromEntries(Object.values(KEYBOARD).map(([name, key]) => [`input_player1_${name}`, key])),
  }));
  return ['--config', config, '--libretro', corePath(exe, console), ...args, file];
}
