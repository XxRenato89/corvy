/** Corvy — Planificador. Pruebas (node src/ai/planner.js selftest). */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../../lib/atomic-write');
const store = require('./store');
const { shouldPlan, parsePlanJson, extractExplicitSteps, appendSteps, pickFallbackOwner } = require('./steps');
const { titleFromGoal } = require('./titles');
const { formatSummary, buildReport, summarizeReport } = require('./report');
const { createMission, generatePlan } = require('./create');
const { runMission } = require('./run');
const { resumeMission, pauseMission } = require('./control');
const { isAskingPermissionOrDeferred, isIncompleteTail, isTalk, isNoProgressOutput } = require('./detect');
const { reviewGoal } = require('./recover');
const { matchContinuation, findResumableMission, getMission, upsertMission } = require('./store');
const { rateMission } = require('./lessons');
const { resolveProjectDir } = require('./projects');
const { runCheckCmd, missingScript, errorLine } = require('./verify');

async function selftest() {
  const assert = require('assert');
  const os = require('os');
  const origFile = store.getFile();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-planner-'));
  store.setFile(path.join(tmpDir, 'missions.json'));

  try {
    // 1. Clasificador 0-tokens
    assert.strictEqual(shouldPlan('qué hora es').plan, false);
    assert.strictEqual(shouldPlan('sube el volumen').plan, false);
    assert.strictEqual(shouldPlan('/plan revisa MiProyecto').plan, true);
    assert.strictEqual(shouldPlan('/plan revisa MiProyecto').waitApproval, true);
    // Pedidos reales que antes se volvían plan y tardaban minutos: se hacen de corrido.
    for (const t of ['revisa seguridad de MiProyecto y luego haz QA de la web', 'Commit y Push y revisa a ver si se subió', 'Podrías abrir Apple connect y revisar si aceptaron las apps?', 'Revisa mas detalles y luego commitea y push', 'Haz esto:\n1. corrige el título\n2. cambia el color\n3. súbelo', 'genera el mensaje con un resumen del paso a paso']) assert.strictEqual(shouldPlan(t).plan, false, t);
    for (const t of ['Paso 1: audita la seguridad\nPaso 2: corrige lo grave', 'Haz:\n1. crea la base\n2. crea la API\n3. crea la web\n4. publica', 'crea una app de reservas para la barbería', 'arma un plan y ejecútalo para migrar la base']) assert.deepStrictEqual([shouldPlan(t).plan, shouldPlan(t).waitApproval], [true, false], t);

    assert.strictEqual(shouldPlan('No necesitas un plan para esto, hazlo rapido y luego verifica todo local').plan, false);
    assert.strictEqual(shouldPlan('• ¿Quién es el de lentes? → Benjamín\n• ¿Quién tiene tatuaje? → Hans y luego revisa').plan, false);

    // 1b. Títulos sin modelo: sin muletillas ni dictado literal
    assert.strictEqual(titleFromGoal('Sí Porfa Empiezo con eso y si puedes abre el link donde está el Line y revisa por qué'), 'Abre el link donde está el Line y revisa por qué');
    assert.strictEqual(titleFromGoal('Oye, necesito que arregles el login. Después revisa el CSS'), 'Arregles el login');
    assert.strictEqual(titleFromGoal('Contexto y Regla de Entorno Local:\nAntes de iniciar, investiga KYC'), 'Antes de iniciar, investiga KYC');
    assert.strictEqual(titleFromGoal('[Ejecutar en el equipo remoto Mini-Corvy: "x"]\n• ¿En qué URL va la API? → api.x.cl'), 'En qué URL va la API');
    assert.ok(!titleFromGoal('a'.repeat(200)).includes('\n') && titleFromGoal('').length > 0);
    assert.strictEqual(parsePlanJson('', 'Sí porfa revisa el deploy de Render y luego arregla el build').title, 'Revisa el deploy de Render');

    const gated = parsePlanJson('', '1. Lee la reserva y pídeme confirmación antes de escribir.\n2. Con mi sí, actualiza la reserva.').steps;
    assert.deepStrictEqual(gated.map((x) => x.needsApproval), [false, true], 'pausa solo el paso que espera el sí');

    // 2. Parseo JSON + detección de pasos sensibles
    const p = parsePlanJson('```json\n{"title":"Release","steps":[{"title":"Auditar RLS","owner":"secret","prompt":"revisa RLS","needsApproval":false},{"title":"Hacer git push","owner":"corvy","prompt":"git push origin main","needsApproval":false}]}\n```', 'Release');
    assert.strictEqual(p.steps.length, 2);
    assert.strictEqual(p.steps[0].owner, 'secret');
    assert.strictEqual(p.steps[0].needsApproval, false);
    assert.strictEqual(p.steps[1].needsApproval, true, 'detecta git push como sensible aunque el modelo diga false');

    // 3. Resumen 0-tokens
    const sum = formatSummary({ title: 'Demo', steps: [{ title: 'Paso 1', owner: 'secret', status: 'done', output: 'Sin hallazgos críticos.' }] });
    assert.ok(sum.includes('✓ Paso 1 (Secret Corvy)'));

    // 4. Recuperación 0-tokens: paso falla en especialista -> pausa breve y cambia a ejecutor alternativo ('ask') sin gastar tokens extra
    const m1 = createMission({
      goal: 'Auditar repo',
      plan: parsePlanJson('{"title":"Audit","steps":[{"title":"Revisar código","owner":"secret","prompt":"revisa código","dependsOn":[]}]}', 'Auditar repo')
    });
    const ownersSeen = [];
    const r1 = await runMission(m1.id, {
      retryDelayMs: 0,
      runStepOverride: async (step) => {
        ownersSeen.push(step.owner);
        if (step.owner === 'secret') return { ok: false, error: 'Timeout del paso (90s)' };
        return { ok: true, text: 'Revisión completada sin hallazgos.', model: 'opencode/free' };
      }
    });
    assert.strictEqual(r1.status, 'done');
    assert.deepStrictEqual(ownersSeen, ['secret', 'ask']);
    assert.strictEqual(r1.recoveries, 1);
    assert.strictEqual(r1.budget.usedRecoveryCalls, 0, 'recuperación nivel 1 cuesta 0 llamadas LLM extra');

    // 5. Recuperación nivel 2: si sigue bloqueado, diagnostica y divide el paso (o pausa limpiamente sin loop infinito)
    const m2 = createMission({
      goal: 'Arreglar flujo',
      plan: parsePlanJson('{"title":"Fix","steps":[{"title":"Tarea compleja","owner":"ask","prompt":"arregla todo","dependsOn":[]}]}', 'Arreglar flujo')
    });
    let diagCalls = 0;
    const r2 = await runMission(m2.id, {
      retryDelayMs: 0,
      runStepOverride: async (step) => {
        if (step.id === 's1') return { ok: false, error: 'Sin avance' };
        return { ok: true, text: `Subpaso ${step.id} OK`, model: 'opencode/free' };
      },
      diagnoseFn: async () => {
        diagCalls++;
        return {
          action: 'split',
          reason: 'Dividir en 2 pasos simples',
          substeps: [
            { title: 'Subpaso A', owner: 'ask', prompt: 'hacer A' },
            { title: 'Subpaso B', owner: 'ask', prompt: 'hacer B' }
          ]
        };
      }
    });
    assert.strictEqual(r2.status, 'done');
    assert.strictEqual(diagCalls, 1);
    assert.strictEqual(r2.steps.length, 2);

    // 6. Pausa limpia cuando un paso realmente requiere intervención del usuario (sin quemar presupuesto)
    const m3 = createMission({
      goal: 'Desplegar',
      plan: parsePlanJson('{"title":"Deploy","steps":[{"title":"Conectar credencial","owner":"corvy","prompt":"abre navegador y logueate","dependsOn":[]}]}', 'Desplegar')
    });
    const r3 = await runMission(m3.id, {
      retryDelayMs: 0,
      runStepOverride: async () => ({ ok: false, error: 'Falta token de acceso' }),
      diagnoseFn: async () => ({ action: 'pause_user', reason: 'Falta credencial del usuario' })
    });
    assert.strictEqual(r3.status, 'paused');
    assert.ok(r3.pauseReason.includes('Falta credencial'));
    const resumed = resumeMission(m3.id);
    assert.strictEqual(resumed.status, 'pending');
    assert.strictEqual(resumed.steps[0].status, 'pending');

    // 7. Extracción 0-tokens de misiones explícitas (nunca colapsa 4 misiones en 1 paso)
    const multiGoal = [
      'Contexto: trabajar en local sobre MiApp.',
      'Misión 1: UI Principal y Paridad Web vs. Móvil',
      'Audita web y móvil.',
      'Misión 2: Flujo de Registro Web y KYC en Móvil',
      'Genera QR dinámico.',
      'Misión 3: Auditoría Técnica y Seguridad Web',
      'Revisa CSP y CORS.',
      'Misión 4: Validación End-to-End Local',
      'Corre pruebas completas.'
    ].join('\n');
    const ex = extractExplicitSteps(multiGoal);
    assert.strictEqual(ex.steps.length, 4);
    assert.strictEqual(ex.steps[0].needsApproval, false, 'trabajo local no pide permiso');
    assert.deepStrictEqual(ex.steps[1].dependsOn, ['s1']);

    // 8. Respaldo multi-cláusula cuando el LLM falla o devuelve vacío
    const fb = parsePlanJson('', 'Está todo descuadrado verifica el diseño completo y luego continúa con el panel de anfitrión y después muéstralo con capturas');
    assert.ok(fb.steps.length >= 2, 'divide pedidos multi-cláusula en al menos 2 pasos');
    assert.strictEqual(fb.steps.every((s) => !s.needsApproval), true, 'pasos locales autónomos sin pedir permiso');
    const fb2 = parsePlanJson('', 'Conectar Mis departamentos en /anfitrion y revisar Descargar comprobante');
    assert.strictEqual(fb2.steps.length, 2, 'divide "Conectar X y revisar Y" en 2 pasos reales, no 1/1');

    // 9. Detecta respuesta que solo promete, pide permiso o deja trabajo a medias ("apenas termine te muestro")
    assert.strictEqual(isAskingPermissionOrDeferred('Con esto verificado, paso a buscar referencias y mejorar la web.'), true);
    assert.strictEqual(isAskingPermissionOrDeferred('Listo.\n[PREGUNTA] ¿Seguimos ahora? | Sí | No'), true);
    assert.strictEqual(isIncompleteTail('Ya conecté /anfitrion y pasó typecheck. Ahora estoy tomando la captura de /anfitrion; apenas termine te muestro el resultado.'), true);
    assert.strictEqual(isIncompleteTail("I'll follow the attached instructions. First, let me load the work-method skill and inspect the current state of the MiApp project."), true);
    assert.strictEqual(isAskingPermissionOrDeferred('Actualicé Navbar.tsx y compiló sin errores (46 rutas).'), false);

    // 10. Informe de entrega determinista (Spec 2.1): <= 6 líneas, con secciones, sin cortar a 300 caracteres
    const m4 = createMission({ goal: 'Crear landing de prueba', plan: parsePlanJson('{"title":"Landing","steps":[{"title":"Crear página","owner":"ask","prompt":"crea index.html"},{"title":"Revisar enlaces","owner":"ask","prompt":"revisa"},{"title":"Optimizar","owner":"ask","prompt":"x"},{"title":"Entregar","owner":"ask","prompt":"y"}]}', 'Crear landing') });
    const r4 = await runMission(m4.id, { retryDelayMs: 0, review: false, runStepOverride: async (st) => ({ ok: true, text: `Creé ${st.title}. [ARCHIVO: C:\\tmp\\${st.id}.html] Servido en http://localhost:5173/`, model: 'opencode/free' }) });
    assert.strictEqual(r4.status, 'done');
    const lines4 = r4.summary.split('\n');
    assert.ok(lines4.length <= 6, 'informe de 6 líneas como máximo');
    assert.ok(/\*\*Hecho:\*\*/.test(r4.summary) && /Cómo probarlo/.test(r4.summary) && /Falta/.test(r4.summary) && /Siguiente paso/.test(r4.summary));
    assert.ok(/tokens \(estimado\)/.test(r4.summary) && /ronda/.test(r4.summary), 'incluye rondas y tokens estimados');
    assert.ok(r4.detail.includes('✓ Crear página'), 'detalle por paso queda aparte');
    const rep4 = buildReport(r4);
    assert.strictEqual(rep4.url, 'http://localhost:5173/');
    assert.strictEqual(rep4.archivos.length, 4);
    // Con el modelo caído, plantilla en < 1 s
    const tS = Date.now();
    const failing = await summarizeReport(rep4, { llm: async () => { throw new Error('caído'); } });
    assert.strictEqual(failing.via, 'plantilla');
    assert.ok(Date.now() - tS < 1000);

    // 11. Revisión del objetivo: build roto agrega un paso de corrección y lo ejecuta; nunca más de 3 rondas
    let buildOk = false;
    const m5 = createMission({ goal: 'Arreglar build de la app', plan: parsePlanJson('{"title":"Build","steps":[{"title":"Editar código","owner":"ask","prompt":"edita"},{"title":"Compilar","owner":"ask","prompt":"compila"}]}', 'x') });
    const ran5 = [];
    const r5 = await runMission(m5.id, {
      retryDelayMs: 0,
      runStepOverride: async (st) => { ran5.push(st.title); if (/Corregir fallo/.test(st.title)) buildOk = true; return { ok: true, text: `Actualicé ${st.title}.` }; },
      verifyOverride: { runCmd: async (cmd) => ({ type: 'cmd', cmd, ok: buildOk, detail: buildOk ? '' : 'error TS2304' }) },
      review: (m) => reviewGoal(m, { llm: null, checks: [{ type: 'cmd', cmd: 'npm run build' }], runCmd: async (cmd) => ({ type: 'cmd', cmd, ok: buildOk, detail: buildOk ? '' : 'error TS2304' }) })
    });
    assert.strictEqual(r5.status, 'done', 'termina cuando el build pasa');
    assert.ok(ran5.some((t) => /Corregir fallo de "npm run build"/.test(t)), 'agregó y ejecutó el paso de corrección');
    assert.strictEqual(r5.rounds, 1);

    const m6 = createMission({ goal: 'Arreglar build imposible', plan: parsePlanJson('{"title":"Build","steps":[{"title":"Editar","owner":"ask","prompt":"edita"},{"title":"Compilar","owner":"ask","prompt":"c"}]}', 'x') });
    const r6 = await runMission(m6.id, {
      retryDelayMs: 0,
      runStepOverride: async (st) => ({ ok: true, text: `Actualicé ${st.title}.` }),
      review: async () => ({ cumplido: false, brechas: [{ titulo: 'Corregir fallo de "npm run build"', owner: 'corvy', prompt: 'corrige' }], checks: [{ type: 'cmd', cmd: 'npm run build', ok: false, detail: 'error' }], via: 'test' })
    });
    assert.strictEqual(r6.status, 'paused', 'con el build roto no termina en done');
    assert.ok(/misma brecha/i.test(r6.pauseReason), 'se detiene con la brecha repetida y la reporta');
    assert.ok(r6.rounds <= 3);
    assert.ok(/Bloqueo/.test(r6.summary));

    // 12. Paso sensible agregado por la revisión queda esperando aprobación
    const m7 = createMission({ goal: 'Publicar cambios', plan: parsePlanJson('{"title":"Pub","steps":[{"title":"Preparar","owner":"ask","prompt":"p"},{"title":"Probar","owner":"ask","prompt":"t"}]}', 'x') });
    const r7 = await runMission(m7.id, {
      retryDelayMs: 0,
      runStepOverride: async (st) => ({ ok: true, text: `Actualicé ${st.title}.` }),
      review: async () => ({ cumplido: false, brechas: [{ titulo: 'Hacer git push a main', owner: 'corvy', prompt: 'git push origin main' }], checks: [], via: 'test' })
    });
    assert.strictEqual(r7.status, 'waiting_approval');
    assert.strictEqual(r7.steps[r7.steps.length - 1].needsApproval, true);

    // 13. Criterios verificables: el estado del paso sale de la verificación, no del texto
    const m8 = createMission({ goal: 'Generar archivo', plan: parsePlanJson(`{"title":"F","steps":[{"title":"Crear reporte","owner":"ask","prompt":"crea","verify":["${path.join(tmpDir, 'no-existe.txt').replace(/\\/g, '/')}"]},{"title":"Fin","owner":"ask","prompt":"f"}]}`, 'x') });
    assert.strictEqual(m8.steps[0].verify[0].type, 'file');
    const r8 = await runMission(m8.id, { retryDelayMs: 0, review: false, runStepOverride: async () => ({ ok: true, text: 'Implementé y creé el reporte.' }), diagnoseFn: async () => ({ action: 'pause_user', reason: 'no se generó' }) });
    assert.strictEqual(r8.status, 'paused', 'dice "creé" pero el archivo no existe: no se da por hecho');
    assert.ok(r8.steps[0].history.some((h) => /Verificación falló/.test(h.error || '')), 'el primer intento falló por la verificación');

    // 14. "Continúa" se reconoce sin modelo
    assert.deepStrictEqual(matchContinuation('continúa'), { kind: 'continue', extra: '' });
    assert.deepStrictEqual(matchContinuation('Sigue por favor'), { kind: 'continue', extra: '' });
    assert.deepStrictEqual(matchContinuation('dale'), { kind: 'continue', extra: '' });
    assert.strictEqual(matchContinuation('ya, y ahora agrega un modo oscuro').extra, 'agrega un modo oscuro');
    assert.strictEqual(matchContinuation('continúa la historia del dragón con más detalle'), null);
    const m9 = createMission({ goal: 'g', chatId: 'c-test', plan: parsePlanJson('{"title":"T","steps":[{"title":"A","owner":"ask","prompt":"a"},{"title":"B","owner":"ask","prompt":"b"}]}', 'g') });
    pauseMission(m9.id);
    assert.strictEqual(findResumableMission('c-test').id, m9.id);
    const added9 = appendSteps(getMission(m9.id), ['agrega un modo oscuro']);
    assert.strictEqual(added9.length, 1);

    // 15. Lecciones y plantillas: recuperación exitosa -> regla candidata; 👍 -> plantilla que evita generatePlan
    const lessonsFile = path.join(tmpDir, 'rule-candidates.jsonl');
    assert.ok(fs.existsSync(path.join(tmpDir, 'mission-lessons.jsonl')));
    assert.ok(fs.existsSync(lessonsFile) && fs.readFileSync(lessonsFile, 'utf8').includes('candidata'), 'recuperación de m1 genera regla candidata');
    const rated = rateMission(r4.id, 'up');
    assert.ok(rated.template && rated.template.steps.length === 4);
    const fromTpl = await generatePlan('Crear landing de prueba');
    assert.strictEqual(fromTpl.fromTemplate, rated.template.key, 'pedido similar usa la plantilla sin llamar al planificador');
    assert.strictEqual(fromTpl.steps.length, 4);

    // 16. Carpeta del proyecto: una carpeta que agrupa proyectos no sirve; se usa el proyecto nombrado
    const pd = path.join(tmpDir, 'Proyectos');
    const mk = (rel, pkg) => { fs.mkdirSync(path.join(pd, rel), { recursive: true }); writeFileAtomic(path.join(pd, rel, 'package.json'), JSON.stringify(pkg)); };
    mk('Grupo A/MiApp-Design', {});
    mk('Grupo A/Otra', { scripts: { build: 'x' } });
    mk('Grupo B/Tienda', { scripts: { 'api:test': 'x' } });
    fs.mkdirSync(path.join(pd, 'Grupo B/Tienda/.git'));
    fs.writeFileSync(path.join(pd, 'Grupo B/Tienda/.git/config'), '[remote "origin"]\n\turl = https://github.com/x/MiApp.git\n');
    const rd = (raw, ...texts) => resolveProjectDir(raw, { projectsDir: pd, texts });
    assert.strictEqual(rd('Grupo A', 'revisa Tienda'), 'Grupo B/Tienda');
    assert.strictEqual(rd('Grupo A', 'revisa las apps', 'subí MiApp a la tienda de apps... repo MiApp.git'), 'Grupo B/Tienda', 'alias del repo y contexto del chat');
    assert.strictEqual(rd('Grupo A', 'revisa MiApp-Design'), 'Grupo A/MiApp-Design');
    assert.strictEqual(rd('Grupo A', 'revisa todo'), '', 'sin proyecto claro no se inventa');
    assert.strictEqual(rd('Grupo A', 'compara Otra con Tienda'), '', 'dos candidatos: no se adivina');
    assert.strictEqual(rd('Grupo A/Otra', 'revisa Tienda'), 'Grupo A/Otra', 'una carpeta válida se respeta');
    assert.strictEqual(rd('Tienda'), 'Grupo B/Tienda');
    assert.strictEqual(rd('Proyecto Nuevo'), 'Proyecto Nuevo');
    assert.strictEqual(rd(''), '');

    // 17. Solo se corren scripts que existen; lo omitido no bloquea ni cuenta como prueba
    const sk = await runCheckCmd('npm run build', path.join(pd, 'Grupo A'));
    assert.ok(sk.ok && sk.skipped && /package\.json/.test(sk.detail));
    assert.ok((await runCheckCmd('npm test', path.join(pd, 'Grupo B/Tienda'))).skipped);
    assert.strictEqual(missingScript('npm run build', path.join(pd, 'Grupo A/Otra')), '');
    const m10 = createMission({ goal: 'Revisar Tienda', plan: parsePlanJson('{"title":"R","projectDir":"Grupo A","steps":[{"title":"Ver estado","owner":"ask","prompt":"mira","verify":["npm run build"]},{"title":"Anotar","owner":"ask","prompt":"anota"}]}', 'x') });
    let dir10 = '';
    const r10 = await runMission(m10.id, { projectsDir: pd, retryDelayMs: 0, runStepOverride: async (st, _p, d) => { dir10 = d; return { ok: true, text: `Actualicé ${st.title}.` }; } });
    assert.strictEqual(r10.status, 'done', 'un build inexistente ya no bloquea el plan');
    assert.strictEqual(path.resolve(dir10), path.resolve(pd, 'Grupo B/Tienda'));
    assert.ok(!/verificaciones automáticas pasaron/.test(r10.summary));

    // 18. La pausa muestra el error real, no el cierre genérico de npm
    assert.ok(/Could not read package\.json/.test(errorLine('npm error code ENOENT\nnpm error enoent Could not read package.json: x\nnpm error A complete log of this run can be found in: C:\\x\\_logs\\1.log')));
    const m11 = createMission({ goal: 'g', plan: parsePlanJson('{"title":"E","steps":[{"title":"Compilar","owner":"ask","prompt":"c","verify":["npm run build"]},{"title":"Fin","owner":"ask","prompt":"f"}]}', 'x') });
    const r11 = await runMission(m11.id, { retryDelayMs: 0, runStepOverride: async (st) => ({ ok: true, text: `Actualicé el código, intento ${st.attempts}.` }), verifyOverride: { runCmd: async (cmd) => ({ type: 'cmd', cmd, ok: false, detail: 'src/a.ts(1,1): error TS2304: falta X\nnpm error A complete log of this run can be found in: C:\\x' }) }, diagnoseFn: async () => ({ action: 'pause_user', reason: 'No se encontró alternativa automática' }) });
    assert.ok(/TS2304/.test(r11.pauseReason) && /TS2304/.test(r11.summary));

    // 20. Conversar no dispara planes; una orden sí
    for (const t of ['No pero era un caso hipotético no tenías que hacerlo, revisa y luego corrige', 'Aún no no vamos a hacer nada esto solamente para conversar y además ver qué más te puede servir', 'Exacto a eso me refiero, que puedas entender por qué falla y buscar la solución y también arregla cosas', '¿Qué opinas de cambiar la base de datos y luego hacer deploy en Render?']) {
      assert.strictEqual(isTalk(t), true, t);
      assert.strictEqual(shouldPlan(t).plan, false, t);
    }
    for (const t of ['Revisa el código residual y luego haz push', 'Qué documentos faltan, y no hagas nada más', 'Agrega por ejemplo un botón y luego revisa la web']) assert.strictEqual(isTalk(t), false, t);
    assert.strictEqual(shouldPlan('/plan qué pasaría si migramos la base').plan, true);

    // 21. Navegador, git y publicación van a Corvy, no al modelo rápido; un "no se pudo" no cuenta como hecho
    const own = parsePlanJson('{"title":"T","steps":[{"title":"Revisar builds en App Store Connect","owner":"ask","prompt":"mira"},{"title":"Resumir hallazgos","owner":"ask","prompt":"resume el texto"}]}', 'x').steps;
    assert.deepStrictEqual(own.map((x) => x.owner), ['corvy', 'ask']);
    assert.strictEqual(pickFallbackOwner({ owner: 'corvy', title: 'Hacer deploy en Vercel', prompt: '' }), null);
    assert.strictEqual(isNoProgressOutput(`No se indicó ninguna URL en el pedido ${'x'.repeat(200)}`), true);
    assert.strictEqual(isNoProgressOutput('No encontré errores: revisé 12 pantallas.'), false);
    assert.strictEqual(isNoProgressOutput(`No pude abrir una pantalla, pero revisé las otras 20. ${'x'.repeat(150)}`), false);

    // 22. Mismo fallo dos veces: se detiene sin gastar el diagnóstico
    let diag12 = 0;
    const m12 = createMission({ goal: 'g', plan: parsePlanJson('{"title":"L","steps":[{"title":"Escribir módulo","owner":"ask","prompt":"c","verify":["npm run build"]},{"title":"Fin","owner":"ask","prompt":"f"}]}', 'x') });
    const r12 = await runMission(m12.id, { retryDelayMs: 0, runStepOverride: async (st) => ({ ok: true, text: `Actualicé el código, intento ${st.attempts}.` }), verifyOverride: { runCmd: async (cmd) => ({ type: 'cmd', cmd, ok: false, detail: 'error TS2304: falta X' }) }, diagnoseFn: async () => { diag12++; return { action: 'pause_user', reason: 'x' }; } });
    assert.strictEqual(diag12, 0);
    assert.ok(/dos veces/.test(r12.pauseReason) && /TS2304/.test(r12.pauseReason));

    // 19. "Continúa" con un plan corriendo no despierta uno viejo, y lo agregado en marcha no se pierde
    const two = '{"title":"T","steps":[{"title":"A","owner":"ask","prompt":"a"},{"title":"B","owner":"ask","prompt":"b"}]}';
    const old = createMission({ goal: 'viejo', chatId: 'c-dos', plan: parsePlanJson(two, 'g') });
    pauseMission(old.id);
    const cur = createMission({ goal: 'actual', chatId: 'c-dos', plan: parsePlanJson(two, 'g') });
    let found = '';
    const ran = [];
    const rCur = await runMission(cur.id, { retryDelayMs: 0, review: false, runStepOverride: async (st) => {
      ran.push(st.title);
      if (ran.length === 1) {
        found = findResumableMission('c-dos').id;
        const fresh = getMission(resumeMission(found).id);
        appendSteps(fresh, ['Agregar modo oscuro']);
        upsertMission(fresh);
      }
      return { ok: true, text: `Actualicé ${st.title}.` };
    } });
    assert.strictEqual(found, cur.id);
    assert.strictEqual(rCur.status, 'done');
    assert.deepStrictEqual(ran, ['A', 'B', 'Agregar modo oscuro']);
    assert.strictEqual(findResumableMission('c-dos').id, old.id);

    console.log('OK planner.js');
  } finally {
    store.setFile(origFile);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = { selftest };
