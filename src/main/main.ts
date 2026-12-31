import { app, BrowserWindow, ipcMain, Menu, powerMonitor, powerSaveBlocker, shell } from 'electron';
import { statSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import type { Applied, Field, MenuId, NavAction, PhonesInfo, Place, Repair, Section, SettingsInfo, SourceInfo, Style, Title, TitleDetail } from '../shared/protocol.ts';
import { Addons } from './addons.ts';
import { categoryList } from './categories.ts';
import { SiteBrowser } from './browser.ts';
import { Connection, internetWorks } from './connection.ts';
import { Desktop } from './desktop.ts';
import { DeviceStore } from './devices.ts';
import { diagnose } from './diagnosis.ts';
import { firefoxVersion } from './firefox.ts';
import { Fixtures } from './fixtures.ts';
import { Games } from './games.ts';
import { TvGuide } from './guide.ts';
import { createInput } from './input.ts';
import { Library } from './library.ts';
import { closeLog, describe, log, logSeldom, openLog, where } from './log.ts';
import { Mpv } from './mpv.ts';
import { lanAddresses } from './network.ts';
import { Pairing } from './pairing.ts';
import { Player } from './player.ts';
import { powerOff } from './power.ts';
import { Progress } from './progress.ts';
import { findRetroArch } from './retroarch.ts';
import { RemoteServer } from './server.ts';
import { findService, serviceList, serviceUrl } from './services.ts';
import { Settings } from './settings.ts';
import { cleanSource, isFile, logUnexpected, reachable, SourceError, UNREACHABLE } from './source.ts';
import { isTmdbKey, Tmdb } from './tmdb.ts';
import { startTool, Upkeep } from './upkeep.ts';
import type { View } from '../firefox/api.ts';
import { linkIn, youtubeLink, youtubeSearch, youtubeVideo } from './youtube.ts';

const PORT = Number(process.env.STREAMBOX_PORT) || 8787;
/** Da dove parte la navigazione libera. */
const FIRST_PAGE = process.env.STREAMBOX_SITES ? `${process.env.STREAMBOX_SITES}/libero` : 'https://www.google.com/';
/** Il collegamento con cui Windows avvia l'app di Claude, anche se è chiusa. */
const CLAUDE = 'claude://claude.ai/new';
/** Tipi di add-on che trasmettono in diretta: niente avanti e indietro, niente ripresa. */
const LIVE = new Set(['tv', 'channel', 'events']);

/** Voce di avvio automatico, la stessa descritta in SETUP-WINDOWS.md. */
const LOGIN = { path: process.execPath, args: [`"${app.getAppPath()}"`] };
const LOGIN_NAME = 'Streambox';
const openAtLogin = () => (process.platform === 'win32'
  ? app.getLoginItemSettings(LOGIN).launchItems.some((i) => i.name === LOGIN_NAME && i.enabled) : null);

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    title: 'Streambox',
    fullscreen: true,
    backgroundColor: '#2f3237',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // La schermata non deve mai uscire dalla nostra pagina.
  w.webContents.on('will-navigate', (event) => event.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.session.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  // Per ricavare il colore dai loghi la pagina deve poterne leggere i punti: il permesso vale solo per le immagini.
  w.webContents.session.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'], types: ['image'] }, (details, done) => {
    const kept = Object.entries(details.responseHeaders ?? {}).filter(([name]) => name.toLowerCase() !== 'access-control-allow-origin');
    done({ responseHeaders: { ...Object.fromEntries(kept), 'Access-Control-Allow-Origin': ['*'] } });
  });
  w.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    log('schermata', `La schermata si è chiusa (${details.reason}, codice ${details.exitCode}) e si ricarica`, true);
    w.webContents.reload();
  });
  w.webContents.on('console-message', ({ level, message, lineNumber }) => {
    // Loghi e locandine che mancano sono normali.
    if (level === 'error' && !message.startsWith('Failed to load resource')) logSeldom('schermata', `${message} (riga ${lineNumber})`, true);
  });
  w.on('unresponsive', () => log('schermata', 'La schermata non risponde', true));
  w.on('responsive', () => log('schermata', 'La schermata risponde di nuovo'));
  w.on('session-end', () => closeLog('Windows si spegne'));
  return w;
}

async function run(): Promise<void> {
  Menu.setApplicationMenu(null);

  const dataDir = app.getPath('userData');
  const devices = new DeviceStore(join(dataDir, 'telefoni.json'));
  const pairing = new Pairing();
  const input = await createInput();
  let serverError: string | null = null;

  const w = createWindow();
  const toTv = (channel: string, arg: unknown) => {
    if (!w.isDestroyed()) w.webContents.send(channel, arg);
  };

  // Aperta in sottofondo, come all'accensione, la finestra resta dietro ma Electron la dà per attiva: decide Windows.
  const isInFront = () => !w.isDestroyed() && (input.isForeground(w.getNativeWindowHandle()) ?? w.isFocused());
  /** La finestra ci mette un attimo a tornare davanti: i tasti premuti intanto sono già per lei. */
  let returning = 0;
  const bringToFront = () => {
    desktop.leave();
    if (w.isDestroyed() || isInFront()) return;
    returning = Date.now() + 1000;
    input.allowForeground();
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
    server.broadcastState();
  };
  app.on('second-instance', bringToFront);

  const library = new Library(dataDir, () => { toTv('library', library.info()); guide.channelsChanged(); refreshGuide(); });
  const guide = new TvGuide(join(dataDir, 'palinsesto.json'), () => library.info().channels, () => toTv('guide', guide.current()));
  const refreshGuide = (force = false) => { if (!settings.hidden.includes('tv')) void guide.refresh(force); };
  const mpv = new Mpv(dataDir);
  app.on('will-quit', () => mpv.quit());
  const settings = new Settings(join(dataDir, 'impostazioni.json'));
  const addons = new Addons(join(dataDir, 'fonti.json'), () => toTv('sources', sourcesInfo()), process.env.STREAMBOX_CINEMETA);
  const tmdb = new Tmdb(() => settings.tmdb, () => settings.services);
  const sourcesInfo = (): SourceInfo[] => [
    ...(tmdb.active ? [{ id: 'tmdb', name: 'TMDB', host: 'themoviedb.org', places: ['film' as const], kind: 'tmdb' as const, fixed: false }] : []), ...addons.info(),
  ];
  const progress = new Progress(join(dataDir, 'film.json'));
  const fixtures = new Fixtures(join(dataDir, 'partite.json'), () => settings.teams, () => toTv('sport', fixtures.info()));
  const wantsSport = () => !settings.hidden.includes('sport');
  const connection = new Connection((state) => {
    log('internet', { ok: 'Funziona di nuovo', 'niente-internet': 'Internet non funziona', 'niente-rete': 'Il PC non è collegato alla rete' }[state], state !== 'ok');
    toTv('network', state);
    // Tornato internet, si recupera quello che all'avvio non si era potuto scaricare.
    if (state === 'ok') { void library.refreshAll(); void addons.refresh(); if (wantsSport()) void fixtures.retryNow(); refreshGuide(true); }
  });
  app.on('will-quit', () => connection.close());
  // Con un canale aperto lo schermo non si spegne e il PC non si sospende. Vale solo in quel momento: Windows non viene modificato.
  let awake: number | null = null;
  const stayAwake = (on: boolean) => {
    if (on && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep');
    if (!on && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
  };
  const player = new Player(mpv, (info) => {
    toTv('player', info);
    stayAwake(info.channel !== null);
    if (!info.channel) bringToFront();
    if (info.error) void connection.check();
    server.broadcastState();
  });
  player.schedule = (ids) => guide.schedule(ids);
  player.look = () => settings.style;
  player.onSeen = (id) => { if (library.find([id]).length > 0) library.addRecent(id); };
  let film: { title: Title; video: string; next: string | null } | null = null;
  player.onProgress = (id, position, duration) => { if (film?.video === id) progress.mark(film.title, id, position, duration, film.next); };

  const browser = new SiteBrowser({
    appDir: app.getAppPath(), profile: join(dataDir, 'firefox'), extension: join(__dirname, 'streambox.xpi'), input,
    onChange: () => server.broadcastState(),
    onClosed: (error) => {
      toTv('site-closed', error);
      if (!games.isOpen && player.channel === null) bringToFront();
    },
  });
  app.on('will-quit', () => browser.close());
  const games = new Games({
    appDir: app.getAppPath(), dataDir, input,
    onChange: () => server.broadcastState(),
    onClosed: (error) => {
      stayAwake(false);
      toTv('game-closed', error);
      // Un video condiviso dal telefono chiude il gioco e prende il suo posto.
      if (!browser.isOpen) bringToFront();
    },
  });
  app.on('will-quit', () => games.close());

  const desktop = new Desktop({
    input,
    clear: () => { player.stop(); returning = 0; },
    openClaude: () => void shell.openExternal(CLAUDE).catch((error: unknown) => log('telefono', `Claude non si apre: ${describe(error)}`, true)),
    onChange: () => server.broadcastState(),
  });

  const openSite = (url: string, name: string, view?: View, secret?: boolean) => {
    desktop.leave();
    player.stop();
    games.close();
    input.allowForeground();
    if (browser.open(url, name, view, secret)) return;
    // Il browser del PC il sito lo ricorderebbe.
    if (secret) toTv('site-closed', 'Non riesco ad aprire la finestra privata.');
    else void shell.openExternal(url);
  };
  const openYouTube = (url: string) => openSite(url, 'YouTube', 'window');
  const openLink = (url: string, secret: boolean) => {
    const video = youtubeLink(url);
    if (secret) openSite(video ?? url, 'la finestra privata', video ? 'window' : 'full', true);
    else if (video) openYouTube(video);
    else openSite(url, new URL(url).hostname);
  };
  const searchYouTube = (text: string) => {
    const link = linkIn(text);
    if (link) openLink(link, false);
    else openYouTube(youtubeSearch(text));
  };

  const upkeep = new Upkeep({
    // La data di questo file, in cui Firefox scrive la sua versione, è quella dell'ultimo controllo.
    lists: () => [...library.sources(), { id: 'firefox', source: join(app.getAppPath(), 'firefox', 'application.ini') }],
    busy: () => player.channel !== null || browser.isOpen || games.isOpen, refresh: async (id) => { if (id !== 'firefox') await library.refresh(id); },
    start: startTool(join(__dirname, 'strumenti')),
  });
  const upkeepTimer = setInterval(() => {
    if (connection.state !== 'ok') return;
    upkeep.tick();
    refreshGuide();
    if (wantsSport()) void fixtures.refresh();
  }, 30_000);
  app.on('will-quit', () => { clearInterval(upkeepTimer); upkeep.stop(); });

  const runDiagnosis = () => diagnose({
    version: app.getVersion(),
    network: async () => (await internetWorks() ? 'ok' : lanAddresses().length > 0 ? 'niente-internet' : 'niente-rete'),
    phones: () => {
      const paired = devices.list();
      return { paired: paired.length, connected: paired.filter((d) => server.isConnected(d.id)).length, error: serverError };
    },
    mpv: () => mpv.command(['get_property', 'mpv-version']),
    lastVideo: () => player.lastVideo,
    onAir: () => player.vitals(),
    firefox: () => firefoxVersion(app.getAppPath()),
    games: () => (settings.hidden.includes('giochi') ? null : findRetroArch(app.getAppPath()) !== null),
    lists: () => {
      const { lists, channels } = library.info();
      const files = new Map(library.sources().map(({ id, source }) => [id, isFile(source) ? statSync(source, { throwIfNoEntry: false })?.mtimeMs : undefined]));
      return { lists: lists.length, channels: channels.length, oldest: Math.min(...lists.map((l) => files.get(l.id) ?? Date.parse(l.updatedAt))) };
    },
    guide: () => (settings.hidden.includes('tv') ? null : guide.status()),
    folder: dataDir,
  });

  async function repair(what: Repair): Promise<string> {
    log('telefono', { lists: 'Chiesto di rifare liste e guida', restart: 'Chiesto di riavviare Streambox', reboot: 'Chiesto di riavviare il PC' }[what]);
    if (what === 'reboot') {
      if (await powerOff(true)) return 'Il PC si riavvia: ci vuole un minuto o due.';
      log('avvio', 'Windows non ha accettato il riavvio', true);
      return 'Windows non ha accettato il riavvio.';
    }
    if (what === 'restart') {
      app.relaunch();
      // Il tempo di far arrivare la risposta al telefono.
      setTimeout(() => app.quit(), 500);
      return 'Streambox si riavvia: torna tra pochi secondi.';
    }
    upkeep.redo();
    void library.refreshAll();
    void addons.refresh();
    refreshGuide(true);
    if (wantsSport()) void fixtures.retryNow();
    return 'Rifaccio liste e guida: ci vuole qualche minuto, intanto puoi guardare la TV.';
  }

  /** Prova nell'ordine: lista di canali, add-on, sito. */
  async function addSource(text: string, place: Place): Promise<string | null> {
    try {
      const url = cleanSource(text.trim().replace(/^stremio:\/\//i, 'https://'));
      if (!url) throw new SourceError('Scrivi o incolla l\'indirizzo.');
      if (isTmdbKey(text.trim())) {
        const problem = await tmdb.check(text.trim());
        if (problem) return problem;
        settings.tmdb = text.trim();
        toTv('sources', sourcesInfo());
        return null;
      }
      if (place === 'sport' && (isFile(url) || /\.m3u8?($|\?)|\/get\.php\?/i.test(url))) return await library.add(url, 'sport');
      if (!URL.canParse(url)) throw new SourceError('Questo indirizzo non è valido.');
      if (await addons.add(url, place)) return null;
      if (place === 'film') {
        throw new SourceError(await reachable(url) ? 'Qui non c\'è un add-on di Stremio. L\'indirizzo giusto finisce di solito con /manifest.json.' : UNREACHABLE);
      }
      if (await library.add(url, 'sport') === null) return null;
      if (!await reachable(url)) throw new SourceError(UNREACHABLE);
      addons.addSite(url, new URL(url).hostname.replace(/^www\./, ''), place);
      return null;
    } catch (error) {
      logUnexpected('fonti', error);
      return error instanceof SourceError ? error.message : 'Non riesco a salvare questa fonte su questo PC.';
    }
  }

  const settingsInfo = (): SettingsInfo => ({ style: settings.style, hidden: settings.hidden, services: serviceList(settings.services), openAtLogin: openAtLogin(), version: app.getVersion() });

  const server: RemoteServer = new RemoteServer({
    port: PORT,
    phoneDir: join(__dirname, 'phone'),
    devices,
    pairing,
    input,
    tv: {
      isInFront: () => !w.isDestroyed() && !games.isOpen && (isInFront() || player.channel !== null || Date.now() < returning),
      windows: (action) => desktop.run(action),
      diagnose: runDiagnosis,
      repair,
      style: () => settings.style,
      watching: () => player.channel && { name: player.channel.name, kind: player.channel.kind ?? 'diretta' },
      page: () => (browser.onYouTube && !desktop.open ? 'YouTube' : null),
      pageText: searchYouTube,
      browser: () => browser.takesCommands && !desktop.open,
      browserAction: (action) => browser.command(action),
      open: openLink,
      playPause: () => {
        const watching = player.channel !== null;
        player.key('playPause');
        return watching;
      },
      game: () => (desktop.open ? null : games.playing),
      pad: (held) => games.pad(held),
      otherKey: (key) => !desktop.open && (games.key(key) || browser.key(key)),
      nav: (action) => {
        if (action === 'home') { browser.close(); games.close(); }
        // Il sito si sta ancora aprendo: Indietro vuol dire che non lo si vuole più.
        else if (action === 'back' && browser.isOpening) { browser.close(); return; }
        // Mentre si guarda, i tasti comandano il video; Home lo chiude e va anche al menu.
        const watching = player.channel !== null;
        player.key(action);
        if (!watching || action === 'home') toTv('nav', action);
      },
      setField: (msg) => toTv('field-set', msg),
      bringToFront,
    },
    onPhonesChanged: () => void pushPhones(),
    onPaired: (name) => toTv('paired', name),
  });

  async function phonesInfo(): Promise<PhonesInfo> {
    const urls = lanAddresses().map((a) => `http://${a}:${PORT}`);
    const url = urls[0] ?? null;
    return {
      url,
      otherUrls: urls.slice(1),
      qr: url ? await QRCode.toDataURL(url, { margin: 2, width: 480 }) : null,
      code: pairing.currentCode(),
      lockedSeconds: pairing.lockedSeconds(),
      devices: devices.list().map(({ id, name, pairedAt }) => ({ id, name, pairedAt, connected: server.isConnected(id) })),
      serverError,
    };
  }

  let lastPhones = '';
  async function pushPhones(): Promise<void> {
    const info = await phonesInfo();
    const json = JSON.stringify(info);
    if (json === lastPhones) return;
    lastPhones = json;
    toTv('phones', info);
  }

  w.on('focus', () => { returning = 0; desktop.leave(); server.broadcastState(); });
  w.on('blur', () => server.broadcastState());

  ipcMain.on('field', (_e, field: Field | null, applied?: Applied) => server.fieldChanged(field, applied));
  ipcMain.on('revoke', (_e, id: string) => server.revoke(id));
  ipcMain.handle('get-library', () => library.info());
  ipcMain.handle('get-guide', () => guide.current());
  ipcMain.handle('add-list', (_e, source: string, section: Section) => library.add(source, section));
  ipcMain.handle('refresh-list', (_e, id: string) => library.refresh(id));
  ipcMain.on('remove-list', (_e, id: string) => library.remove(id));
  ipcMain.on('toggle-favorite', (_e, id: string) => library.toggleFavorite(id));
  ipcMain.on('play', (_e, ids: string[], index: number) => {
    // Un sito aperto poco prima resterebbe dietro al video, a suonare.
    browser.close();
    const queue = library.find(ids);
    player.play(queue, queue.findIndex((c) => c.id === ids[index]));
  });
  ipcMain.handle('get-sources', sourcesInfo);
  ipcMain.handle('add-source', (_e, text: string, place: Place) => addSource(text, place));
  ipcMain.on('share-source', (_e, id: string, place: Place) => addons.share(id, place));
  ipcMain.on('remove-source', (_e, id: string, place: Place) => {
    if (id !== 'tmdb') { addons.remove(id, place); return; }
    settings.tmdb = null;
    toTv('sources', sourcesInfo());
  });
  ipcMain.on('open-site', (_e, id: string) => { const url = addons.site(id); if (url) openSite(url, new URL(url).hostname); });
  ipcMain.on('open-service', (_e, id: string, title?: string) => { const s = findService(id); if (s) openSite(serviceUrl(s, title), s.name); });
  const italian = (place: Place) => place === 'film' && tmdb.active;
  ipcMain.handle('get-types', (_e, place: Place) => {
    const types = addons.types(place);
    if (!italian(place)) return types;
    return [{ type: 'movie', name: 'Film' }, { type: 'series', name: 'Serie' }, ...types.filter((t) => t.type !== 'movie' && t.type !== 'series')];
  });
  ipcMain.handle('get-categories', (_e, place: Place, type: string) => categoryList([
    ...(italian(place) ? tmdb.categories(type) : []), ...addons.categories(place, type, !italian(place)),
  ]));
  ipcMain.handle('get-shelves', (_e, place: Place, type: string, searching: boolean, category?: string) => [
    ...(italian(place) ? tmdb.shelves(type, searching, category) : []), ...addons.shelves(place, type, searching, !italian(place), category),
  ]);
  ipcMain.handle('get-titles', (_e, shelf: string, search?: string, category?: string) => (shelf.startsWith('tmdb/') ? tmdb : addons).titles(shelf, search, category).catch(() => null));
  ipcMain.handle('get-resume', () => progress.list());
  ipcMain.handle('get-detail', async (_e, type: string, id: string): Promise<TitleDetail | null> => {
    const known = tmdb.active && /^(tmdb:|tt)/.test(id) ? await tmdb.detail(type, id).catch(() => null) : null;
    const detail = known ?? await addons.detail(type, id);
    return detail && { ...detail, links: addons.hasLinks(type, detail.episodes[0]?.id ?? detail.video) };
  });
  ipcMain.handle('get-streams', (_e, type: string, video: string) => addons.streams(type, video));
  ipcMain.handle('get-position', (_e, video: string) => progress.position(video));
  ipcMain.on('play-stream', (_e, key: string, title: Title, video: string, name: string, fromStart: boolean, next: string | null) => {
    const target = addons.target(key);
    if (target?.kind === 'youtube') openYouTube(youtubeVideo(target.id));
    if (target?.kind === 'pagina') openSite(target.url, name);
    if (target?.kind !== 'link') return;
    film = { title, video, next };
    browser.close();
    player.play([{
      id: video, name, logo: title.image, url: target.url, userAgent: null, referrer: null, headers: target.headers, subtitles: target.subtitles,
      ...(LIVE.has(title.type) ? {} : { kind: 'film', from: fromStart ? 0 : progress.position(video) }),
    }], 0);
  });
  ipcMain.on('search-youtube', (_e, text: string) => searchYouTube(text));
  ipcMain.handle('get-settings', settingsInfo);
  ipcMain.on('set-style', (_e, style: Style) => { settings.style = style; server.broadcastState(); });
  ipcMain.on('set-hidden', (_e, hidden: MenuId[]) => { settings.hidden = hidden; });
  ipcMain.on('set-services', (_e, mine: string[]) => { settings.services = mine; });
  ipcMain.handle('get-games', () => games.list());
  ipcMain.handle('play-game', (_e, id: string) => {
    desktop.leave();
    player.stop();
    browser.close();
    input.allowForeground();
    const problem = games.play(id);
    if (!problem) stayAwake(true);
    return problem;
  });
  ipcMain.on('toggle-light', (_e, id: string) => games.toggleLight(id));
  ipcMain.handle('get-sport', () => fixtures.info());
  ipcMain.on('toggle-team', (_e, id: string) => {
    const { teams } = settings;
    settings.teams = teams.includes(id) ? teams.filter((t) => t !== id) : [...teams, id];
    toTv('sport', fixtures.info());
  });
  ipcMain.handle('get-network', () => connection.state);
  ipcMain.handle('set-open-at-login', (_e, open: boolean) => {
    if (process.platform === 'win32') app.setLoginItemSettings({ ...LOGIN, name: LOGIN_NAME, openAtLogin: open });
    return settingsInfo();
  });
  ipcMain.on('player-key', (_e, action: NavAction | 'playPause') => player.key(action));
  ipcMain.on('open-browser', () => openSite(FIRST_PAGE, 'il browser', 'free'));
  ipcMain.on('quit', () => app.quit());
  ipcMain.handle('power-off', async () => {
    log('avvio', 'Dalla TV è stato chiesto di spegnere il PC');
    const accepted = await powerOff();
    if (!accepted) log('avvio', 'Windows non ha accettato lo spegnimento', true);
    return accepted;
  });
  ipcMain.handle('get-diagnosis', runDiagnosis);
  ipcMain.handle('get-phones', phonesInfo);

  // Con la schermata aperta si tiene aggiornato il codice (scade) e l'indirizzo (può cambiare).
  let refresh: NodeJS.Timeout | undefined;
  ipcMain.on('pairing', (_e, open: boolean) => {
    clearInterval(refresh);
    if (open) {
      pairing.open();
      refresh = setInterval(() => void pushPhones(), 1000);
    } else {
      pairing.close();
    }
    void pushPhones();
  });

  try {
    await server.start();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    log('telefono', `Il collegamento con il telefono non è partito: ${describe(error)}`, true);
    serverError = code === 'EADDRINUSE'
      ? `La porta ${PORT} è già usata da un altro programma: il telefono non può collegarsi.`
      : `Il collegamento con il telefono non è partito (${code ?? 'errore sconosciuto'}).`;
  }

  await w.loadFile(join(__dirname, 'tv', 'index.html'));
  bringToFront();
  void connection.check();
  void library.refreshAll();
  void addons.refresh();
  if (wantsSport()) void fixtures.refresh();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // `STREAMBOX_LOG` serve alle prove.
  openLog(process.env.STREAMBOX_LOG || join(app.getAppPath(), 'registro'));
  log('avvio', `Streambox ${app.getVersion()}, ${process.platform} ${release()}`);
  // Senza questo Electron mostrerebbe una finestra d'errore, che dal divano non si può chiudere.
  process.on('uncaughtException', (error) => log('programma', `${describe(error)} ${where(error)}`, true));
  process.on('unhandledRejection', (error) => log('programma', `${describe(error)} ${where(error)}`, true));
  app.on('child-process-gone', (_e, { type, reason, exitCode }) => {
    if (reason !== 'clean-exit') log('programma', `Una parte di Electron si è chiusa: ${type} (${reason}, codice ${exitCode})`, true);
  });
  app.on('window-all-closed', () => app.quit());
  app.on('quit', () => closeLog());
  void app.whenReady().then(() => {
    powerMonitor.on('suspend', () => log('avvio', 'Il PC va in sospensione'));
    powerMonitor.on('resume', () => log('avvio', 'Il PC si è risvegliato'));
    return run();
  }).catch((error: unknown) => {
    log('avvio', `Avvio non riuscito: ${describe(error)} ${where(error)}`, true);
    app.exit(1);
  });
}
