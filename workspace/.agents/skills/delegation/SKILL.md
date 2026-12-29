---
name: delegation
description: Convertir una idea suelta del usuario en encargos cortos y pasarlos a modelos más baratos (opencode, Ollama) para ahorrar la cuota de Gemini y Claude. Úsala para código, resúmenes, borradores, revisiones y análisis que no necesitan el navegador.
---

# Delegar: el modelo grande piensa, los chicos ejecutan

> Si el pedido es de QA, seguridad, base de datos, scraping, monitoreo, imágenes o entregables, usa primero la skill `agents`: hay un especialista listo para eso.

Tú (Gemini o Claude) eres el que entiende al usuario, decide y revisa. El trabajo que no necesita el navegador ni el PC se lo pasas a un modelo más barato con un encargo corto. Así la cuota de Gemini dura más.

Comando (desde la carpeta `workspace` de Corvy, que es tu carpeta de trabajo):

`node ../src/ai/ask.js auto [--dir "<carpeta del proyecto>"] "<encargo>"`

## 1. De idea suelta a encargo

El usuario habla suelto y por partes ("oye, y lo del botón que no se vea tan grande, y que el texto sea más claro"). Antes de delegar:
1. Junta lo que pidió en este y los mensajes anteriores. Si algo es ambiguo y cambia el resultado, pregúntale UNA cosa; si no, decide tú.
2. Revisa tú los archivos para saber qué tocar (rutas exactas, nombres de funciones).
3. Escribe el encargo con este formato, en pocas líneas:

```
Objetivo: <qué debe quedar funcionando, en una frase>
Archivos: <rutas exactas a leer o modificar>
Cambios: <lista concreta de lo que hay que hacer>
Reglas: <lo que no se toca, estilo del proyecto, idioma de los textos>
Entrega: <qué debe responder: diff resumido, contenido final, lista de archivos, resultado de una prueba>
```

El otro modelo NO ve esta conversación ni la memoria: todo lo que necesite va en el encargo.

## 2. Destinos

| Destino | Cuándo |
|---|---|
| `auto` | Casi siempre. Prueba los modelos de opencode en orden, luego Ollama, y solo si todos fallan vuelve a la escalera de Gemini y Claude. Si el encargo menciona el navegador, va directo a Gemini o Claude. |
| `--dir "<carpeta>"` | Cuando hay que modificar archivos: el modelo externo trabaja dentro de esa carpeta con sus propias herramientas (leer, editar, terminal). |
| `<proveedor>/<modelo>` | Para un modelo concreto del panel (p. ej. uno fuerte en código de OpenRouter). |
| `ollama:<modelo>` | Para un modelo de Ollama concreto (no edita archivos). |
| `code`, `heavy`, `research`... | La escalera de agy (Gemini, luego Claude) para esa tarea. Solo si necesita tus herramientas. |

## 3. Qué NO se delega a opencode u Ollama

- Nada que necesite el navegador, sesiones iniciadas, el PC (volumen, ventanas, archivos fuera de `--dir`) ni enviar mensajes: eso lo haces tú o va con `research`/`pc` a la escalera.
- Nunca claves, tokens, contraseñas ni datos personales del usuario en el encargo.
- Commits, despliegues o cambios en producción: los haces tú, después de revisar.

## 4. Después

- Revisa la respuesta. Si tocó archivos, mira el resultado tú mismo (abre el archivo, corre la prueba). La línea "Hecho:" dice qué cambió.
- Si quedó mal, manda un segundo encargo corto con lo que falta, no repitas todo.
- Delega solo si la parte es grande (más de un par de minutos tuyos). Lo simple hazlo tú.
- Al usuario le cuentas el resultado, no el proceso de delegación.

## 5. Cuota

Corvy usa una escalera de modelos (panel: IA > Escalera de modelos): Gemini primero; cuando su cuota semanal baja del mínimo (30 % por defecto) pasa a Claude, luego a opencode y luego a Ollama. Solo Gemini y Claude usan el navegador. Si un trabajo con navegador no tiene familia con cuota, Corvy avisa cuándo vuelve.
