/** Corvy — Paso del chat. Pedidos de varios pasos: arma y corre una misión. */
const planner = require('../../../ai/planner');
const { cleanChatText } = require('../../reply-text');
const { track } = require('../../panel/request-tracker');
const { NEXT } = require('../next');

module.exports = (ctx) => {
  const {
    PROYECTOS_DIR, routeRequest, notify, executeWithEngine, buildChatPrompt, brain, sendJson, chatJobs,
    signal
  } = ctx;

  return async function step(turn) {
    const { res, attachments, promptText, chat, chatId, jobId, cont } = turn;

    // Auto-Planificador (Modo JARVIS): /plan <pedido> o tarea multi-paso -> arma plan barato y delega a especialistas.
    const planCheck = !attachments.length ? planner.shouldPlan(promptText) : { plan: false };
    if (planCheck.plan) {
      const job = {
        id: jobId, chatId, chatTitle: chat.title, status: 'running',
        engine: 'Planificador', task: 'plan', reason: planCheck.waitApproval ? '/plan' : 'auto-plan',
        text: promptText, attachments: [], message: '', actions: ['planner'], partial: '',
        step: 'Armando plan y asignando especialistas…', mission: null, createdAt: Date.now()
      };
      chatJobs.set(jobId, job);
      const request = track(job, { projectsDir: PROYECTOS_DIR });
      const hooks = {
        onUsage: (u) => request.usage(u),
        onTool: (name, state, detail, command, file) => { if (state === 'DONE') request.tool(name, { detail, command, file }); }
      };
      (async () => {
        try {
          const plan = await planner.generatePlan(planCheck.goal, { projectsDir: PROYECTOS_DIR });
          const corvyRunner = async (stepPrompt, stepDir) => {
            const r = routeRequest(stepPrompt);
            return executeWithEngine(r.model, buildChatPrompt(stepPrompt, [], chatId), stepDir || PROYECTOS_DIR, { ...hooks, warm: false, task: r.task });
          };
          // Nunca crear una tarjeta "1/1 misión" en auto-plan: si solo hay 1 paso real, se ejecuta directo como respuesta normal.
          if (!planCheck.waitApproval && (!plan.steps || plan.steps.length < 2)) {
            const r = routeRequest(planCheck.goal);
            job.engine = r.model;
            job.task = r.task;
            job.step = 'Ejecutando…';
            signal(job);
            let out = await executeWithEngine(r.model, buildChatPrompt(planCheck.goal, [], chatId), PROYECTOS_DIR, {
              ...hooks,
              chatId,
              task: r.task,
              userText: planCheck.goal,
              onDelta: (t) => { job.partial = t; job.step = ''; signal(job); }
            });
            if (!job.stopped && planner.isIncompleteTail(out)) {
              job.step = 'Completando verificación final…';
              signal(job);
              const contPrompt = buildChatPrompt(planCheck.goal, [], chatId);
              // Antes del mensaje: lo que escribió el modelo no cuenta como orden del usuario.
              contPrompt.message = `[Tu respuesta anterior quedó en curso:\n${String(out).slice(-400)}\n\nTermina lo que quedó pendiente ahora mismo y entrega el resultado final ya completado, sin pedir confirmación.]\n\n${contPrompt.message}`;
              const cont = await executeWithEngine(r.model, contPrompt, PROYECTOS_DIR, { chatId, task: r.task });
              if (cont && !/^Error:/i.test(cont)) out = `${out}\n\n${cont}`.trim();
            }
            const clean = job.stopped ? 'Detuve esta tarea a tu pedido.' : cleanChatText(out);
            job.step = '';
            job.status = 'done';
            job.message = clean;
            job.ms = Date.now() - job.createdAt;
            brain.appendChatTurn(chatId, { q: promptText, a: clean, engine: job.engine, task: r.task, actions: [], requestId: jobId });
            signal(job);
            return;
          }
          let lastStep = null;
          let mission = planner.createMission({ goal: planCheck.goal, chatId, plan, waitApproval: planCheck.waitApproval });
          job.mission = mission;
          signal(job);
          mission = await planner.runMission(mission.id, {
            projectsDir: PROYECTOS_DIR,
            runCorvyStep: corvyRunner,
            notify,
            onUpdate: (m) => {
              job.mission = m;
              const cur = m.steps.find((s) => s.id === m.currentStepId);
              if (cur && cur.id !== lastStep) { lastStep = cur.id; request.note(`${planner.ownerLabel(cur.owner)}: ${cur.title}`); }
              job.activeAgent = m.status === 'running' && cur
                ? { slug: cur.owner, title: planner.ownerLabel(cur.owner) }
                : { slug: 'planner', title: 'Planificador' };
              job.step = m.status === 'running' && cur
                ? `Paso ${m.steps.indexOf(cur) + 1}/${m.steps.length}: ${cur.title}`
                : '';
              signal(job);
            }
          });
          job.mission = mission;
          job.step = '';
          job.status = 'done';
          job.message = mission.status === 'waiting_approval' && !mission.steps.some((st) => st.status === 'done')
            ? `Plan listo: ${mission.title}. Revisa los pasos y aprueba para continuar (o escribe "continúa").`
            : (mission.summary || planner.formatSummary(mission));
          job.ms = Date.now() - job.createdAt;
          brain.appendChatTurn(chatId, { q: promptText, a: job.message, engine: 'Planificador', task: 'plan', actions: ['planner'], missionId: mission.id, requestId: jobId });
          signal(job);
        } catch (err) {
          job.status = 'error';
          job.step = '';
          job.message = `No pude armar el plan: ${err.message}`;
          signal(job);
        } finally {
          job.changes = (await request.end(job.stopped ? 'stopped' : job.status).catch(() => [])).length;
        }
      })();
      return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: chat.title, engine: 'Planificador', task: 'plan' });
    }

    return NEXT;
  };
};
