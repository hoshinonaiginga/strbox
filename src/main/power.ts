// Spegnimento del PC dalla Home, e riavvio dal telefono.
import { execFile } from 'node:child_process';
import { join } from 'node:path';

/**
 * Falso se Windows rifiuta. Con un ritardo diverso da zero Windows chiude anche i programmi
 * che chiederebbero conferma: quella domanda dal telefono non si potrebbe toccare.
 */
export function powerOff(restart = false): Promise<boolean> {
  const command = process.env.STREAMBOX_SHUTDOWN
    ?? (process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'shutdown.exe') : null);
  if (!command) return Promise.resolve(false);
  return new Promise((resolve) => execFile(command, [restart ? '/r' : '/s', '/t', '1'], { windowsHide: true }, (error) => resolve(!error)));
}
