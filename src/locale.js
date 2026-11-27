/**
 * Corvy — Formato de fechas e idioma de voz: config.locale manda; si no, el del sistema si es español
 * (es-CL, es-MX, es-ES…), y si el sistema está en otro idioma, "es" genérico (la interfaz es en español).
 */
const fs = require('fs');
const path = require('path');

let fromConfig = '';
try { fromConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'config.json'), 'utf8')).locale || ''; } catch {}
const sys = Intl.DateTimeFormat().resolvedOptions().locale;
module.exports = fromConfig || (/^es\b/i.test(sys) ? sys : 'es');
