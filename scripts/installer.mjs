// Gera o instalador personalizado: o NSIS do Tauri por dentro, a janela da ilha por fora.
// uso: npm run instalador            (compila o app e o instalador)
//      npm run instalador -- --pronto (usa o app já compilado)
//      ... --teste                    (cópia separada, "Orla Teste")
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const test = process.argv.includes('--teste');
const name = conf.productName + (test ? ' Teste' : '');
const id = conf.identifier + (test ? '.teste' : '');
const target = path.join(root, 'src-tauri/target/release');

const run = (file, args, options = {}) => execFileSync(file, args, { cwd: root, stdio: 'inherit', ...options });
const tauri = path.join(root, 'node_modules/@tauri-apps/cli/tauri.js');

if (test || process.argv.includes('--pronto')) {
  run(process.execPath, [tauri, 'bundle', '--bundles', 'nsis', ...(test ? ['--config', JSON.stringify({ productName: name, identifier: id })] : [])]);
  run(process.execPath, ['scripts/build.mjs']);
} else {
  run(process.execPath, [tauri, 'build']);
}

const setup = path.join(target, 'bundle/nsis', `${name}_${conf.version}_x64-setup.exe`);
if (!fs.existsSync(setup)) throw new Error(`não encontrei ${setup}`);

run('cargo', [process.argv.includes('--testes-rust') ? 'test' : 'build', '--release', '--manifest-path', 'installer/Cargo.toml'], {
  // Mesma pasta de compilação do app: aproveita as dependências.
  env: { ...process.env, CARGO_TARGET_DIR: path.join(root, 'src-tauri/target'), ISLAND_SETUP: setup, ISLAND_NAME: name, ISLAND_OLD_NAME: `Dynamic Island${test ? ' Teste' : ''}`, ISLAND_ID: id, ISLAND_VERSION: conf.version },
});

const out = path.join(target, 'bundle/instalador');
fs.mkdirSync(out, { recursive: true });
const final = path.join(out, `Instalar ${name} ${conf.version}.exe`);
fs.copyFileSync(path.join(target, 'dynamic-island-installer.exe'), final);
console.log('pronto ->', final, `(${(fs.statSync(final).size / 1048576).toFixed(1)} MB)`);
