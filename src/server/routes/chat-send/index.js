/**
 * Corvy — POST /api/chat/send: el recorrido de un mensaje. Cada paso atiende el pedido o lo deja pasar (NEXT);
 * van de lo gratis e inmediato a lo que usa un modelo. Para sumar una respuesta sin IA, agrega un paso o un caso en local-intents.js.
 */
const fs = require('fs');
const voiceNote = require('../../../meetings/voice-note');
const { isAllowedPath } = require('../../panel/files');
const { NEXT } = require('../next');

const STEPS = ['resume', 'notice', 'local-intents', 'meeting', 'instant', 'plan', 'model'];

module.exports = (ctx) => {
  const { brain, sendJson, readBody, allowedRoots, chatJobs, pruneJobs, nextJobSeq } = ctx;
  const steps = STEPS.map((name) => require(`./${name}`)(ctx));

  return async function handle(req, res, { pathname }) {
    if (req.method === 'POST' && pathname === '/api/chat/send') {
      pruneJobs();
      const body = JSON.parse(await readBody(req, 200000) || '{}');
      // Atajo enseñado ("cuando diga X haz Y"): se procesa lo que representa, por las mismas vías que si lo escribiera.
      let typed = String(body.value || '').trim();
      let attachments = Array.isArray(body.attachments) ? body.attachments.filter(p => typeof p === 'string' && isAllowedPath(p, allowedRoots) && fs.existsSync(p)) : [];
      if (!typed && !attachments.length) return sendJson(res, 400, { ok: false, message: 'Escribe un mensaje o adjunta un archivo.' });
      // Comandos de voz (app móvil / notas de voz): transcribir primero en el servidor para que router,
      // acciones rápidas, planificador y guardia reciban la orden real en vez de "Transcribe este mensaje de voz...".
      const isVoiceOrder = attachments.length === 1
        && /\.(m4a|ogg|oga|opus|mp3|wav|webm|aac)$/i.test(attachments[0])
        && (body.voiceCommand === true || !typed || /^transcribe este mensaje de voz/i.test(typed));
      let voiceAudioPath = '';
      if (isVoiceOrder) {
        voiceAudioPath = attachments[0];
        let heard = '';
        try { heard = await voiceNote.transcribe(voiceAudioPath, { punctuation: true, preferWhisper: true }); } catch {}
        if (!heard) {
          const chat0 = brain.ensureChat(body.chatId);
          const job0 = `j${nextJobSeq()}-${Date.now().toString(36)}`;
          const msg = 'No pude escuchar una instrucción clara en el audio. Intenta hablar un poco más cerca del micrófono.';
          brain.appendChatTurn(chat0.id, { q: '(mensaje de voz sin audio claro)', a: msg, engine: 'Voz', task: 'chat', actions: ['voice:empty'] });
          chatJobs.set(job0, { id: job0, chatId: chat0.id, chatTitle: chat0.title, status: 'done', engine: 'Voz', task: 'chat', reason: '0 tokens', text: '(mensaje de voz)', message: msg, actions: ['voice:empty'], partial: '', step: '', ms: 0, createdAt: Date.now() });
          return sendJson(res, 200, { ok: true, jobId: job0, chatId: chat0.id, chatTitle: chat0.title, engine: 'Voz', task: 'chat' });
        }
        typed = heard;
        attachments = [];
      }
      const shortcut = brain.findShortcut(typed);
      const text = shortcut?.prompt || typed;
      const targetNode = typeof body.target === 'string' ? body.target.trim() : '';
      const rawPrompt = text || 'Analiza los archivos adjuntos y dime qué contienen o qué puedo hacer con ellos.';
      const promptText = targetNode ? `[Ejecutar en el equipo remoto Mini-Corvy: "${targetNode}"]\n${rawPrompt}` : rawPrompt;
      const chat = brain.ensureChat(body.chatId);
      const chatId = chat.id;
      const jobId = `j${nextJobSeq()}-${Date.now().toString(36)}`;
      const localReply = (note, engine, task, action) => {
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine, task, actions: [action] });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine, task, reason: '0 tokens', text: promptText, message: note, actions: [action], partial: '', step: '', ms: 0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine, task });
      };
      const plain = !attachments.length && !body.engine;
      // Con otro equipo elegido, nada de esto se hace aquí: el pedido va al modelo, que lo pasa a ese equipo.
      const here = plain && !targetNode;
      const turn = {
        req, res, body, typed, attachments, isVoiceOrder, voiceAudioPath, shortcut, text, targetNode, rawPrompt,
        promptText, chat, chatId, jobId, localReply, plain, here
      };
      for (const step of steps) {
        const out = await step(turn);
        if (out !== NEXT) return out;
      }
      return undefined;
    }

    return NEXT;
  };
};
