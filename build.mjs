// Compila le tre parti: processo principale + preload, schermate TV, pagina del telefono.
import { build } from 'esbuild';
import { cp, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });

const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron', 'koffi'] };
const web = { bundle: true, platform: 'browser', format: 'iife', target: 'chrome120' };

await Promise.all([
  build({ ...node, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' }),
  build({ ...node, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs' }),
  build({ ...web, entryPoints: ['src/tv/tv.ts'], outfile: 'dist/tv/tv.js' }),
  build({ ...web, entryPoints: ['src/phone/phone.ts'], outfile: 'dist/phone/phone.js' }),
]);
for (const part of ['tv', 'phone']) {
  await cp(`src/${part}/index.html`, `dist/${part}/index.html`);
  await cp(`src/${part}/${part}.css`, `dist/${part}/${part}.css`);
}
