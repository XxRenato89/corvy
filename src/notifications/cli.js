#!/usr/bin/env node
/**
 * Corvy CLI — Antigravity (u otro proceso) deja un aviso o un archivo en el buzón del panel corvyOS.
 * Uso:
 *   node src/cli.js text "Hola"
 *   node src/cli.js file "C:\ruta\archivo.pdf" "Descripción opcional"
 * El archivo se copia a la carpeta de descargas de Corvy y el aviso trae el botón para descargarlo.
 */
const fs = require('fs');
const path = require('path');
const notify = require('./notify');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'config.json'), 'utf8'));
const downloadDir = config.downloadDir || path.join(__dirname, '..', '..', 'files');
const [, , cmd, arg1, arg2] = process.argv;

if (cmd === 'text' && arg1) {
  notify.add('system', arg1.slice(0, 120), arg1.length > 120 ? arg1 : '');
  console.log('Aviso enviado al panel corvyOS.');
} else if (cmd === 'file' && arg1) {
  const src = path.resolve(arg1);
  if (!fs.existsSync(src) || fs.statSync(src).isDirectory()) {
    console.error(`No existe el archivo: ${src}`);
    process.exit(1);
  }
  // El panel solo descarga desde carpetas permitidas: si viene de otra, se copia a files/Subidas.
  const inAllowed = [downloadDir, path.join(require('os').homedir(), 'Desktop'), path.join(require('os').homedir(), 'Documents'), path.join(require('os').homedir(), 'Downloads')]
    .some((r) => r && src.toLowerCase().startsWith(path.resolve(r).toLowerCase() + path.sep));
  let dest = src;
  if (!inAllowed) {
    const upDir = path.join(downloadDir, 'Subidas');
    fs.mkdirSync(upDir, { recursive: true });
    dest = path.join(upDir, path.basename(src));
    fs.copyFileSync(src, dest);
  }
  notify.add('file', arg2 || path.basename(dest), `[ARCHIVO: ${dest}]`);
  console.log('Archivo disponible en el buzón del panel:', dest);
} else {
  console.log('Uso: node src/notifications/cli.js <text|file> <valor> [descripción]');
}
