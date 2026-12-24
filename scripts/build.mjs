// Gera dist/renderer: a interface da ilha e do card do Claude, servida pelo Tauri.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'dist', 'renderer');

fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const common = {
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome120',
  minify: true,
  sourcemap: false,
  logLevel: 'warning',
};

await esbuild.build({ ...common, entryPoints: [path.join(root, 'src/renderer/main.ts')], outfile: path.join(out, 'renderer.js') });
await esbuild.build({ ...common, entryPoints: [path.join(root, 'src/renderer/reader.ts')], outfile: path.join(out, 'reader.js') });
await esbuild.build({ ...common, entryPoints: [path.join(root, 'src/renderer/lyrics-card.ts')], outfile: path.join(out, 'lyrics-card.js') });

for (const entry of ['panel', 'bot', 'games', 'radial']) {
  await esbuild.build({ ...common, entryPoints: [path.join(root, `src/renderer/${entry}.ts`)], outfile: path.join(out, `${entry}.js`) });
}

for (const file of ['index.html', 'reader.html', 'lyrics.html', 'styles.css', 'theme.css', 'reader.css', 'lyrics-card.css', 'panel.html', 'panel.css', 'bot.html', 'bot.css', 'games.html', 'games.css', 'radial.html', 'radial.css']) {
  fs.copyFileSync(path.join(root, 'src/renderer', file), path.join(out, file));
}

fs.copyFileSync(
  path.join(root, 'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'),
  path.join(out, 'geist.woff2')
);

// Janela do instalador (installer/), com o mesmo desenho.
const setup = path.join(root, 'dist', 'installer');
await esbuild.build({ ...common, entryPoints: [path.join(root, 'src/installer/installer.ts')], outfile: path.join(setup, 'installer.js') });
for (const file of ['index.html', 'installer.css']) fs.copyFileSync(path.join(root, 'src/installer', file), path.join(setup, file));
fs.copyFileSync(path.join(out, 'geist.woff2'), path.join(setup, 'geist.woff2'));

console.log('build ok ->', path.relative(root, out));
