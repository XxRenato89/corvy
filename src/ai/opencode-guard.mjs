/**
 * Corvy — Lleva la guardia (guard.js) a opencode: revisa cada herramienta antes de que se ejecute.
 * opencode lo carga como plugin (ver OPENCODE_CONFIG_CONTENT en src/ai/opencode.js).
 * El pedido del usuario llega en CORVY_USER_ORDER; sin él, nada delicado está autorizado.
 * CORVY_ASKED trae la pregunta que el usuario respondió con un "sí".
 */
import { createRequire } from 'node:module';

const { review } = createRequire(import.meta.url)('./guard.js');
const asked = process.env.CORVY_ASKED ? `[Corvy preguntó: «${process.env.CORVY_ASKED}»]\n\n` : '';

export const CorvyGuard = async ({ directory }) => ({
  'tool.execute.before': async (input, output) => {
    const out = review({
      toolCall: { name: input.tool, args: output.args || {} },
      lastUserInput: `${asked}Mensaje del usuario: ${process.env.CORVY_USER_ORDER || ''}`,
      cwd: directory,
      logSteps: true
    });
    if (out.decision === 'deny') throw new Error(out.reason);
  }
});
