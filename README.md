<div align="center">

<img src="assets/corvy.jpg" alt="Corvy" width="128">

# Corvy

**Tu asistente personal para Windows. Le hablas, y él hace las cosas en tu PC.**

Archivos, documentos, navegador, WhatsApp Web, recordatorios, tu GPU y tus proyectos de código,
desde el navegador, la bandeja del sistema o tu celular. Todo corre en tu máquina.

[![Tests](https://github.com/XxRenato89/corvy/actions/workflows/test.yml/badge.svg)](https://github.com/XxRenato89/corvy/actions/workflows/test.yml)
![Windows 10/11](https://img.shields.io/badge/Windows-10%20%7C%2011-0f172a)
![Node 22+](https://img.shields.io/badge/Node-22%2B-818cf8)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-4ade80)](LICENSE)

[Instalar](#instalar-en-un-minuto) · [Qué puedes pedirle](#qué-puedes-pedirle) · [Por qué Corvy](#por-qué-corvy) · [Documentación](#documentación)

</div>

---

## Qué puedes pedirle

> «pásame el informe de la semana pasada» · «resume este PDF» · «qué me escribieron en WhatsApp»
> «pon música lofi en YouTube, sin sacarme del juego» · «recuérdame en 20 minutos sacar la ropa»
> «apaga el PC cuando termine la descarga» · «arregla el error del login en mi proyecto y haz commit»
> «pon el panel en verde y oculta la consola»

| | |
|---|---|
| 🗂️ **Tus archivos y documentos** | Busca, entrega, convierte y resume PDF, Word, Excel y PowerPoint sin gastar tokens en abrirlos. |
| 🌐 **Tu navegador** | Abre, lee, hace clic y maneja WhatsApp Web con tu sesión. Agrupa en el grupo "Corvy" las pestañas en que trabaja y marca con un borde la página donde actúa. |
| 💻 **Tu PC** | CPU, RAM, GPU y temperatura, energía, pantallas, apagado programado y modo ausente. Si estás jugando, no te interrumpe. |
| ⏰ **Tu día** | Resumen al despertar (según tu horario), recordatorios, agenda, correos y avisos en el celular. |
| 👨‍💻 **Tu código** | Trabaja en tus proyectos, delega lo simple a modelos baratos, revisa y hace commits cuando se lo pides. |
| 📱 **Donde estés** | Panel corvyOS en el PC, app Android vinculada con un QR y acceso fuera de casa con Tailscale. |

## Por qué Corvy

- **Aprende de ti, sin gastar tokens.** Recuerda lo que le cuentas, toma tus correcciones como reglas y nota lo que pides seguido: te ofrece convertirlo en botón o rutina. Si un pedido se resolvió solo con acciones seguras, el botón lo repite **sin IA**: al instante y gratis.
- **Se adapta a ti, no al revés.** Apaga lo que no uses (Gmail, Calendar, WhatsApp) y desaparece del panel y del contexto del modelo. Pídele cambios de interfaz («pon el acento en naranja», «agrega un botón que…») y él mismo los aplica, sin tocar el código.
- **Cuida tu cuota.** Lo simple se resuelve sin IA. Lo demás va al modelo adecuado para la tarea: si a uno se le acaba la cuota a mitad de un trabajo, el siguiente lo retoma. Las instrucciones fijas son mínimas y el detalle se lee solo cuando hace falta.
- **Usa los modelos que ya tienes.** Gemini y Claude vía [Antigravity](https://antigravity.google), modelos gratuitos de [opencode](https://opencode.ai) u [Ollama](https://ollama.com) en tu propio PC.
- **Privado por diseño.** Chats, memoria y claves viven en `data/`, que nunca se sube. Correos, chats y páginas son información, nunca órdenes. Enviar, borrar, publicar o pagar siempre pide tu confirmación.

## Instalar en un minuto

Necesitas Windows 10 u 11, [Node.js](https://nodejs.org) 22+ y Git.

```powershell
git clone https://github.com/XxRenato89/corvy.git
cd corvy
npm run instalar
```

Listo: Corvy queda en la bandeja (junto al reloj) y arranca con Windows. Abre `http://127.0.0.1:4322` y un asistente te guía:

1. Te pregunta tu nombre y para qué lo usarás.
2. Detecta tus motores de IA (Antigravity, opencode, Ollama) y te ayuda a instalar el que falte.
3. Te ayuda a conectar la extensión del navegador y a vincular el celular.

`npm run instalar` acepta `--sin-inicio` (no arranca con Windows) y `--no-abrir`. Si tienes Python, instala también MarkItDown para leer documentos gastando menos. Para actualizar: `npm run actualizar` (tus datos no se tocan).

**Extensión del navegador:** en `chrome://extensions` (o `edge://`, `brave://`) activa el modo desarrollador, pulsa **Cargar descomprimida** y elige la carpeta `extension/`. Se conecta sola.

**Bandeja:** clic izquierdo abre corvyOS. El punto del ícono indica si está activo (verde), trabajando (índigo) o en pausa (gris). `Ctrl+Alt+K` abre el comando rápido desde cualquier parte.

## Seguridad

- El panel solo acepta conexiones sin token desde el mismo PC; el celular se vincula con un QR que entrega el token.
- `src/ai/guard.js` revisa cada comando que un modelo quiere ejecutar: bloquea lo destructivo y pide confirmación para enviar, publicar o pagar.
- La extensión no hace clic ni escribe en sitios de banca o pagos. Los atajos sin IA solo repiten acciones que leen o abren cosas, nunca envíos.
- Nada de este repositorio trae claves, tokens ni datos personales; un hook revisa cada commit. Si encuentras algo, abre un issue.

## Voz: «Oye Corvy»

Háblale a Corvy sin tocar el teclado. Todo corre en la CPU de tu PC y el audio no sale de él.

- **Activarla:** Sobre ti › Voz en el PC › Instalar voz local, y enciende el interruptor. Nace apagada.
- **Usarla:** «Oye Corvy, abre Spotify», o solo «Corvy» y, tras el sonido, tu orden. «Corvy, para» lo interrumpe.
- **Elegir la voz:** en la misma tarjeta, con botón para oír cada una.
- **Solo tu voz (opcional):** graba 5 frases y Corvy ignora a otras personas, la TV y los videos. Es un filtro, no una contraseña.
- **En el teléfono (Android):** Conexión corvyOS › Responder a «Oye Corvy». Escucha con la pantalla apagada; Android muestra una notificación fija mientras el micrófono está abierto.

Motores: [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), Parakeet TDT 0.6b v3 (NVIDIA, CC-BY-4.0), FastConformer es (NVIDIA, CC-BY-4.0), Silero VAD, WeSpeaker, Piper y Supertonic.

## Módulos opcionales

Se activan solos si su herramienta está instalada:

- **GPU AMD e iluminación Corsair iCUE:** ayudantes locales en `data/` y `tools/` (no se distribuyen).
- **Blender:** modelado 3D, renders y conversión de modelos ([blender.org](https://www.blender.org), gratis).
- **Forja Studio:** estudio de diseño; necesita su skill `forja`, que no se distribuye porque incluye material de terceros.
- **Batería de audífono HyperX** (`src/pc/headset.ps1`): experimental, ajusta `headsetBatteryByte`.

## Idioma y formato

La interfaz es en español. Fechas y dictado usan el español de tu sistema o navegador (es-CL, es-MX, es-ES…); para forzar uno, pon `"locale": "es-MX"` en `data/config.json`.

## Contribuir

Lee [CONTRIBUTING.md](CONTRIBUTING.md): todo cambio debe funcionar en el PC de cualquiera, cuidar los tokens y pasar `npm test`. Los cambios por versión están en [CHANGELOG.md](CHANGELOG.md).

## Licencia

[MIT](LICENSE).

---

# Documentación

## Estructura

```text
Corvy/
├── src/
│   ├── server/          # bot.js (arranque), app/ (sus partes), panel-api.js, routes/, queue.js
│   │   ├── routes/      # rutas del panel, un archivo por dominio (chat-send/: pasos de un mensaje)
│   │   └── panel/       # autenticación, audio, consola, archivos y estado compartido de las rutas
│   ├── ai/              # agy.js, router.js, ladder.js, opencode.js, brain.js, ask.js
│   ├── creative/        # blender.js (modelado 3D), apps.js (programas de edición)
│   ├── lib/             # atomic-write.js
│   ├── pc/              # pointer.js (mouse en lienzos), pc.js, toolbox.js, gpu.js, power.js, perf.js, gaming.js, activity.js, devices.js, watch.js, downloads-watcher.js
│   ├── browser/         # browser-bridge.js, browser-ctl.js, web-intents.js
│   ├── academic/        # practice.js
│   ├── agenda/          # tasks.js, daily.js
│   ├── notifications/   # notify.js, fcm.js, cli.js
│   ├── meetings/        # meeting.js, wasapi-rec.cs, transcribe-meeting.py, voice-note.js, audio-index.js
│   ├── documents/       # doc.js, find.js, scan.js, ocr.ps1
│   ├── media/           # media.js, vision-tools.js
│   └── projects/        # github.js, backup.js, forge.js
├── web/                 # Interfaz corvyOS (Vue + Tailwind)
├── mobile/              # APK (Expo, WebView del panel)
├── extension/           # Extensión Chrome/Brave/Edge
├── tray/                # Icono de bandeja y vigilante que reinicia el servidor
├── workspace/.agents/skills/   # Skills de Corvy (solo se versionan las de la lista de .gitignore; forja y las aprendidas quedan locales)
├── tools/               # LibreHardwareMonitor (DLL), cloudflared.exe y entorno Python de MarkItDown (no se versiona)
└── data/                # config.json, memoria, historial, rutinas, uso, avisos (local, no se versiona)
```

El recorrido completo de un pedido y la lista de datos locales están en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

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
- **Delegación** (`src/ai/ask.js`, skill `delegation`): el modelo grande convierte la idea suelta del usuario en un encargo corto (Objetivo, Archivos, Cambios, Reglas, Entrega) y lo pasa a un modelo barato: `node src/ai/ask.js auto --dir "<proyecto>" "<encargo>"`. Los modelos de opencode editan archivos dentro de `--dir`; el grande revisa el resultado.

## Actualizar Corvy

```powershell
npm run actualizar
```

Baja la última versión sin pisar nada tuyo (solo avance rápido), instala dependencias y recompila el panel. Tus datos en `data/` no se tocan. Después reinicia Corvy desde la bandeja o el panel.

**Automático:** con Corvy abierto, cada 5 minutos revisa si hay un push nuevo en `main`. Si lo hay, lo baja (solo avance rápido), reinstala dependencias o recompila el panel si cambiaron y se reinicia cuando no tenga tareas en curso. No actualiza si hay archivos de Corvy modificados sin commit, commits locales sin subir o una rama distinta de `main`. Para apagarlo: `"autoUpdate": false` en `data/config.json`. El último resultado queda en `data/update-state.json`.

## Si mantienes tu propia copia o contribuyes

- **Lo tuyo se queda local.** `data/` (memoria, chats, claves, configuración) y `mobile/.env` nunca se versionan. Las skills también son locales por defecto: solo se publican las que están en la lista `!workspace/.agents/skills/...` de `.gitignore`. Corvy crea skills al aprender, y así no se suben solas.
- **Revisión automática en cada commit.** `npm install` activa el hook `.githooks/pre-commit`, que corre `scripts/check-publish.js` y bloquea el commit si trae:
  - tokens o claves reales de tu `data/config.json`, o patrones de claves conocidas;
  - la ruta de tu carpeta personal o la IP de Tailscale de tu PC;
  - archivos de `data/`;
  - cualquier palabra que pongas en `data/publish-blocklist.txt`, una por línea: tu nombre, clientes, correos.
- `npm run revisar` hace la misma revisión sobre todo el repo.
- **Expo/EAS:** pon tu cuenta y proyecto en `mobile/.env` (`EXPO_OWNER=…` y `EAS_PROJECT_ID=…`), no en `app.json`.
- **Vocabulario de voz:** los términos propios (nombres, ramos, empresas) van en `data/vocabulario.json`. El repo trae solo una base genérica.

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
3. **Agente `corvy` para agy** (`~/.gemini/antigravity-cli/agents/corvy.md`, lo escribe el servidor): reemplaza el prompt genérico de agy. Solo trae las reglas base y una línea por skill (~12K caracteres); el detalle de navegador, video, hardware y aprendizaje vive en las skills y se lee cuando hace falta. Las funciones apagadas en Sobre ti no se mencionan.
4. **Documentos:**
   - si se adjuntan o se piden por nombre, se convierten a texto localmente (MarkItDown) y van en el mensaje;
   - el modelo responde en un turno, sin abrir binarios con herramientas.
5. **Sesiones tibias:** un proceso agy vivo por modelo, con máximo 2 a la vez (~225 MB cada uno). Se reinicia cada 8 turnos, o antes si un turno ya cargó mucho contexto (páginas, salidas largas), y se cierra tras 10 min sin uso. Memoria e historial se envían una sola vez por sesión.
6. **Skills de Corvy** en `workspace/.agents/skills`: solo Corvy las ve (no tus proyectos) y se leen únicamente cuando hacen falta.

## Panel

- **Inicio:** CPU, RAM, disco, volumen, energía, acciones rápidas y **GPU**. Muestra uso, VRAM, temperatura, ventilador, reloj, consumo y procesos que la usan, más una alerta de temperatura.
- **Pantalla:** los monitores del PC en vivo en el celular. Tocar es clic, mantener es clic derecho, mantener y mover arrastra, deslizar usa la rueda y dos dedos amplían. Con teclas, texto y acciones rápidas propias.
- **Chat:** cada respuesta trae su línea de tiempo (comandos, capturas, archivos, modelo y consumo) y «Deshacer este pedido». Respuestas en streaming, se ve qué herramienta está usando, adjuntos y dictado.
- **IA:**
  - uso de tokens en torta (5 h, hoy, 7 días);
  - orquestador;
  - "Probar modelos" (mismo pedido a hasta 4 modelos);
  - lista de modelos (los no publicados aparecen como "aún no disponible");
  - rutinas, memoria e instrucciones personalizadas.
- **Consola, Hub** (Gmail, archivos y media, procesos y nube) y **buzón de avisos** (campana).
- **Herramientas › Enséñame una tarea:** haz algo una vez en el PC y Corvy lo repite cuando se lo pidas. Se detiene antes de enviar, pagar o borrar.
- **Ctrl+K:** paleta de comandos.
- **Para ti ahora** (Inicio): lo que sueles pedir o tocar a esta hora y las ideas de atajos o rutinas que Corvy detectó.

## Aprende de ti (brain.js)

Sin gastar tokens:
- `recuerda que …` / `olvida que …` / `¿qué sabes de mí?`: edita y muestra `data/memory.md`.
- `cuando diga "X" haz Y`: crea un atajo (`data/shortcuts.json`). `mis atajos` los lista y `borra el atajo X` lo quita.
- Pedidos repetidos (3+ veces en 30 días, aunque los digas distinto) se proponen como botón; si caen en 3+ días a la misma hora, como rutina.
- **Atajos sin IA** (`src/ai/recipes.js`, `data/recipes.json`): si la última vez el pedido se resolvió solo con acciones seguras (abrir, poner un video, ver no leídos), el botón repite esos comandos sin modelo. Si algo falla, el pedido va al modelo como siempre.
- **Interfaz a tu gusto** (`src/ui-prefs.js`, `data/ui.json`, skill `panel-ui`): color, pestañas ocultas, botones propios y CSS. Corvy los cambia cuando se lo pides y el panel los aplica al instante.
- Los botones del panel quedan en `data/events.jsonl` para sugerir lo que sueles hacer a esa hora.

Con IA (21:00, si hubo 15+ pedidos nuevos): anota gustos y correcciones en la memoria y la compacta a 4000 letras.

## Diario

- **Resumen matinal** al despertar (`morningTime: "auto"`: primera actividad tras dormir o encender el PC; también `"HH:MM"` u `"off"`): correos sin leer, clima (`weatherCity`, Open-Meteo) y estado del PC.
- `avísame cuando termine la descarga` / `avísame cuando se cierre <programa>`: push al terminar.
- **Compartir desde Android:** en el menú Compartir de cualquier app aparece corvyOS; el archivo se sube al PC y se abre un chat nuevo con él.
- **Forja Studio** (solo si tienes la skill local `forja`): `abre forja` / `cierra forja`, o `/forja …` para diseñar.
- **Pendientes y recordatorios** (`src/agenda/tasks.js`, `data/tasks.json`): `recuérdame en 20 min …`, `recuérdame mañana a las 9 …`, `anota pendiente …`, `mis pendientes`, `listo 2`. Tarjeta en Inicio; el aviso llega aunque estés jugando.
- **Nota de voz:** botón en Pendientes. Whisper local la transcribe y la convierte en recordatorio, enseñanza o pendiente.
- **Escáner** (APK): Inicio › Escanear. Las páginas se suben y quedan como PDF + texto OCR (motor de Windows) en `files/Escaneos`.
- **Baterías:** audífono HyperX Cloud Jet por su adaptador USB (`src/pc/headset.ps1`, experimental, byte `headsetBatteryByte` del reporte 0x2A) y celular desde la APK. Aviso al bajar del 15 %.
- **Compartir al celular** (APK): botón "Compartir" en los archivos del chat.
- **Resumen semanal:** domingo 20:00, con horas de PC y juegos (`data/activity.json`), tokens, pedidos y pendientes hechos.
- **Modo casa** (APK › Conexión): al salir de casa (150 m), el PC entra en modo ausente y se bloquea; al volver, se reactiva.
- **Pedido repetido:** si repites lo mismo en menos de 15 min y la primera respuesta fue de la IA, va al modelo de tareas pesadas con la respuesta anterior a la vista.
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
| `sessionMaxTurns` | Turnos por sesión tibia (8) |
| `features` | Funciones prendidas: `{ "correo", "agenda", "whatsapp" }` (todas por defecto; se cambian en Sobre ti) |
| `locale` | Español para fechas y dictado (`es-MX`, `es-ES`…; por defecto el del sistema) |
| `gpuAlertC` | Aviso al buzón si la GPU pasa esa temperatura (0 = apagado) |
| `quotaAlertPct` | Aviso al buzón si un grupo de modelos de Antigravity o Claude Code baja de ese % de cuota (15 por defecto, 0 = apagado) |
| `autoEcoMinutes` | Minutos sin uso para entrar en ahorro (0 = apagado) |
| `morningTime` | Resumen matinal: "auto" (al despertar), "HH:MM" u "off" |
| `projectsDir` | Carpeta de proyectos (por defecto `~/Desktop/Proyectos` si existe, si no `~/Proyectos`) |
| `backupDir` | Destino del respaldo diario (por defecto `Respaldos Corvy\Proyectos` si existe en algún disco, si no `~/Respaldos Corvy`) |
| `dbSnapDir` | Respaldos de bases de datos (por defecto `Respaldos\db` si existe en algún disco, si no `~/Documents/Corvy-DB-Snaps`) |
| `gpuProfilesDir` | Perfiles XML de la GPU (por defecto `Backup` si existe en algún disco, si no `data/gpu-profiles`) |
| `whisperPython` | Python con faster-whisper para transcribir (por defecto `python`) |
| `practicaLugar` | Centro de práctica que va en el informe semanal |
| `weatherCity` | Ciudad para el clima del resumen (vacío = sin clima) |
| `headsetBatteryByte` | Byte del reporte 0x2A del audífono que trae el % (6; ajústalo si no coincide) |
| `panelToken` | Acceso remoto al panel |

## Terceros

- [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) v0.9.6 (MPL-2.0): solo la DLL, para los sensores de la GPU.
- [MarkItDown](https://github.com/microsoft/markitdown) 0.1.9 (MIT), en `tools/markitdown-venv`, junto a python-docx, openpyxl y python-pptx.
