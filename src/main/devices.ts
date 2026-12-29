import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export interface Device {
  id: string;
  name: string;
  pairedAt: string;
  /** Solo l'impronta: chi legge il file non ottiene un token utilizzabile. */
  tokenHash: string;
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export class DeviceStore {
  #file: string;
  #devices: Device[] = [];

  constructor(file: string) {
    this.#file = file;
    if (!existsSync(file)) return;
    try {
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(data)) throw new Error('formato inatteso');
      this.#devices = data as Device[];
    } catch {
      // File rovinato: lo si mette da parte e si riparte dall'abbinamento.
      renameSync(file, `${file}.rovinato`);
    }
  }

  list(): readonly Device[] {
    return this.#devices;
  }

  add(kind: string): { device: Device; token: string } {
    const names = new Set(this.#devices.map((d) => d.name));
    let name = kind;
    for (let n = 2; names.has(name); n++) name = `${kind} ${n}`;

    const token = randomBytes(32).toString('base64url');
    const device = { id: randomUUID(), name, pairedAt: new Date().toISOString(), tokenHash: hash(token) };
    this.#devices = [...this.#devices, device];
    this.#save();
    return { device, token };
  }

  find(token: string): Device | undefined {
    const tokenHash = hash(token);
    return this.#devices.find((d) => d.tokenHash === tokenHash);
  }

  remove(id: string): void {
    this.#devices = this.#devices.filter((d) => d.id !== id);
    this.#save();
  }

  #save(): void {
    // Scrittura su file provvisorio e poi scambio: se salta la corrente non resta a metà.
    const tmp = `${this.#file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.#devices, null, 2));
    renameSync(tmp, this.#file);
  }
}
