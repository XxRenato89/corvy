/** Corvy — Paso del chat. Reuniones: grabar, detener y resumir. */
const meeting = require('../../../meetings/meeting');
const { pushChatDone } = require('../../panel/chat-push');
const { isLocalDesktop } = require('../../panel/auth');
const { NEXT } = require('../next');

module.exports = (ctx) => {
  const { enqueueTask, cleanPlainText, brain, sendJson, meetingManager, chatJobs, signal } = ctx;

  return async function step(turn) {
    const { req, res, text, promptText, chat, chatId, jobId, here } = turn;

    // Modo Reunión ("iniciar reunión", "terminar reunión", "estado de la reunión"): captura WASAPI + Whisper + resumen.
    const meetIntent = here && meetingManager ? meeting.matchIntent(text) : null;
    if (meetIntent) {
      if (meetIntent.type === 'start' || meetIntent.type === 'status') {
        let note;
        try {
          if (meetIntent.type === 'start') {
            const r = await meetingManager.startRecording(meetIntent.label);
            note = r.message;
          } else {
            const st = meetingManager.status();
            note = st.recording
              ? `Modo Reunión activo: grabando desde hace ${meeting.formatDuration(st.elapsedSec)}${st.label ? ` («${st.label}»)` : ''}.`
              : st.processing
                ? `Procesando y transcribiendo: ${st.processing}.`
                : 'No hay ninguna reunión grabándose en este momento. Escribe "iniciar reunión" para comenzar.';
          }
        } catch (e) { note = `No pude iniciar el Modo Reunión: ${e.message}`; }
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine: 'Modo Reunión', task: 'media', actions: [`meeting:${meetIntent.type}`] });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Modo Reunión', task: 'media', reason: '0 tokens', text: promptText, message: note, actions: [`meeting:${meetIntent.type}`], partial: '', step: '', ms: 0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Modo Reunión', task: 'media' });
      }
      if (meetIntent.type === 'stop' || meetIntent.type === 'process_latest' || meetIntent.type === 'resume') {
        const job = { id: jobId, chatId, chatTitle: chat.title, status: 'queued', engine: 'Modo Reunión', task: 'media', reason: 'Whisper + IA', text: promptText, message: '', actions: [`meeting:${meetIntent.type}`], partial: '', step: 'Preparando audio de la reunión', createdAt: Date.now() };
        chatJobs.set(jobId, job);
        job.taskId = enqueueTask({
          title: meetIntent.type === 'stop' ? 'Modo Reunión: transcribir y resumir' : meetIntent.type === 'resume' ? 'Modo Reunión: retomar transcripción' : 'Modo Reunión: última grabación',
          engine: 'Modo Reunión',
          chatId,
          onCancel: () => { job.status = 'cancelled'; job.step = ''; job.message = 'Cancelado de la cola.'; },
          runFn: async () => {
            job.status = 'running';
            job.startedAt = Date.now();
            signal(job);
            const onStep = (s) => { job.step = s; signal(job); };
            const fn = meetIntent.type === 'stop'
              ? () => meetingManager.stopRecording({ onStep })
              : meetIntent.type === 'resume'
                ? () => meetingManager.resumePending({ onStep })
                : () => meetingManager.processLatestVideo({ onStep });
            const r = await fn().catch((e) => ({ ok: false, message: `Error: ${e.message}` }));
            if (!r.ok) return { text: r.message || 'No se pudo procesar la reunión.', files: [] };
            const lines = [
              `Reunión procesada (${r.durationFormatted}). Guardé la transcripción con tiempos en Transcripciones y el resumen ejecutivo en Resumenes:`,
              ``,
              r.summaryText,
              ``,
              `[ARCHIVO: ${r.transcriptPath}]`,
              `[ARCHIVO: ${r.summaryPath}]`
            ];
            return { text: lines.join('\n'), files: [r.transcriptPath, r.summaryPath] };
          },
          onDone: (out) => {
            if (!brain.getChat(chatId)) { job.status = 'cancelled'; job.step = ''; return; }
            const replyText = typeof out === 'object' && out ? out.text : String(out || '');
            const files = typeof out === 'object' && out && Array.isArray(out.files) ? out.files : [];
            const clean = job.stopped ? 'Detuve la transcripción. El audio quedó guardado para retomarla.' : cleanPlainText(replyText);
            const { chat: updated } = brain.appendChatTurn(chatId, {
              q: promptText, a: clean, engine: 'Modo Reunión', task: 'media', actions: [`meeting:${meetIntent.type}`], files
            });
            job.chatTitle = updated.title;
            job.message = clean;
            job.ms = Date.now() - (job.startedAt || job.createdAt);
            job.step = '';
            job.status = 'done';
            if (!job.stopped) pushChatDone(chatId, updated.title, clean, { fromPc: isLocalDesktop(req), ms: job.ms });
          }
        });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: chat.title, engine: 'Modo Reunión', task: 'media' });
      }
    }

    return NEXT;
  };
};
