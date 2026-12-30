// Indirizzi scritti da chi usa la TV: pulizia, scaricamento ed errori da mostrare.

const MAX_BYTES = 40 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

/** Errore con un messaggio da mostrare sulla TV. */
export class SourceError extends Error {}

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
export async function download(url: string, what = 'della lista', maxBytes = MAX_BYTES, timeoutMs = TIMEOUT_MS, headers: Record<string, string> = {}): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers });
  } catch {
    throw new SourceError(UNREACHABLE);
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
    throw error instanceof SourceError ? error : new SourceError(`Lo scaricamento ${what} si è interrotto. Riprova.`);
  }
  return Buffer.concat(chunks);
}
