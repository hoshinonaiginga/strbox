import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readJson, writeJson } from './settings.ts';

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
    this.#devices = readJson(file, [], Array.isArray);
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

  rename(id: string, name: string): void {
    this.#devices = this.#devices.map((d) => (d.id === id ? { ...d, name } : d));
    this.#save();
  }

  remove(id: string): void {
    this.#devices = this.#devices.filter((d) => d.id !== id);
    this.#save();
  }

  #save(): void {
    writeJson(this.#file, this.#devices);
  }
}
