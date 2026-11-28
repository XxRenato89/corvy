import assert from 'node:assert';
import { FATAL_SPEECH, fixTerms, joinText, mergeResults, punctuate } from './dictation.js';

// Puntuación del dictado del PC: la oración en curso queda abierta hasta una pausa larga o hasta terminar.
const pcs = [{ text: 'hola corvy', pauseAfter: 400 }, { text: 'mira esto', pauseAfter: 1200 }, { text: 'cómo lo hago', pauseAfter: null }];
assert.strictEqual(punctuate(pcs), 'Hola corvy, mira esto. Cómo lo hago');
assert.strictEqual(punctuate(pcs, true), 'Hola corvy, mira esto. ¿Cómo lo hago?');
assert.strictEqual(punctuate([{ text: 'que traten de copiarlo', pauseAfter: 400 }, { text: 'pero distinto', pauseAfter: null }], true), 'Que traten de copiarlo, pero distinto.');
assert.strictEqual(punctuate([]), '');
assert.strictEqual(punctuate([{ text: 'esto lo dije de corrido', pauseAfter: 0 }, { text: 'sin parar', pauseAfter: null }], true), 'Esto lo dije de corrido sin parar.', 'corte a los 6 s sin pausa: sin coma');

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
