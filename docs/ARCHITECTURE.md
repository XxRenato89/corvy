# Arquitectura de Corvy

Guía para quien audite o contribuya: cómo viaja un pedido, qué módulo decide qué y qué datos quedan en el PC.

## Procesos

| Proceso | Archivo | Qué hace |
| --- | --- | --- |
| Servidor | `src/server/bot.js` | Arranca y une las partes de `src/server/app/` (motores, instrucciones, avisos, energía…): panel, planificador de rutinas (cada 60 s), túnel opcional, voz, WhatsApp, avisos. |
| API del panel | `src/server/panel-api.js` | HTTP en `127.0.0.1:4322` (y en `bindHost` si se configura). Revisa quién entra y reparte a `src/server/routes/` (un archivo por dominio); lo compartido está en `src/server/panel/`. |
| Daemon nativo | `rust-daemon/` → `data/bin/corvy-daemon.exe` | Ventanas, monitores, procesos, ventana activa (stdio + TCP 4328). `src/pc/pc-daemon.js` lo compila y lo reinicia. |
| Panel web | `web/` (Vue) | corvyOS. `npm run web:build` genera `web/dist`, que sirve el servidor. |
| App y extensión | `mobile/`, `extension/` | Cliente Android y extensión del navegador; hablan con la API del panel. |

## Recorrido de un pedido de chat

```
panel / voz / WhatsApp / app
  └─ panel-api.js  /api/chat
      1. Autenticación (auth-guard.js): cookie de sesión, token o código de emparejamiento; límite de intentos por IP.
      2. "Continúa" / "y ahora X" (planner.matchContinuation): retoma la misión pausada del chat, sin modelo.
      3. Respuestas instantáneas (router.instantAnswer): hora, batería, cuota… 0 tokens.
      4. Órdenes del PC (fast-path.js): regex + alias aprendidos -> acción directa en el daemon (<150 ms).
         Si la frase parece una orden del PC pero no calza, un modelo local (Ollama, opcional) propone un intent
         que se valida contra un esquema cerrado y contra las ventanas reales antes de ejecutarlo.
      5. ¿Plan de varios pasos? (planner.shouldPlan) -> misión en data/missions.json (ver más abajo).
      6. Tarea y modelo (router.classify/resolve) -> escalera de modelos (ladder.choose) según cuota.
      7. Motor: agy (Gemini / Claude / GPT), opencode, OpenRouter, Ollama o Claude Code.
         Cada herramienta del agente pasa por guard.js (hook PreToolUse).
      8. Acciones del modelo -> src/server/actions.js (PC, archivos, recordatorios, aprender…).
      9. Turno guardado en data/chats/ con motor, tarea y missionId; 👍/👎 -> data/feedback.jsonl.
```

## Misiones (planner)

`src/ai/planner.js` (partes en `src/ai/planner/`): plan (plantilla conocida = 0 tokens, si no 1 llamada) → pasos con dueño (agente) y rol →
cada paso con su modelo según rol (`ladder.policyFor`: planificar, arquitectura y revisión con el modelo fuerte;
código con el barato; revisión cruzada con otra familia en misiones grandes) → verificación declarada del paso
(`verify`: comando permitido, URL o archivo) → revisión del objetivo (máx. 2 rondas) → informe de entrega
(Hecho / Cómo probarlo / Falta / Siguiente paso) → lecciones en `data/mission-lessons.jsonl`.
Límites en `data/config.json` → `planner` (`maxSteps`, `maxRounds`, `maxTokens`, timeouts).

## Escalera de modelos

`src/ai/ladder.js` + `data/model-ladder.json` (local): familias en orden, mínimo de cuota por familia, modelos por
tarea (`default`, `heavy`) y `roles` por tipo de paso. Si una familia se queda sin cuota, se salta 15 min.

## Rutas del panel

Cada archivo de `src/server/routes/` exporta `(ctx) => async handle(req, res, info)`: atiende lo suyo o devuelve `NEXT`.
Las de `PUBLIC` corren antes de pedir sesión; las de `PRIVATE`, después. Un mensaje del chat recorre los pasos de
`routes/chat-send/`, de lo inmediato y gratis a lo que usa un modelo. Una ruta nueva va en el archivo de su dominio.

## 3D y edición

`src/creative/blender.js` corre Blender en segundo plano: script → `.blend` → revisión de malla → exportar → vistas.
`src/creative/apps.js` dice qué programas hay, sus atajos y si se manejan sin ventana. Lo que solo existe en la ventana
se hace con `pc-ctl.js` (`stroke`, `shape`, `drag`, `--button middle`, `--mods`); la geometría está en `src/pc/pointer.js`.
Especialistas: `agents/modeler.md` y `agents/editor.md`.

## Documentos y presentaciones

`src/documents/office.js` usa LibreOffice oculto (perfil aislado). Presentaciones: spec JSON → Flat ODP → PPTX.
Calidad: `verify` (reglas, 0 tokens), `render` (PNG por lámina), `critique` (reglas + visión), `redesign`
(“mejórame este PPT”, nunca sobrescribe). Skill: `presentations`.

## Línea de tiempo y deshacer

- `src/ai/request-log.js`: un `data/requests/<id>.jsonl` por pedido (pasos, consumo, estado), sin claves. 14 días.
- `src/ai/checkpoint.js`: foto de la carpeta antes de la primera herramienta que cambia archivos y otra al terminar,
  en un git aparte (`data/undo/shadow`) que no toca el del proyecto. 7 días. Un archivo que cambió después no se pisa
  salvo que el usuario insista. Los archivos que la herramienta nombra se copian aparte (hasta 20 MB). No cubre: archivos
  pesados o ignorados por git que el comando no nombra, ni lo que no son archivos (un correo enviado, un programa instalado).
- `src/server/panel/request-tracker.js` anota y `src/server/routes/requests.js` lo entrega al panel.

## Pantalla remota

`src/pc/remote-control.js` + `routes/remote-screen.js`: el daemon captura y comprime a JPEG (`rust-daemon/src/live.rs`)
y no reenvía imágenes iguales. Los gestos llegan con posiciones de 0 a 1 por monitor (`web/src/lib/touchControl.js`) y
se ejecutan en orden; si se corta la señal en un arrastre, el botón se suelta solo a los 10 s. El agente no puede usar
estas rutas (guardia).

## Aprender mirando

`src/teach/`: `recorder.js` graba con el daemon (`rust-daemon/src/record.rs`: consulta el estado, sin interceptar el
teclado, y no lee campos de contraseña), `steps.js` lo vuelve pasos, `skill-file.js` lo guarda como habilidad local
`learned-*` y `replay.js` lo repite sin IA. Busca cada botón por nombre; los pasos que envían, pagan o borran exigen
`--confirm`, y la guardia solo lo permite si el usuario lo autorizó. No graba la rueda del mouse.

## Aprendizaje

- `src/ai/learn.js`: reglas de diseño y de trabajo, correcciones del usuario (Reglas de Oro, máx. 12), skills.
- `src/ai/study.js`: estudio nocturno con la cuota que sobra antes del reinicio semanal; reglas candidatas que solo
  se promueven si se validan (prueba o comparación visual) y por lotes reversibles.
- `test/golden-phrases.json`: frases de referencia para router, fast-path y planner (se miden en `npm test`).

## Seguridad

- `src/server/auth-guard.js`: sesiones (`cs_…`, guardadas como hash), códigos de emparejamiento de 5 min,
  bloqueo por IP tras intentos fallidos, auditoría de `/api/shell`.
- Túnel público solo si `config.tunnel === true`. `bindHost` limita la interfaz de red.
- `src/ai/guard.js` (reglas en `guard-rules/`) reconoce comandos peligrosos por texto: **no es un sandbox** (ver CONTRIBUTING.md).
  Solo cuenta como permiso lo que escribió el usuario. Un "sí" autoriza solo la acción que nombra la pregunta que responde:
  `prompt.js` la pone pegada al mensaje (`[Corvy preguntó: «…»]`) y nada ajeno puede ir entre esa línea y el mensaje. En agy corre como hook y en opencode como plugin (`opencode-guard.mjs`).

## Datos locales (`data/`, nunca se versionan salvo `config.example.json`)

| Archivo | Contenido |
| --- | --- |
| `config.json` | Configuración y claves (no se lee ni se imprime en pruebas). |
| `chats/`, `memory.md`, `history.jsonl`, `feedback.jsonl` | Conversaciones, memoria, historial y calificaciones. |
| `missions.json`, `mission-lessons.jsonl`, `mission-templates.json`, `rule-candidates.jsonl` | Misiones y lo aprendido de ellas. |
| `model-ladder.json`, `usage.jsonl` | Escalera personal y consumo. |
| `fast-aliases.json`, `fastpath-*.jsonl`, `window-undo.json` | Atajos aprendidos, fallos y tiempos del fast-path, deshacer ventanas. |
| `sessions.json`, `auth-failures.jsonl`, `shell-audit.jsonl` | Sesiones, intentos fallidos y auditoría de shell. |
| `remote-kits.json`, `mini-auth.json`, `pcs.json` | Credenciales de otros equipos. |
| `guard-taint.json`, `guard-blocks.jsonl` | Contenido externo reciente y bloqueos de la guardia. |
| `study/` | Cola, reglas, lotes y respaldos del estudio nocturno. |
| `design-cycles/` | Registro de críticas y rediseños de presentaciones. |
| `learned-patterns.md`, `learned-design.md` | Reglas aprendidas (si Forja no está instalada). |
| `bin/`, `doccache/`, `undo/` | Binarios compilados, cachés y copias para deshacer. |

## Carpetas que no están en el repositorio

`tools/` (LibreHardwareMonitor, cloudflared, entorno de MarkItDown), `data/`, `web/dist/`, `rust-daemon/target/` y las
skills no listadas en `.gitignore` (por ejemplo `forja` y las que Corvy crea al aprender) existen solo en cada PC.

## Pruebas

`npm test` corre cada autotest (`scripts["test:chain"]`) como un caso de `node --test` y las frases de referencia;
`npm run test:office` prueba LibreOffice (crear, editar, render, crítica y rediseño); `npm run revisar` revisa que no
se publiquen secretos, datos personales, caracteres rotos ni BOM.
