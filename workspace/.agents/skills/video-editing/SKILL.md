---
name: video-editing
description: Editar videos y audio sin abrir programas - recortar, pasar a vertical para Instagram, TikTok o Reels, poner texto, subtítulos automáticos, música, unir clips, hacer GIF, sacar el audio, cambiar velocidad o bajar el peso para WhatsApp. Úsala siempre que pidan algo sobre un video o clip.
---

# Editar video

`node "$env:CORVY_DIR\src\media\video.js"` hace todo en un solo comando. No escribas filtros de ffmpeg a mano: es más lento y falla.

| Pedido | Comando |
|---|---|
| Clip vertical con texto | `edit a.mp4 reel.mp4 --from 5 --to 15 --vertical --text "Oferta"` |
| Subtítulos automáticos | `edit a.mp4 b.mp4 --subs auto` (deja también el `.srt`) |
| Corregir subtítulos | edita el `.srt` y repite con `--subs archivo.srt` |
| Música de fondo | `--music pista.mp3 [--music-volume 0.2]`; sin la voz original: `--mute` |
| Que pese menos | `--max-mb 15` (WhatsApp) |
| Velocidad | `--speed 1.5` |
| Unir | `join final.mp4 a.mp4 b.mp4` |
| GIF | `gif a.mp4 b.gif --from 2 --to 6` |
| Solo el audio | `audio a.mp4 b.mp3` |
| Duración y tamaño | `info a.mp4` |

- Las opciones de `edit` se combinan en una sola llamada. Tiempos: `90`, `1:30` o `0:01:30`.
- `--vertical` (1080x1920) y `--square` muestran el video completo sobre un fondo difuminado; `--fill` llena la pantalla recortando los lados: úsalo si lo importante está al centro.
- `--text-at top|center|bottom`. Ya evita las zonas que tapan los botones de Instagram y TikTok.
- El original nunca se toca: la salida es otro archivo.

## Antes de entregar
Abre la imagen `vista` del resultado (3 cuadros): que el texto se lea y no tape nada importante. En subtítulos automáticos lee el `.srt` y corrige nombres propios.

Para videos de demostración de una web: skill `demo-recording`. Para trabajar en un programa abierto: `creative-apps`.
