/** Corvy — Lee argumentos de consola: posicionales y --opciones. bools: opciones que no llevan valor. */
function parseFlags(argv, bools = []) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { pos.push(argv[i]); continue; }
    const key = argv[i].slice(2);
    if (bools.includes(key)) flags[key] = true;
    else if (argv[i + 1] === undefined) throw new Error(`Falta el valor de --${key}`);
    else flags[key] = argv[++i];
  }
  return { pos, flags };
}

/** Los originales no se tocan: la salida debe ser otro archivo. */
function assertNotInput(out, inputs) {
  const path = require('path');
  const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  if (inputs.some((f) => same(f, out))) throw new Error('La salida no puede ser el mismo archivo de entrada: el original no se toca.');
}

module.exports = { parseFlags, assertNotInput };
