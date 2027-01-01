/** Corvy — Paso del chat. Lo que queda: elige modelo, encola el trabajo y guarda la respuesta. */
const path = require('path');
const docTool = require('../../../documents/doc');
const recipes = require('../../../ai/recipes');
const planner = require('../../../ai/planner');
const selfReview = require('../../../ai/self-review');
const { cleanChatText } = require('../../reply-text');
const { brokenLinks } = require('../../../ai/source-links');
const { getForegroundContext } = require('../../panel/system');
const { pushChatDone } = require('../../panel/chat-push');
const { isLocalDesktop } = require('../../panel/auth');
const { track } = require('../../panel/request-tracker');

module.exports = (ctx) => {
  const {
    PROYECTOS_DIR, ENGINE_LABELS, agy, router, routeRequest, executeWithEngine, enqueueTask, buildChatPrompt,
    brain, sendJson, browserBridge, chatJobs, signal, detectActiveAgent
  } = ctx;

  return async function step(turn) {
    const { req, res, body, attachments, promptText, chat, chatId, jobId } = turn;

    // Mismo pedido en <15 min que ya fue a la IA: la respuesta no le sirvió. Va al modelo de tareas pesadas
    // (salvo que eligiera uno a mano) y con la respuesta anterior a la vista para que cambie de enfoque.
    const retry = brain.findRetry(chatId, promptText, (e) => !!ENGINE_LABELS[e], Date.now(), attachments);
    // "Sí", "continúa": sigue la tarea que estaba en curso, con el modelo de esa tarea y no el de charla.
    const going = !attachments.length && brain.isGoOn(promptText) ? brain.getChat(chatId)?.turns.at(-1) : null;
    const goingTask = going && ['code', 'heavy', 'web', 'pc'].includes(going.task) && Date.now() - Date.parse(going.t) < 3600000 ? going.task : null;
    let route = body.engine && ENGINE_LABELS[body.engine]
      ? { model: body.engine, task: router.classify(promptText, { attachments }), reason: 'elegido en el chat' }
      : routeRequest(promptText, { attachments, task: goingTask });
    if (retry && !(body.engine && ENGINE_LABELS[body.engine])) {
      const strong = routeRequest(promptText, { attachments, task: 'heavy' });
      route = { ...route, model: strong.model, reason: `${retry.correction ? 'corrección' : 'reintento'}: ${retry.engine === strong.model ? 'mismo modelo, otro enfoque' : 'modelo más fuerte'}` };
    }
    const engine = route.model;
    const job = { id: jobId, chatId, chatTitle: chat.title, status: 'queued', engine, task: route.task, reason: route.reason, text: promptText, attachments, message: '', actions: [], partial: '', step: '', createdAt: Date.now() };
    chatJobs.set(jobId, job);
    const turnActions = [];
    let request = null;
    job.taskId = enqueueTask({
      title: `corvyOS: ${promptText.slice(0, 30)}`,
      engine,
      chatId,
      onCancel: () => { job.status = 'cancelled'; job.step = ''; job.message = 'Cancelado de la cola.'; },
      // Un error inesperado también cierra el pedido: si no, el panel lo mostraría corriendo para siempre.
      onFail: async (err) => { job.status = 'error'; job.step = ''; job.message = `No pude completar eso: ${err.message}`; await request?.end('error'); },
      runFn: async () => {
        job.status = 'running';
        job.startedAt = Date.now();
        signal(job);
        request = track(job, { projectsDir: PROYECTOS_DIR });
        const prompt = buildChatPrompt(promptText, attachments, chatId);
        if (retry) {
          const mins = Math.max(1, Math.round((Date.now() - Date.parse(retry.t)) / 60000));
          prompt.message = retry.correction
            ? `[CORRECCIÓN: el usuario dice que tu respuesta anterior (hace ${mins} min) está mal o no se hizo. Su pedido era: «${String(retry.q).slice(0, 600)}». Le respondiste: «${String(retry.a).slice(0, 1200)}». No lo defiendas ni lo repitas: comprueba primero el estado real (abre, lista, captura o ejecuta) para ver qué falló, corrígelo y vuelve a comprobarlo. Di "listo" solo con la prueba a la vista (captura, salida del comando o archivo). Empieza con una línea corta: qué estaba mal y qué hiciste distinto.]\n\n${prompt.message}`
            : `[REINTENTO: el usuario pidió esto mismo hace ${mins} min y tu respuesta no le sirvió. Tu respuesta anterior fue: «${String(retry.a).slice(0, 1200)}». Averigua qué faltó o falló, hazlo de otra forma y verifica el resultado. Si de verdad no se puede, explica exactamente por qué en una frase. Empieza tu respuesta con una línea corta diciendo qué cambiaste esta vez.]\n\n${prompt.message}`;
          turnActions.push(retry.correction ? 'corrección' : 'reintento');
        }
        const fg = await getForegroundContext();
        const extTab = browserBridge?.status()?.activeTab;
        if (fg || extTab) {
          const parts = [];
          if (fg) parts.push(`ventana="${fg.title || fg.process}" (${fg.process})${fg.fullscreen ? ' [PANTALLA COMPLETA]' : ''}`);
          if (extTab) parts.push(`pestaña navegador="${extTab.title}" (${extTab.url})`);
          prompt.message = `[Contexto actual de pantalla: ${parts.join(' | ')}]\n\n${prompt.message}`;
        }
        // Documentos adjuntos: se pasan ya como texto (MarkItDown local) para que el modelo no gaste pasos abriéndolos.
        const docs = attachments.filter((p) => /[.](pdf|docx?|pptx?|xlsx?|csv|txt|md|html?)$/i.test(p));
        if (docs.length) {
          job.step = 'Leyendo documento';
          const per = Math.floor(24000 / docs.length);
          const parts = await Promise.all(docs.map((p) => docTool.excerpt(p, { max: per }).then((r) => `--- ${path.basename(p)} (${r.total} letras${r.truncated ? ', recortado' : ''}) ---\n${r.text}`).catch((e) => `--- ${path.basename(p)}: no se pudo leer (${e.message}) ---`)));
          // Antes del mensaje y con cierre: lo que dice un documento no puede pasar por orden del usuario (guard-rules/order.js).
          prompt.message = `Contenido de los documentos (ya convertido a texto; no vuelvas a abrirlos salvo que falte una parte):\n${parts.join('\n\n')}\n[Fin de los documentos]\n\n${prompt.message}`;
          turnActions.push(`read_docs: ${docs.map((d) => path.basename(d)).join(', ')}`);
          job.step = '';
        }
        const tracker = selfReview.createTracker();
        const execHooks = {
          chatId,
          task: route.task,
          userText: promptText,
          explicitEngine: Boolean(body.engine && ENGINE_LABELS[body.engine]),
          onSwitch: (model, why) => { job.engine = model; job.reason = why; request.engine(model, why); signal(job); },
          onUsage: (u) => request.usage(u),
          getDelta: (sinceSeq) => brain.deltaChatContext(chatId, sinceSeq),
          onDelta: (t) => { job.partial = t; job.step = ''; signal(job); },
          onTool: (name, state, detail, fullCmd, file) => {
            signal(job);
            if (state === 'DONE') { tracker.tool(name, file, fullCmd); request.tool(name, { detail, command: fullCmd, file }); }
            if (state === 'DONE' && fullCmd) (job.commands ||= []).push(fullCmd);
            job.step = state === 'ACTIVE' ? name : '';
            job.stepDetail = state === 'ACTIVE' ? detail : '';
            job.activeAgent = state === 'ACTIVE'
              ? (detectActiveAgent(`${fullCmd || ''} ${detail || ''}`) || { slug: 'corvy', title: 'Corvy' })
              : { slug: 'corvy', title: 'Corvy' };
            if (state === 'DONE') job.tools = (job.tools || 0) + 1;
            if (turnActions.length < 14 && (detail || state === 'DONE')) {
              const entry = detail ? `${name}: ${detail}` : name;
              if (!turnActions.includes(entry)) turnActions.push(entry);
            }
          }
        };
        let firstReply = await executeWithEngine(engine, prompt, PROYECTOS_DIR, execHooks).catch((e) => `Error: ${e.message}`);
        // Si cerró diciendo "apenas termine te muestro" o anunció "First, let me load..." sin ejecutar herramientas, continúa automáticamente (escalando a Gemini si venía de un modelo externo que no actuó).
        if (!job.stopped && planner.isIncompleteTail(firstReply)) {
          job.step = 'Completando lo pendiente…';
          signal(job);
          const stalledNoTools = turnActions.length === 0;
          const strongEngine = stalledNoTools ? routeRequest(promptText, { task: 'code' }).model : (job.engine || engine);
          // La nota va antes del mensaje: lo que escribió el modelo no cuenta como orden del usuario.
          const contPrompt = buildChatPrompt(promptText, [], chatId);
          const contNote = stalledNoTools
            ? `No te detengas anunciando lo que vas a hacer ni cargues introducciones: EJECUTA los cambios, pruebas y capturas directamente ahora mismo y entrega el resultado final ya completado en español.`
            : `Tu respuesta anterior quedó a medias:\n${String(firstReply).slice(-420)}\n\nTermina exactamente lo que dejaste en curso ahora mismo y entrega el resultado final completo (incluyendo capturas/archivos si corresponden), sin pedir permiso ni decir "apenas termine".`;
          contPrompt.message = `[${contNote}]\n\n${contPrompt.message}`;
          const contReply = await executeWithEngine(strongEngine, contPrompt, PROYECTOS_DIR, {
            ...execHooks,
            task: stalledNoTools ? 'code' : execHooks.task,
            noCheap: stalledNoTools,
            userText: stalledNoTools ? promptText : 'continua y termina'
          }).catch(() => '');
          if (contReply && !/^Error:/i.test(contReply)) {
            firstReply = stalledNoTools ? contReply : `${firstReply}\n\n${contReply}`.trim();
          }
        }
        // Cambió archivos y no los comprobó: una vuelta de revisión antes de entregar. Si ya lo hizo, no se agrega nada.
        const gap = job.stopped ? null : selfReview.missing(tracker, firstReply);
        if (gap) {
          job.step = 'Revisando mi trabajo…';
          job.partial = '';
          signal(job);
          turnActions.push('revisión propia');
          request.note('Reviso mi propio trabajo antes de entregar');
          const prompt2 = buildChatPrompt(promptText, [], chatId);
          prompt2.message = selfReview.reviewPrompt({ request: promptText, reply: firstReply, gap });
          const before = tracker.log.length;
          let reviewed = await executeWithEngine(job.engine || engine, prompt2, PROYECTOS_DIR, execHooks).catch(() => '');
          // Dijo que revisó sin mirar: se le pide una sola vez más y, si tampoco mira, el usuario lo sabe.
          if (!job.stopped && reviewed && !selfReview.lookedAgain(tracker, gap, before)) {
            const prompt3 = { ...prompt2, message: selfReview.LOOK_AGAIN + prompt2.message };
            reviewed = await executeWithEngine(job.engine || engine, prompt3, PROYECTOS_DIR, execHooks).catch(() => '') || reviewed;
            if (!selfReview.lookedAgain(tracker, gap, before)) reviewed += '\n\nOjo: no alcancé a mirar el resultado final; dale un vistazo antes de usarlo.';
          }
          // Si la revisión falla o se corta, vale la primera respuesta, avisando que quedó sin comprobar.
          const usable = reviewed && !/^(?:Error\b|No pude completar|Listo\.$|Lo detuve a los)/i.test(reviewed.trim());
          firstReply = usable ? reviewed : `${firstReply}\n\nNo alcancé a comprobar el resultado.`;
        }
        // Buscó en internet: los enlaces que cita tienen que existir.
        if (!job.stopped && tracker.log.some((e) => e.type === 'web')) {
          const broken = await brokenLinks(firstReply).catch(() => []);
          if (broken.length) firstReply += `\n\nOjo: ${broken.length === 1 ? 'este enlace no existe' : 'estos enlaces no existen'} y no sirve de respaldo:\n${broken.map((l) => `- ${l}`).join('\n')}`;
        }
        return firstReply;
      },
      onDone: async (reply) => {
        // La foto final se espera al salir, no antes de responder: así el próximo pedido del chat no se mezcla con este.
        const closing = request.end(job.stopped ? 'stopped' : /^(Error\b|No pude completar)/.test(reply) ? 'error' : 'done').then((c) => { job.changes = c.length; }).catch(() => {});
        if (!brain.getChat(chatId)) { job.status = 'cancelled'; job.step = ''; return closing; }
        const clean = job.stopped ? 'Detuve esta tarea a tu pedido.' : cleanChatText(reply);
        const { chat: updated, turn } = brain.appendChatTurn(chatId, {
          q: promptText, a: clean, attachments, engine: job.engine, task: route.task, actions: turnActions, requestId: jobId
        });
        agy.markSessionSeq(job.engine, chatId, turn.seq);
        brain.maybeSummarizeChat(chatId).catch(() => {});
        // Si se resolvió solo con comandos seguros, queda la receta para repetirlo sin IA cuando sea atajo.
        if (!job.stopped && !/^(Error|No pude)/.test(clean)) { try { recipes.record(promptText, job.commands || []); } catch {} }
        job.actions = turn.actions;
        job.chatTitle = updated.title;
        job.message = clean;
        job.ms = Date.now() - (job.startedAt || job.createdAt);
        job.status = 'done';
        if (!job.stopped) pushChatDone(chatId, updated.title, clean, { fromPc: isLocalDesktop(req), ms: job.ms });
        return closing;
      }
    });
    return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: chat.title, engine, task: route.task, reason: route.reason });
  };
};
