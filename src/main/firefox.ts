// Il browser dei siti è una copia di Firefox tutta di Streambox (la prepara strumenti/firefox.mjs), con un profilo suo:
// Windows non la conosce, e gli altri browser del PC non vengono toccati.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const BLOCKED = { BlockNewRequests: true };

/** Il componente di Streambox. */
export const EXTENSION = 'tv@streambox.local';

/** Niente domande e riquadri che dal divano non si possono chiudere. Il blocco della pubblicità lo scarica Firefox, dal sito di Mozilla. */
const POLICIES = {
  ExtensionSettings: {
    // Nelle finestre private Firefox lascia entrare solo i componenti a cui lo si dice.
    [EXTENSION]: { private_browsing: true },
    'uBlock0@raymondhill.net': { installation_mode: 'force_installed', install_url: 'https://addons.mozilla.org/firefox/downloads/latest/ublock-origin/latest.xpi', private_browsing: true },
  },
  // Gli aggiornamenti li fa Streambox quando nessuno guarda: Firefox per farli da solo si riavvierebbe sotto il naso.
  DisableAppUpdate: true,
  DisableDefaultBrowserAgent: true,
  // Quello che si scrive nei siti non si conserva: niente suggerimenti con le parole di chi c'era prima.
  DisableFormHistory: true,
  DisableTelemetry: true,
  DisableFirefoxStudies: true,
  DontCheckDefaultBrowser: true,
  EncryptedMediaExtensions: { Enabled: true },
  NoDefaultBookmarks: true,
  OfferToSaveLogins: false,
  OverrideFirstRunPage: '',
  OverridePostUpdatePage: '',
  Permissions: { Camera: BLOCKED, Microphone: BLOCKED, Location: BLOCKED, Notifications: BLOCKED },
  PictureInPicture: { Enabled: false },
};

const PREFS: Record<string, string | number | boolean> = {
  // Il nostro componente non è firmato da Mozilla e sta già nel profilo: Firefox ESR lo permette, se glielo si dice.
  'xpinstall.signatures.required': false,
  'extensions.autoDisableScopes': 14,
  // Un tasto premuto sul telefono per Firefox non è un gesto sulla pagina: video e schermo intero devono andare lo stesso.
  'full-screen-api.allow-trusted-requests-only': false,
  'full-screen-api.warning.timeout': 0,
  'media.autoplay.default': 0,
  'media.autoplay.blocking_policy': 0,
  'browser.navigation.requireUserInteraction': false,
  // Quello che un sito aprirebbe in un'altra finestra resta in questa.
  'browser.link.open_newwindow.restriction': 0,
  'browser.translations.automaticallyPopup': false,
  'browser.aboutwelcome.enabled': false,
  'browser.tabs.warnOnClose': false,
  'browser.warnOnQuit': false,
  // Dopo uno spegnimento brusco si riparte puliti, senza domande.
  'browser.sessionstore.resume_from_crash': false,
  'toolkit.startup.max_resumed_crashes': -1,
};

/** `STREAMBOX_BROWSER` serve alle prove. */
export function findFirefox(appDir: string, env = process.env): string | null {
  const path = env.STREAMBOX_BROWSER || join(appDir, 'firefox', process.platform === 'win32' ? 'firefox.exe' : 'firefox');
  return existsSync(path) ? path : null;
}

/** La versione scritta accanto al programma, o null se Firefox non c'è. */
export function firefoxVersion(appDir: string): string | null {
  const exe = findFirefox(appDir);
  if (!exe) return null;
  try {
    return `Firefox ${/^Version=(.+)$/m.exec(readFileSync(join(dirname(exe), 'application.ini'), 'utf8'))![1]!.trim()}`;
  } catch {
    return 'Firefox';
  }
}

/** Scrive solo ciò che è cambiato: Firefox reinstalla il componente quando vede il file nuovo. */
function put(file: string, content: Buffer): void {
  if (existsSync(file) && readFileSync(file).equals(content)) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** Da fare a Firefox chiuso, prima di ogni avvio. */
export function prepareFirefox(exe: string, profile: string, extension: string): void {
  const prefs = { ...PREFS, ...JSON.parse(process.env.STREAMBOX_BROWSER_PREFS || '{}') as typeof PREFS };
  put(join(dirname(exe), 'distribution', 'policies.json'), Buffer.from(JSON.stringify({ policies: POLICIES }, null, 2)));
  put(join(profile, 'user.js'), Buffer.from(Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});\n`).join('')));
  put(join(profile, 'extensions', `${EXTENSION}.xpi`), readFileSync(extension));
}
