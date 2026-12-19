---
name: documentos
description: Leer, resumir, buscar dentro, convertir, crear o editar documentos Office (PDF, Word, Excel, PowerPoint, ODT, ODP, ODS, CSV) con LibreOffice. Usar siempre que el pedido involucre un documento.
---

# Documentos (con LibreOffice)

## Leer o resumir (barato: texto local, sin abrir binarios)
1. Si no sabes la ruta: `node "$env:CORVY_DIR\src\documents\find.js" "palabras del nombre"`.
2. Mira el tamaño y los títulos primero: `node "$env:CORVY_DIR\src\documents\doc.js" "<ruta>" --info`.
3. Lee el texto: `node "$env:CORVY_DIR\src\documents\doc.js" "<ruta>"` (30.000 letras por vez; usa MarkItDown o LibreOffice como respaldo automático).
   - Para estructura exacta de slides/hojas/fuentes en Office: `node "$env:CORVY_DIR\src\documents\office.js" inspect "<ruta>"`.
   - Nunca uses `read_file` directo sobre un `.pdf`, `.docx`, `.xlsx` o `.pptx`: gasta muchos más tokens.
4. Resumen: 3 a 6 viñetas "•" con lo importante (fechas, cifras, entregables, decisiones). Sin relleno.

## Crear archivos Office con LibreOffice (herramienta principal)
Usa `node "$env:CORVY_DIR\src\documents\office.js"` (detecta LibreOffice automáticamente y corre con perfil aislado, sin bloquear ventanas abiertas ni romper tildes/ñ):

- **Word (`.docx`, `.odt` o `.pdf`)**:
  - Desde JSON estructurado: `node "$env:CORVY_DIR\src\documents\office.js" create-docx --spec "<spec.json>" --out "<salida.docx>"`
    - Campos del JSON: `{ title, subtitle, author, date, font, accent, sections: [{ heading, level, paragraphs, bullets, numbered, callout, pageBreak, table: { headers, rows } }] }`
  - Desde HTML o Markdown: `create-docx --html "<entrada.html>" --out "<salida.docx>"` o `--md "<entrada.md>" --out "<salida.docx>"`.
- **PowerPoint (`.pptx`, `.odp` o `.pdf`)**:
  - `node "$env:CORVY_DIR\src\documents\office.js" create-pptx --spec "<spec.json>" --out "<salida.pptx>"`
  - Campos del JSON: `{ title, subtitle, author, date, theme: { bg, surface, accent, text, muted, font }, slides: [{ layout, title, subtitle, bullets, paragraphs, columns: [{ title, bullets }], table: { headers, rows }, notes }] }`
  - Usa `Segoe UI` por defecto para que tildes y `ñ` se vean bien en Windows, LibreOffice y PowerPoint.
  - Layouts extra (`section`, `quote`, `stat`, `timeline`, `comparison`, `image`) y el flujo de mejora/rediseño: skill `presentaciones`.
- **Excel (`.xlsx`, `.ods` o `.pdf`)**:
  - `node "$env:CORVY_DIR\src\documents\office.js" create-xlsx --spec "<spec.json>" --out "<salida.xlsx>"`
  - Campos del JSON: `{ accent, sheets: [{ name, headers, rows, widths }] }` (acepta números, texto y fórmulas reales como `"=SUM(B2:B10)"`).

## Editar y convertir archivos Office existentes (LibreOffice)
- **Inspeccionar** slides, títulos, hojas o fuentes: `node "$env:CORVY_DIR\src\documents\office.js" inspect "<archivo>"`
- **Reemplazar texto** sin romper formato (guarda copia `-editado`): `node "$env:CORVY_DIR\src\documents\office.js" replace "<archivo>" --map '{"viejo":"nuevo"}' [--out "<salida>"]`
- **Corregir fuentes / tildes** en todo el documento o presentación: `node "$env:CORVY_DIR\src\documents\office.js" fix-fonts "<archivo>" --font "Segoe UI" [--from "Open Sans,Open Sans Light"] [--out "<salida>"]`
- **Agregar diapositivas** a un `.pptx`/`.odp` existente: `node "$env:CORVY_DIR\src\documents\office.js" append-slides "<archivo.pptx>" --spec "<slides.json>" [--out "<salida.pptx>"]`
- **Convertir formatos** (`pdf`, `docx`, `odt`, `pptx`, `odp`, `xlsx`, `ods`, `csv`, `html`, `txt`): `node "$env:CORVY_DIR\src\documents\office.js" convert "<entrada>" pdf [--out "<salida.pdf>"]`

## Reglas
- Nunca sobrescribas el original salvo que el usuario lo pida de forma explícita: guarda una copia con sufijo (`-editado`, `-mejorado`, `-resumen`).
- Guarda los documentos en `Downloads\Corvy\Documentos` (o donde indique el usuario) y entrégalos siempre con `[ARCHIVO: ruta]` en una línea aparte (el panel los abre directo en el visor integrado con soporte de LibreOffice).
- Si el documento está protegido o es una imagen escaneada sin texto, dilo en una frase.
