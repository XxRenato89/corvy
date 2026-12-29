---
name: monitoring
description: Vigilar páginas y avisar solo cuando cambian (precio de un producto, reseñas o anuncios nuevos en Airbnb, catálogo de una tienda, si una web se cayó). Úsala cuando el usuario diga "avísame si…", "vigila…" o "revisa cada día…".
---

# Monitoreo (enseñado por Claude, 2026-11-30)

Herramienta: `$w = "$env:CORVY_DIR\src\tools\watch.js"`

| Vigilar | Comando |
|---|---|
| Web caída o lenta | `node $w add mi-web https://sitio.cl --mode status` |
| Anuncio de Airbnb (nota, n° reseñas, fotos, título) | `node $w add depto-x <id o url> --mode airbnb` |
| Precio/stock de un producto (JSON-LD) | `node $w add polera https://tienda.cl/p --mode product` |
| Catálogo Shopify (productos nuevos o precios) | `node $w add competencia https://tienda.com --mode shopify` |
| Cualquier otra página (último recurso) | `--mode page` (avisa con cualquier cambio de texto) |

- `check [nombre]` revisa ya; `list`; `remove <nombre>`.
- Corvy revisa todo solo una vez al día desde las 09:00 (no mientras el usuario juega) y manda "Cambio detectado" al celular con antes → ahora. No hace falta programar nada.
- Para un perfil de Airbnb completo (anuncios nuevos): vigila cada anuncio con `--mode airbnb` y, para detectar anuncios nuevos, Hunter Corvy (`hunter`) saca la lista de vez en cuando.
- Responde en 2-3 líneas qué quedó vigilado y su valor actual.
