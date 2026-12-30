// Compila le tre parti: processo principale + preload, schermate TV, pagina del telefono.
import { build } from 'esbuild';
import { cp, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });

const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron', 'koffi'] };
const web = { bundle: true, platform: 'browser', format: 'iife', target: 'chrome120' };

await Promise.all([
  build({ ...node, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' }),
  build({ ...node, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs' }),
  build({ ...node, entryPoints: ['src/main/page-preload.ts'], outfile: 'dist/page-preload.cjs' }),
  build({ ...web, entryPoints: ['src/main/site-ring.ts'], outfile: 'dist/site-ring.js' }),
  // Gli strumenti delle liste: l'app li lancia a parte, ognuno nel suo processo.
  build({ ...node, format: 'esm', entryPoints: ['strumenti/canali.mjs', 'strumenti/radio.mjs'], outdir: 'dist/strumenti', outExtension: { '.js': '.mjs' } }),
  build({ ...web, entryPoints: ['src/tv/tv.ts'], outfile: 'dist/tv/tv.js' }),
  build({ ...web, entryPoints: ['src/phone/phone.ts'], outfile: 'dist/phone/phone.js' }),
]);
for (const part of ['tv', 'phone']) {
  await cp(`src/${part}/index.html`, `dist/${part}/index.html`);
  await cp(`src/${part}/${part}.css`, `dist/${part}/${part}.css`);
}
// Logo richiesto dalle condizioni d'uso di TMDB, dalla loro documentazione.
await cp('src/tv/tmdb.svg', 'dist/tv/tmdb.svg');
for (const set of ['latin', 'latin-ext']) {
  await cp(`node_modules/@fontsource-variable/archivo/files/archivo-${set}-standard-normal.woff2`, `dist/tv/archivo-${set}.woff2`);
}
await cp('node_modules/@fontsource-variable/archivo/LICENSE', 'dist/tv/archivo-LICENSE.txt');
for (const weight of [400, 700]) {
  await cp(`node_modules/@fontsource/b612-mono/files/b612-mono-latin-${weight}-normal.woff2`, `dist/tv/b612-mono-${weight}.woff2`);
}
await cp('node_modules/@fontsource/b612-mono/LICENSE', 'dist/tv/b612-mono-LICENSE.txt');
