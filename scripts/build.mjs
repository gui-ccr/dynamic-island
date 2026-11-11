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

for (const file of ['index.html', 'reader.html', 'lyrics.html', 'styles.css', 'reader.css', 'lyrics-card.css']) {
  fs.copyFileSync(path.join(root, 'src/renderer', file), path.join(out, file));
}

console.log('build ok ->', path.relative(root, out));
