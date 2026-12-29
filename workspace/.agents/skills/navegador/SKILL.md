---
name: navegador
description: Controlar el navegador del usuario (pestañas, leer WhatsApp Web / páginas, buscar, hacer clic, escribir, descargar archivos, revisar configuraciones de cuentas) mediante la extensión conectada a corvyOS.
---

# Navegador (extensión de Chrome/Edge/Brave)

- Comando único (`0` tokens extra):
  `node "$env:CORVY_DIR\src\browser\browser-ctl.js" <acción> [args]`
- Regla de oro (cero pasos extra y respeto al foco):
  - Si el usuario SOLO pidió abrir una URL/pestaña o poner un video, ejecuta `open <url>` (y `play` si es video) y DETENTE ahí. NO hagas `snapshot`, `video`, `screenshot` ni `tabs` extra si no pidió leer ni analizar nada.
  - Si está jugando (ej. League of Legends), en pantalla completa (`[PANTALLA COMPLETA]` en `[Contexto actual de pantalla]`), viendo un video de fondo o pide abrirlo "silenciosamente" / "de fondo" / "sin sacarme", usa `open <url> --bg` para abrir la pestaña sin robar foco ni quitar lo que está mirando.
  - Haz `snapshot` / `video` / `images` únicamente cuando el usuario pida leer, resumir, analizar, buscar un botón, rellenar o descargar algo dentro de la página.
- Rapidez y pestañas:
  - `open <url>` REUTILIZA la pestaña del mismo sitio si ya existe (imprime `REUTILIZADA` o `NUEVA`). Usa `--new` solo si piden explícitamente una pestaña nueva. No hagas `tabs` antes de un `open`.
  - Combina en un solo turno lo que no depende de lo anterior; cada comando extra son segundos de espera para el usuario.
- Pantalla completa: `fullscreen [tabId]` (o `--exit`). Imprime `FULLSCREEN=si|no` verificado en la página. Si dice `no`, dilo tal cual; nunca digas que quedó en pantalla completa sin ver `FULLSCREEN=si`.
- Elegir videos de YouTube:
  - `yt-videos [N] [--query texto]` -> usa la pestaña de YouTube que ya existe (o abre una) y devuelve líneas `[OPCION] título | url | miniatura | canal · duración`.
  - Copia esas líneas tal cual en tu respuesta: el panel las muestra como tarjetas con miniatura y el usuario reproduce con un toque (sin pasar por ti).
  - "Uno al azar" o "elige tú": marca el elegido como `[OPCION*]`, muéstralo junto a los demás y NO lo reproduzcas hasta que el usuario confirme o lo toque.
  - Para reproducir uno ya elegido: `open <url del video>` (reutiliza la pestaña) y, si lo pidió, `fullscreen`.
- Sacar datos en lote (anuncios, catálogos, reseñas, fotos): usa la skill `scraping` (`scrape.js` sin navegador y `query "<selector>"` en la pestaña). No uses `eval`: Chrome lo bloquea casi siempre.
- Menos vueltas = más rápido (cada comando que pides cuesta 5-30 s de espera para el usuario; el comando en sí, 0,2 s):
  - `click`, `type`, `select`, `scroll`, `key`, `back`, `forward` y `reload` YA imprimen el estado nuevo de la página (URL, título y elementos `[cN]`) bajo `--- ESTADO ACTUAL ---`. NUNCA pidas `compact` ni `snapshot` justo después de una acción: usa ese estado.
  - Varias acciones seguidas sobre la misma página van en UNA llamada: `do "type c1 \"Ana Pérez\"" "type c2 correo@x.cl" "click c7" [--tab N]`. Se detiene en el primer paso que falle y muestra el estado.
  - Formularios: `fill "Nombre=Ana" "Correo=x@y.cl" "Región=Biobío" [--tab N]` llena los campos por su etiqueta (inputs, textarea, select) en una llamada e informa `SIN_CAMPO` si alguno no aparece. Nunca envía: el clic en Enviar/Continuar va aparte (y con confirmación si corresponde).
  - Para mirar la página usa `compact [tabId]` (elementos + URL). `snapshot` solo si necesitas el texto largo de la página; `screenshot` solo si lo que importa es visual (diseño, imágenes, captcha). No hagas `tabs` antes de `compact`: sin tabId usa la pestaña activa.
- Flujo completo cuando sí hay que analizar o interactuar:
  1. Si no sabes en qué pestaña está, `tabs` -> lista pestañas abiertas (`[id] título — url`). Si ya está abierta (ej. WhatsApp Web, Gmail, Firebase), usa su `tabId`.
  2. `compact [tabId]` (o `snapshot [tabId]` si hay que leer texto largo) -> URL y elementos `[c0]`, `[c1]`, ...
  3. Actúa con referencias `[cN]` (cada acción devuelve el estado nuevo):
     - `click c12 [tabId]` (o `click "Texto del botón" [tabId]`)
     - `type c5 "texto a escribir" --enter` (soporta inputs y `contenteditable` como WhatsApp Web)
     - `scroll down 600 [tabId]` / `scroll up 600 [tabId]`
     - `select c4 "valor"` / `key Enter c5`
     - `download c9 [tabId]` (o `download https://...`)
     - `open https://... [--nowait]` -> abre URL al frente en la ventana normal y espera a que cargue (`--nowait` solo si no vas a leerla). `click`, `type` y `key` esperan solos a que la página reaccione: nunca agregues `Start-Sleep` entre comandos del navegador.
     - `play [tabId]` -> trae la pestaña al frente y reproduce el video (`<video>` / YouTube).
     - `video [tabId] [--frames]` -> extrae título, duración y transcripción (0 tokens de visión). Si no hay subtítulos o necesitas ver escenas, genera `HOJA_FRAMES` (1 sola imagen grilla) para revisarla con `view_file`.
     - `images ["búsqueda" | tabId]` -> busca imágenes (o toma las de la pestaña actual) y arma 1 sola `HOJA_IMAGENES` numerada (`#0`, `#1`...). Ábrela con `view_file`, evalúa con criterio cuáles sirven y por qué, y luego descarga SOLO las elegidas con `save-image 0,2 [prefijo]`.
     - `screenshot [tabId]` -> guarda captura PNG para inspeccionarla con `view_file` si el DOM no basta.
- WhatsApp Web / INACAP (comandos rápidos en 1 llamada, 0 pasos extra):
  - `wa-unread` -> lista chats con mensajes no leídos y recientes directo del panel lateral (sin cambiar foco ni hacer `snapshot`).
  - `wa-chat "Nombre"` (o `wa-chat` para el abierto) -> abre el chat indicado si hace falta y devuelve los últimos mensajes y `[descarga:wN]`. Para bajar un archivo/audio indicado con `[descarga:w0]`, usa `click w0 <tabId>`; luego revisa `Downloads` si el usuario pidió convertirlo o resumirlo.
  - `siga-sync` -> extrae ramos, notas, evaluaciones y horario desde la pestaña abierta de `siga.inacap.cl` y los guarda en `data/inacap-siga.json`.
  - Contenidos de ramos INACAP (`https://aai.inacap.cl/my/`): si el usuario pide apuntes, guías, contenidos o tareas de un ramo, usa `tabs` -> `snapshot` / `click` / `download` en la pestaña de `aai.inacap.cl`.
- Confirmación obligatoria:
  - Si vas a **enviar** un mensaje/correo, **publicar**, **cambiar contraseña/2FA**, **borrar cuenta/datos** o tocar un sitio de **pagos/banca**, resume exactamente qué vas a hacer y pide confirmación primero, salvo que el usuario lo haya ordenado de forma explícita en este mismo mensaje (en sitios bancarios/pago marcados como sensibles usa `--confirm` solo tras aprobación).
  - Pagos y bancos: en pagos reales, checkout y bancos nunca puedes hacer clic ni escribir, ni con `--confirm`; el usuario lo hace. En paneles de desarrollador (Mercado Pago /developers, dashboard.stripe.com, developer.paypal.com) sí: pregunta con [PREGUNTA] qué vas a cambiar y, si dice que sí, usa `click … --confirm`.
  - Login, 2FA o verificación que no puedes pasar (Discord, Instagram, Google, Mercado Pago): no te rindas ni le pidas al usuario que lo haga y vuelva a escribir. Corre `node "<browser-ctl>" wait-login [tabId]`: le avisa al celular y espera hasta 8 min. Con `SESION_LISTA` sigues la tarea; con `SIN_SESION` dile en una línea qué falta.

## WhatsApp: enviar bien (2026-11-26) — Sesión con Claude 2026-11-26
- Enviar en WhatsApp es UNA sola vez: escribe con type (sin --enter), verifica con snapshot que el borrador aparece 1 vez, luego clic en Enviar. Si al leer el chat no aparece, espera 3 s y vuelve a leer; nunca reescribas ni reenvíes.
- Los refs de WhatsApp cambian a cada rato: toma el snapshot y usa el ref en el mismo paso; pasa siempre el tabId de WhatsApp a type/click, si no apunta a la pestaña activa.
- Antes de escribir confirma que el cuadro dice "Escribir un mensaje para <chat correcto>". wa-chat prefiere el nombre exacto; con un nombre corto o ambiguo revisa el encabezado antes de escribir.
- Textos de varias líneas: type los pega con sus saltos de línea (desde 2026-11-26). No mandes línea por línea.
- wa-chat corta cada mensaje a 600 caracteres: para un mensaje largo, clic en Leer más y lee el TEXTO VISIBLE del snapshot.
- Los clics por script no abren chats de la lista de WhatsApp; para abrir un chat usa wa-chat "Nombre".
- Chat propio del usuario para pruebas: el grupo A (solo él). Probar ahí antes de enviar algo nuevo a otras personas.

## WhatsApp: chats largos (2026-11-26) — Sesión con Claude 2026-11-26
- El TEXTO VISIBLE del snapshot se corta a 7000 caracteres: en un chat largo el borrador puede no aparecer ahí. Para confirmar que hay borrador mira que exista el botón Enviar en el cuadro del chat correcto, y después de enviar verifica con wa-chat que el mensaje salió 1 vez y completo.

## Más comandos (antes estaban en las instrucciones fijas de Corvy)

- Abrir el navegador si está cerrado: `launch [url]` (se abre y conecta la extensión solo).
- WhatsApp Web: `wa-unread` y `wa-chat "<nombre>"` (abre WhatsApp si no estaba y espera). Enviar SOLO con `wa-send "<chat>" "<texto>"`: abre el chat, verifica el encabezado y envía en un paso. `ENVIADO` = listo, no lo repitas ni releas el chat; `NO_ENVIADO` = avisa sin reintentar (si calza con varios chats, pregunta cuál); `SIN_CONFIRMAR` = lo mandó pero no se ve en el chat: dilo así, no digas que se envió ni lo repitas. No uses `eval` en WhatsApp (su CSP lo bloquea).
- Notas de voz: abre el chat con `wa-chat` y usa `wa-audios <n>`; baja las últimas n a Descargas y devuelve `[ARCHIVO: ruta]`. Quedan marcadas como escuchadas: úsalo solo si el usuario pidió revisar o bajar audios.
- Videos en lote, en segundo plano (yt-dlp + ffmpeg + OCR + voz, sin robar el foco): `video-batch --profile <url_perfil> --limit 10`, `video-batch <url1> <url2>` o `video <url>`.
- Mostrar un cambio visual: `screenshot [tabId]` devuelve `[ARCHIVO: ruta.png]` para pegar en la respuesta.
- Antes y después al editar una interfaz abierta: `before [url_o_tabId]`, aplica los cambios en el código y luego `after [tabId]`. Revisa la imagen lado a lado; si `ESTADO_COMPARACION` dice `AUTO_CORREGIR`, corrige lo indicado y repite `after` hasta que diga OK. Entrega la línea `[ARCHIVO: ruta_antes_despues.jpg]`.
- Elegir videos u opciones con imagen: `yt-videos` (o `yt-videos N --query texto`) y copia tal cual sus líneas `[OPCION]`; el panel las muestra como tarjetas. Si piden uno al azar o tu recomendación, márcalo `[OPCION*]` y no lo reproduzcas hasta que confirme.
