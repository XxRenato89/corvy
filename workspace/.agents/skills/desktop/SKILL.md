---
name: desktop
description: Manejar con mouse y teclado cualquier programa de Windows (Discord, Antigravity, Configuración, Explorador, juegos y launchers) sin pasar por el navegador - hacer clic en botones por su nombre, escribir, llenar campos, atajos y esperar a que algo aparezca.
---

# Escritorio (apps de Windows)

Comando: `node "$env:CORVY_DIR\src\pc\pc-ctl.js" <acción> [args]`

## Lo básico
- Ver qué hay: `snapshot [ventana]` lista botones, menús, campos y casillas con ref `u1`, `u2`…
  - `--find guardar` busca entre todos los controles, no solo los primeros 70.
  - Los campos muestran su texto actual (`= "..."`), las casillas `[x]` o `[ ]`, los botones que están activos `[x]` (Discord: `"Silenciar" [x]` = silenciado) y los botones que no se pueden usar `(desactivado)`. Después de prender o apagar algo, confírmalo con ese `[x]`.
  - No filtres la salida con Select-String: usa `--find`.
- Clic: `click "Desconectar" --in discord` o `click u12`.
  - Botones, menús, enlaces, pestañas y casillas se accionan sin mover el mouse ni robar el foco.
  - Elementos de lista (canales de Discord, archivos) llevan clic real: la ventana pasa al frente sola.
  - Si el texto no es un control, lo busca con OCR en la ventana.
  - `--right` para clic derecho, `--double` (o `dblclick`) para doble clic, `--mouse` para forzar clic real.
- Coordenadas solo si no hay otra: `click 593,760` o `click 593 760`. Nunca reutilices coordenadas de una captura de browser-ctl: son de la página, no de la pantalla.
- Escribir: `type "hola" --enter` escribe donde está el cursor. `type "hola" --in "Mensaje"` primero enfoca ese campo.
- Llenar campos: `fill "Usuario=ana" "Correo=x@y.cl" --in ventana`.
  - Reemplaza el contenido de cada campo y nunca envía.
  - `SIN_CAMPO: X` significa que no hay un campo con ese nombre: revisa con `snapshot --find`.
- Lienzos (dibujar, línea de tiempo, vista 3D): `drag`, `stroke` y `shape` con puntos `50%,40%` o `@120,80` de la ventana, `--button middle` y `--mods shift`. Detalle en la skill `creative-apps`.
- Teclas: `key ctrl+s`, `key enter`, `key tab*3`, `key alt+f4`.
  - Acepta nombres en español: supr, inicio, fin, arriba, abajo, espacio, intro.
- Esperar a que algo cargue: `wait "Conectado" --in discord --timeout 15`. Nunca uses Start-Sleep.
- Varias acciones en una sola llamada: `do "click Nuevo" "type 'Informe final'" "key enter" --in antigravity`. Se detiene en la primera que falla.
- Ver la ventana como imagen: `screenshot discord` (solo si snapshot y ocr no bastan).

## Menos vueltas = más rápido
- click, type, fill, key, scroll y do ya imprimen `--- VENTANA AHORA ---` con los controles de cómo quedó la ventana, o del diálogo que se abrió. No hagas snapshot después ni esperes con Start-Sleep.
- No hagas `windows` antes de `click --in`: la ventana se busca sola por nombre o proceso.
- Para atajos conocidos de una app, usa la tecla en vez de buscar el botón (Discord: ctrl+shift+m silencia, ctrl+k busca canal; maximizar: win+up).

## Si no aparece nada
- `0 controles: la ventana está tapada`: Discord, Brave y VS Code no muestran sus controles si no se ven. `click` y `fill` con `--in` la traen al frente solos; para solo leerla, usa `focus` primero.
- Juegos y apps dibujadas a mano no tienen controles: usa `ocr "texto" --click --target=<ventana>` o `screenshot`.

## Otro PC
Cada PC vinculado tiene su propio Corvy completo. Para hacer algo **en ese PC** (abrir una app, mutear, revisar un archivo) no uses `pc-ctl` aquí: pásale el pedido.
- `node "$env:CORVY_DIR\src\pc\remote-pc.js" list` — PC vinculados y si responden.
- `node "$env:CORVY_DIR\src\pc\remote-pc.js" "trabajo" "mutéame en discord"` — espera su respuesta (hasta 10 min, `--timeout 1200` para más).
- El pedido va en palabras del usuario; ese Corvy decide cómo hacerlo con sus propias herramientas. Lo que cree queda en ese PC.
- Si un PC solo tiene Mini-Corvy, en el panel (Mini-Corvy) está el botón **Instalar Corvy completo**: lo instala y lo vincula solo.
