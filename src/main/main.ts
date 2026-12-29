import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron';
import { join } from 'node:path';
import QRCode from 'qrcode';
import type { Applied, Field, PhonesInfo } from '../shared/protocol.ts';
import { DeviceStore } from './devices.ts';
import { createInput } from './input.ts';
import { lanAddresses } from './network.ts';
import { Pairing } from './pairing.ts';
import { RemoteServer } from './server.ts';

const PORT = Number(process.env.STREAMBOX_PORT) || 8787;
const TEST_PAGE = 'https://www.google.com/';

let win: BrowserWindow | null = null;

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    title: 'Streambox',
    fullscreen: true,
    backgroundColor: '#10141b',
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
  w.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') w.webContents.reload();
  });
  return w;
}

async function run(): Promise<void> {
  Menu.setApplicationMenu(null);

  const devices = new DeviceStore(join(app.getPath('userData'), 'telefoni.json'));
  const pairing = new Pairing();
  const input = await createInput();
  let serverError: string | null = null;

  const w = createWindow();
  win = w;
  const toTv = (channel: string, arg: unknown) => {
    if (!w.isDestroyed()) w.webContents.send(channel, arg);
  };

  const server = new RemoteServer({
    port: PORT,
    phoneDir: join(__dirname, 'phone'),
    devices,
    pairing,
    input,
    tv: {
      isInFront: () => !w.isDestroyed() && w.isFocused(),
      nav: (action) => toTv('nav', action),
      setField: (msg) => toTv('field-set', msg),
      bringToFront: () => {
        if (w.isDestroyed()) return;
        if (w.isMinimized()) w.restore();
        w.show();
        w.focus();
      },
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

  w.on('focus', () => server.broadcastState());
  w.on('blur', () => server.broadcastState());

  ipcMain.on('field', (_e, field: Field | null, applied?: Applied) => server.fieldChanged(field, applied));
  ipcMain.on('revoke', (_e, id: string) => server.revoke(id));
  ipcMain.on('open-browser', () => void shell.openExternal(TEST_PAGE));
  ipcMain.on('quit', () => app.quit());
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
    serverError = code === 'EADDRINUSE'
      ? `La porta ${PORT} è già usata da un altro programma: il telefono non può collegarsi.`
      : `Il collegamento con il telefono non è partito (${code ?? 'errore sconosciuto'}).`;
  }

  await w.loadFile(join(__dirname, 'tv', 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => win?.focus());
  app.on('window-all-closed', () => app.quit());
  void app.whenReady().then(run).catch((error: unknown) => {
    console.error('Avvio non riuscito:', error);
    app.exit(1);
  });
}
