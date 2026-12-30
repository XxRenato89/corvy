---
name: documents
description: Leer, resumir, buscar dentro, convertir, crear o editar documentos Office (PDF, Word, Excel, PowerPoint, ODT, ODP, ODS, CSV) con LibreOffice; unir, dividir, numerar, comprimir, firmar o proteger PDF, y hacer cartas o documentos en serie desde una lista. Usar siempre que el pedido involucre un documento.
---

> Si el documento es para un negocio con ficha (`node "$env:CORVY_DIR\src\brand\brand.js" show "<negocio>"`), usa su color en `accent` y sus datos de contacto.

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
  - Layouts extra (`section`, `quote`, `stat`, `timeline`, `comparison`, `image`) y el flujo de mejora/rediseño: skill `presentations`.
- **Excel (`.xlsx`, `.ods` o `.pdf`)**:
  - `node "$env:CORVY_DIR\src\documents\office.js" create-xlsx --spec "<spec.json>" --out "<salida.xlsx>"`
  - Campos del JSON: `{ accent, sheets: [{ name, headers, rows, widths }] }` (acepta números, texto y fórmulas reales como `"=SUM(B2:B10)"`).

## Editar y convertir archivos Office existentes (LibreOffice)
- **Inspeccionar** slides, títulos, hojas o fuentes: `node "$env:CORVY_DIR\src\documents\office.js" inspect "<archivo>"`
- **Reemplazar texto** sin romper formato (guarda copia `-editado`): `node "$env:CORVY_DIR\src\documents\office.js" replace "<archivo>" --map '{"viejo":"nuevo"}' [--out "<salida>"]`
- **Corregir fuentes / tildes** en todo el documento o presentación: `node "$env:CORVY_DIR\src\documents\office.js" fix-fonts "<archivo>" --font "Segoe UI" [--from "Open Sans,Open Sans Light"] [--out "<salida>"]`
- **Agregar diapositivas** a un `.pptx`/`.odp` existente: `node "$env:CORVY_DIR\src\documents\office.js" append-slides "<archivo.pptx>" --spec "<slides.json>" [--out "<salida.pptx>"]`
- **Convertir formatos** (`pdf`, `docx`, `odt`, `pptx`, `odp`, `xlsx`, `ods`, `csv`, `html`, `txt`): `node "$env:CORVY_DIR\src\documents\office.js" convert "<entrada>" pdf [--out "<salida.pdf>"]`

## PDF
`node "$env:CORVY_DIR\src\documents\pdf.js"` (no escribas Python para esto):
- Unir, elegir o quitar páginas: `join "<salida.pdf>" "<a.pdf>:1-3,5" "<b.pdf>" [--skip "BORRADOR"] [--number]`. `--skip` quita las páginas que contienen ese texto. `-1` es la última.
- Cambiar uno: `edit "<entrada>" "<salida>" [--number] [--compress] [--rotate 90] [--watermark "COPIA"] [--pages 1-3] [--lock <clave>] [--password <clave> --unlock]`
- Poner una firma o timbre (imagen): `edit … --image firma.png --at 60,85,25 --pages -1` (x, y y ancho en % de la hoja). Solo con la imagen que dé el usuario.
- Separar: `split "<entrada>" "<carpeta>" [--groups "1-3;4-6"]` · A imágenes: `images "<entrada>" "<carpeta>"` · Fotos a PDF: `from-images "<salida>" foto1.jpg foto2.jpg`
- Responde con el inicio de cada página: revísalo. Si firmaste o marcaste, mira la página con `images`.

## Documentos en serie (cartas, certificados, contratos)
`node "$env:CORVY_DIR\src\documents\letters.js" --template "<plantilla.docx | spec.json>" --data "<lista.csv|xlsx>" --out "<carpeta>" [--name "carta-{{nombre}}"] [--pdf "<todas.pdf>"]`
- La plantilla lleva `{{columna}}`; con formato: `{{monto|pesos}}`, `{{vence|fecha}}`, `{{nombre|mayusculas}}`. `spec.json` usa los campos de `create-docx`.
- El PDF sale de los mismos Word. Nunca escribas el PDF aparte: se pierden tildes y no calza.
- Avisa si a alguien le falta un dato, antes de crear nada.

## Reglas
- Nunca sobrescribas el original salvo que el usuario lo pida de forma explícita: guarda una copia con sufijo (`-editado`, `-mejorado`, `-resumen`).
- Guarda los documentos en `Downloads\Corvy\Documentos` (o donde indique el usuario) y entrégalos siempre con `[ARCHIVO: ruta]` en una línea aparte (el panel los abre directo en el visor integrado con soporte de LibreOffice).
- Si el documento está protegido o es una imagen escaneada sin texto, dilo en una frase.
