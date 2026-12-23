/** Lectura y clics de la extensión (extension/background.js) sobre un DOM mínimo, sin navegador. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8');
const grab = (name) => {
  const from = src.indexOf(`function ${name}(`);
  assert.ok(from >= 0, `falta ${name}`);
  return src.slice(from, src.indexOf('\n}', from) + 2);
};

function makeEl({ tag = 'BUTTON', text = '', aria = '', role = '', hidden = false, inRow = false, inDialog = false, id = '' }) {
  const el = {
    tagName: tag, innerText: text, clicks: 0, hidden, inDialog, dataset: {}, style: {}, type: '',
    getAttribute: (n) => ({ 'aria-label': aria, role })[n] || null,
    getBoundingClientRect: () => ({ width: 20, height: 20, left: 0, top: 0 }),
    closest: () => (inRow ? {} : null), scrollIntoView() {}, dispatchEvent() {}, querySelectorAll: () => [],
    click() { this.clicks++; }
  };
  if (id) el.dataset.corvyId = id;
  return el;
}
function run(els) {
  const dialogEls = els.filter((e) => e.inDialog);
  const dialog = { getBoundingClientRect: () => ({ width: 300, height: 200 }), querySelectorAll: (s) => (s === '*' ? [] : dialogEls) };
  const document = {
    title: 't', body: { innerText: '' }, getElementById: () => null, createElement: () => { throw new Error('sin marco'); },
    querySelectorAll: (s) => {
      if (s === '*') return [];
      if (s === '[data-corvy-id]') return els.filter((e) => e.dataset.corvyId);
      const ref = s.match(/^\[data-corvy-id="(.+)"\]$/);
      if (ref) return els.filter((e) => e.dataset.corvyId === ref[1]);
      if (s.startsWith('[role="dialog"]')) return dialogEls.length ? [dialog] : [];
      return els;
    }
  };
  const env = {
    document, window: {}, location: { href: 'https://x.cl' }, CSS: { escape: (x) => x }, MouseEvent: class {},
    getComputedStyle: (e) => ({ visibility: e.hidden ? 'hidden' : 'visible', display: 'block', opacity: '1' })
  };
  const make = (name) => new Function(...Object.keys(env), `${grab(name)}; return ${name};`)(...Object.values(env));
  return { act: make('domAct'), snap: make('domSnapshot') };
}

test('el texto exacto gana al que solo lo contiene', () => {
  const [long, exact] = [makeEl({ text: 'Cancelar envío' }), makeEl({ text: 'Cancelar' })];
  assert.strictEqual(run([long, exact]).act('click', { text: 'cancelar' }).clicked, 'Cancelar');
  assert.deepStrictEqual([long.clicks, exact.clicks], [0, 1]);
});

test('con un diálogo abierto se busca primero en el diálogo', () => {
  const [page, dlg] = [makeEl({ text: 'Eliminar' }), makeEl({ text: 'Eliminar', inDialog: true })];
  run([page, dlg]).act('click', { text: 'Eliminar' });
  assert.deepStrictEqual([page.clicks, dlg.clicks], [0, 1]);
});

test('varios parecidos y ninguno exacto: no adivina', () => {
  const els = [makeEl({ text: 'Guardar borrador' }), makeEl({ text: 'Guardar y enviar' })];
  const r = run(els).act('click', { text: 'Guardar' });
  assert.match(r.error, /varios/);
  assert.ok(els.every((e) => e.clicks === 0));
  assert.ok(run([makeEl({ text: 'Guardar cambios' })]).act('click', { text: 'Guardar' }).ok, 'uno solo parecido sí sirve');
});

test('una lectura nueva borra las referencias viejas', () => {
  const [old, now] = [makeEl({ text: 'Compras', id: 'c0', hidden: true }), makeEl({ text: 'Cancelar' })];
  const { act, snap } = run([old, now]);
  assert.deepStrictEqual(snap().interactive.map((x) => x.label), ['Cancelar']);
  act('click', { ref: 'c0' });
  assert.deepStrictEqual([old.clicks, now.clicks], [0, 1]);
});

test('muestra los botones de fila que aparecen al pasar el mouse', () => {
  const { snap } = run([makeEl({ aria: 'Eliminar', hidden: true, inRow: true }), makeEl({ aria: 'Oculto', hidden: true })]);
  assert.deepStrictEqual(snap().interactive.map((x) => x.label), ['Eliminar (aparece al pasar el mouse)']);
});
