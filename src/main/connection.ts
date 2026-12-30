// Rete di casa e internet: quando mancano, la TV dice cosa fare invece di dare errori su ogni canale.
import { lanAddresses } from './network.ts';
import type { NetworkState } from '../shared/protocol.ts';

/** Lo stesso controllo di Windows, e uno di riserva. Alcuni modem senza linea rispondono al posto dei siti: conta il contenuto. */
const PROBES: [string, (r: Response) => boolean | Promise<boolean>][] = process.env.STREAMBOX_PROBE
  ? [[process.env.STREAMBOX_PROBE, (r) => r.ok]]
  : [
    ['http://www.msftconnecttest.com/connecttest.txt', async (r) => (await r.text()).startsWith('Microsoft Connect Test')],
    ['https://www.google.com/generate_204', (r) => r.status === 204],
  ];
const TIMEOUT_MS = 5000;
const RECHECK_MS = 5000;

export async function internetWorks(): Promise<boolean> {
  try {
    return await Promise.any(PROBES.map(async ([url, good]) => {
      if (!await good(await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' }))) throw new Error('altra risposta');
      return true;
    }));
  } catch {
    return false;
  }
}

export class Connection {
  state: NetworkState = 'ok';
  #onChange: (state: NetworkState) => void;
  #works: () => Promise<boolean>;
  #hasNetwork: () => boolean;
  #recheckMs: number;
  #checking = false;
  #failures = 0;
  #timer: NodeJS.Timeout | undefined;

  constructor(onChange: (state: NetworkState) => void, works = internetWorks, hasNetwork = () => lanAddresses().length > 0, recheckMs = RECHECK_MS) {
    this.#onChange = onChange;
    this.#works = works;
    this.#hasNetwork = hasNetwork;
    this.#recheckMs = recheckMs;
  }

  /** Da chiamare all'avvio e quando qualcosa non si apre. Finché non va, si ricontrolla da solo. */
  async check(): Promise<void> {
    if (this.#checking) return;
    this.#checking = true;
    clearTimeout(this.#timer);
    const next: NetworkState = await this.#works() ? 'ok' : this.#hasNetwork() ? 'niente-internet' : 'niente-rete';
    this.#checking = false;
    const recovered = next === 'ok' && this.#failures > 0;
    this.#failures = next === 'ok' ? 0 : this.#failures + 1;
    if (next !== 'ok') this.#timer = setTimeout(() => void this.check(), this.#recheckMs);
    // Appena acceso il Wi-Fi ci mette un attimo: l'avviso esce solo al secondo tentativo.
    // Se poi va, chi all'avvio non era riuscito a scaricare lo deve sapere anche se l'avviso non è mai uscito.
    if (this.#failures === 1 || (next === this.state && !recovered)) return;
    this.state = next;
    this.#onChange(next);
  }

  close(): void {
    clearTimeout(this.#timer);
  }
}
