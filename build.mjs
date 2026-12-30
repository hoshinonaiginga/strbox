// Compila le tre parti: processo principale + preload, schermate TV, pagina del telefono.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';

await rm('dist', { recursive: true, force: true });
await mkdir('dist');

/** Archivio zip senza compressione: è la forma in cui Firefox vuole i componenti. */
function zip(files) {
  const parts = [];
  const index = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const sizes = Buffer.alloc(12);
    sizes.writeUInt32LE(crc32(data), 0);
    sizes.writeUInt32LE(data.length, 4);
    sizes.writeUInt32LE(data.length, 8);
    // Versione 2.0, nessuna opzione, non compresso, 1 gennaio 2026.
    const common = Buffer.concat([Buffer.from([20, 0, 0, 0, 0, 0, 0, 0, 0x21, 0x5c]), sizes, Buffer.from([name.length, 0, 0, 0])]);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04'), common, Buffer.from(name), data);
    index.push(Buffer.from('PK\x01\x02\x14\x00'), common, place, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  for (const [value, offset] of [[Object.keys(files).length, 8], [Object.keys(files).length, 10]]) end.writeUInt16LE(value, offset);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** Il componente per Firefox che mette la cornice sui siti e li comanda col telecomando. */
async function component() {
  const { outputFiles } = await build({ bundle: true, format: 'iife', target: 'firefox140', write: false, outdir: '.', entryPoints: ['src/firefox/background.ts', 'src/firefox/page.ts'] });
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  const manifest = {
    manifest_version: 2,
    name: 'Streambox',
    version,
    browser_specific_settings: { gecko: { id: 'tv@streambox.local' } },
    permissions: ['<all_urls>', 'tabs'],
    background: { scripts: ['background.js'] },
    content_scripts: [{ matches: ['<all_urls>'], js: ['page.js'], run_at: 'document_end' }],
  };
  await writeFile('dist/streambox.xpi', zip({
    'manifest.json': Buffer.from(JSON.stringify(manifest)),
    ...Object.fromEntries(outputFiles.map((f) => [f.path.split(/[\\/]/).at(-1), Buffer.from(f.contents)])),
  }));
}

const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron', 'koffi'] };
const web = { bundle: true, platform: 'browser', format: 'iife', target: 'chrome120' };

await Promise.all([
  build({ ...node, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' }),
  build({ ...node, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs' }),
  // Gli strumenti: l'app li lancia a parte, ognuno nel suo processo.
  build({ ...node, format: 'esm', entryPoints: ['strumenti/canali.mjs', 'strumenti/radio.mjs', 'strumenti/firefox.mjs'], outdir: 'dist/strumenti', outExtension: { '.js': '.mjs' } }),
  component(),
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
