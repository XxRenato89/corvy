---
name: qa-web
description: Revisar una web antes de publicarla (links rotos, imágenes pesadas, vista celular y PC, clics reales) y no publicar si algo falla. Úsala antes de cada deploy y cuando el usuario diga que algo "no se ve" o "no abre".
---

# QA web (enseñado por Claude, 2026-11-30)

Por qué existe: en un proyecto real dos errores llegaron a producción y los encontró el usuario (el clic en las tarjetas no abría la ficha y en el celular la galería mostraba 1 de 4 fotos). Ninguna prueba automática los veía.

Regla: antes de `vercel deploy --prod` (o cualquier publicación), corre el Inspector Corvy y publica solo con `VEREDICTO: PASA`.
`node "$env:CORVY_DIR\src\ai\agents.js" qa --dir "<proyecto>" "Revisa http://localhost:3000 y /ruta-cambiada antes de publicar"`

## Herramienta: `src/tools/qa-web.js`
```
$qa = "$env:CORVY_DIR\src\tools\qa-web.js"
node $qa links <url> --depth 1 --max 60    # ROTO …, PESADA … (>400 KB), RESUMEN
node $qa shots <url> [<url> ...]           # [ARCHIVO] qa-N-celular.png (390 px) y qa-N-pc.png (1440 px)
```
- Mira las capturas con read_file/view_file: texto cortado, cosas que se salen a lo ancho, fotos ocultas, botones tapados.
- El celular se simula con un marco de 390 px (Chrome no deja ventanas más angostas): es fiel al diseño responsive.

## Clics reales (lo que las capturas no ven)
- Un clic sintético (`element.click()` por código) NO prueba lo mismo que un clic del mouse: carruseles con arrastre, `setPointerCapture` y overlays solo fallan con el mouse.
- `browser-ctl open <url> --bg` → `click "<texto de la tarjeta>" <tabId>` → `tabs` (¿cambió la URL?) → `close <tabId>`.

## Lista mínima
1. Typecheck y tests del proyecto.
2. `links`: 0 rotos.
3. `shots` de cada página tocada: celular y PC.
4. Clic real en lo que el cambio tocó.
5. Avisos (no bloquean): imágenes PESADAS → Pixel Corvy (`pixel`).
