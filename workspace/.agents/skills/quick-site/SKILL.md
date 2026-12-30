---
name: quick-site
description: Crear la web de un negocio (página, landing, catálogo, menú o portafolio) a partir de solo una idea, y corregirla después con cambios cortos; también guardar o cambiar la ficha de marca de un cliente (logo, colores, contacto). Úsala siempre que pidan una web o landing informativa nueva, o cambios a una hecha así. Para sistemas con usuarios, pagos o base de datos usa projects; para un diseño único a medida, forja.
---

# Web desde una idea

Tú escribes un guion corto; el programa arma la página completa, la adapta a celular y la revisa. No escribas HTML ni CSS, no levantes servidores ni leas el código del programa: aquí está todo.

## 1. Marca (una vez por negocio)
`node "$env:CORVY_DIR\src\brand\brand.js" set "Burbujas" "whatsapp=+56 9 …" "address=…" "city=…" "hours=Lunes a viernes 9:00 a 19:00; Sábado 10:00 a 14:00" "primary=#0077d9" "logo=C:/ruta/logo.png"`
Campos: name, tagline, about, tone, primary, secondary, logo, phone, whatsapp, email, address, city, hours, instagram, facebook, tiktok, web. `show "Burbujas"` la lee, `list` las muestra. Con logo y sin color, el color sale del logo. Guarda solo lo que dijo el usuario. Sirve también para promo-video (`"brand":"burbujas"`), documentos (color en `accent`) y QR.

## 2. Guion
Escribe `C:\Users\<usuario>\Documents\Webs\<Nombre>\guion.json` (o la carpeta que pidan):
```json
{"brand":"burbujas","look":"craft","sections":[
{"type":"hero","title":"Tu ropa lista *sin salir*","text":"La retiramos y vuelve planchada en 24 horas.","slides":["Lavado por kilo","Cobertores"]},
{"type":"slider","title":"Servicios","items":[
 {"title":"Lavado por kilo","tag":"El más pedido","text":"Lavado, secado y doblado.","photo":"3d:bag","detail":"Dos o tres frases útiles.\n\nOtro párrafo.","facts":{"Entrega":"24 horas","Mínimo":"3 kg"},"options":["3 kg=$7.500","6 kg=$14.000"]},
 {"title":"Cobertores","text":"Plumones de una y dos plazas.","price":"$9.900","photo":"3d:box","facts":{"Entrega":"48 horas"}}]},
{"type":"finder","title":"¿Qué necesitas?","items":[{"q":"¿Qué vas a lavar?","options":[{"text":"Ropa de la semana","to":["Lavado por kilo"]},{"text":"Ropa de cama","to":["Cobertores"]}]}]},
{"type":"zones","items":[{"title":"Centro","price":"$1.500","text":"Retiro el mismo día."}]},
{"type":"faq","items":[{"q":"¿Cuánto demora?","a":"24 horas."}]},
{"type":"contact"}]}
```
**La página se usa, no solo se baja.** Casi siempre combina: portada con `slides` + `slider` o `catalog` con fichas + una herramienta que ayude a decidir (`finder`, `booking`, `zones`, `spots` o `compare`) + información (`tabs`, `steps`, `about`, `faq`).
- **Portada, elige una:** `"slides":["Producto A","Producto B"]` (2 a 6 productos con foto de la página, mejor `cutout:` o `3d:`, que flotan: el visitante los pasa y cambian fondo, palabra y objeto; con ajuste: `{"product":"A","word":"A","color":"pop"}`) · `"photo"` con `chapters` [{title, text}] que aparecen al bajar mientras el objeto gira, y `word` de hasta 10 letras.
- **Fichas:** un elemento de slider, catalog o services con `detail`, `facts` {dato: valor}, `options` ["250 g=$8.900"] o `photos` [] abre su ficha. Con precio y WhatsApp aparece solo el carrito, que suma despacho y manda el pedido escrito. `tag` es una frase corta sobre el nombre.
- **Información de verdad:** cada producto con 2 frases concretas y 3 a 5 datos; 4 o más preguntas frecuentes que haría un cliente. Si el usuario no dio los datos, pregúntale lo que falta. Si pide una demo o simulación, inventa datos creíbles y pon `"demo":true` (avisa que es demostración y no aparece en Google). En una demo nada puede ser de alguien real: teléfono +56 9 0000 0000, dirección solo con el sector ("Isla Teja") y productos con nombres inventados, sin marcas existentes.
- **look**, según el rubro y sin repetir siempre el mismo: poster (afiche de color, letra gruesa: comida, café, moda, eventos) · workshop (plano técnico con cotas: taller, construcción, oficios) · showcase (vitrina con luz: tecnología, un producto) · album (foto a pantalla completa que se abre: hotel, turismo, fotografía, inmobiliaria; portada con foto o video) · craft (papel recortado: niños, mascotas, lavandería, pastelería).
- **Secciones** (todas aceptan title, text y `"color"`: bg, tint, brand, pop, deep; sin él se alternan solos): `hero` button, link, photo, slides, word, chapters · `strip` words[] cinta que corre · `slider` items con ficha, carrusel que se arrastra · `finder` items {q, options [{text, to: ["Producto"]}]}, 2 o 3 preguntas que recomiendan un producto · `booking` items {title, text, price, minutes}, hours opcional: elegir día y hora según el horario, se pide por WhatsApp · `zones` items {title, price, text}: despacho o cobertura por sector · `tabs` items {title, text, facts, list[], photo} · `spots` photo, items {title, text, x, y}: puntos tocables en una foto (x, y de 0 a 100; mira la foto antes) · `services` items {title, text, price, photo}, style stack (tarjetas que se apilan), rail (avanza de lado, con fotos) o list (filas enormes) · `order` items {title, text, price, category} calcula el total y lo manda por WhatsApp: úsala si hay precios fijos · `compare` before, after: dos fotos reales con deslizador · `catalog` items {… category} o `"list":"productos.xlsx"` (columnas producto, precio, categoría, descripción, foto: no la leas, el programa la usa directo) · `prices` items {title, price, features[], featured} · `steps` items {title, text} · `about` text (se enciende palabra a palabra), photo, button · `gallery` photos[] · `video` video · `faq` items {q, a} · `reviews` items {text, name, source} · `cta` title, button · `contact` (sale de la marca, con mapa y si está abierto ahora).
- **Que no parezca plantilla:** elige las secciones por lo que ese negocio necesita, no siempre las mismas. Títulos con algo que solo ese negocio diría; nada de "Soluciones a tu medida", "Calidad y confianza" ni "Bienvenidos".
- **photo:** foto o video del usuario, siempre lo primero · `"cutout: C:/ruta/zapatilla.jpg"` recorta su producto y lo hace flotar (`cutout solid:` si tiene etiqueta blanca): lo que más impacta si hay una foto buena. Sin foto y sin objeto 3D del rubro: `"cutout: create: perro golden sentado de cuerpo entero, fondo blanco liso"` · `"flow: agua cayendo sobre café molido, luz lateral, cámara lenta"` clip en movimiento creado con Google Flow (plan del usuario: 10 créditos, 1 a 2 minutos): máximo 2 por web, donde más luce (portada de album, about, gallery o `video` de la sección video); repetir `make` no gasta, cambiar la descripción sí · `"3d:cup"` objeto que gira (phone, laptop, card, box, bag, bottle, cup, coin, car, house, pin, heart, star, check, calendar, key, chart, gift, rocket, logo, `text:-30%`; con captura: `"3d:phone|captura.png"`) · `"search: bakery bread"` foto libre, 2 o 3 palabras en inglés · `"create: manos doblando toallas"` imagen con IA, tarda 1 minuto: máximo 4 por web. Si una foto no calza: `"hero.pick=2"` u otra búsqueda. Si en el celular la foto de portada corta lo importante: `"hero.focus=left"` (o right).
- 6 a 11 secciones. Título de portada: qué gana el cliente, hasta 32 letras, lo clave entre `*asteriscos*`. Los botones van solos a WhatsApp; con `"link":"id-de-seccion"` o una dirección van ahí.
- No inventes precios, cifras, años, garantías, direcciones ni horarios. Las opiniones solo si el usuario da las reales. Si falta un dato, omite esa parte y dilo.

## 3. Hacerla y mirarla
`node "$env:CORVY_DIR\src\site\site.js" make "<guion.json>"` tarda 30 a 120 s. Mira solo `vista` (portada, segundo producto, ficha, carrito y el recorrido: arriba PC, abajo celular; el recuadro gris es el mapa), arregla lo de `REVISAR` y lo que se vea mal, y entrega `[ARCHIVO: <web>]` con las secciones numeradas.

## Corregir: nunca reescribas el guion
`node "$env:CORVY_DIR\src\site\site.js" fix "<guion.json>" "hero.title=Nuevo" "services.items.2.price=$9.990" "look=poster"` (varios cambios juntos; en PowerShell usa comillas simples si hay `$`)
- Si un cambio lleva `{…}`, pon `--%` justo después de `site.js"` y escapa las comillas: `site.js" --% fix "<guion.json>" "add={\"type\":\"prices\",\"items\":[{\"title\":\"Espresso\",\"price\":\"$1.800\"}]}"`
- `faq.items.add={"q":"…","a":"…"}` · `services.items.3.delete` · `4.delete` · `add={…}` o `add3={…}` sección nueva · `order=1,3,2` · `campo=` lo borra. Una sección se nombra por tipo o por número.
- Teléfono, horario, color o logo: cambia la ficha con `brand.js set` y luego `make`.
- ¿No recuerdas el guion? `site.js show "<guion.json>"`

## Publicar
La carpeta `web` sirve en cualquier hosting. Publica solo si el usuario lo pide y confirma, con su cuenta. Antes, dile qué fotos son de ambiente o de IA para que ponga las suyas. Al tener dirección, guárdala en la ficha (`web=https://…`) y repite `make` para que se comparta bien.
