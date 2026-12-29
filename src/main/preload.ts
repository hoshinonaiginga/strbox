import { contextBridge, ipcRenderer } from 'electron';
import type { TvApi } from '../shared/protocol.ts';

const on = (channel: string) => (cb: (arg: never) => void) => {
  ipcRenderer.on(channel, (_event, arg) => cb(arg as never));
};

const api: TvApi = {
  onNav: on('nav'),
  onFieldSet: on('field-set'),
  onPhones: on('phones'),
  onPaired: on('paired'),
  reportField: (field, applied) => ipcRenderer.send('field', field, applied),
  setPairing: (open) => ipcRenderer.send('pairing', open),
  getPhones: () => ipcRenderer.invoke('get-phones'),
  revoke: (id) => ipcRenderer.send('revoke', id),
  openBrowser: () => ipcRenderer.send('open-browser'),
  quit: () => ipcRenderer.send('quit'),
};

contextBridge.exposeInMainWorld('streambox', api);
