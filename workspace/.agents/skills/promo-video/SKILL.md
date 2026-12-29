---
name: promo-video
description: Crear videos promocionales, publicitarios o de anuncio con objetos 3D animados, voz, música y textos a partir de solo una idea, y corregirlos después. Úsala siempre que pidan un promocional, comercial, anuncio, spot o reel de un negocio, producto, app u oferta sin tener un video grabado, y para cambiar uno ya hecho. Para grabar una web funcionando usa demo-recording; para editar un clip que ya existe, video-editing.
---

# Video promocional 3D

Tú solo escribes el guion; el programa dibuja, habla, pone música y monta. No escribas scripts de Blender ni de ffmpeg, no busques en internet ni leas el código del programa: aquí está todo.

## Hacerlo (sin preguntar nada si la idea se entiende)
1. Escribe `C:\Users\<usuario>\Videos\Promos\<Nombre>\guion.json` (o la carpeta que pidan):
```json
{"title":"Café Norte","format":"vertical","style":"warm","voice":"female","music":"upbeat","scenes":[
{"text":"¿Mañana *lenta*?","say":"¿Te cuesta partir la mañana?","object":"cup","motion":"drop"},
{"text":"Pídelo *desde tu celular*","say":"Pide tu café desde el celular, sin hacer fila.","object":"phone","motion":"rise"},
{"text":"Café Norte","say":"Café Norte. Tu mañana, bien servida.","object":"heart","motion":"zoom","confetti":true}]}
```
2. `node "$env:CORVY_DIR\src\promo\promo.js" make "<guion.json>"` y espera a que termine (unos 10 s por segundo de video).
3. Mira solo la imagen `vista` que devuelve (un cuadro por escena). Si algo está mal, corrígelo con `fix`.
4. Entrega `[ARCHIVO: <video>]` con el guion en una línea por escena, numeradas, para que pidan cambios.

## Corregir: nunca reescribas el guion
`node "$env:CORVY_DIR\src\promo\promo.js" fix "<guion.json>" "2.text=Nuevo texto" "2.object=car" "music=calm"` acepta varios cambios juntos y solo dibuja lo que cambió.
- Escena: `N.campo=valor` · borrar campo `N.image=` · quitar escena `3.delete` · agregar `add={…}` al final o `add2={…}` en ese lugar · ordenar `order=1,3,2`
- Todo: `style=neon` `style.accent=#ff0000` `music=` `voice=male` `format=wide` `captions=false`
- ¿No recuerdas el guion? `promo.js show "<guion.json>"`

## Opciones
- **object:** phone, laptop, card, box, bag, bottle, cup, coin, car, house, pin, heart, star, check, calendar, key, chart, gift, rocket, logo · letras 3D `"text:-30%"` (hasta 8 letras) · un modelo propio `.glb/.blend/.stl`. Si nada calza, usa el más cercano o letras; modela uno nuevo (skill `3d-modeling`) solo si lo piden.
- **image:** foto, captura o logo dentro de phone, laptop, card, box, bag, bottle, cup o logo. Úsala si el usuario dio una.
- **motion:** turn, spin, drop, rise, slide, zoom, fly. Varía entre escenas.
- **style:** night (tecnología), light (limpio), warm (comida), fresh (salud, naturaleza), neon (fiesta, juegos), elegant (lujo). Con colores de marca: `{"base":"night","accent":"#ff0000","second":"#ffffff"}`
- **music:** upbeat, calm, epic, tech, none, o un archivo. **format:** vertical, square, wide. **voice:** female, male, none.
- Otros: `color` (del objeto, `#rrggbb`), `confetti`, `seconds` (duración mínima; si no, la calcula con la voz).

## Guion que funciona
- 4 a 6 escenas, 12 a 25 s: gancho (problema o pregunta) → solución → 1 o 2 beneficios → cierre con el nombre y qué hacer.
- `text`: 2 a 5 palabras, con lo clave entre `*asteriscos*`. `say`: una frase corta y hablada, hasta 15 palabras, que no repita el texto. Escribe los números como se dicen.
- Un objeto distinto por escena, que muestre lo que se dice.
- No inventes precios, descuentos, cifras, premios, teléfonos ni direcciones: usa solo lo que dio el usuario. Si falta un dato para el cierre, hazlo sin él y dilo.
