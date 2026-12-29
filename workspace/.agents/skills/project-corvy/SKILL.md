---
name: project-corvy
description: El propio código de Corvy y su panel corvyOS (web/src). Estructura, estilo del panel, voz, monitores y modo ausente. Leer antes de tocarlo.
---

# Corvy

Carpeta: `$env:CORVY_DIR`

## Estructura
- data/{chats,doccache}, extension, files/{Capturas,Documentos,Escaneos,Imagenes,Notas de voz,Práctica,Resumenes,Subidas,...}, mobile, skill, src/{academic,agenda,ai,browser,documents,media,meetings,notifications,pc,projects,server}, tools, tray, web/src, workspace.
- Backend en CommonJS sin transpilador; panel en Vue 3 + Vite + Tailwind + lucide-vue-next (ESM, alias "@/").
- Autotests al final de cada módulo con `if (require.main === module)`; `npm test` los corre todos.
- Antes de agregar una skill, confirma que no haya sesiones agy trabajando: agregarla las reinicia.

## Panel corvyOS (web/src)
- Usa tokens de Tailwind (bg-surface, bg-surface-2, bg-soft, bg-primary, text-foreground, text-muted-foreground, border-border, text-bad, text-2xs), no valores como bg-[var(--surface)].
- Acciones repetidas: icono de lucide-vue-next dentro de ui/Button (size icon o iconSm), siempre con aria-label y title.
- Nunca altos fijos como h-[calc(100dvh-160px)] ni min-h grandes; una vista de pantalla completa usa flex-1 min-h-0, se agrega a fillsScreen en App.vue y solo su lista interna hace scroll.
- Texto dinámico (comandos, rutas, archivos, URLs) lleva min-w-0 con truncate o [overflow-wrap:anywhere]; los desplegables flotan con absolute y no empujan el contenido.
- Escala de texto: text-3xs 10, text-2xs 11, text-xs 12, text-ui 13, text-sm 14, text-md 15, text-base 16, text-lg 18, text-xl 20, text-h3 22, text-2xl 24, text-h2 26, text-h1 28, text-hero 32; cifras con font-mono tabular-nums. Un token nuevo de texto se agrega también en lib/utils.js para que cn no lo borre.
- Antes de entregar un cambio visual, comprueba que no haya desborde a 320, 360, 412, 768 y 1366 px.

## Voz, monitores y modo ausente
- Dictado: el texto aparece en vivo; se toca para empezar y para terminar. Si el reconocedor se apaga en un silencio se relanza solo. No cambiarlo por grabar y transcribir al final salvo como respaldo.
- Monitores: para apagar uno solo usa actions.js pc.monitor con id 1 o 2; el 1 usa DDC y el 2 se quita del escritorio de Windows porque no tiene DDC.
- Modo ausente automático: 60 minutos sin actividad; no bajarlo sin que el usuario lo pida.

## Modelos de respaldo y WhatsApp (2026-11-26) — Sesión con Claude 2026-11-26
- OpenCode es respaldo con navegador (browser:true en data/model-ladder.json, que manda sobre ladder.js): usa browser-ctl desde su terminal con OPENCODE_NOTE (src/server/app/prompt.js).
- Modelos gratis de OpenCode cambian seguido y comparten un solo cupo: si uno dice usage limit reached, opencode.js salta los demás gratis y pasa a OpenRouter. Probarlos con oc.run(m, "Responde solo: OK") antes de culpar al código.
- OpenCode reintenta callado sin cupo: run() usa --print-logs y corta al ver usage limit/credits (ignorando errores del título, agent=title). Un modelo sin un solo evento en 90 s (IDLE_MS) se descarta.
- OpenRouter sin crédito: OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX=6000, si no rechaza el pedido (requires more credits). Plan gratis: 50 pedidos/día; cada paso cuenta.
- opencode.run va con OPENCODE_DISABLE_CLAUDE_CODE=1 y snapshot:false (sin skills de ~/.claude ni copia git): ~10 mil tokens y 1-1,5 s menos por llamada.
- El botón Detener del panel para también opencode: opencode.stop(chatId), y runFallback no salta al siguiente modelo si el chat se detuvo.
- Extensión type: no lanzar un input extra después de execCommand (duplicaba en WhatsApp); varias líneas van como paste. wa-chat prefiere nombre exacto. Cambios en extension/ exigen recargar la extensión en chrome://extensions.
