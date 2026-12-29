/**
 * Corvy — Cola de tareas con paralelismo global y orden estricto por chat (FIFO dentro de cada hilo).
 * Lo que pide el usuario pasa antes que las tareas de fondo, y estas siempre le dejan un cupo libre.
 * Autotest: node src/server/queue.js
 */
function createTaskQueue({ maxParallel = 2, onError } = {}) {
  const limit = Math.max(1, Number(maxParallel) || 2);
  const pending = [];
  const active = new Set();
  let seq = 1;

  function isChatBusy(chatId) {
    if (!chatId) return false;
    for (const job of active) if (job.chatId === chatId) return true;
    return false;
  }

  function nextIndex() {
    const userIdx = pending.findIndex((j) => !j.background && !isChatBusy(j.chatId));
    if (userIdx !== -1) return userIdx;
    const backgroundRunning = [...active].filter((j) => j.background).length;
    if (backgroundRunning >= Math.max(1, limit - 1)) return -1;
    return pending.findIndex((j) => j.background && !isChatBusy(j.chatId));
  }

  function drain() {
    while (active.size < limit) {
      const idx = nextIndex();
      if (idx === -1) break;
      const [job] = pending.splice(idx, 1);
      job.startedAt = Date.now();
      active.add(job);
      (async () => {
        try {
          const res = await job.runFn(job);
          if (job.onDone) await job.onDone(res);
        } catch (err) {
          try { await job.onFail?.(err); } catch {}
          onError?.(job, err);
        } finally {
          active.delete(job);
          drain();
        }
      })();
    }
  }

  function enqueue({ title, engine, chatId = null, background = false, runFn, onDone, onFail, onCancel }) {
    const job = {
      id: seq++,
      title,
      engine,
      chatId: chatId || null,
      background: !!background,
      runFn,
      onDone,
      onFail,
      onCancel,
      createdAt: new Date()
    };
    pending.push(job);
    drain();
    return job.id;
  }

  function cancel(id) {
    const idx = pending.findIndex((j) => j.id === id);
    if (idx === -1) return false;
    const [job] = pending.splice(idx, 1);
    try { job.onCancel?.(); } catch {}
    return true;
  }

  function cancelByChat(chatId) {
    if (!chatId) return 0;
    let count = 0;
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].chatId === chatId) {
        const [job] = pending.splice(i, 1);
        count++;
        try { job.onCancel?.(); } catch {}
      }
    }
    return count;
  }

  function clear() {
    const removed = pending.splice(0, pending.length);
    for (const job of removed) {
      try { job.onCancel?.(); } catch {}
    }
    return removed.length;
  }

  function positionOf(id) {
    const ordered = [...pending.filter((j) => !j.background), ...pending.filter((j) => j.background)];
    return ordered.findIndex((j) => j.id === id) + 1;
  }

  return { maxParallel: limit, pending, active, enqueue, cancel, cancelByChat, clear, positionOf };
}

module.exports = { createTaskQueue };

if (require.main === module) {
  const assert = require('assert');
  const q = createTaskQueue({ maxParallel: 2 });
  const events = [];
  const gates = {};
  const gate = (name) => new Promise((resolve) => { gates[name] = resolve; });

  const idA1 = q.enqueue({
    title: 'A1', chatId: 'chatA',
    runFn: async () => { events.push('start:A1'); await gate('A1'); return 'rA1'; },
    onDone: () => events.push('done:A1')
  });
  const idA2 = q.enqueue({
    title: 'A2', chatId: 'chatA',
    runFn: async () => { events.push('start:A2'); await gate('A2'); return 'rA2'; },
    onDone: () => events.push('done:A2')
  });
  const idB1 = q.enqueue({
    title: 'B1', chatId: 'chatB',
    runFn: async () => { events.push('start:B1'); await gate('B1'); return 'rB1'; },
    onDone: () => events.push('done:B1')
  });
  const idC1 = q.enqueue({
    title: 'C1', chatId: 'chatC',
    runFn: async () => { events.push('start:C1'); return 'rC1'; },
    onCancel: () => events.push('cancel:C1')
  });

  (async () => {
    await new Promise((r) => setTimeout(r, 15));
    // A1 y B1 corren en paralelo; A2 espera a A1 y C1 espera cupo global.
    assert.deepStrictEqual(events, ['start:A1', 'start:B1']);
    assert.strictEqual(q.positionOf(idA1), 0);
    assert.strictEqual(q.positionOf(idA2), 1);
    assert.strictEqual(q.positionOf(idC1), 2);

    assert.strictEqual(q.cancel(idC1), true);
    assert.strictEqual(q.cancel(idA1), false); // ya está corriendo
    assert.ok(events.includes('cancel:C1'));

    gates.A1();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(events.includes('done:A1'));
    assert.ok(events.includes('start:A2'));

    gates.B1();
    gates.A2();
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(q.active.size, 0);
    assert.strictEqual(q.pending.length, 0);

    // Las rutinas de fondo no ocupan todos los cupos ni se adelantan al usuario.
    const q2 = createTaskQueue({ maxParallel: 2 });
    const started = [];
    const release = {};
    const hold = (name) => async () => { started.push(name); await new Promise((r) => { release[name] = r; }); };
    const tick = () => new Promise((r) => setTimeout(r, 5));
    q2.enqueue({ title: 'R1', background: true, runFn: hold('R1') });
    const idR2 = q2.enqueue({ title: 'R2', background: true, runFn: hold('R2') });
    assert.deepStrictEqual(started, ['R1'], 'la segunda rutina deja el cupo libre');
    q2.enqueue({ title: 'U1', chatId: 'u1', runFn: hold('U1') });
    assert.deepStrictEqual(started, ['R1', 'U1'], 'el usuario entra de inmediato');
    const idU2 = q2.enqueue({ title: 'U2', chatId: 'u2', runFn: hold('U2') });
    assert.strictEqual(q2.positionOf(idU2), 1);
    assert.strictEqual(q2.positionOf(idR2), 2);
    release.R1();
    await tick();
    assert.deepStrictEqual(started, ['R1', 'U1', 'U2'], 'el usuario pasa antes que la rutina en espera');
    release.U1();
    await tick();
    assert.deepStrictEqual(started, ['R1', 'U1', 'U2', 'R2']);
    release.U2();
    release.R2();
    await tick();
    assert.strictEqual(q2.active.size, 0);
    console.log('OK queue.js');
  })();
}
