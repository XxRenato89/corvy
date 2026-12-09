---
name: entregables
description: Preparar entregables para clientes (informe de avance, Excel de datos, PDF con capturas) con un formato fijo y listo para enviar. Úsala cuando el usuario diga "mándale/prepárale al cliente…", "hazme el informe" o "pásalo a Excel".
---

# Entregables para clientes (enseñado por Claude, 2026-11-30)

Delegar: `node "$env:CORVY_DIR\src\ai\agents.js" entregables "<cliente>, <tema>, datos en <ruta>"`.

## Formato fijo (siempre igual, para que el cliente lo reconozca)
1. Portada: cliente · proyecto · fecha · versión.
2. Resumen en 3-5 puntos: qué se hizo, qué resultado, qué falta.
3. Detalle: tabla o capturas (celular y PC con `qa-web.js shots`).
4. Próximos pasos y qué se necesita del cliente.
5. Links: sitio publicado, vista previa.

## Formatos
- Word / Presentaciones / Excel: usa `node "$env:CORVY_DIR\src\documents\office.js"` (`create-docx`, `create-pptx`, `create-xlsx`, `convert`) con LibreOffice siguiendo la skill `documentos`.
- PDF: desde DOCX/PPTX/XLSX con `office.js convert "<archivo>" pdf`, o desde HTML con `office.js create-docx --html "<archivo.html>" --out "<salida.pdf>"`.
- Guardar en `Downloads\Corvy\Entregables\<cliente>\<AAAA-MM-DD>-<tema>.<ext>`.

## Reglas
- Cifras solo de datos reales (archivos de scraping, QA, la base). Nada inventado ni "de referencia".
- Nunca envíes el entregable: muéstralo con `[ARCHIVO: ruta]` y el usuario decide.
- Sin datos personales de terceros que el cliente no deba ver.
