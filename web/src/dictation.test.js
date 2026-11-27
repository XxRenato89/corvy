import assert from 'node:assert';
import { FATAL_SPEECH, fixTerms, joinText, mergeResults } from './dictation.js';

assert.strictEqual(joinText(' hola ', '', null, 'mundo'), 'hola mundo');
assert.strictEqual(mergeResults(['hola', 'hola mundo']), 'hola hola mundo', 'en PC cada resultado es un tramo distinto');
assert.strictEqual(mergeResults(['hola', 'hola mundo', 'hola mundo cómo estás'], true), 'hola mundo cómo estás');
assert.strictEqual(mergeResults(['abre el chat', 'abre', 'revisa la agenda'], true), 'abre el chat revisa la agenda');
assert.ok(FATAL_SPEECH.has('not-allowed') && !FATAL_SPEECH.has('no-speech'), 'una pausa no detiene el dictado');
const vocab = [{ term: 'Supabase', oye: ['supa beis'] }, { term: 'Corvy', oye: ['corbi'] }];
assert.strictEqual(fixTerms('conecta supabeis y supa beis con corbi', vocab), 'conecta Supabase y Supabase con Corvy', 'acepta la forma pegada o separada');
assert.strictEqual(fixTerms('la corbina', vocab), 'la corbina', 'solo palabras completas');
assert.strictEqual(fixTerms('hola', []), 'hola');
console.log('OK dictation.js');
