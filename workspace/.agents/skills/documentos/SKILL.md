---
name: documentos
description: Leer, resumir, buscar dentro, convertir o crear documentos (PDF, Word, Excel, PowerPoint, CSV). Usar siempre que el pedido involucre el contenido de un documento.
---

# Documentos

## Leer o resumir (barato: texto local, sin abrir binarios)
1. Si no sabes la ruta: `node "$env:CORVY_DIR\src\documents\find.js" "palabras del nombre"`.
2. Mira el tamaño y los títulos primero: `node "...\Corvy\src\documents\doc.js" "<ruta>" --info`.
3. Lee: `node "...\Corvy\src\documents\doc.js" "<ruta>"` (30.000 letras por vez; el final te dice cómo seguir con `--from`).
   - Para un resumen basta la primera parte más los títulos. Lee el resto solo si la pregunta lo exige.
   - Nunca uses view_file/read_file sobre un .pdf, .docx, .xlsx o .pptx: gasta muchos más tokens.
4. Resumen: 3 a 6 viñetas "•" con lo importante (fechas, cifras, entregables, decisiones). Sin relleno.

## Crear o editar
Usa este Python (ya trae python-docx, openpyxl y python-pptx):
`"$env:CORVY_DIR\tools\markitdown-venv\Scripts\python.exe"`

- Escribe el script en un .py dentro de la carpeta de trabajo y ejecútalo; no lo pegues entero en la respuesta.
- Guarda el resultado en `$env:CORVY_DIR\files\Documentos` (o donde el usuario diga) y entrégalo con `[ARCHIVO: ruta]`.
- Word: `docx.Document()`, `add_heading`, `add_paragraph`, `add_table`. Excel: `openpyxl.Workbook()`. PowerPoint: `pptx.Presentation()`.
- Para convertir a PDF un Word u otro Office: `soffice --headless --convert-to pdf` si LibreOffice está instalado.

## Reglas
- Nunca sobrescribas el original: guarda una copia con sufijo (`-editado`, `-resumen`).
- Si el documento está protegido o es una imagen escaneada sin texto, dilo en una frase.
