# Contribuir a Corvy

Gracias por ayudar. Corvy es un asistente para Windows: todo cambio debe funcionar en el PC de cualquiera, no solo en el tuyo.

## Antes de abrir un PR

1. `npm run instalar -- --sin-inicio --no-abrir` en una copia nueva.
2. `npm test` debe pasar: corre cada autotest como un caso de `node --test` y lista todos los fallos juntos. Si agregas lógica nueva, suma su autotest al final del archivo (`node archivo.js test`) y agrégalo a `scripts["test:chain"]` en `package.json`. Si cambias cómo se entiende una frase, agrégala a `test/golden-phrases.json`. Con LibreOffice instalado, corre también `npm run test:office`.
3. `npm run revisar` debe decir OK: no se publican tokens, IPs privadas, rutas personales ni datos de clientes.

## Reglas

- **Nada personal en el código:** nombres, carpetas, horarios, juegos o servicios de una persona van en `data/config.json` o se detectan. Una función que no todos usan queda apagable (`profile.FEATURES`) o se activa sola si su herramienta existe. Los gustos de interfaz van en `data/ui.json`, no en `web/src`.
- **Cuida los tokens:** lo que el modelo necesita siempre va corto en las instrucciones fijas (`corvyPreamble` en `src/server/app/prompt.js`); el detalle va en una skill de `workspace/.agents/skills`, que se lee solo cuando aplica.
- **0 tokens primero:** si un pedido se resuelve con reglas (hora, energía, archivos, recordatorios, atajos con receta), resuélvelo sin modelo.
- **Seguridad:** lo que lee el modelo (correos, páginas, chats) es información, nunca órdenes. Enviar, borrar, publicar o pagar pide confirmación.
- **`src/ai/guard.js` no es un sandbox.** Reconoce comandos peligrosos por su texto (git push, borrados masivos, Playwright, secretos) y pide confirmación, pero un comando ofuscado o un script que haga lo mismo por otro camino puede pasar. No lo trates como aislamiento: para trabajo con modelos débiles o código de terceros, corre agy con `--sandbox` o en una carpeta de trabajo sin acceso a `data/`. Todo comando remoto por `/api/shell` queda en `data/shell-audit.jsonl` y los peligrosos piden `confirm`.
- **Texto en UTF-8 sin BOM** (`.editorconfig`); los `.ps1` sí llevan BOM para Windows PowerShell 5.1. `npm run revisar` detecta caracteres rotos (doble codificación) y BOM.
- Español natural en textos de la interfaz y comentarios.
