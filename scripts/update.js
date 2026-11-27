#!/usr/bin/env node
/**
 * Corvy — Actualizar a la última versión del repositorio: npm run actualizar
 * Baja los cambios (solo avance rápido, nunca mezcla ni pisa nada), instala dependencias y recompila el panel.
 * Tus datos en data/ no se tocan: git los ignora.
 */
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const run = (cmd) => execSync(cmd, { cwd: ROOT, stdio: 'inherit', windowsHide: true });
const out = (cmd) => execSync(cmd, { cwd: ROOT, encoding: 'utf8', windowsHide: true }).trim();

try {
  if (out('git status --porcelain --untracked-files=no')) {
    console.error('Tienes cambios sin guardar en archivos de Corvy. Guárdalos (git commit) o descártalos antes de actualizar.');
    process.exit(1);
  }
  const before = out('git rev-parse HEAD');
  run('git pull --ff-only');
  if (out('git rev-parse HEAD') === before) {
    console.log('Ya tienes la última versión de Corvy.');
    process.exit(0);
  }
  console.log('\nCambios nuevos:');
  run(`git log --oneline ${before}..HEAD`);
  run('npm install');
  run('npm install --prefix web');
  run('npm run web:build');
  console.log('\nCorvy actualizado. Reinícialo para usar la versión nueva (cierra y abre el ícono de la bandeja, o "reinicia el servidor" desde el panel).');
} catch (e) {
  console.error(`\nNo se pudo actualizar: ${e.message.split('\n')[0]}`);
  console.error('Si git dice que las ramas divergieron, tienes commits propios: haz "git pull --rebase" o pide ayuda en un issue.');
  process.exit(1);
}
