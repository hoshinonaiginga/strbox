// Messaggi tra telefono, processo principale e schermata TV.
import type { ConsoleId } from './consoles.ts';

export const MAX_TEXT = 5000;
export const MAX_NAME = 40;
export const MAX_URL = 2000;

/** Tasti del telecomando. */
export const KEYS = [
  'up', 'down', 'left', 'right', 'ok', 'back', 'home',
  'volumeUp', 'volumeDown', 'mute', 'playPause',
  'enter', 'backspace', 'tab', 'escape',
] as const;
export type Key = (typeof KEYS)[number];

/** Comandi del browser, come i tasti di una tastiera: Ricarica è F5, Schermo intero è F. */
export const BROWSER_ACTIONS = ['reload', 'fullscreen', 'back', 'forward', 'zoomIn', 'zoomOut', 'pageUp', 'pageDown', 'close'] as const;
export type BrowserAction = (typeof BROWSER_ACTIONS)[number];

/** Comandi di Windows che fanno comparire una sua finestra, e quelli che valgono per la finestra che c'è già davanti. */
export const WINDOWS_OPENERS = ['start', 'run', 'search', 'files', 'settings', 'desktop', 'switch', 'claude'] as const;
export const WINDOWS_ACTIONS = [...WINDOWS_OPENERS, 'closeWindow', 'copy', 'paste', 'selectAll'] as const;
export type WindowsOpener = (typeof WINDOWS_OPENERS)[number];
export type WindowsAction = (typeof WINDOWS_ACTIONS)[number];

/** Riparazioni dal telefono: rifare liste e guida, riavviare Streambox, riavviare il PC. */
export const REPAIRS = ['lists', 'restart', 'reboot'] as const;
export type Repair = (typeof REPAIRS)[number];

/** Azioni che la schermata TV sa eseguire. */
export type NavAction = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'home';

/** Campo di testo attivo sulla TV. `session` cambia ogni volta che un campo prende il focus. */
export interface Field {
  session: number;
  label: string;
  value: string;
  maxLength: number;
}

/** Quale modifica del telefono è contenuta nel valore riferito dalla TV. */
export interface Applied {
  conn: number;
  seq: number;
}

export interface FieldSet extends Applied {
  session: number;
  value: string;
}

export type PhoneMessage =
  | { t: 'auth'; token: string }
  | { t: 'pair'; code: string }
  | { t: 'ping' }
  | { t: 'key'; key: Key }
  | { t: 'field'; session: number; seq: number; value: string }
  | { t: 'type'; id: number; text: string }
  | { t: 'move'; dx: number; dy: number }
  | { t: 'click'; button: MouseButton }
  /** Tasto sinistro tenuto giù o rilasciato, per trascinare. */
  | { t: 'hold'; down: boolean }
  | { t: 'scroll'; dx: number; dy: number }
  /** Tasti del controller tenuti giù in questo momento: un bit ciascuno, nell'ordine di `PAD`. */
  | { t: 'pad'; held: number }
  | { t: 'rename'; name: string }
  /** Un indirizzo web da aprire sulla TV, per esempio un video condiviso dall'app di YouTube. */
  /** Un collegamento condiviso dal telefono; `secret`: in una finestra privata. */
  | { t: 'open'; url: string; secret: boolean }
  | { t: 'browser'; action: BrowserAction }
  | { t: 'windows'; action: WindowsAction }
  | { t: 'diagnose' }
  | { t: 'repair'; what: Repair };

export type MouseButton = 'left' | 'right';

export type TypeResult = 'ok' | 'app-in-front' | 'unavailable' | 'failed';

export type ServerMessage =
  | { t: 'welcome'; name: string }
  | { t: 'renamed'; name: string }
  | { t: 'need-pairing' }
  | { t: 'paired'; token: string }
  | { t: 'pair-failed'; reason: 'wrong' | 'closed' | 'locked'; retryInSeconds?: number }
  | { t: 'pong' }
  /**
   * `ack` è l'ultima modifica di questo telefono già applicata sulla TV; `watching` ciò che è in onda;
   * `page` il nome del sito aperto in cui quello che si scrive è una ricerca (YouTube); `game` il gioco aperto;
   * `browser` vero se davanti c'è il nostro Firefox e ne accetta i comandi; `style` lo stile della TV, che il telefono riprende.
   */
  | { t: 'state'; style: Style; appInFront: boolean; field: Field | null; watching: Watching | null; page: string | null; browser: boolean; game: Playing | null; ack: number; canControlPc: boolean }
  | { t: 'typed'; id: number; result: TypeResult }
  | { t: 'input-failed' }
  | ({ t: 'diagnosis' } & Omit<Diagnosis, 'qr'>)
  /** Com'è andata una riparazione, da mostrare. */
  | { t: 'repaired'; text: string };

/** `film` si può spostare avanti e indietro, `diretta` no. */
export interface Watching {
  name: string;
  kind: 'diretta' | 'film';
}

export interface Playing {
  name: string;
  console: ConsoleId;
}

export interface DeviceInfo {
  id: string;
  name: string;
  pairedAt: string;
  connected: boolean;
}

/** Stato mostrato nella schermata "Telefoni" della TV. */
export interface PhonesInfo {
  url: string | null;
  otherUrls: string[];
  qr: string | null;
  code: string | null;
  lockedSeconds: number;
  devices: DeviceInfo[];
  serverError: string | null;
}

/** Sezioni fatte di canali. */
export const SECTIONS = ['tv', 'radio', 'sport'] as const;
export type Section = (typeof SECTIONS)[number];

/** Canale come lo vede la schermata TV: l'indirizzo dello stream resta nel processo principale. */
export interface ChannelInfo {
  id: string;
  section: Section;
  name: string;
  group: string;
  logo: string | null;
}

/** Un programma del palinsesto. Orari in millisecondi, come Date.now(). */
export interface Programme {
  start: number;
  end: number;
  title: string;
  /** Episodio o genere; può essere vuoto. */
  note: string;
  description: string;
}

/** Per ogni canale di cui si conosce il palinsesto, i programmi da quello in onda in poi, in ordine. */
export type Guide = Record<string, Programme[]>;

export interface ListInfo {
  id: string;
  section: Section;
  name: string;
  count: number;
  updatedAt: string;
}

export interface LibraryInfo {
  lists: ListInfo[];
  channels: ChannelInfo[];
  favorites: string[];
  /** Dal più recente. */
  recents: string[];
}

/** Quello che è in apertura o in onda. */
export interface OnAir {
  id: string;
  name: string;
  image: string | null;
  kind: 'diretta' | 'film';
  /** Brano o programma annunciato dalla radio. */
  title: string | null;
}

/** `channel` è null quando non si guarda nulla; `error` spiega perché si è fermato. */
export interface PlayerInfo {
  channel: OnAir | null;
  playing: boolean;
  /** Verso dell'ultimo cambio: 1 verso i canali dopo, -1 verso quelli prima, 0 appena aperto. */
  step: number;
  lastId: string | null;
  error: string | null;
  /** Film arrivato in fondo da solo. */
  finished: boolean;
  /** La guida che si sfoglia mentre si guarda, se è aperta. */
  browse: Browse | null;
}

/** Un pezzo di guida da mettere sopra il video: intanto il canale in onda resta quello. */
export interface Browse {
  rows: BrowseRow[];
  /** La riga scelta. */
  selected: number;
  /** A che ora si sta guardando la guida; vuoto se di questi canali non si conosce il palinsesto. */
  when: string;
  /** Che cosa fa OK. */
  hint: string;
}
export interface BrowseRow {
  number: number;
  name: string;
  /** Il canale che si sta guardando. */
  onAir: boolean;
  /** L'inizio del programma e il suo titolo; vuoti se non si conoscono. */
  start: string;
  title: string;
}

/** Dove compare un add-on: tra i film o nello sport. */
export type Place = 'film' | 'sport';

/** Fonte aggiunta da Impostazioni: un add-on, oppure un sito da aprire nel browser. */
export interface SourceInfo {
  id: string;
  name: string;
  host: string;
  /** Le sezioni in cui compare: anche tutte e due. */
  places: Place[];
  /** `tmdb`: la chiave per avere trame e locandine in italiano. */
  kind: 'add-on' | 'sito' | 'tmdb';
  /** Cinemeta: dà le schede e non si toglie. */
  fixed: boolean;
}

/** Una fila di locandine. */
export interface Shelf {
  key: string;
  name: string;
}

export interface Title {
  type: string;
  id: string;
  name: string;
  image: string | null;
  /** Immagine larga: dietro alla scheda, e nei riquadri larghi di alcuni stili. */
  wide: string | null;
  /** Anno, voto. */
  note: string;
}

export interface Episode {
  id: string;
  season: number;
  number: number;
  name: string;
}

export interface TitleDetail extends Title {
  description: string;
  /** Vuoto per i film. */
  episodes: Episode[];
  /** Codice con cui si chiedono i link di un film. */
  video: string;
  /** Vero se un add-on può dare i link. */
  links: boolean;
  /** Servizi su cui si vede in Italia. */
  offers: Offer[];
}

export interface Offer {
  service: string;
  name: string;
  how: 'incluso' | 'gratis' | 'a noleggio';
  /** Tra gli abbonamenti scelti in Impostazioni. */
  mine: boolean;
}

export interface ServiceInfo {
  id: string;
  name: string;
  mine: boolean;
}

export interface StreamInfo {
  key: string;
  name: string;
  detail: string;
  /** Dalla stessa fonte dell'ultimo video aperto: per l'episodio dopo si prende questo. */
  same: boolean;
}

export interface Streams {
  streams: StreamInfo[];
  /** Voci scartate perché sono torrent. */
  torrents: number;
  /** Add-on che potevano rispondere: con zero, manca un add-on. */
  asked: number;
}

export interface Resume extends Title {
  video: string;
  /** Da 0 a 1. */
  progress: number;
}

export interface GameInfo {
  id: string;
  name: string;
  console: ConsoleId;
  /** Impostazioni più leggere, per chi va a scatti; null per le console che non ne hanno bisogno. */
  light: boolean | null;
}

export interface GamesInfo {
  /** Falso se manca RetroArch. */
  ready: boolean;
  games: GameInfo[];
  consoles: Record<ConsoleId, ConsoleInfo>;
}

export interface ConsoleInfo {
  /** Dove si copiano i suoi giochi su questo PC, e di che tipo. */
  folder: string;
  files: string[];
  /** Falso se manca il suo emulatore. */
  emulator: boolean;
  /** Dove va messo il BIOS, se serve e non c'è. */
  bios: string | null;
}

/** Stili grafici, nell'ordine in cui si scelgono. `primo-piano`, col trattino, era quello di partenza fino alla 1.2: chi ce l'ha ancora salvato vede Carosello. */
export const STYLES = ['carosello', 'primopiano', 'vetrina', 'mosaico', 'scaffale', 'televideo'] as const;
export type Style = (typeof STYLES)[number];

/** Voci della Home che si possono nascondere. */
export const MENU_IDS = ['tv', 'film', 'sport', 'youtube', 'radio', 'giochi', 'browser'] as const;
export type MenuId = (typeof MENU_IDS)[number];

export type NetworkState = 'ok' | 'niente-rete' | 'niente-internet';

export interface SettingsInfo {
  style: Style;
  hidden: MenuId[];
  services: ServiceInfo[];
  /** null dove l'avvio automatico non si può impostare da qui. */
  openAtLogin: boolean | null;
  version: string;
}

/** Una riga del registro. */
export interface LogLine {
  at: number;
  bad: boolean;
  /** Una parola: canale, internet, telefono… */
  area: string;
  text: string;
}

export type CheckState = 'ok' | 'attenzione' | 'errore';

export interface Check {
  name: string;
  state: CheckState;
  text: string;
}

export interface Diagnosis {
  checks: Check[];
  /** Versioni, e da quanto è aperto. */
  about: string;
  /** Immagine del QR con il riassunto. */
  qr: string;
  /** Lo stesso per intero, da mandare a chi aiuta. */
  report: string;
  /** Ultime righe del registro, dalla più recente. */
  lines: LogLine[];
}

export interface League {
  id: string;
  name: string;
  /** Calcio, Basket…: sono le categorie della sezione Sport. */
  sport: string;
  /** Servizi su cui si vede di solito. */
  where: string[];
  note: string;
}

export interface Team {
  id: string;
  name: string;
  badge: string | null;
}

/** Una partita, oppure una gara di motori: in quel caso `teams` è vuoto. */
export interface Fixture {
  id: string;
  league: string;
  name: string;
  teams: Team[];
  /** Millisecondi; senza orario (`timed` falso) vale solo il giorno. */
  start: number;
  timed: boolean;
  /** "giornata 17", "ottavi di finale", o vuoto. */
  stage: string;
  venue: string;
  postponed: boolean;
  followed: boolean;
}

export interface SportInfo {
  leagues: League[];
  /** Quelle in corso e dei prossimi giorni, in ordine di orario. */
  fixtures: Fixture[];
  /** Squadre seguite. */
  teams: string[];
  /** Falso finché il calendario non è mai stato scaricato per intero. */
  known: boolean;
  loading: boolean;
}

/** API esposta dal preload alla schermata TV. */
export interface TvApi {
  onNav(cb: (action: NavAction) => void): void;
  onFieldSet(cb: (msg: FieldSet) => void): void;
  onPhones(cb: (info: PhonesInfo) => void): void;
  onPaired(cb: (name: string) => void): void;
  reportField(field: Field | null, applied?: Applied): void;
  /** Apre o chiude la finestra di abbinamento: il codice vale solo mentre è aperta. */
  setPairing(open: boolean): void;
  getPhones(): Promise<PhonesInfo>;
  revoke(id: string): void;
  onLibrary(cb: (info: LibraryInfo) => void): void;
  onPlayer(cb: (info: PlayerInfo) => void): void;
  getLibrary(): Promise<LibraryInfo>;
  /** Restituisce il messaggio d'errore da mostrare, o null se è andata bene. */
  addList(source: string, section: Section): Promise<string | null>;
  refreshList(id: string): Promise<string | null>;
  removeList(id: string): void;
  toggleFavorite(id: string): void;
  getSources(): Promise<SourceInfo[]>;
  onSources(cb: (sources: SourceInfo[]) => void): void;
  /** Riconosce da sé se è un add-on, una lista di canali o un sito. */
  addSource(url: string, place: Place): Promise<string | null>;
  /** Usa anche in `place` una fonte che c'è già nell'altra sezione. */
  shareSource(id: string, place: Place): void;
  /** Toglie la fonte solo da `place`: se sta anche nell'altra sezione, lì resta. */
  removeSource(id: string, place: Place): void;
  openSite(id: string): void;
  getTypes(place: Place): Promise<{ type: string; name: string }[]>;
  /** Le categorie di un tipo, unite da tutte le fonti della sezione. */
  getCategories(place: Place, type: string): Promise<string[]>;
  getShelves(place: Place, type: string, searching: boolean, category?: string): Promise<Shelf[]>;
  /** null se l'add-on non ha risposto. */
  getTitles(shelf: string, search?: string, category?: string): Promise<Title[] | null>;
  getResume(): Promise<Resume[]>;
  getDetail(type: string, id: string): Promise<TitleDetail | null>;
  getStreams(type: string, video: string): Promise<Streams>;
  /** Secondi a cui si era rimasti, o 0. */
  getPosition(video: string): Promise<number>;
  /** `title` è la scheda da cui si parte, `name` il testo da mostrare, `next` l'episodio che viene dopo. */
  playStream(key: string, title: Title, video: string, name: string, fromStart: boolean, next: string | null): void;
  /** Avvia un canale; `ids` è l'elenco in cui si muovono canale su e canale giù. */
  play(ids: string[], index: number): void;
  /** Tasti premuti sulla tastiera fisica mentre si guarda un canale. */
  playerKey(action: NavAction | 'playPause'): void;
  /** Apre i risultati, o direttamente il video se il testo è il suo collegamento. */
  searchYouTube(text: string): void;
  getGuide(): Promise<Guide>;
  /** Palinsesto scaricato, o lista dei canali cambiata. */
  onGuide(cb: (guide: Guide) => void): void;
  getSettings(): Promise<SettingsInfo>;
  setStyle(style: Style): void;
  setHidden(hidden: MenuId[]): void;
  setServices(mine: string[]): void;
  /** Apre un servizio nel browser, cercando un titolo se il sito lo permette. */
  openService(id: string, title?: string): void;
  /** Browser chiuso: si torna qui. Con un messaggio se non si è aperto. */
  onSiteClosed(cb: (error: string | null) => void): void;
  /** Rilegge ogni volta la cartella dei giochi. */
  getGames(): Promise<GamesInfo>;
  /** Restituisce il motivo per cui il gioco non si può aprire, o null. */
  playGame(id: string): Promise<string | null>;
  toggleLight(id: string): void;
  /** Gioco chiuso: si torna qui. Con un messaggio se non è partito. */
  onGameClosed(cb: (error: string | null) => void): void;
  getSport(): Promise<SportInfo>;
  onSport(cb: (info: SportInfo) => void): void;
  /** Segue una squadra, o smette. */
  toggleTeam(id: string): void;
  getNetwork(): Promise<NetworkState>;
  onNetwork(cb: (state: NetworkState) => void): void;
  setOpenAtLogin(open: boolean): Promise<SettingsInfo>;
  /** Controlla ogni pezzo: può volerci qualche secondo. */
  getDiagnosis(): Promise<Diagnosis>;
  openBrowser(): void;
  quit(): void;
  /** Falso se il PC non si spegne. */
  powerOff(): Promise<boolean>;
}
