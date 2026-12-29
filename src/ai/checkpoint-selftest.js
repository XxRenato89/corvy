/** Corvy — Pruebas de los puntos de restauración (node src/ai/checkpoint.js test). Todo en una carpeta temporal. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

function run(cp) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-checkpoint-')));
  const projects = path.join(tmp, 'Proyectos');
  const app = path.join(projects, 'mi app');
  const loose = path.join(tmp, 'Sueltos');
  cp._setTest(path.join(tmp, 'undo'), projects);
  const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  const r = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  const at = (n) => path.join(app, n);
  const cmd = (CommandLine, Cwd = app) => ({ name: 'run_command', args: { CommandLine, Cwd } });
  try {
    w(at('a.txt'), 'uno\r\ndos\r\n');
    w(at('viejo/b.txt'), 'b');
    w(at('.gitattributes'), '* text=auto eol=lf\n');
    w(at('.gitignore'), '.env\n');
    w(at('.env'), 'X=1');
    w(path.join(loose, 'nota ñ.txt'), 'original');

    // Qué se respalda
    assert.strictEqual(cp.rootOf(at('viejo/b.txt')), app);
    assert.strictEqual(cp.rootOf(projects), null, 'la carpeta Proyectos entera no se fotografía');
    assert.deepStrictEqual(cp.targetsOf(cmd('node "C:\\Corvy\\src\\browser\\browser-ctl.js" open https://a.cl')), { roots: [], files: [] });
    assert.deepStrictEqual(cp.targetsOf({ name: 'read_file', args: { AbsolutePath: at('a.txt') } }), { roots: [], files: [] });
    assert.deepStrictEqual(cp.targetsOf({ name: 'edit_file', args: { TargetFile: at('a.txt'), CodeContent: 'C:\\otra.txt' } }).roots, [app]);
    assert.deepStrictEqual(cp.pathsIn('copy "C:\\Mis cosas\\a.txt" D:\\b.txt; echo hola > C:/c.txt'), ['C:\\Mis cosas\\a.txt', 'D:\\b.txt', 'C:\\c.txt']);

    // Editar, crear, borrar y mover por la terminal; además un archivo suelto y uno que git ignora
    const note = path.join(loose, 'nota ñ.txt');
    const made = path.join(loose, 'nuevo.txt');
    cp.before('j1', cp.targetsOf(cmd(`rm "${at('.env')}"; echo x > "${made}"; echo y > "${note}"`)));
    w(at('a.txt'), 'cambiado'); w(at('src/nuevo.js'), 'n'); fs.rmSync(at('viejo'), { recursive: true }); fs.unlinkSync(at('.env'));
    w(note, 'pisado'); w(made, 'x');
    const list = cp.after('j1');
    const byName = Object.fromEntries(list.map((c) => [path.basename(c.file), c.status]));
    assert.deepStrictEqual(byName, { 'a.txt': 'edited', 'nuevo.js': 'created', 'b.txt': 'deleted', '.env': 'deleted', 'nota ñ.txt': 'edited', 'nuevo.txt': 'created' });
    assert.strictEqual(cp.latest(), 'j1');

    const u = cp.apply('j1');
    assert.deepStrictEqual([u.ok, u.conflicts, u.failed], [true, [], []], u.message);
    assert.strictEqual(r(at('a.txt')), 'uno\r\ndos\r\n', 'los saltos de línea vuelven igual aunque .gitattributes pida otra cosa');
    assert.deepStrictEqual([r(at('viejo/b.txt')), r(at('.env')), r(note), r(made), fs.existsSync(at('src'))], ['b', 'X=1', 'original', null, false]);
    assert.strictEqual(cp.apply('j1').ok, false, 'no se deshace dos veces');
    assert.strictEqual(cp.latest(), null);

    const back = cp.apply('j1', 'redo');
    assert.ok(back.ok, back.message);
    assert.deepStrictEqual([r(at('a.txt')), r(at('src/nuevo.js')), r(at('viejo/b.txt')), r(note), r(made)], ['cambiado', 'n', null, 'pisado', 'x']);

    // Lo que alguien cambió después no se pisa, salvo que lo pida
    w(at('a.txt'), 'mío');
    const c = cp.apply('j1');
    assert.deepStrictEqual(c.conflicts, [at('a.txt')]);
    assert.strictEqual(r(at('a.txt')), 'mío');
    cp.apply('j1', 'redo');
    assert.ok(cp.apply('j1', 'undo', { force: true }).ok);
    assert.strictEqual(r(at('a.txt')), 'uno\r\ndos\r\n');

    // Sin cambios no queda registro; el .git del proyecto no se toca
    cp.before('j2', { roots: [app] });
    assert.deepStrictEqual(cp.after('j2'), []);
    assert.strictEqual(cp.load('j2'), null);
    assert.ok(!fs.existsSync(at('.git')));

    // Archivo pesado que cambia sin que el comando lo nombre: se avisa que falta. Si lo nombra, se devuelve.
    const heavy = (c) => c.repeat(6 * 1024 * 1024);
    w(at('peso.bin'), heavy('a'));
    cp.before('j3', { roots: [app] });
    w(at('peso.bin'), heavy('b') + 'b'); w(at('a.txt'), 'otra vez');
    assert.deepStrictEqual(cp.after('j3').map((c) => path.basename(c.file)), ['a.txt']);
    assert.strictEqual(cp.view('j3').partial, true);
    cp.before('j4', cp.targetsOf({ name: 'write_file', args: { TargetFile: at('peso.bin') } }));
    w(at('peso.bin'), 'chico');
    cp.after('j4');
    assert.ok(cp.apply('j4').ok);
    assert.strictEqual(fs.statSync(at('peso.bin')).size, 6 * 1024 * 1024 + 1);

    // Pesado que queda liviano sin que lo nombren: no se toma por nuevo, así que deshacer no lo borra.
    w(at('peso.bin'), heavy('c'));
    cp.before('j5', { roots: [app] });
    w(at('peso.bin'), 'chico'); w(at('a.txt'), 'x');
    cp.after('j5');
    cp.apply('j5');
    assert.strictEqual(r(at('peso.bin')), 'chico');

    // Un id no puede salirse de la carpeta
    assert.throws(() => cp.load('..\\x') || cp.before('..\\x', { roots: [app] }));
    console.log('OK checkpoint.js');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { run };
