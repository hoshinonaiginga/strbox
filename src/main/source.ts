// Indirizzi scritti da chi usa la TV: pulizia, scaricamento ed errori da mostrare.
import { describe, log, logSeldom } from './log.ts';

const MAX_BYTES = 40 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

/** Errore con un messaggio da mostrare sulla TV. */
export class SourceError extends Error {}

/** Gli errori con un messaggio sono previsti, e se vengono dalla rete li ha già scritti `download`. */
export function logUnexpected(area: string, error: unknown): void {
  if (!(error instanceof SourceError)) log(area, describe(error), true);
}

export const UNREACHABLE = 'Indirizzo non raggiungibile. Controlla che sia scritto giusto e che internet funzioni.';

export const isFile = (source: string) => /^([a-z]:[\\/]|\\\\|\/)/i.test(source);

/** Toglie virgolette e spazi rimasti dall'incolla; senza http:// si prova con https://. */
export function cleanSource(source: string): string {
  const s = source.trim().replace(/^"(.*)"$/, '$1');
  if (!s || isFile(s) || /^https?:\/\//i.test(s)) return s.replace(/^https?/i, (m) => m.toLowerCase());
  return `https://${s}`;
}

/** Vero se qualcuno risponde, anche con un errore: molti siti rifiutano chi non è un browser. */
export async function reachable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    void response.body?.cancel();
    return true;
  } catch {
    return false;
  }
}

/** Scarica al massimo `maxBytes`. `what` è ciò che si sta scaricando, per i messaggi. */
export async function download(url: string, what?: string, maxBytes?: number, timeoutMs?: number, headers?: Record<string, string>): Promise<Uint8Array> {
  try {
    return await fetchBytes(url, what, maxBytes, timeoutMs, headers);
  } catch (error) {
    logSeldom('internet', `Scaricamento ${what ?? 'della lista'}: ${error instanceof Error && error.cause ? describe(error.cause) : (error as Error).message}`, true);
    throw error;
  }
}

async function fetchBytes(url: string, what = 'della lista', maxBytes = MAX_BYTES, timeoutMs = TIMEOUT_MS, headers: Record<string, string> = {}): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers });
  } catch (cause) {
    throw new SourceError(UNREACHABLE, { cause });
  }
  if (!response.ok) throw new SourceError(`Il sito ${what} ha risposto con un errore (${response.status}).`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > maxBytes) throw new SourceError('Il file è troppo grande.');
      chunks.push(chunk);
    }
  } catch (error) {
    throw error instanceof SourceError ? error : new SourceError(`Lo scaricamento ${what} si è interrotto. Riprova.`, { cause: error });
  }
  return Buffer.concat(chunks);
}
