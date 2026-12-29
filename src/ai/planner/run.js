/** Corvy — Planificador. Correr una misión: turnos por paso, reintentos, comprobación, puntos de guardado en git e informe. */
const fs = require('fs');
const path = require('path');
const { ROOT, activeRuns, getMission, upsertMission, sleep } = require('./store');
const {
  DEFAULT_STEP_TIMEOUT_MS, DEFAULT_RETRY_DELAY_MS, DEFAULT_MAX_RECOVERY_CALLS, DEFAULT_MAX_TOKENS,
  COLD_AGENT_TIMEOUT_MS, HARD_MAX_ROUNDS, clampInt, DEFAULT_MAX_ROUNDS, plannerConfig
} = require('./limits');
const { reviewGoal, ensureBudget, diagnoseStuckStep, splitBlockedStep } = require('./recover');
const { quickLlm } = require('./titles');
const { summarizeReport, buildReport, templateReport, addUsage, formatSummary, ensureMetrics } = require('./report');
const { resolveProjectDir, projectHints } = require('./projects');
const {
  QUESTION_TAG_RE, isIncompleteTail, isAskingPermissionOrDeferred, isNoProgressOutput, isLooping, isTransientError,
  normGap
} = require('./detect');
const { runVerify, errorLine } = require('./verify');
const { ownerLabel, pickFallbackOwner, appendSteps } = require('./steps');
const { recordLesson } = require('./lessons');

// --- Puntos de control de git por paso (solo en proyectos nuevos, nunca en el repo de Corvy) ---------
function gitRun(args, cwd) {
  try {
    return { ok: true, out: require('child_process').execFileSync('git', args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }).toString() };
  } catch (e) { return { ok: false, out: String(e.stderr || e.message || '') }; }
}

function gitCheckpoint(mission, dir, step) {
  if (!dir || !mission.gitAuto) return null;
  const abs = path.resolve(dir);
  if (abs.toLowerCase() === path.resolve(ROOT).toLowerCase() || abs.toLowerCase().startsWith(path.resolve(ROOT).toLowerCase() + path.sep)) return null;
  if (!fs.existsSync(path.join(abs, '.git'))) {
    const init = gitRun(['init'], abs);
    if (!init.ok) return null;
    if (!fs.existsSync(path.join(abs, '.gitignore'))) { try { fs.writeFileSync(path.join(abs, '.gitignore'), 'node_modules/\ndist/\n.env\n.env.*\n*.log\n', 'utf8'); } catch {} }
  }
  gitRun(['add', '-A'], abs);
  const idx = mission.steps.indexOf(step) + 1;
  const msg = `corvy: paso ${idx} — ${step.title}`;
  const c = gitRun(['-c', 'user.name=Corvy', '-c', 'user.email=corvy@localhost', 'commit', '-m', msg, '--allow-empty'], abs);
  if (!c.ok) return null;
  const tag = `corvy-${mission.id}-s${idx}`;
  gitRun(['tag', '-f', tag], abs);
  return tag;
}

async function runMission(missionId, {
  projectsDir = '',
  runCorvyStep,
  runStepOverride = null,
  diagnoseFn = null,
  stepTimeoutMs = DEFAULT_STEP_TIMEOUT_MS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  maxRecoveryCalls = DEFAULT_MAX_RECOVERY_CALLS,
  notify,
  onUpdate,
  review = undefined,
  summarize = undefined,
  verifyOverride = null,
  gitCheckpoints = undefined
} = {}) {
  if (activeRuns.has(missionId)) return getMission(missionId);
  // En pruebas (runStepOverride) nada llama a modelos ni a git salvo que se pida explícitamente.
  const testing = typeof runStepOverride === 'function';
  const reviewFn = review === false ? null : (typeof review === 'function' ? review : (m, o) => reviewGoal(m, { ...o, llm: testing ? null : quickLlm, ...(verifyOverride || {}) }));
  const summarizeFn = summarize === false ? null : (typeof summarize === 'function' ? summarize : (rep) => summarizeReport(rep, { llm: testing ? null : quickLlm }));
  const useGit = gitCheckpoints === undefined ? !testing : Boolean(gitCheckpoints);
  let mission = getMission(missionId);
  if (!mission) throw new Error(`Misión no encontrada: ${missionId}`);
  if (mission.status === 'done' || mission.status === 'cancelled') return mission;

  activeRuns.add(missionId);
  const ask = require('../ask');
  const agents = require('../agents');
  const emit = (m) => {
    // Pasos agregados desde el chat mientras corría: están en disco pero no en esta copia.
    for (const st of getMission(missionId)?.steps || []) {
      if (st.queued && !m.steps.some((x) => x.id === st.id)) m.steps.push(st);
    }
    mission = upsertMission(m);
    try { onUpdate?.(mission); } catch {}
    return mission;
  };
  const job_step = (m, text) => { m.phase = text; };
  // Informe de entrega (chat, notificación y push): 1 llamada barata por misión como máximo; el resto, plantilla.
  const finalizeReport = async (m) => {
    m.phase = '';
    m.updatedAt = new Date().toISOString();
    const rep = buildReport(m);
    const b = m.budget || {};
    let out = { text: templateReport(rep), via: 'plantilla' };
    if (summarizeFn && (b.usedReportCalls || 0) < (b.maxReportCalls ?? 1) && m.status === 'done') {
      b.usedReportCalls = (b.usedReportCalls || 0) + 1;
      out = await summarizeFn(rep);
      if (out.via === 'modelo') addUsage(m, { prompt: out.prompt || '', text: out.out || '' });
    }
    m.report = rep;
    m.summary = out.text;
    m.summaryVia = out.via;
    m.detail = formatSummary(m);
    return m;
  };

  try {
    const budget = ensureBudget(mission, maxRecoveryCalls);
    if (!budget.maxTokens) budget.maxTokens = DEFAULT_MAX_TOKENS;
    if (budget.maxReportCalls === undefined) { budget.maxReportCalls = 1; budget.usedReportCalls = 0; }
    ensureMetrics(mission);
    if (mission.rounds === undefined) mission.rounds = 0;

    // Recupera pasos que quedaron colgados en "running" (ej. tras reinicio del servidor).
    let recoveredStale = false;
    for (const s of mission.steps) {
      if (s.status === 'running') {
        s.status = s.attempts < s.maxAttempts ? 'pending' : 'paused';
        s.lastError = s.lastError || 'Interrumpido antes de terminar';
        recoveredStale = true;
      }
    }
    if (recoveredStale) {
      mission.pauseReason = '';
      emit(mission);
    }

    const fixedDir = resolveProjectDir(mission.projectDir, { projectsDir, texts: mission.projectDir ? projectHints(mission) : [] });
    if (fixedDir !== (mission.projectDir || '')) {
      mission.projectDir = fixedDir;
      mission.gitAuto = undefined;
      emit(mission);
    }
    const stepDir = mission.projectDir && projectsDir
      ? (fs.existsSync(path.join(projectsDir, mission.projectDir)) ? path.join(projectsDir, mission.projectDir) : projectsDir)
      : projectsDir;
    const projectPath = mission.projectDir && projectsDir ? path.join(projectsDir, mission.projectDir) : '';
    // Proyecto nuevo (la carpeta aún no existe o no tiene git): un commit + etiqueta por paso terminado.
    if (mission.gitAuto === undefined) {
      mission.gitAuto = Boolean(useGit && projectPath && (!fs.existsSync(projectPath) || !fs.existsSync(path.join(projectPath, '.git'))) && !fs.existsSync(path.join(projectPath, '..', '.git')));
    }
    if (!useGit) mission.gitAuto = false;

    const executeOneStep = async (step) => {
      const prevCtx = mission.steps
        .filter((s) => s.status === 'done' && s.output && s.id !== step.id)
        .map((s) => `- ${s.title}: ${s.output.slice(0, 220)}`)
        .join('\n');

      const retryNote = step.attempts > 0 && step.lastError
        ? `Nota de recuperación: el intento anterior no avanzó (${step.lastError.slice(0, 140)}). Prueba un enfoque directo y concreto.`
        : '';

      const stepPrompt = [
        `Objetivo general: ${mission.goal}`,
        prevCtx ? `Resultados previos:\n${prevCtx}` : '',
        `Tu paso actual (${step.title}): ${step.prompt}`,
        retryNote,
        `REGLA DE AUTONOMÍA: Ejecuta este paso por completo ahora mismo sin pedir permiso ni confirmación. NO incluyas [PREGUNTA], NO te detengas solo diciendo lo que harás después: haz los cambios/verificaciones concretas y reporta (máx 6 líneas) lo que YA completaste.`
      ].filter(Boolean).join('\n\n');

      step.attempts += 1;
      budget.usedAttempts += 1;
      if (!step.triedOwners.includes(step.owner)) step.triedOwners.push(step.owner);

      const t0 = Date.now();
      let res = { ok: false, error: 'Sin ejecutor' };
      // Modelo por rol (data/model-ladder.json "roles"): planificar, arquitectura y revisión con el modelo fuerte;
      // implementar con el barato; revisión cruzada con otra familia en misiones grandes.
      let policy = { role: 'code', task: null, wanted: '' };
      try {
        const writer = [...mission.steps].reverse().find((s) => s.status === 'done' && s.model && s.id !== step.id)?.model || '';
        policy = require('../ladder').policyFor(step, { writerModel: writer, totalSteps: mission.steps.length, forceCross: mission.crossReview === true });
      } catch {}
      step.role = policy.role;
      const policyTarget = policy.wanted || policy.task || '';
      const runStep = async () => {
        if (typeof runStepOverride === 'function') {
          return runStepOverride(step, stepPrompt, stepDir);
        }
        if (step.owner === 'ask') {
          return ask.delegate({ target: policyTarget || 'auto', dir: stepDir || null, prompt: stepPrompt });
        }
        if (step.owner === 'corvy') {
          if (typeof runCorvyStep === 'function') {
            const out = await runCorvyStep(stepPrompt, stepDir);
            return { ok: true, text: String(out || 'Listo.'), model: 'Corvy' };
          }
          return ask.delegate({ target: policyTarget || 'auto', dir: stepDir || null, prompt: stepPrompt });
        }
        return agents.runAgent(step.owner, stepPrompt, stepDir || null);
      };
      // ask y los especialistas arrancan un agente en frío (opencode, mediana ~57 s): con 120 s morían 1 de cada 4.
      // Corvy también: 13 de 77 pasos se cortaban a los 120 s con el trabajo a medias y otro ejecutor lo repetía encima.
      const limitMs = stepTimeoutMs === DEFAULT_STEP_TIMEOUT_MS ? Math.max(stepTimeoutMs, COLD_AGENT_TIMEOUT_MS) : stepTimeoutMs;
      let stepTimer;
      try {
        res = await Promise.race([
          runStep(),
          new Promise((resolve) => { stepTimer = setTimeout(() => resolve({ ok: false, error: `Timeout del paso (${Math.round(limitMs / 1000)}s)` }), limitMs); })
        ]);
      } catch (e) {
        res = { ok: false, error: e.message };
      } finally {
        clearTimeout(stepTimer);
      }

      step.ms = Date.now() - t0;
      addUsage(mission, { prompt: stepPrompt, text: res?.text || '', usage: res?.usage || null });
      const prevOutputs = (step.history || []).map((h) => h.output).filter(Boolean);
      let combinedRaw = String(res?.text || '').replace(QUESTION_TAG_RE, '').trim();

      // Auto-continuación silenciosa (máx 1 vez por paso) si el modelo cerró diciendo "apenas termine te muestro" / "ahora estoy..."
      if (res?.ok && isIncompleteTail(combinedRaw) && budget.usedAttempts < budget.maxTotalAttempts) {
        budget.usedAttempts += 1;
        const contPrompt = [
          `Paso en curso (${step.title}): ${step.prompt}`,
          `Tu avance anterior quedó a medias:\n${combinedRaw.slice(-420)}`,
          `Continúa y TERMINA exactamente lo que dejaste pendiente ahora mismo. Espera a que terminen los comandos/capturas y entrega el resultado final ya completado (sin decir "apenas termine" ni pedir permiso).`
        ].join('\n\n');
        let contTimer;
        try {
          const contRes = await Promise.race([
            (async () => {
              if (typeof runStepOverride === 'function') return runStepOverride(step, contPrompt, stepDir);
              if (step.owner === 'corvy' && typeof runCorvyStep === 'function') {
                const out = await runCorvyStep(contPrompt, stepDir);
                return { ok: true, text: String(out || ''), model: 'Corvy' };
              }
              return ask.delegate({ target: 'auto', dir: stepDir || null, prompt: contPrompt });
            })(),
            new Promise((resolve) => { contTimer = setTimeout(() => resolve({ ok: false }), stepTimeoutMs); })
          ]);
          const contText = String(contRes?.text || '').replace(QUESTION_TAG_RE, '').trim();
          if (contRes?.ok && contText) {
            combinedRaw = `${combinedRaw}\n${contText}`.trim();
            res = { ...contRes, text: combinedRaw };
          }
        } catch {} finally {
          clearTimeout(contTimer);
        }
        step.ms = Date.now() - t0;
      }

      const rawText = combinedRaw;
      const deferred = isAskingPermissionOrDeferred(String(res?.text || ''));
      const noProgress = !res?.ok || isNoProgressOutput(rawText, prevOutputs) || deferred;

      // Criterios verificables: si el paso declaró cómo se comprueba, el resultado sale de ahí y no del texto del modelo.
      let verifyFail = '';
      if (!noProgress && Array.isArray(step.verify) && step.verify.length) {
        const vDir = projectPath && fs.existsSync(projectPath) ? projectPath : stepDir;
        step.verifyResults = await runVerify(step.verify, vDir, verifyOverride || {});
        const bad = step.verifyResults.filter((r) => !r.ok);
        if (bad.length) verifyFail = `Verificación falló: ${bad.map((r) => `${r.cmd || r.url || r.path}${r.detail ? ` (${errorLine(r.detail).slice(0, 220)})` : ''}`).join('; ')}`;
      }

      if (!noProgress && !verifyFail) {
        step.status = 'done';
        step.output = rawText.slice(0, 1200);
        step.model = res.model || ownerLabel(step.owner);
        step.lastError = '';
        step.history.push({ attempt: step.attempts, owner: step.owner, ok: true, ms: step.ms, output: step.output.slice(0, 140) });
        if (mission.gitAuto && projectPath && fs.existsSync(projectPath)) {
          const tag = gitCheckpoint(mission, projectPath, step);
          if (tag) step.gitTag = tag;
        }
      } else if (verifyFail) {
        step.status = 'failed';
        step.lastError = verifyFail.slice(0, 400);
        step.output = `${rawText.slice(0, 600)}\n${verifyFail}`.trim();
        step.history.push({ attempt: step.attempts, owner: step.owner, ok: false, ms: step.ms, error: verifyFail.slice(0, 300), output: rawText.slice(0, 140) });
      } else {
        const errMsg = String(res?.error || (deferred ? 'Solo anunció o pidió permiso sin ejecutar el paso.' : (rawText ? `Sin avance útil: ${rawText}` : 'El paso no devolvió resultado útil.'))).slice(0, 300);
        step.status = 'failed';
        step.lastError = errMsg;
        step.output = errMsg;
        step.history.push({ attempt: step.attempts, owner: step.owner, ok: false, ms: step.ms, error: errMsg.slice(0, 140), output: rawText.slice(0, 140) });
      }
      if (step.history.length > 4) step.history = step.history.slice(-4);
      return step;
    };

    const attemptRecovery = async (step) => {
      // Presupuesto agotado: pausar en vez de quemar más tokens.
      if (budget.usedAttempts >= budget.maxTotalAttempts) {
        return { recovered: false, reason: `Límite de intentos del plan alcanzado (${budget.maxTotalAttempts}) para ahorrar tokens.` };
      }

      if (isLooping(step)) {
        return { recovered: false, reason: `Falló igual dos veces seguidas, así que no lo repito. ${step.lastError}` };
      }

      // Nivel 1 (0 tokens): pausa breve + cambio de ejecutor de respaldo o reintento limpio si fue error transitorio.
      const altOwner = pickFallbackOwner(step, step.triedOwners);
      if (step.attempts < step.maxAttempts && (altOwner || isTransientError(step.lastError))) {
        const reason = altOwner
          ? `Paso sin avance con ${ownerLabel(step.owner)}; pausando brevemente para probar con ${ownerLabel(altOwner)}`
          : `Error temporal (${step.lastError.slice(0, 60)}); pausando brevemente antes de reintentar`;
        step.status = 'paused';
        mission.status = 'paused';
        mission.pauseReason = reason;
        mission.currentStepId = step.id;
        emit(mission);

        await sleep(retryDelayMs);

        // Si el usuario canceló o pausó manualmente durante la pausa, respetar su decisión.
        const latest = getMission(missionId);
        if (latest?.status === 'cancelled') {
          mission = latest;
          return { recovered: false, cancelled: true };
        }

        if (altOwner) {
          step.owner = altOwner;
          step.strategy = 'fallback_owner';
        } else {
          step.strategy = 'retry_backoff';
        }
        step.status = 'pending';
        mission.status = 'running';
        mission.pauseReason = '';
        mission.recoveries += 1;
        emit(mission);
        return { recovered: true };
      }

      // Nivel 2 (1 llamada barata, acotada por maxRecoveryCalls): diagnosticar y replanificar el paso atascado.
      if (budget.usedRecoveryCalls < budget.maxRecoveryCalls) {
        budget.usedRecoveryCalls += 1;
        step.status = 'paused';
        mission.status = 'paused';
        mission.pauseReason = `Buscando solución alternativa para "${step.title}"…`;
        emit(mission);

        const diag = typeof diagnoseFn === 'function'
          ? await diagnoseFn(mission, step)
          : await diagnoseStuckStep(mission, step);

        if (diag.action === 'skip') {
          step.status = 'skipped';
          step.strategy = 'auto_skipped';
          step.output = `Saltado automáticamente: ${diag.reason || 'paso no crítico bloqueado'}`;
          mission.pauseReason = '';
          mission.recoveries += 1;
          emit(mission);
          return { recovered: true };
        }

        if (diag.action === 'split' && splitBlockedStep(mission, step, diag.substeps)) {
          mission.pauseReason = '';
          mission.recoveries += 1;
          emit(mission);
          return { recovered: true };
        }

        if (diag.action === 'retry_narrow' && diag.prompt && budget.usedAttempts < budget.maxTotalAttempts) {
          step.prompt = diag.prompt;
          if (diag.owner) step.owner = diag.owner;
          step.maxAttempts = Math.max(step.maxAttempts, step.attempts + 1);
          step.strategy = 'replan_narrow';
          step.status = 'pending';
          mission.status = 'running';
          mission.pauseReason = '';
          mission.recoveries += 1;
          emit(mission);
          return { recovered: true };
        }

        const cause = step.lastError ? `Error: ${step.lastError}` : '';
        return { recovered: false, reason: [String(diag.reason || '').replace(/[.\s]+$/, ''), cause].filter(Boolean).join('. ') || 'El paso necesita tu intervención.' };
      }

      return { recovered: false, reason: step.lastError || 'El paso no avanzó tras los intentos permitidos.' };
    };

    // eslint-disable-next-line no-constant-condition
    outer: while (true) {
    while (true) {
      mission = getMission(missionId) || mission;
      if (mission.status === 'cancelled') return mission;
      if (mission.status === 'paused' && mission.manualPause) return mission;

      const doneIds = new Set(
        mission.steps.filter((s) => s.status === 'done' || s.status === 'skipped').map((s) => s.id)
      );
      const ready = mission.steps.filter((s, idx) => {
        if (s.status !== 'pending') return false;
        const deps = Array.isArray(s.dependsOn)
          ? s.dependsOn
          : (idx > 0 ? [mission.steps[idx - 1].id] : []);
        return deps.every((d) => doneIds.has(d));
      });

      if (!ready.length) break;

      const needApprovalStep = ready.find((s) => s.needsApproval && !s.approved);
      if (needApprovalStep) {
        needApprovalStep.status = 'waiting_approval';
        mission.status = 'waiting_approval';
        mission.currentStepId = needApprovalStep.id;
        emit(mission);
        notify?.add?.('alert', `Plan pausado: ${mission.title}`, `Paso "${needApprovalStep.title}" (${ownerLabel(needApprovalStep.owner)}) espera tu aprobación.`, {
          actions: {
            'Aprobar y seguir': { type: 'mission.approve', missionId: mission.id },
            'Cancelar plan': { type: 'mission.cancel', missionId: mission.id }
          }
        });
        return mission;
      }

      if (ensureMetrics(mission).tokens >= budget.maxTokens) {
        mission.status = 'paused';
        mission.pauseReason = `Tope de tokens de la misión alcanzado (~${mission.metrics.tokens} de ${budget.maxTokens}). Escribe "continúa" para ampliarlo.`;
        mission.budgetHit = 'tokens';
        await finalizeReport(mission);
        emit(mission);
        notify?.add?.('alert', `Plan pausado: ${mission.title}`, mission.summary, { actions: { 'Reanudar': { type: 'mission.resume', missionId: mission.id }, 'Cancelar plan': { type: 'mission.cancel', missionId: mission.id } } });
        return mission;
      }

      for (const s of ready) s.status = 'running';
      mission.status = 'running';
      mission.pauseReason = '';
      mission.currentStepId = ready[0].id;
      emit(mission);

      await Promise.all(ready.map((s) => executeOneStep(s)));
      emit(mission);

      const failedSteps = ready.filter((s) => s.status === 'failed');
      if (failedSteps.length) {
        let allRecovered = true;
        let pauseMsg = '';
        for (const fsStep of failedSteps) {
          const rec = await attemptRecovery(fsStep);
          if (rec.cancelled) return mission;
          if (!rec.recovered) {
            fsStep.status = 'paused';
            allRecovered = false;
            pauseMsg = pauseMsg || `${fsStep.title}: ${rec.reason}`;
          }
        }
        if (!allRecovered) {
          mission.status = 'paused';
          mission.pauseReason = pauseMsg.slice(0, 500);
          mission.currentStepId = failedSteps.find((s) => s.status === 'paused')?.id || mission.currentStepId;
          await finalizeReport(mission);
          emit(mission);
          notify?.add?.('alert', `Plan pausado por bloqueo: ${mission.title}`, mission.summary || mission.pauseReason, {
            actions: {
              'Reanudar': { type: 'mission.resume', missionId: mission.id },
              'Saltar paso': { type: 'mission.skip', missionId: mission.id },
              'Cancelar plan': { type: 'mission.cancel', missionId: mission.id }
            }
          });
          return mission;
        }
      }
    }

    const allFinished = mission.steps.every((s) => s.status === 'done' || s.status === 'skipped');
    if (!allFinished) {
      mission.status = 'paused';
      mission.pauseReason = mission.pauseReason || 'Hay pasos bloqueados por dependencias sin completar.';
      await finalizeReport(mission);
      emit(mission);
      notify?.add?.('alert', `Plan pausado: ${mission.title}`, mission.summary || mission.pauseReason);
      return mission;
    }

    // Revisión del objetivo: ¿se cumplió? Si faltan cosas, nuevas rondas de pasos (máx. 2 por defecto, nunca más de 3).
    const maxRounds = Math.min(HARD_MAX_ROUNDS, clampInt(mission.maxRounds, 0, HARD_MAX_ROUNDS, DEFAULT_MAX_ROUNDS));
    if (reviewFn && !mission.noReview && plannerConfig().review !== false) {
      const dir = projectPath && fs.existsSync(projectPath) ? projectPath : (mission.projectDir ? stepDir : '');
      mission.status = 'running';
      mission.pauseReason = '';
      job_step(mission, 'Revisando si el objetivo quedó cumplido…');
      emit(mission);
      let rv = null;
      try { rv = await reviewFn(mission, { dir }); } catch (e) { rv = { cumplido: true, brechas: [], checks: [], via: `error: ${e.message}` }; }
      const codeFails = (rv.checks || []).filter((c) => !c.ok);
      mission.review = { at: new Date().toISOString(), via: rv.via, checks: rv.checks || [], gaps: rv.brechas || [] };
      if (!rv.cumplido && (rv.brechas || []).length) {
        const seen = new Set(mission.gapHistory || []);
        const fresh = rv.brechas.filter((b) => !seen.has(normGap(b.titulo)));
        const stopReason = !fresh.length
          ? `La misma brecha se repite: ${rv.brechas[0].titulo}. Me detengo para no gastar más.`
          : mission.rounds >= maxRounds
            ? `Se alcanzó el máximo de ${maxRounds} ronda(s) de revisión y aún falta: ${rv.brechas.map((b) => b.titulo).join('; ')}.`
            : ensureMetrics(mission).tokens >= budget.maxTokens ? 'Se alcanzó el tope de tokens de la misión.' : '';
        if (!stopReason) {
          mission.rounds += 1;
          mission.metrics.rounds = mission.rounds;
          mission.gapHistory = [...seen, ...fresh.map((b) => normGap(b.titulo))].slice(-20);
          const added = appendSteps(mission, fresh, { round: mission.rounds });
          budget.maxTotalAttempts = Math.min(budget.maxTotalAttempts + added.length * 2, budget.usedAttempts + 2 * added.length + 2 + (mission.steps.length * 2));
          mission.status = 'running';
          emit(mission);
          if (added.length) continue outer;
        }
        if (codeFails.length || !fresh.length) {
          mission.status = 'paused';
          mission.pauseReason = stopReason.slice(0, 300);
          await finalizeReport(mission);
          emit(mission);
          recordLesson(mission);
          notify?.add?.('alert', `Plan pausado: ${mission.title}`, mission.summary, { actions: { 'Reanudar': { type: 'mission.resume', missionId: mission.id }, 'Cancelar plan': { type: 'mission.cancel', missionId: mission.id } } });
          return mission;
        }
      }
    }

    mission.status = 'done';
    mission.pauseReason = '';
    mission.currentStepId = null;
    await finalizeReport(mission);
    emit(mission);
    recordLesson(mission);
    notify?.add?.('system', `Listo: ${mission.title}`, mission.summary, { actions: { 'Ver detalle': { type: 'mission.open', missionId: mission.id } } });
    return mission;
    }
  } finally {
    activeRuns.delete(missionId);
  }
}

module.exports = { runMission };
