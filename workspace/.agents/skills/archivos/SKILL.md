---
name: archivos
description: Encontrar, entregar, ordenar, comprimir o mover archivos y carpetas del usuario.
---

# Archivos

- Buscar por nombre (rápido, sin recorrer a mano): `node "$env:CORVY_DIR\src\documents\find.js" "palabras"`. Devuelve hasta 8 rutas, la mejor primero.
- Si no aparece, busca por contenido con grep_search dentro de la carpeta más probable (Proyectos: Inacap, Chambas, Apps y Web, Documentos e Ideas). No recorras todo el disco.
- Entregar: una línea `[ARCHIVO: ruta_absoluta]` por archivo. Nunca escribas la ruta como texto.
- Varios candidatos: lista los nombres (sin rutas) y pregunta cuál, salvo que uno sea claramente el pedido.
- Comprimir: `Compress-Archive -Path <origen> -DestinationPath "$env:CORVY_DIR\files\Documentos\nombre.zip" -Force` y entrega el zip.
- Mover, renombrar o borrar: confirma antes salvo orden explícita en el mensaje. Borrar = Papelera, nunca permanente.
