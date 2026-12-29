// Messaggi tra telefono, processo principale e schermata TV.

export const MAX_TEXT = 5000;

/** Tasti del telecomando. */
export const KEYS = [
  'up', 'down', 'left', 'right', 'ok', 'back', 'home',
  'volumeUp', 'volumeDown', 'mute', 'playPause',
  'enter', 'backspace', 'tab',
] as const;
export type Key = (typeof KEYS)[number];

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
  | { t: 'click' };

export type TypeResult = 'ok' | 'app-in-front' | 'unavailable' | 'failed';

export type ServerMessage =
  | { t: 'welcome'; name: string }
  | { t: 'need-pairing' }
  | { t: 'paired'; token: string }
  | { t: 'pair-failed'; reason: 'wrong' | 'closed' | 'locked'; retryInSeconds?: number }
  | { t: 'pong' }
  /** `ack` è l'ultima modifica di questo telefono già applicata sulla TV. */
  | { t: 'state'; appInFront: boolean; field: Field | null; ack: number; canControlPc: boolean }
  | { t: 'typed'; id: number; result: TypeResult }
  | { t: 'input-failed' };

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
  openBrowser(): void;
  quit(): void;
}
