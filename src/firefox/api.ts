// Le poche funzioni di Firefox che usa il nostro componente, e i messaggi che si scambiano le sue due parti e Streambox.
import type { Key } from '../shared/protocol.ts';

export interface Tab { id: number; url?: string; active: boolean }
interface Event<F> { addListener(listener: F): void }

export interface FirefoxApi {
  tabs: {
    query(filter: { active?: boolean; lastFocusedWindow?: boolean }): Promise<Tab[]>;
    update(id: number, change: { url?: string; active?: boolean; loadReplace?: boolean }): Promise<Tab>;
    remove(id: number): Promise<void>;
    goBack(id: number): Promise<void>;
    sendMessage(id: number, message: ToPage, options: { frameId: number }): Promise<PageReply>;
    onUpdated: Event<(id: number, change: { url?: string }, tab: Tab) => void>;
    onActivated: Event<(info: { tabId: number }) => void>;
    onRemoved: Event<(id: number) => void>;
  };
  windows: { getAll(): Promise<{ id: number }[]>; remove(id: number): Promise<void>; update(id: number, change: { focused: true; state?: 'maximized' }): Promise<unknown> };
  runtime: {
    sendMessage(message: FromPage): Promise<boolean>;
    onMessage: Event<(message: never, sender: { tab?: Tab; url?: string }) => Promise<unknown> | undefined>;
  };
}

export const firefox = (globalThis as unknown as { browser: FirefoxApi }).browser;

/** Un tasto per la pagina. `native`: Streambox può premere tasti e mouse veri, che i siti accettano sempre. */
export interface ToPage { key: Key; native: boolean }

/** Una pagina è pronta. La risposta dice se la comanda il telecomando. */
export interface FromPage { youtube: boolean }

/**
 * Cosa resta da fare a Streambox: niente, premere un tasto vero, o fare un clic vero in un punto dello schermo (da 0 a 1).
 * Per Indietro: vero se la pagina ci ha già pensato.
 */
export type PageReply = null | boolean | { press: 'left' | 'right' | 'space' } | { at: { x: number; y: number } };

/**
 * La finestra: tutta per il sito; normale ma comandata dal telecomando, per YouTube, che in quella senza bordi si ferma quasi
 * sempre dopo un minuto; normale e libera, senza cornice, con tasti e mouse che vanno direttamente a Firefox.
 */
export type View = 'full' | 'window' | 'free';

/** Da Streambox. */
export type Order =
  | { id: number; t: 'go'; url: string; view: View }
  | { id: number; t: 'key'; key: Key; native: boolean }
  | { id: number; t: 'close' };

/** Verso Streambox: la risposta a un ordine, oppure la pagina davanti è cambiata. */
export type Report = { id: number; reply: PageReply } | FromPage;
