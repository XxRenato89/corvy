---
name: toon-video
description: Crear videos verticales de caricatura («monitos»), con personajes de tinta gruesa dentro de un auto o en la calle, globos, carteles numerados, música propia y cierre con el logo, a partir de solo una idea; y corregirlos después. Úsala cuando pidan monitos, caricatura, dibujos animados, "N tipos de…", una historia graciosa, un viral o un video como los de Arriendo Mi Auto Ya. Para anuncios con objetos 3D o personas reales usa promo-video.
---

# Video de monitos

Tú solo escribes el guion; el programa dibuja, anima, habla, compone la música y monta. No escribas código, no busques en internet ni leas el programa: aquí está todo.

## Hacerlo (sin preguntar nada si la idea se entiende)
1. Escribe `$env:CORVY_VIDEOS\Monitos\<Nombre>\guion.json` (la carpeta de videos del usuario, o la que pida). Un "N tipos de…" completo se ve así:
```json
{"title":"Los 5 copilotos","brand":"arriendo-mi-auto-ya","scenes":[
{"title":["5 copilotos","¿Cuál eres tú?"],"sky":"day","seconds":3.2,"left":["sleepy","dj","grandpa"],"right":"driver bored","beats":[{"at":1.5,"say":"¿Cuál eres tú?"}]},
{"label":"El que se duerme","say":"Uno.","sky":"lilac","seconds":5,"left":"sleepy talk","right":"driver happy","beats":[{"at":0.55,"text":"Yo te converso todo el viaje"},{"at":2.35,"left":"asleep","right":"bored","caption":"3 minutos después","fx":"zzz"}]},
{"label":"El que frena","say":"Dos.","sky":"red","seconds":5,"left":"grandpa happy","right":"driver calm","beats":[{"at":1.4,"left":"scared","right":"bored","fx":"shake","text":"¡Frena, FRENA!","shout":true},{"at":3,"who":"right","text":"El semáforo está a 3 cuadras…"}]},
{"label":"El que vale oro","say":"Pero hay otra forma.","star":true,"sky":"day","left":"gold proud phone","right":"driver happy","beats":[{"at":1.5,"left":"happy","text":"En 2 cuadras, a la derecha"}]},
{"title":["¿Cuál es el tuyo?","¡Etiquétalo!"],"sky":"sunset","seconds":3,"dance":true,"people":["sleepy","dj","grandpa nervous up"]}],
"ending":{"hook":["Que no","te pase"],"lines":["Arrienda fácil.","Arrienda ya."],"cta":"Descarga la app"}}
```
2. `node "$env:CORVY_DIR\src\toon\toon.js" make "<guion.json>"` y espera (de 5 a 10 minutos). El dibujo se hace en Google Colab con la cuenta del usuario, no en su PC. Si dice que falta entrar, corre `node "$env:CORVY_DIR\src\toon\cloud.js" login` y avísale que complete la ventana que se abre; nunca pidas el código por el chat. Usa `--local` solo si el usuario acepta ocupar su PC.
3. Al terminar, un modelo chico de Gemini que no conoce el guion mira y escucha el video: su lista viene en `REVISOR`. Mira la `vista`, corrige con un solo `fix` los errores de gravedad alta o media que sean ciertos y lo que venga en `REVISAR`, y vuelve a mirar lo que diga. Máximo dos vueltas. Si el revisor se equivoca, no cambies nada (suele contar la escena con estrella como un número más, o confundir el desfile de pasajeros del título con un error); si queda algo sin resolver, dilo.
4. Entrega `[ARCHIVO: <video>]`, di que la `portada` está al lado, qué corrigió el revisor en una línea y pon el guion en una línea por escena, numeradas, para que pidan cambios.

## Corregir: nunca reescribas el guion
`node "$env:CORVY_DIR\src\toon\toon.js" fix "<guion.json>" "2.label=El que ronca" "2.beats.1.text=Yo te acompaño" "3.sky=pink"`: varios cambios juntos; solo se dibuja la escena que cambió.
- `N.campo=valor` · borrar campo `N.fx=` · quitar escena `3.delete` · agregar `add={…}` o `add2={…}` · ordenar `order=1,3,2` · todo el video: `car=#e8402e` `voice=male` `ending.cta=Reserva hoy`. Con `{…}` en PowerShell: `toon.js" --% fix "<guion.json>" "add={\"label\":\"Hola\"}"`
- ¿No recuerdas el guion? `toon.js show "<guion.json>"`

## Piezas
- **Personajes:** driver, sleepy, dj, grandpa, expert, eater, gold, friend, boss, client. Propios: `"cast":{"ana":{"like":"client","hair":"#2b1410","shirt":"#3f7fe8"}}` (también `style` short/long/curly/bun/bald/cap, `skin`, `cap`, `glasses` "sun" o color, `headphones`, `beard`). El mismo personaje siempre con la misma ropa.
- **Cómo está cada uno**, en palabras sueltas: `"dj angry phone"` = quién + ánimo + objeto o gesto.
  - Ánimo: happy, joy, proud, talk, calm, bored, complain, annoyed, angry, sad, scared, nervous, surprised, dizzy, asleep, yawn, wink, cool, chew.
  - Objeto: phone, food, coffee, suitcase, box, keys, float, money, bag. Gesto: wave, point, up, dance, hips, think, shrug, show, headphones, carry, eat.
- **Planos (`shot`):** `car` (dos en el auto: `left` pasajero, `right` quien maneja; `left` con lista = desfile), `street` (`people`: 1 a 6 de pie; `"car":false` sin auto), `phone` y `card` (`panel`: `title`, `note`, `people:[{"who","name","mark":"ok|no"}]`, `items`, `button`, `stamp`).
- **Momentos (`beats`):** cambian algo en el segundo `at` (si falta, se calcula): `text` globo (`who`: left, right o el nombre; `shout` grito; `keep` se queda y se acumula, máximo 4), `left`/`right`/`change:{"ana":"angry"}` nuevo ánimo, `caption` texto abajo, `burst` estallido (¡CRASH!), `fx`, `say` voz, `panel`.
- **Cielo (`sky`):** day, sunset, lilac, pink, red, aqua, gold, night. Uno distinto por escena: el cambio de color marca el corte.
- **`fx`:** zzz, notes, disco, crumbs, smoke, hearts, sparkles, sweat, rain, shake. **`music` por escena:** swing, party, lullaby, tense, happy, none (si falta, la elige sola). **`voice`:** female (la normal), male, none: es la voz natural de Gemini, con acento chileno.
- **Cierre (`ending`):** `hook`, `lines`, `name`, `cta`, `logo`; con `brand` toma nombre, frase y logo de la ficha (`node "$env:CORVY_DIR\src\brand\brand.js" list`). `"ending":false` lo quita. Deja la nota «Contenido generado por IA».

## La idea detrás de estos videos
- **Una sola idea que todos reconocen**, contada en 25 a 45 s: gancho en los primeros 3 s (título de 2 líneas, la segunda es pregunta), 3 a 5 escenas de 4 a 5 s, remate que invita a comentar o etiquetar, y recién al final la marca.
- **Cada escena es un chiste de dos tiempos:** promesa → lo contrario («Yo te converso todo el viaje» → dormida). El personaje exagera; quien maneja reacciona con la cara (calm → bored → annoyed → angry).
- **Se entiende sin sonido:** lo cuentan los globos, de 2 a 6 palabras. La voz solo marca («Uno.», «Pero hay otra forma.») y dice el cierre; lo que diga debe calzar con lo que se ve: el número del cartel, y nunca un número en la escena con `star`. El número del título cuenta solo las escenas numeradas. `/` entre espacios fuerza el corte de línea.
- La última escena antes del remate muestra la forma correcta (`star`), y ahí calza el servicio sin venderlo.
- Otros formatos con las mismas piezas: **historia** (problema de noche → ¡CRASH! → `card` con la regla → `phone` con la solución → todo bien de día), **qué prefieres**, **mitos** (`card` con timbre), **lista antes de salir** (`phone` con `items`).
- No uses marcas, personajes ni canciones ajenas, no prometas ganancias ni inventes precios, cifras o condiciones: si el video afirma una regla o un dato, que venga del usuario y avísale que lo confirme antes de publicar.
