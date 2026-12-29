---
name: images
description: Quitar o cambiar el fondo de una foto, crear códigos QR, y achicar y optimizar imágenes para webs y apps (tamaño, peso, WebP) cuidando la CPU. Úsala cuando pidan sacar el fondo, un QR, cuando una web carga lento, el QA marca imágenes PESADAS o el usuario pide "optimiza las fotos".
---

# Quitar o cambiar el fondo
`node "$env:CORVY_DIR\src\media\cutout.js" "<foto>" "<salida.png>" [--trim] [--background "#ffffff" | "<fondo.jpg>"]`
Corre en este PC, sin subir la foto. Funciona con personas, productos, animales y logos. Si responde `REVISAR`, abre el resultado y dilo. `--trim` ajusta al objeto.

# Código QR
`node "$env:CORVY_DIR\src\tools\qr.js" "<salida.png|svg|pdf>" "<enlace>" [--color "#0f172a"]`
- WiFi: `--wifi "<red>" --password "<clave>"` · WhatsApp: `--whatsapp 56912345678 --message "Hola"`
- Ya lo lee de vuelta para comprobarlo. Para imprimir en grande usa `.svg` o `.pdf`. No uses servicios web de QR.

# Imágenes para la web (enseñado por Claude, 2026-11-30)

Herramienta: `node "$env:CORVY_DIR\src\tools\img-opt.js" <carpeta> [--width 1600] [--quality 80] [--webp] [--out carpeta] [--dry]`
- Usa el ffmpeg de Corvy, una imagen a la vez y con prioridad baja (el usuario juega mientras Corvy trabaja).
- Sin `--out` reemplaza el archivo solo si quedó más liviano; nunca lo empeora.

## Tamaños recomendados
| Uso | Ancho |
|---|---|
| Portada / hero | 1600-1920 |
| Galería, ficha | 1200-1600 |
| Tarjetas, miniaturas | 800 |
| Avatares | 240 |
| Logos e íconos | PNG/SVG al doble de lo que se muestran (un logo de 40 px no debe pesar 1 MB) |

## Flujo
1. `--dry` (cuánto pesa) → aplicar → `qa-web.js links` para confirmar que nada quedó roto.
2. `--webp` ahorra más, pero cambia la extensión: solo si vas a actualizar las rutas en el código.
3. Next.js: `next/image` ya optimiza al servir; igual conviene no subir originales de 5 MB al repo.
4. Para logos PNG enormes, lo mejor es pedir el SVG o exportarlos al tamaño real.
