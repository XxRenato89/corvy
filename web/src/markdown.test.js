import assert from 'node:assert';
import { parseBlocks, parseInline, plainText } from './markdown.js';

assert.deepStrictEqual(parseInline('hola **mundo**')[1], { type: 'bold', children: [{ type: 'text', value: 'mundo' }] });
assert.deepStrictEqual(parseInline('usa `npm test`')[1], { type: 'code', value: 'npm test' });
assert.strictEqual(parseInline('mira https://a.cl/x.').at(1).href, 'https://a.cl/x', 'el punto final no es parte del enlace');
assert.strictEqual(parseInline('mira https://a.cl/x.').at(-1).value, '.');
assert.strictEqual(parseInline('[sitio](https://a.cl)')[0].label, 'sitio');
assert.ok(parseInline('[malo](javascript:alert(1))').every((n) => n.type === 'text'), 'solo enlaces http o https');
assert.ok(parseInline('2 * 3 * 4').every((n) => n.type === 'text'), 'una multiplicación no es cursiva');
assert.strictEqual(parseInline('<img src=x onerror=alert(1)>')[0].type, 'text', 'el HTML queda como texto');
assert.strictEqual(parseInline('C:\\Users\\Ana\\a.txt')[0].value, 'C:\\Users\\Ana\\a.txt');

const blocks = parseBlocks('# Título\n\nUno\ndos\n\n- a\n\n- b\n1. c\n2. d\n\n```js\nconst x = 1;\n\n# no es título\n```\n> nota\n---');
assert.deepStrictEqual(blocks.map((b) => b.type), ['heading', 'p', 'ul', 'ol', 'code', 'quote', 'rule']);
assert.strictEqual(blocks[1].children[0].value, 'Uno\ndos', 'mantiene los saltos de línea');
assert.strictEqual(blocks[2].items.length, 2, 'una línea en blanco no corta la lista');
assert.strictEqual(blocks[4].value, 'const x = 1;\n\n# no es título');
assert.strictEqual(parseBlocks('```\nsin cerrar').at(0).value, 'sin cerrar', 'funciona mientras la respuesta se escribe');
assert.strictEqual(parseBlocks('3. tres\n4. cuatro')[0].start, 3);
assert.deepStrictEqual(parseBlocks('• punto')[0].type, 'ul');
assert.deepStrictEqual(parseBlocks(''), []);
assert.deepStrictEqual(parseInline('en [soporte.js](file:///C:/x/soporte.jsL35-L42) hoy')[1], { type: 'file', name: 'soporte.js', line: 'L35-42' }, 'código citado sin la ruta');
assert.deepStrictEqual(parseInline('[a.js](file:///C:/x/a.js#L7)')[0], { type: 'file', name: 'a.js', line: 'L7' });
assert.strictEqual(parseInline('[a.js](file:///C:/x/a.js)')[0].line, '');
assert.strictEqual(plainText('## Hecho\n- **Uno** en `a.js`\n- [b.js](file:///C:/x/b.js)\n\n```\n# nota\n```'), 'Hecho\n\n• Uno en a.js\n• b.js\n\n# nota');
console.log('OK markdown.js');
