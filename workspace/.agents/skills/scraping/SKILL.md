---
name: scraping
description: Sacar datos e imágenes de páginas web en lote y rápido (anuncios de Airbnb, catálogos, perfiles, listas de productos), sin recorrer el navegador página por página.
---

# Scraping rápido (enseñado por Claude, 2026-11-30)

Caso real: pasar los 14 anuncios de Airbnb de una anfitriona a una web de arriendos (títulos, fotos, nota, comodidades, descripción, reseñas y fotos de los huéspedes) tomó minutos y no horas, por seguir estas reglas.

## Regla de oro: primero el atajo, el navegador al final

Elige el PRIMER camino de esta lista que funcione (cada uno es ~10 veces más rápido que el siguiente):

1. **API pública del sitio** (JSON directo): tiendas Shopify (`shopify`), WooCommerce (`woo`). Un catálogo entero en 1-5 s.
2. **Datos incrustados en el HTML** (`airbnb`, `product`, `page --key`): JSON-LD, `og:*` y el JSON de la app. ~1-2 s por página, sin pestañas.
3. **Lista de URL sin navegador**: `sitemap --match` (todas las fichas del sitio) o `links --match` (las de una página).
4. **Navegador solo para lo que se arma con JavaScript** (reseñas, perfiles, "mostrar más", sitios con login): `open --bg` + `scroll` + `query`. Nunca `snapshot` + clic página por página.

Además:
- **Pide datos compactos** (líneas `campo | campo` o JSON a archivo). Lo que no necesitas no lo traigas: cada carácter devuelto cuesta tokens.
- **Todo a archivo** (`--out datos.json`) y genera el código desde ahí con un script; nunca copies a mano decenas de datos.
- **Imágenes al proyecto** con `images` (no enlaces la CDN ajena: cambia o bloquea). Airbnb: `--width 960` fotos, `--width 240` avatares.
- **No inventes nada**: lo que no viene (precio sin fechas, reseña sin foto) queda vacío y lo dices. Nunca valores "de referencia".
- **Sé amable con el sitio**: los comandos ya pausan entre páginas y reintentan una vez si responde 429. Si ves `AVISO: resultado PARCIAL`, no insistas en bucle: completa por otro camino (ej. `sitemap` + `product`).

## Herramienta (Node, sin dependencias)

```
$s = "$env:CORVY_DIR\src\browser\scrape.js"
node $s shopify <tienda> --out catalogo.json              # todos los productos: título, precio, variantes, fotos, descripción
node $s woo <tienda> --out catalogo.json                  # igual, para WooCommerce (Store API)
node $s product <url> [<url> ...] --out productos.json    # cualquier tienda con JSON-LD (Tiendanube, MercadoLibre, Falabella, Woo, Shopify...)
node $s airbnb <id|url> [<id> ...] --out anuncios.json    # título, resumen, descripción, nota, n° reseñas, huéspedes, comodidades, fotos
node $s sitemap <sitio> --match /products/ [--limit 500]  # todas las URL que el sitio declara, filtradas
node $s links <url> --match /rooms/                       # links de una página (si el HTML los trae)
node $s page <url> [--key claveJSON ...]                  # todo lo crudo: título, meta/og, JSON-LD, imágenes y JSON por clave
node $s images <carpeta> <url ...|lista.txt> [--prefix depto-123] [--width 960]
node $s selftest
```

- `--key` saca cualquier valor JSON que la página traiga como `"clave": {...}`. Para descubrir claves: `page <url> --out x.json`, busca en el HTML un texto que ves en pantalla y mira la clave que lo rodea.
- Airbnb: el id es el número de `/rooms/<id>`. La descripción viene cortada en ~500 caracteres; el precio no viene sin fechas.

## Recetas por pedido

| Te piden | Haz esto |
|---|---|
| "Pasa los anuncios de este Airbnb" (perfil) | navegador: `open` perfil → `click "Ver los N anuncios"` (y "Ver más anuncios") → `query 'a[href*="/rooms/"]' href` → `airbnb <ids> --out` → reseñas y fotos de huéspedes con `open` + `query` por anuncio → `images`. |
| "Saca los productos de esta tienda" | `shopify` → si falla, `woo` → si falla, `sitemap --match /product` + `product`. Respuesta: cuántos productos, rango de precios, archivo. |
| "Copia este producto / esta ficha" | `product <url>` (o `airbnb <id>`), luego `images`. |
| "Lista todas las páginas / artículos de este sitio" | `sitemap --match <patrón>`; si no hay sitemap, `links` en la portada y en las páginas de categoría. |
| "Baja todas las fotos de…" | consigue las URL con los comandos de arriba (o `query 'img' src,alt`) y `images <carpeta> lista.txt --prefix`. |
| "Compara precios entre tiendas" | `product` a cada URL con `--out`, y responde una tabla corta: tienda · precio · disponible. |
| Página con login (Instagram, paneles) | solo navegador con la sesión del usuario (`open` + `query`); si pide login, `wait-login`. No intentes saltarte el login. |

## Navegador: `query`, no `eval`

`eval` casi nunca sirve: Chrome (Manifest V3) bloquea evaluar texto como código y verás `unsafe-eval`. Usa `query`: selector CSS + campos, una línea por elemento, sin duplicados.

```
$b = "$env:CORVY_DIR\src\browser\browser-ctl.js"
node $b open "https://www.airbnb.cl/users/profile/<id>" --bg     # --bg: no le roba la pantalla al usuario
node $b click "Ver los 14 anuncios" <tabId>                         # si hay "ver más", ábrelo antes
node $b scroll down 3000 <tabId>
node $b query 'a[href*="/rooms/"]' href <tabId>                     # links de todos los anuncios
node $b query 'img[src*="/user/"]' alt,src <tabId>                  # foto + nombre de cada huésped ("Perfil de usuario de X")
node $b query '[data-section-id^=REVIEWS]' lines <tabId>            # reseñas: nombre ⏎ origen ⏎ Calificación ⏎ fecha ⏎ texto
node $b close <tabId>                                               # cierra la pestaña que abriste
```

- OJO con el selector: `[href*="/rooms/"]` lleva `*=` (= "contiene"). `[href="/rooms/"]` (sin `*`) exige el texto exacto y devuelve `FILAS 0`. Si ves `FILAS 0`, revisa eso primero.
- Campos: `text`, `lines` (texto con ⏎ entre líneas), `href`, `src` (sin `?query`), `alt` o cualquier atributo con `@nombre`. `--limit N` (500 por defecto).
- Para encontrar el selector: `snapshot` UNA vez o `query 'body *' @class --limit 50`, y después solo `query`.
- Flujo: lista de links con `query` → datos de cada link con `scrape.js` (sin navegador) → solo lo que falte con `open` + `query`.

## Cómo responder

1. Antes de empezar, en 1 línea: qué vas a sacar y de dónde. Si el contenido es de otra persona y se va a publicar, confirma que hay autorización (ver Permiso); si no, `[PREGUNTA]`.
2. Al terminar: **cuántos** encontraste y **cuántos** guardaste (ej. "14 anuncios, 56 fotos, 30 reseñas"), dónde quedó (`[ARCHIVO: ruta]`) y **qué faltó y por qué** (ej. "sin precio: Airbnb solo lo da con fechas").
3. Nada de pegar el JSON en el chat: un resumen corto y el archivo.
4. Ofrece el siguiente paso en 1 línea (ej. "¿Lo cargo en la web?").

## Permiso

Copiar contenido de otra persona (fotos, reseñas, textos) solo con su autorización (por ejemplo, por escrito en un chat). Si no la hay, pregunta con [PREGUNTA] antes de publicar nada. Sacar datos para mirarlos o comparar precios no requiere permiso; publicarlos sí.

## Leccion scraping Airbnb y JS (query vs eval) (2026-11-30)
- Primero HTML directo con src/browser/scrape.js (page, airbnb, images); navegador solo al final para contenido JS (perfiles, resenas, fotos de huespedes)
- Usar browser-ctl query <selector> [text,lines,href,src,alt,@attr] en vez de eval (Chrome MV3 bloquea unsafe-eval), devolviendo lineas cortas campo|campo
- Guardar datos extraidos en JSON (--out) y generar codigo desde ahi sin copiar a mano; descargar imagenes locales (?im_w=960 fotos, 240 avatares)
- No inventar datos faltantes (precio sin fechas, resena sin foto): dejar vacio y avisar
