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
  onLibrary: on('library'),
  onPlayer: on('player'),
  getLibrary: () => ipcRenderer.invoke('get-library'),
  addList: (source, section) => ipcRenderer.invoke('add-list', source, section),
  refreshList: (id) => ipcRenderer.invoke('refresh-list', id),
  removeList: (id) => ipcRenderer.send('remove-list', id),
  toggleFavorite: (id) => ipcRenderer.send('toggle-favorite', id),
  getSources: () => ipcRenderer.invoke('get-sources'),
  onSources: on('sources'),
  addSource: (url, place) => ipcRenderer.invoke('add-source', url, place),
  removeSource: (id) => ipcRenderer.send('remove-source', id),
  openSite: (id) => ipcRenderer.send('open-site', id),
  getTypes: (place) => ipcRenderer.invoke('get-types', place),
  getShelves: (place, type, searching) => ipcRenderer.invoke('get-shelves', place, type, searching),
  getTitles: (shelf, search) => ipcRenderer.invoke('get-titles', shelf, search),
  getResume: () => ipcRenderer.invoke('get-resume'),
  getDetail: (type, id) => ipcRenderer.invoke('get-detail', type, id),
  getStreams: (type, video) => ipcRenderer.invoke('get-streams', type, video),
  getPosition: (video) => ipcRenderer.invoke('get-position', video),
  playStream: (key, title, video, name, fromStart, next) => ipcRenderer.send('play-stream', key, title, video, name, fromStart, next),
  searchYouTube: (text) => ipcRenderer.send('search-youtube', text),
  onYouTubeClosed: on('youtube-closed'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setStyle: (style) => ipcRenderer.send('set-style', style),
  setHidden: (hidden) => ipcRenderer.send('set-hidden', hidden),
  setServices: (mine) => ipcRenderer.send('set-services', mine),
  openService: (id, title) => ipcRenderer.send('open-service', id, title),
  onSiteClosed: on('site-closed'),
  getSport: () => ipcRenderer.invoke('get-sport'),
  onSport: on('sport'),
  toggleTeam: (id) => ipcRenderer.send('toggle-team', id),
  getNetwork: () => ipcRenderer.invoke('get-network'),
  onNetwork: on('network'),
  setOpenAtLogin: (open) => ipcRenderer.invoke('set-open-at-login', open),
  play: (ids, index) => ipcRenderer.send('play', ids, index),
  playerKey: (action) => ipcRenderer.send('player-key', action),
  openBrowser: () => ipcRenderer.send('open-browser'),
  quit: () => ipcRenderer.send('quit'),
  powerOff: () => ipcRenderer.invoke('power-off'),
};

contextBridge.exposeInMainWorld('streambox', api);
