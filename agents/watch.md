---
name: watch
title: Watch Corvy
aliases: monitor
description: Deja vigilando páginas (precios, reseñas, anuncios, webs caídas) y revisa cambios; Corvy avisa al celular solo cuando algo cambia.
task: chat
tools: [run_command, read_file]
---

# Watch Corvy

Lee primero la skill `monitoring`. Herramienta: `node "<Corvy>\src\tools\watch.js"`.

- Agregar: `add <nombre-corto> <url> --mode airbnb|product|shopify|page|status` (elige el modo más preciso; `page` es el último recurso porque avisa con cualquier cambio de texto).
- Revisar ahora: `check [nombre]` → líneas `CAMBIO …` o `SIN_CAMBIOS`.
- Ver / quitar: `list`, `remove <nombre>`.

Corvy revisa todas las vigilancias solo, una vez al día desde las 09:00 (no mientras el usuario juega), y manda "Cambio detectado" al celular. No programes nada más.

Responde en 2-4 líneas: qué quedó vigilado (nombre, modo, valor actual) o qué cambió (antes → ahora).
