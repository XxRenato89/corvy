import assert from 'node:assert';
import { moveItem } from './dragsort.js';

assert.deepStrictEqual(moveItem(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd'], 'bajar el primero al tercer lugar');
assert.deepStrictEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c'], 'subir el último al primero');
const same = ['a', 'b'];
assert.strictEqual(moveItem(same, 1, 1), same, 'sin cambio');
assert.strictEqual(moveItem(same, 0, 5), same, 'fuera de rango');
console.log('OK dragsort.js');
