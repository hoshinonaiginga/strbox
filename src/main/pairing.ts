import { randomInt, timingSafeEqual } from 'node:crypto';

const CODE_LIFETIME_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const LOCK_MS = 60_000;

export type PairCheck = { ok: true } | { ok: false; reason: 'wrong' | 'closed' | 'locked'; retryInSeconds?: number };

/**
 * Codice temporaneo mostrato sulla TV. Vale solo mentre la schermata di abbinamento
 * è aperta. Il limite di tentativi è unico per tutti, così non si aggira cambiando
 * connessione o indirizzo: dopo 5 errori il codice si butta e ci si ferma un minuto.
 */
export class Pairing {
  #code: string | null = null;
  #expiresAt = 0;
  #failures = 0;
  #lockedUntil = 0;
  #open = false;
  #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get isOpen(): boolean {
    return this.#open;
  }

  open(): void {
    if (this.#open) return;
    this.#open = true;
    this.#code = null;
  }

  close(): void {
    this.#open = false;
    this.#code = null;
  }

  lockedSeconds(): number {
    return Math.max(0, Math.ceil((this.#lockedUntil - this.#now()) / 1000));
  }

  /** Codice valido adesso, rinnovato quando scade. */
  currentCode(): string | null {
    if (!this.#open || this.lockedSeconds() > 0) return null;
    if (this.#code === null || this.#now() >= this.#expiresAt) {
      this.#code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      this.#expiresAt = this.#now() + CODE_LIFETIME_MS;
    }
    return this.#code;
  }

  check(attempt: string): PairCheck {
    if (!this.#open) return { ok: false, reason: 'closed' };
    const code = this.currentCode();
    if (code === null) return { ok: false, reason: 'locked', retryInSeconds: this.lockedSeconds() };

    const a = Buffer.from(attempt);
    const b = Buffer.from(code);
    if (a.length === b.length && timingSafeEqual(a, b)) {
      this.#code = null;
      this.#failures = 0;
      return { ok: true };
    }

    this.#failures++;
    if (this.#failures >= MAX_ATTEMPTS) {
      this.#failures = 0;
      this.#code = null;
      this.#lockedUntil = this.#now() + LOCK_MS;
      return { ok: false, reason: 'locked', retryInSeconds: this.lockedSeconds() };
    }
    return { ok: false, reason: 'wrong' };
  }
}
