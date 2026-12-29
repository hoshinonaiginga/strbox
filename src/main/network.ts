import { networkInterfaces } from 'node:os';

/** Reti di casa: 10.x, 172.16-31.x, 192.168.x, link-local e questo stesso PC. */
export function isPrivateAddress(address: string | undefined): boolean {
  const ip = address?.replace(/^::ffff:/, '') ?? '';
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

const VIRTUAL = /vethernet|virtual|vmware|vbox|wsl|docker|hyper-v|tailscale|zerotier|vpn|loopback/i;

/** Indirizzi sulla rete di casa, prima le schede vere e poi quelle virtuali. */
export function lanAddresses(interfaces = networkInterfaces()): string[] {
  return Object.entries(interfaces)
    .flatMap(([name, list]) => (list ?? []).map((i) => ({ name, ...i })))
    .filter((i) => i.family === 'IPv4' && !i.internal && isPrivateAddress(i.address) && !i.address.startsWith('169.254.'))
    .sort((x, y) => Number(VIRTUAL.test(x.name)) - Number(VIRTUAL.test(y.name)))
    .map((i) => i.address);
}
