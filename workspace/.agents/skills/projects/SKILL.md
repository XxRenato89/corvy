---
name: projects
description: Crear una app, web, API o script nuevo de principio a fin por fases (entender, preguntar, plan, construir, probar, entregar), sin suponer requisitos.
---

# Crear un proyecto

Úsala cuando pidan "hazme una app/web/página/sistema de X" (por ejemplo, la app de una cafetería).

## Fase 1. Entender y preguntar (grill-me, nunca te la saltes)
- En 1 a 3 líneas: qué entendiste y para quién es.
- Haz de 3 a 5 [PREGUNTA] con opciones, la recomendada primero. Elige las que más cambian el resultado:
  - Plataforma: web que funcione en el celular, app Android (Expo) o ambas.
  - Funciones clave (usa [PREGUNTA+]): por ejemplo menú, pedidos, reservas, pagos, panel de administración, login.
  - Datos: sin base de datos (JSON local), SQLite, Supabase o Firebase.
  - Estilo o marca: nombre, colores, logo (si no tiene, propón y pregunta).
  - Alcance: prototipo para mostrar o versión para usar de verdad.
- Detente hasta tener respuestas. Si una respuesta abre otra duda importante, haz otra ronda corta (máximo 3 preguntas).

## Fase 2. Plan y confirmación
- Plan en máximo 8 líneas con "•": stack, pantallas o rutas, datos, y qué queda fuera.
- Carpeta: `Proyectos\Apps y Web\<nombre-en-kebab-case>` (si ya existe, pregunta si la reutilizas o creas otra).
- Cierra con: [PREGUNTA] ¿Empiezo con este plan? | (Recomendado) Sí, empieza | Cambiar algo primero

## Fase 3. Construir
- Stack por defecto si no pidieron otro: web con Vite + Vue 3 + Tailwind; app móvil con Expo; API con Node sin frameworks pesados.
- Construye en orden: estructura, pantalla principal, funciones clave una por una, datos de ejemplo realistas y marcados como ejemplo.
- Nada de datos inventados que parezcan reales (precios, direcciones o teléfonos del negocio): usa [PRECIO], [DIRECCIÓN] y pregunta al final.
- Si el trabajo es grande, delega partes con la skill delegation (tarea `code`) dando todo el contexto.

## Fase 4. Probar (no se entrega sin esto)
1. Instala dependencias, typecheck y tests si existen (`npx tsc --noEmit -p .`, `npm test`), y compila (`npm run build` o equivalente). Si algo falla, arréglalo antes de seguir.
2. Si es web, levántala (`npm run dev -- --host`) y entrega la URL local; dilo si no pudiste levantarla.
3. Revisión real con las herramientas de Corvy (nunca Playwright: el guardián lo bloquea):
   - `node "$env:CORVY_DIR\src\tools\qa-web.js" links <url> --depth 1` (links e imágenes rotas o pesadas).
   - `node "$env:CORVY_DIR\src\tools\qa-web.js" shots <url> --widths 390,768,1280` y mira cada captura: texto cortado, scroll horizontal, fotos rotas, botones tapados.
   - Prueba de humo: clic real en el flujo principal con `browser-ctl.js` (`open <url> --bg`, `click "<texto>"`, `tabs`) y cierra la pestaña al final.
4. Pide al agente Inspector su veredicto. **Solo entregas con `VEREDICTO: PASA`**; si dice NO PASA, corrige y vuelve a pedirlo (máximo 2 vueltas, luego avisa qué falta).
5. Si el plan de misión tiene campo `verify`, deja que el planner lo corra: no marques el paso como hecho a mano.

## Fase 5. Entregar y siguientes pasos
- Resume en 3 a 5 líneas qué quedó y cómo abrirlo.
- Pregunta qué sigue, por ejemplo:
  [PREGUNTA] ¿Lo subo a GitHub? | (Recomendado) Sí, repo privado | Sí, repo público | No por ahora
- Si dice que sí, sigue la skill git (que vuelve a confirmar antes del push).
