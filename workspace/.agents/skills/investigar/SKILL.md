---
name: investigar
description: Buscar información actual en internet (noticias, precios, versiones, tutoriales) con pocas búsquedas y citando fuentes.
---

# Investigar

1. Una búsqueda con search_web bien formulada (en inglés si el tema es técnico). Una segunda solo si la primera no alcanza.
2. Abre con read_url_content como máximo 2 páginas, las más confiables (sitio oficial, documentación, medios conocidos).
3. Responde con lo encontrado en 2 a 5 líneas y termina con las URL usadas.
4. Si las fuentes no coinciden, dilo. Si no encontraste nada fiable, dilo; no completes con suposiciones.
5. Para una investigación larga o comparativa, delega: `node "$env:CORVY_DIR\src\ai\ask.js" research "pregunta autocontenida"`.
