#!/usr/bin/env node
/**
 * Corvy — Servidor principal 24/7: panel corvyOS (PC + APK por Tailscale), orquestador de modelos,
 * cola de tareas, rutinas y avisos. La interfaz es solo el panel; los avisos van a src/notify.js.
 *
 * Este archivo solo enciende las partes, en orden. Cada una está en src/server/app/ y comparte lo suyo en `core`:
 *   settings    configuración, carpetas y archivos locales de la extensión y la app.
 *   engines     modelos: cuál atiende cada pedido (router y escalera), cómo se ejecuta y la cola de tareas.
 *   metrics     estado del PC: CPU, memoria, disco y planes de energía.
 *   power       energía: planes, modo ausente, pantallas y ahorro automático.
 *   app-links   APKs, proyectos de Vercel y Expo que hay en la carpeta de Proyectos.
 *   prompt      instrucciones de Corvy para los modelos y el mensaje de cada pedido.
 *   http        utilidades HTTP que comparten las rutas del panel.
 *   managers    servicios con estado: juego, reuniones, voz y el manejador del panel.
 *   watchers    vigilantes en segundo plano: cuota, carga, juego, WhatsApp, navegador, descargas y producción.
 *   notices     avisos: cuáles llegan al celular y cómo.
 *   background  lo que se enciende al arrancar y se apaga al salir.
 *   web-server  servidor web en el puerto 4322 y túnel opcional.
 *   mail        correo nuevo cada 30 minutos.
 *   routines    rutinas: revisa cada minuto qué toca (resumen matinal, respaldo, hábitos, estudio…).
 *   restart     reinicio cuando cambia el código, actualización automática y skills nuevas.
 */
process.on('uncaughtException', (err) => console.error('Uncaught:', err.message));
process.on('unhandledRejection', (err) => console.error('Unhandled:', err && err.message ? err.message : err));

const core = { entry: __filename };
const PARTS = [
  'settings', 'engines', 'metrics', 'power', 'app-links', 'prompt',
  'http', 'managers', 'watchers', 'notices', 'background', 'web-server',
  'mail', 'routines', 'restart'
];
for (const part of PARTS) require(`./app/${part}`)(core);
