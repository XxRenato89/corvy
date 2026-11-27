import assert from 'node:assert';
import { parseQuestions, answersToText, parseOptions } from './questions.js';

const o = parseOptions('Elegí este:\n[OPCION*] Video A | https://www.youtube.com/watch?v=a | https://i.ytimg.com/vi/a/mqdefault.jpg | Canal · 3:10\n[OPCION] Video B | https://www.youtube.com/watch?v=b | | \n[OPCION] Sin url | no-es-url | x');
assert.strictEqual(o.text, 'Elegí este:');
assert.strictEqual(o.options.length, 2, 'descarta la opción sin URL válida');
assert.deepStrictEqual(o.options[0], { title: 'Video A', url: 'https://www.youtube.com/watch?v=a', thumb: 'https://i.ytimg.com/vi/a/mqdefault.jpg', detail: 'Canal · 3:10', chosen: true });
assert.strictEqual(o.options[1].thumb, '');

const r = parseQuestions('Entendí que es una cafetería.\n\n[PREGUNTA] ¿Plataforma? | (Recomendado) Web | App Android\n• [PREGUNTA+] ¿Secciones? | Menú | Pedidos | Reservas\n');
assert.strictEqual(r.text, 'Entendí que es una cafetería.');
assert.strictEqual(r.questions.length, 2);
assert.deepStrictEqual(r.questions[0].options, [{ label: 'Web', recommended: true }, { label: 'App Android', recommended: false }]);
assert.strictEqual(r.questions[1].multi, true);
assert.strictEqual(parseQuestions('Hola sin preguntas').questions.length, 0);
assert.strictEqual(answersToText([r.questions[0]], [{ picked: ['Web'] }]), 'Web');
assert.strictEqual(answersToText(r.questions, [{ picked: ['Web'] }, { picked: ['Menú', 'Pedidos'], other: 'Delivery' }]), '• ¿Plataforma? → Web\n• ¿Secciones? → Menú, Pedidos, Delivery');
assert.strictEqual(answersToText(r.questions, [{ picked: [] }, { other: 'Solo menú' }]), '• ¿Secciones? → Solo menú');
console.log('OK questions.js');
