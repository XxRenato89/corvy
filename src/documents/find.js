#!/usr/bin/env node
/**
 * Corvy — Buscar archivos del usuario por nombre (Descargas, Documentos, Escritorio, Proyectos). Sin IA.
 *   node src/find.js "pdf de redes"
 * Imprime hasta 8 rutas, la mejor primero.
 */
const os = require('os');
const path = require('path');
const fs = require('fs');
const router = require('../ai/router');

const H = os.homedir();
let downloadDir = path.join(__dirname, '..', '..', 'files');
try { downloadDir = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'config.json'), 'utf8')).downloadDir || downloadDir; } catch {}
const roots = [downloadDir, path.join(H, 'Downloads'), path.join(H, 'Documents'), require('../paths').projectsDir(), path.join(H, 'Desktop')];

const q = process.argv.slice(2).join(' ').trim();
if (!q) { console.log('Uso: node src/documents/find.js "qué buscar"'); process.exit(1); }
const hits = router.findFiles(q, roots);
console.log(hits.length ? hits.map((h) => h.path).join('\n') : 'Sin coincidencias por nombre. Prueba otras palabras o busca dentro de carpetas con list_dir.');
