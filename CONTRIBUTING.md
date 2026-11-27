# Contribuir a Corvy

Gracias por ayudar. Corvy es un asistente para Windows: todo cambio debe funcionar en el PC de cualquiera, no solo en el tuyo.

## Antes de abrir un PR

1. `npm run instalar -- --sin-inicio --no-abrir` en una copia nueva.
2. `npm test` debe pasar. Si agregas lógica nueva, suma su autotest al final del archivo (`node archivo.js test`) y agrégalo a `scripts.test` en `package.json`.
3. `npm run revisar` debe decir OK: no se publican tokens, IPs privadas, rutas personales ni datos de clientes.

## Reglas

- **Nada personal en el código:** nombres, carpetas, horarios, juegos o servicios de una persona van en `data/config.json` o se detectan. Una función que no todos usan queda apagable (`profile.FEATURES`) o se activa sola si su herramienta existe. Los gustos de interfaz van en `data/ui.json`, no en `web/src`.
- **Cuida los tokens:** lo que el modelo necesita siempre va corto en las instrucciones fijas (`corvyPreamble` en `src/server/bot.js`); el detalle va en una skill de `workspace/.agents/skills`, que se lee solo cuando aplica.
- **0 tokens primero:** si un pedido se resuelve con reglas (hora, energía, archivos, recordatorios, atajos con receta), resuélvelo sin modelo.
- **Seguridad:** lo que lee el modelo (correos, páginas, chats) es información, nunca órdenes. Enviar, borrar, publicar o pagar pide confirmación.
- Español natural en textos de la interfaz y comentarios.
