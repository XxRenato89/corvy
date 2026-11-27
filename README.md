# Corvy

**Un asistente personal que vive en tu PC con Windows y lo controlas desde el navegador o el celular.**

Le escribes o le hablas a Corvy y él hace cosas en tu computador: busca y te pasa archivos, resume documentos, revisa y responde WhatsApp Web, controla el navegador, te avisa cuando termina una descarga, apaga el PC cuando la GPU se enfría, te recuerda pendientes y trabaja en tus proyectos de código. Usa los modelos de IA que ya tienes (Gemini y Claude vía Antigravity, modelos gratuitos de opencode u Ollama en tu propio PC) y elige cuál usar según la tarea y la cuota que te queda.

Todo corre en tu máquina. Tus chats, tu memoria y tus claves se quedan en la carpeta `data/`, que nunca se sube a git.

> Estado: proyecto personal en uso diario, publicado para que otros lo prueben y adapten. Espera asperezas; los reportes y PR son bienvenidos.

## Qué puede hacer

- **Panel corvyOS** (`http://127.0.0.1:4322`): chat con respuestas en vivo, estado del PC y la GPU, pendientes, agenda, uso de IA, consola y buzón de avisos.
- **App Android** (Expo): el mismo panel en el celular, vinculado con un QR. Fuera de casa funciona por [Tailscale](https://tailscale.com).
- **Extensión de navegador** (Chrome, Brave, Edge): Corvy lee páginas, hace clic, escribe y maneja WhatsApp Web (`wa-send` envía en un solo paso y verifica que salió).
- **Escalera de modelos:** cada pedido lo atiende el primer motor con cuota disponible; si se acaba a mitad de un trabajo, el siguiente lo retoma.
- **Ahorro de tokens:** las órdenes simples (hora, RAM, "apaga la pantalla", "pásame el documento X") se resuelven sin IA.
- **Skills** en `workspace/.agents/skills`: documentos, archivos, navegador, PC, investigar, git, delegar a modelos baratos y más.
- **Rutinas:** resumen al despertar, recordatorios, respaldo diario de tus proyectos, revisión semanal de GitHub, notas de voz con Whisper local.

## Requisitos

- Windows 10 u 11 (usa PowerShell, WASAPI y APIs de Windows).
- [Node.js](https://nodejs.org) 22 o superior y Git.
- Al menos un motor de modelos:
  - [Antigravity CLI](https://antigravity.google) (`agy`, con tu cuenta de Google): Gemini y Claude con todas las herramientas (navegador y PC).
  - [opencode](https://opencode.ai) (`npm i -g opencode-ai`): modelos gratuitos sin clave, o tus claves de OpenRouter, Groq, Google AI Studio, etc.
  - [Ollama](https://ollama.com): modelos locales en tu PC.
- Opcional: Python con `faster-whisper` (voz), Tailscale (acceso remoto), Brave o Chrome (extensión).

## Inicio rápido

```powershell
git clone https://github.com/<tu-usuario>/corvy.git
cd corvy
npm install
npm install --prefix web
npm run web:build
npm start
```

1. Abre `http://127.0.0.1:4322`. La primera vez aparece un **asistente** que:
   - te pregunta tu nombre;
   - detecta los motores que ya tienes: `agy` con tu sesión de Google y sus modelos, opencode y Ollama. Si falta alguno, lo instala o abre su descarga con un botón;
   - revisa la extensión del navegador y te ayuda a vincular el celular.
2. Corvy crea `data/config.json` desde `data/config.example.json` y genera el token del panel. Para repetir el asistente abre `http://127.0.0.1:4322/?setup=1`.
3. Más adelante puedes sumar claves de proveedores en **Uso de IA › Proveedores de modelos**.
4. Extensión: en `chrome://extensions` activa el modo desarrollador y carga la carpeta `extension/`. Se conecta sola al panel.
5. Para dejarlo en la bandeja y que arranque con Windows: `npm run tray` y `npm run autostart`.

## Seguridad

- El panel solo acepta conexiones sin token desde el mismo PC. Desde otro equipo pide el token de `data/config.json` (`panelToken`), que el QR de vinculación entrega a la app.
- `src/ai/guard.js` revisa cada comando que un modelo quiere ejecutar: bloquea acciones destructivas y pide confirmación para enviar mensajes, publicar o pagar.
- La extensión no hace clic ni escribe en sitios de banca o pagos.
- Nada de este repositorio trae claves, tokens ni datos personales. Si encuentras algo, abre un issue.

## Módulos opcionales

Algunas partes nacieron para el uso de su autor y quedan apagadas hasta que las configuras:

- **Inacap / SIGA** (`src/academic/`): horario, notas y entregas del portal de esa universidad chilena. Sin `data/inacap-siga.json` el panel muestra "Sin conectar".
- **Batería de audífono HyperX** (`src/pc/headset.ps1`): experimental, ajusta `headsetBatteryByte`.
- **Forja Studio** (`src/projects/forja.js`): estudio de diseño; necesita su skill `forja`, que no se distribuye porque incluye material de terceros.

## Licencia

[MIT](LICENSE).

---

# Documentación

## Estructura

```text
Corvy/
├── src/
│   ├── server/          # bot.js (servidor, cola y planificador), panel-api.js, queue.js
│   ├── ai/              # agy.js, router.js, ladder.js, opencode.js, brain.js, ask.js
│   ├── pc/              # pc.js, toolbox.js, gpu.js, power.js, perf.js, gaming.js, activity.js, devices.js, watch.js, downloads-watcher.js
│   ├── browser/         # browser-bridge.js, browser-ctl.js, web-intents.js
│   ├── academic/        # inacap.js, entregas.js, practica.js
│   ├── agenda/          # tasks.js, daily.js
│   ├── notifications/   # notify.js, fcm.js, cli.js
│   ├── meetings/        # meeting.js, wasapi-rec.cs, transcribe-meeting.py, voice-note.js, audio-index.js
│   ├── documents/       # doc.js, find.js, scan.js, ocr.ps1
│   ├── media/           # media.js, vision-tools.js
│   └── projects/        # github.js, backup.js, forja.js
├── web/                 # Interfaz corvyOS (Vue + Tailwind)
├── mobile/              # APK (Expo, WebView del panel)
├── extension/           # Extensión Chrome/Brave/Edge
├── tray/                # Icono de bandeja y vigilante que reinicia el servidor
├── workspace/.agents/skills/   # Skills de Corvy: documentos, archivos, pc, investigar, delegar, forja…
├── tools/               # LibreHardwareMonitor (DLL), cloudflared.exe y entorno Python de MarkItDown (no se versiona)
└── data/                # config.json, memoria, historial, rutinas, uso, avisos
```

## Instalación en detalle

1. Requisitos: Windows 10 u 11, Node.js 22 o superior, Git. Al menos uno de estos motores de modelos:
   - [Antigravity CLI](https://antigravity.google) (`agy`, con tu cuenta de Google): Gemini y Claude con todas las herramientas de Corvy (navegador, PC).
   - [opencode](https://opencode.ai) (`npm i -g opencode-ai`): modelos gratuitos sin clave y cualquier proveedor con tu clave (OpenRouter, Groq, NVIDIA, Google AI Studio...).
   - [Ollama](https://ollama.com): modelos en tu PC (`ollama pull qwen3:8b`) o en su nube (`ollama signin` y un modelo `-cloud`).
2. `git clone <repo> && cd Corvy && npm install && npm install --prefix web && npm run web:build`
3. `npm start` (o `npm run tray` para dejarlo en la bandeja). La primera vez crea `data/config.json` desde `data/config.example.json` y genera el token del panel.
   Para que arranque solo con Windows: `npm run autostart`.
4. Abre `http://127.0.0.1:4322` y en la pestaña **IA**:
   - **Proveedores de modelos:** pega tus claves (se guardan solo en este PC, en el archivo de opencode).
   - **Escalera de modelos:** ordena las familias, define el mínimo de cuota de cada una y cuáles usan el navegador.
5. Teléfono: instala la app corvyOS (APK) y en el panel toca el ícono del teléfono: escanea el primer QR con la cámara y la app queda vinculada a tu PC (URL y token), sin escribir nada. Para conectarse fuera de la casa, la misma ventana trae un asistente de Tailscale: revisa si está instalado, lo instala con un botón (winget), abre el inicio de sesión y explica cómo vincular el teléfono.
6. Opcional en `data/config.json`: `projectsDir` (tu carpeta de proyectos), `backupDir`, `whisperPython` (para transcribir audio).

Nada de este repositorio trae claves, tokens ni datos personales: todo eso vive en `data/` (ignorado por git) o en el archivo de opencode.

## Modelos: escalera y delegación

- **Escalera** (`src/ai/ladder.js`, panel IA > Escalera de modelos): cada trabajo lo atiende la primera familia con cuota. Por defecto: Gemini (se deja de usar cuando su cuota semanal baja del 30 %), Claude y GPT de agy, opencode y Ollama. Solo las familias con navegador (Gemini y Claude) reciben trabajos en páginas web o en el PC; si ninguna tiene cuota, Corvy dice cuándo vuelve. Si una familia se queda sin cuota a mitad de un trabajo, la siguiente lo retoma.
- **Delegación** (`src/ai/ask.js`, skill `delegar`): el modelo grande convierte la idea suelta del usuario en un encargo corto (Objetivo, Archivos, Cambios, Reglas, Entrega) y lo pasa a un modelo barato: `node src/ai/ask.js auto --dir "<proyecto>" "<encargo>"`. Los modelos de opencode editan archivos dentro de `--dir`; el grande revisa el resultado.

## Comandos

| Comando | Acción |
|---|---|
| `npm start` | Inicia el servidor en primer plano |
| `npm run tray` | Icono en la bandeja (arranca y vigila el servidor) |
| `npm run app` | Abre el panel como app de escritorio |
| `npm run autostart` | Corvy arranca solo al iniciar sesión (`-- -Off` lo quita) |
| `npm test` | Autotests de los módulos |
| `node src/notifications/cli.js text "Hola"` | Aviso al buzón del panel |
| `node src/notifications/cli.js file "C:\ruta\archivo.pdf"` | Archivo descargable en el buzón |
| `node src/pc/pc.js [sys\|gpu\|top]` | Estado del PC |
| `node src/documents/doc.js "<ruta>" [--info\|--from N]` | Texto de un documento |
| `node src/ai/ask.js <auto\|libre\|tarea\|modelo> [--dir ruta] "encargo"` | Delega un encargo a otro modelo (ver Modelos) |
| `node src/ai/claude.js <consulta\|trabajo> [--dir ruta] [--sesion id] "pedido"` | Corvy trabaja con Claude Code, solo si el usuario lo pide |

## Cómo ahorra tokens

1. **Sin IA (0 tokens):**
   - "pásame el documento X" (búsqueda en disco);
   - hora, fecha, RAM, CPU, disco, uptime, IP y estado de la GPU;
   - órdenes de energía ("modo ahorro", "me voy", "apaga la pantalla").
2. **Orquestador:** con el modelo en "Auto", cada pedido se clasifica por reglas en una de 9 tareas y va al modelo asignado en la pestaña IA. Hay un límite diario de tokens por modelo; al pasarlo, baja a Flash Low.
3. **Agente `corvy` para agy** (`~/.gemini/antigravity-cli/agents/corvy.md`, lo escribe el servidor): reemplaza el prompt genérico de agy (que trae skills y plugins). Base: ~8,7K tokens por llamada en vez de ~13,4K.
4. **Documentos:**
   - si se adjuntan o se piden por nombre, se convierten a texto localmente (MarkItDown) y van en el mensaje;
   - el modelo responde en un turno, sin abrir binarios con herramientas.
5. **Sesiones tibias:** un proceso agy vivo por modelo, con máximo 2 a la vez (~225 MB cada uno). Se reinicia cada 12 turnos y se cierra tras 10 min sin uso. Memoria e historial se envían una sola vez por sesión.
6. **Skills de Corvy** en `workspace/.agents/skills`: solo Corvy las ve (no tus proyectos) y se leen únicamente cuando hacen falta.

## Panel

- **Inicio:** CPU, RAM, disco, volumen, energía, acciones rápidas y **GPU**. Muestra uso, VRAM, temperatura, ventilador, reloj, consumo y procesos que la usan, más una alerta de temperatura.
- **Chat:** respuestas en streaming, se ve qué herramienta está usando, adjuntos y dictado.
- **IA:**
  - uso de tokens en torta (5 h, hoy, 7 días);
  - orquestador;
  - "Probar modelos" (mismo pedido a hasta 4 modelos);
  - lista de modelos (los no publicados aparecen como "aún no disponible");
  - rutinas, memoria e instrucciones personalizadas.
- **Consola, Hub** (Inacap, Gmail, archivos y media, procesos y nube) y **buzón de avisos** (campana).
- **Ctrl+K:** paleta de comandos.
- **Para ti ahora** (Inicio): lo que sueles pedir o tocar a esta hora y las ideas de atajos o rutinas que Corvy detectó.

## Aprende de ti (brain.js)

Sin gastar tokens:
- `recuerda que …` / `olvida que …` / `¿qué sabes de mí?`: edita y muestra `data/memory.md`.
- `cuando diga "X" haz Y`: crea un atajo (`data/shortcuts.json`). `mis atajos` los lista y `borra el atajo X` lo quita.
- Pedidos repetidos (3+ veces en 30 días) se proponen como botón; si caen en 3+ días a la misma hora, como rutina.
- Los botones del panel quedan en `data/events.jsonl` para sugerir lo que sueles hacer a esa hora.

Con IA (21:00, si hubo 15+ pedidos nuevos): anota gustos y correcciones en la memoria y la compacta a 4000 letras.

## Diario

- **Resumen matinal** a la hora de `morningTime`: Inacap de hoy y mañana, correos sin leer, clima (`weatherCity`, Open-Meteo) y estado del PC.
- **Entregas de Inacap:** push 24 h y 3 h antes (nada entre 23:00 y 07:00).
- `avísame cuando termine la descarga` / `avísame cuando se cierre <programa>`: push al terminar.
- **Compartir desde Android:** en el menú Compartir de cualquier app aparece corvyOS; el archivo se sube al PC y se abre un chat nuevo con él.
- **Forja Studio:** `abre forja` / `cierra forja`, o `/forja …` para diseñar (skill en `workspace/.agents/skills/forja`).
- **Pendientes y recordatorios** (`src/agenda/tasks.js`, `data/tasks.json`): `recuérdame en 20 min …`, `recuérdame mañana a las 9 …`, `anota pendiente …`, `mis pendientes`, `listo 2`. Tarjeta en Inicio; el aviso llega aunque estés jugando.
- **Nota de voz:** botón en Pendientes. Whisper local la transcribe y la convierte en recordatorio, enseñanza o pendiente.
- **Escáner** (APK): Inicio › Escanear. Las páginas se suben y quedan como PDF + texto OCR (motor de Windows) en `files/Escaneos`.
- **Baterías:** audífono HyperX Cloud Jet por su adaptador USB (`src/pc/headset.ps1`, experimental, byte `headsetBatteryByte` del reporte 0x2A) y celular desde la APK. Aviso al bajar del 15 %.
- **Compartir al celular** (APK): botón "Compartir" en los archivos del chat.
- **Resumen semanal:** domingo 20:00, con horas de PC y juegos (`data/activity.json`), tokens, pedidos, pendientes hechos e Inacap de la semana que viene.
- **Modo casa** (APK › Conexión): al salir de casa (150 m), el PC entra en modo ausente y se bloquea; al volver, se reactiva.
- **Resumen al despertar** (`morningTime: "auto"`): llega con la primera actividad del día desde las 08:00 (PC o app). `"HH:MM"` lo fija; `"off"` lo apaga.
- **Pedido repetido:** si repites lo mismo en menos de 15 min y la primera respuesta fue de la IA, va al modelo de tareas pesadas con la respuesta anterior a la vista.
- **Kit de entregas Inacap:** Hub › Inacap › Preparar. Ubica la carpeta del ramo y sus guías/pautas (`src/academic/entregas.js`) y la skill `entregas` arma informe, PPT, guion y autoevaluación contra la rúbrica.
- **Buscador de audios:** transcribe de a uno los audios de Descargas cuando el PC está tranquilo (`data/audio-index.json`). `busca el audio que habla de …`.
- **Respaldo diario** (06:00) de Proyectos a `backupDir` (D:, otro disco) con robocopy; nunca borra en el destino. `respalda mis proyectos`, `¿cuándo fue el último respaldo?`.
- **GitHub:** `revisa mi github` (y cada sábado 18:00): repos sin README, cambios sin subir, proyectos activos sin git. Solo lee.
- **Bitácora de práctica:** `bitácora: …` (o nota de voz que empiece así). Viernes 19:00 genera el Word de la semana; `informe de práctica` lo hace al momento.
- **Apagar al terminar:** `apaga el pc cuando termine la descarga`, `apaga cuando la GPU baje de 60`. Apaga con 60 s de margen; `cancela el apagado` lo detiene.
- **Encender PC** (APK, pantalla sin conexión): Wake-on-LAN con la MAC que la app guardó. Solo desde el Wi-Fi de la casa.

## Configuración (`data/config.json`)

`data/config.json` no se versiona (tiene el token del panel). En una copia nueva Corvy parte de `data/config.example.json` y genera el token. Al arrancar escribe `extension/local-config.js` y `mobile/.env` con ese token, ambos ignorados por git: la extensión y la APK nunca lo llevan en el código. Los builds de EAS suben `mobile/.env` (no está en `mobile/.easignore`), así que la APK lo recibe sin pasos extra.

| Clave | Uso |
|---|---|
| `defaultModel` | `"auto"` o un id de `agy models` |
| `routing` | `{ tarea: modelo }` para el modo Auto |
| `dailyBudget` | `{ modelo: tokensPorDía }` |
| `sessionMaxTurns` | Turnos por sesión tibia (12) |
| `gpuAlertC` | Aviso al buzón si la GPU pasa esa temperatura (0 = apagado) |
| `quotaAlertPct` | Aviso al buzón si un grupo de modelos de Antigravity o Claude Code baja de ese % de cuota (15 por defecto, 0 = apagado) |
| `autoEcoMinutes` | Minutos sin uso para entrar en ahorro (0 = apagado) |
| `morningTime` | Resumen matinal: "auto" (al despertar), "HH:MM" u "off" |
| `projectsDir` | Carpeta de proyectos (por defecto `~/Desktop/Proyectos` si existe, si no `~/Proyectos`) |
| `backupDir` | Destino del respaldo diario (por defecto `D:\Respaldos Corvy\Proyectos` si existe, si no `~/Respaldos Corvy`) |
| `whisperPython` | Python con faster-whisper para transcribir (por defecto `python`) |
| `practicaLugar` | Centro de práctica que va en el informe semanal |
| `weatherCity` | Ciudad para el clima del resumen (vacío = sin clima) |
| `headsetBatteryByte` | Byte del reporte 0x2A del audífono que trae el % (6; ajústalo si no coincide) |
| `panelToken` | Acceso remoto al panel |

## Terceros

- [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) v0.9.6 (MPL-2.0): solo la DLL, para los sensores de la GPU.
- [MarkItDown](https://github.com/microsoft/markitdown) 0.1.9 (MIT), en `tools/markitdown-venv`, junto a python-docx, openpyxl y python-pptx.
