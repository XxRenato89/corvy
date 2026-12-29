#!/usr/bin/env node
/**
 * Corvy — Programas de edición y modelado: cuáles hay en este PC, para qué sirve cada uno, cómo se manejan sin
 * ventana y los atajos para usarlos con mouse y teclado (pc-ctl.js).
 *
 *   node src/creative/apps.js                 los instalados
 *   node src/creative/apps.js "<programa>"    atajos, navegación y vía sin ventana
 *   node src/creative/apps.js --for 3d|image|vector|video|audio|cad|slicer
 *
 * Autotest: node src/creative/apps.js test
 */
// keys: atajos de fábrica en inglés/español; si el usuario los cambió, manda el menú del programa.
const CATALOG = [
  { id: 'blender', name: 'Blender', areas: ['3d', 'video'], match: /^blender\b/i, headless: 'src/creative/blender.js (run, inspect, preview, convert)',
    nav: 'Puntero sobre la vista 3D. Orbitar: drag con --button middle · desplazar: --button middle --mods shift · acercar: scroll --at 50%,50%',
    keys: { 'agregar objeto': 'shift+a', 'modo edición': 'tab', mover: 'g (luego x/y/z y el número, enter)', rotar: 'r', escalar: 's', extruir: 'e', 'cortar en anillo': 'ctrl+r', biselar: 'ctrl+b', 'buscar cualquier orden': 'f3', encuadrar: 'home', renderizar: 'f12', deshacer: 'ctrl+z', guardar: 'ctrl+s' } },
  { id: 'fusion', name: 'Autodesk Fusion', areas: ['cad', '3d'], match: /\bfusion\b/i, not: /studio|davinci|broadcast/i, nav: 'Orbitar: --button middle --mods shift · desplazar: --button middle · acercar: scroll',
    keys: { 'buscar orden': 's', línea: 'l', rectángulo: 'r', círculo: 'c', cota: 'd', extruir: 'e', redondear: 'f', medir: 'i', deshacer: 'ctrl+z' } },
  { id: 'freecad', name: 'FreeCAD', areas: ['cad', '3d'], match: /^freecad/i, headless: 'freecadcmd.exe <script.py>', nav: 'Orbitar según el estilo elegido (abajo a la derecha)',
    keys: { 'ver todo': 'v seguido de f', guardar: 'ctrl+s', deshacer: 'ctrl+z' } },
  { id: 'sketchup', name: 'SketchUp', areas: ['3d', 'cad'], match: /^sketchup/i, nav: 'Orbitar: --button middle · desplazar: --button middle --mods shift',
    keys: { línea: 'l', rectángulo: 'r', círculo: 'c', 'empujar/tirar': 'p', mover: 'm', rotar: 'q', escalar: 's', 'pintar': 'b', 'ver todo': 'shift+z' } },
  { id: 'maya', name: 'Autodesk Maya', areas: ['3d'], match: /\bmaya\b/i, headless: 'mayapy.exe <script.py>', nav: 'Orbitar: --mods alt · desplazar: --button middle --mods alt · acercar: --button right --mods alt', keys: { mover: 'w', rotar: 'e', escalar: 'r', encuadrar: 'f' } },
  { id: '3dsmax', name: '3ds Max', areas: ['3d'], match: /\b3ds max\b/i, nav: 'Orbitar: --button middle --mods alt · desplazar: --button middle', keys: { mover: 'w', rotar: 'e', escalar: 'r', encuadrar: 'z' } },
  { id: 'zbrush', name: 'ZBrush', areas: ['3d'], match: /^zbrush/i, nav: 'Esculpir: stroke sobre el modelo · orbitar: arrastrar en una zona vacía', keys: { mover: 'w', escalar: 'e', rotar: 'r', dibujar: 'q', encuadrar: 'f' } },
  { id: 'slicer', name: 'Laminador 3D (Cura, PrusaSlicer, OrcaSlicer, Bambu Studio)', areas: ['slicer', '3d'], match: /\bcura\b|prusaslicer|orcaslicer|bambu studio/i, nav: 'Recibe STL o 3MF en milímetros', keys: { abrir: 'ctrl+o' } },
  { id: 'photoshop', name: 'Adobe Photoshop', areas: ['image'], match: /\bphotoshop\b/i, headless: 'scripts .jsx con Archivo > Secuencias de comandos', nav: 'Pintar: stroke · línea recta: click con --mods shift · acercar: scroll --mods alt',
    keys: { mover: 'v', pincel: 'b', borrador: 'e', recortar: 'c', texto: 't', 'varita/selección rápida': 'w', 'transformar': 'ctrl+t', niveles: 'ctrl+l', curvas: 'ctrl+m', 'duplicar capa': 'ctrl+j', deseleccionar: 'ctrl+d', 'exportar': 'ctrl+alt+shift+w', deshacer: 'ctrl+z' } },
  { id: 'gimp', name: 'GIMP', areas: ['image'], match: /^gimp/i, headless: 'gimp-console con --batch', nav: 'Pintar: stroke · acercar: scroll --mods ctrl', keys: { pincel: 'p', borrador: 'shift+e', recortar: 'shift+c', texto: 't', 'buscar orden': '/', exportar: 'ctrl+shift+e' } },
  { id: 'krita', name: 'Krita', areas: ['image'], match: /^krita/i, headless: 'krita.exe <archivo> --export --export-filename <salida>', nav: 'Dibujar: stroke con --ms 600 o más', keys: { pincel: 'b', borrador: 'e', 'mover capa': 't', 'transformar': 'ctrl+t', exportar: 'menú Archivo' } },
  { id: 'paint', name: 'Paint', areas: ['image'], match: /^(ms)?paint$/i, nav: 'Dibujar: stroke o shape en el lienzo', keys: { 'tamaño de la imagen': 'ctrl+w', 'propiedades': 'ctrl+e', deshacer: 'ctrl+z', guardar: 'ctrl+s' } },
  { id: 'paintnet', name: 'Paint.NET', areas: ['image'], match: /^paint\.net/i, nav: 'Dibujar: stroke · acercar: scroll --mods ctrl', keys: { pincel: 'b', 'cambiar tamaño': 'ctrl+r', deshacer: 'ctrl+z' } },
  { id: 'lightroom', name: 'Adobe Lightroom', areas: ['image'], match: /\blightroom\b/i, nav: 'Los deslizadores aceptan número: doble clic en el valor y type', keys: { revelar: 'd', recortar: 'r', exportar: 'ctrl+shift+e' } },
  { id: 'illustrator', name: 'Adobe Illustrator', areas: ['vector'], match: /\billustrator\b/i, headless: 'scripts .jsx', nav: 'Formas: elegir herramienta y drag', keys: { selección: 'v', pluma: 'p', texto: 't', rectángulo: 'm', elipse: 'l', agrupar: 'ctrl+g' } },
  { id: 'inkscape', name: 'Inkscape', areas: ['vector'], match: /^inkscape/i, headless: 'inkscape.com <svg> --export-filename=<salida>', nav: 'Formas: elegir herramienta y drag · acercar: scroll --mods ctrl', keys: { selección: 's', rectángulo: 'r', elipse: 'e', pluma: 'b', texto: 't', exportar: 'ctrl+shift+e' } },
  { id: 'figma', name: 'Figma', areas: ['vector'], match: /^figma/i, nav: 'Formas: elegir herramienta y drag · acercar: scroll --mods ctrl', keys: { mover: 'v', marco: 'f', rectángulo: 'r', texto: 't', acciones: 'ctrl+k', exportar: 'ctrl+shift+e' } },
  { id: 'resolve', name: 'DaVinci Resolve', areas: ['video', 'audio'], match: /davinci resolve/i, headless: 'API de Python con Resolve abierto (la externa exige la versión Studio)', nav: 'Mover clips: drag en la línea de tiempo',
    keys: { 'reproducir/pausa': 'space', 'cortar en el cabezal': 'ctrl+b', 'marcar entrada': 'i', 'marcar salida': 'o', 'ver todo': 'shift+z', deshacer: 'ctrl+z' } },
  { id: 'premiere', name: 'Adobe Premiere Pro', areas: ['video'], match: /premiere pro/i, nav: 'Mover clips: drag en la línea de tiempo', keys: { 'cortar en el cabezal': 'ctrl+k', cuchilla: 'c', selección: 'v', 'marcar entrada': 'i', 'marcar salida': 'o', exportar: 'ctrl+m' } },
  { id: 'aftereffects', name: 'Adobe After Effects', areas: ['video'], match: /after effects/i, headless: 'aerender.exe para renderizar', nav: 'Mover capas: drag', keys: { posición: 'p', escala: 's', rotación: 'r', opacidad: 't', 'fotogramas clave': 'u', 'cola de render': 'ctrl+m' } },
  { id: 'capcut', name: 'CapCut', areas: ['video'], match: /^capcut/i, nav: 'Arrastrar medios a la línea de tiempo: drag', keys: { dividir: 'ctrl+b', exportar: 'ctrl+e', deshacer: 'ctrl+z' } },
  { id: 'shotcut', name: 'Shotcut / Kdenlive', areas: ['video'], match: /^(shotcut|kdenlive)/i, headless: 'melt.exe <proyecto>', nav: 'Mover clips: drag', keys: { 'dividir (Shotcut)': 's', 'dividir (Kdenlive)': 'shift+r', deshacer: 'ctrl+z' } },
  { id: 'audacity', name: 'Audacity', areas: ['audio'], match: /^audacity/i, nav: 'Seleccionar un tramo: drag sobre la onda', keys: { 'reproducir': 'space', grabar: 'r', dividir: 'ctrl+i', 'repetir último efecto': 'ctrl+r', exportar: 'ctrl+shift+e' } },
  { id: 'flstudio', name: 'FL Studio', areas: ['audio'], match: /^fl studio/i, nav: 'Notas y clips: click y drag', keys: { 'reproducir': 'space', 'lista de reproducción': 'f5', 'canales': 'f6', 'piano roll': 'f7', mezclador: 'f9' } }
];
// Vías que siempre están, sin abrir programas.
const LOCAL = {
  image: 'ffmpeg y src/tools/img-opt.js (tamaño, recorte, formato, peso)',
  video: 'ffmpeg (cortar, unir, subtítulos, velocidad, volumen, formato)',
  audio: 'ffmpeg (cortar, normalizar, mezclar, convertir)'
};
const AREAS = [...new Set(CATALOG.flatMap((a) => a.areas))];
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Cruza el catálogo con los programas indexados de Windows. */
function matchInstalled(apps) {
  return CATALOG.map((c) => {
    const hit = apps.filter((a) => c.match.test(a.name) && !c.not?.test(a.name) && !/uninstall|desinstalar|readme|manual|help|ayuda/i.test(a.name))
      .sort((a, b) => a.name.length - b.name.length)[0];
    return hit ? { ...c, app: hit.name, target: hit.target } : null;
  }).filter(Boolean);
}

async function installed() {
  return matchInstalled(await require('../pc/pc-cache').indexApps());
}

function find(query, list = CATALOG) {
  const q = plain(query);
  return list.find((a) => a.id === q) || list.find((a) => a.match.test(query)) || list.find((a) => plain(a.name).includes(q) && q.length > 2) || null;
}

function describe(a) {
  return [`${a.name}${a.app ? ` · instalado: abre con pc-ctl.js launch "${a.app}"` : ' · NO instalado en este PC'} · ${a.areas.join(', ')}`,
    a.headless ? `Sin ventana (preferido): ${a.headless}` : 'Sin vía por script: mouse y teclado.',
    `Mouse: ${a.nav}`,
    `Atajos: ${Object.entries(a.keys).map(([k, v]) => `${k} = ${v}`).join(' · ')}`].join('\n');
}

module.exports = { CATALOG, LOCAL, AREAS, installed, matchInstalled, find, describe };

if (require.main === module) {
  const args = process.argv.slice(2);
  (async () => {
    if (args[0] === 'test') {
      const assert = require('assert');
      const got = matchInstalled([{ name: 'Blender 5.3', target: 'b' }, { name: 'Paint', target: 'p' }, { name: 'DaVinci Resolve Fusion Studio', target: 'r' }, { name: 'Uninstall Krita', target: 'k' }, { name: 'Paint.NET', target: 'n' }]);
      assert.deepStrictEqual(got.map((a) => a.id), ['blender', 'paint', 'paintnet', 'resolve']);
      assert.strictEqual(find('photoshop').id, 'photoshop');
      assert.strictEqual(find('davinci').id, 'resolve');
      assert.strictEqual(find('excel'), null);
      assert.strictEqual(new Set(CATALOG.map((a) => a.id)).size, CATALOG.length);
      assert.match(describe(find('gimp')), /NO instalado/);
      return console.log('creative apps: OK');
    }
    const have = await installed();
    const area = args[0] === '--for' ? plain(args[1]) : '';
    if (area && !AREAS.includes(area)) throw new Error(`Área desconocida. Usa ${AREAS.join(', ')}.`);
    if (args[0] && !area) {
      const a = find(args.join(' '), have) || find(args.join(' '));
      if (!a) throw new Error(`No tengo ficha de "${args.join(' ')}". Úsalo igual con pc-ctl.js (snapshot y screenshot).`);
      return console.log(describe(a));
    }
    const list = area ? have.filter((a) => a.areas.includes(area)) : have;
    console.log(list.length ? list.map((a) => `- ${a.app} (${a.areas.join(', ')})${a.headless ? ' · se maneja sin ventana' : ''}`).join('\n') : 'Ninguno instalado para eso.');
    for (const [k, v] of Object.entries(LOCAL)) if (!area || area === k) console.log(`- Siempre disponible para ${k}: ${v}`);
  })().catch((e) => { console.error('ERROR:', e.message); process.exitCode = 1; });
}
