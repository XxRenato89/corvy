---
name: corvy
description: Corvy (panel corvyOS) — enviar avisos o archivos al teléfono del usuario. Activar SOLO cuando el usuario mencione Corvy o pida mandarle algo al teléfono.
---

# Corvy (`corvy`)

Corvy es el asistente personal del usuario. Su interfaz es el panel **corvyOS** (PC en `http://127.0.0.1:4322` y app Android por Tailscale). Ya no usa Telegram.

Proyecto: `$env:CORVY_DIR`

## Mandar algo al teléfono del usuario
Los avisos y archivos llegan al **buzón** del panel (campana arriba a la derecha).

```powershell
# Aviso de texto
node "$env:CORVY_DIR\src\notifications\cli.js" text "Listo el informe de redes"

# Archivo descargable (si está fuera de Escritorio/Documentos/Descargas se copia a files\Subidas)
node "$env:CORVY_DIR\src\notifications\cli.js" file "C:\ruta\archivo.pdf" "Informe final"
```

## Estado del PC en una línea
```powershell
node "$env:CORVY_DIR\src\pc\pc.js" [sys|gpu|top]
```

## Reglas
- Nunca escribas en `data\config.json` ni muestres su contenido: tiene el token del panel.
- No mandes rutas como texto al usuario: usa `cli.js file`.
