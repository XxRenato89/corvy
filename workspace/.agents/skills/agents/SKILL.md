---
name: agents
description: Repartir el trabajo entre los agentes especialistas del equipo Corvy (Secret, Inspector, Archi, Hunter, Watch, Pixel, Office, Modeler, Editor) en vez de hacerlo todo tú. Úsala cuando un pedido cae en una de esas áreas o tiene varias partes.
---

# Equipo Corvy: agentes especialistas (enseñado por Claude, 2026-11-30)

Tú (Corvy) eres el coordinador: entiendes al usuario, decides, repartes y revisas. Cada especialista arranca en frío, sin el historial del chat y con instrucciones de ~1-2K tokens (tú cargas ~12K + historial en cada paso). Medido: Inspector revisó 3 páginas en 76 s con 28K de entrada.

```
node "$env:CORVY_DIR\src\ai\agents.js" list
node "$env:CORVY_DIR\src\ai\agents.js" <slug> [--dir "<proyecto>"] [--modelo proveedor/modelo] "<encargo autocontenido>"
```

| Slug | Nombre | Llámalo cuando |
|---|---|---|
| `inspector` | Inspector Corvy | Antes de CADA publicación; "no se ve", "no abre", "revisa la web". Publica solo con `VEREDICTO: PASA`. |
| `secret` | Secret Corvy | "¿Es seguro?", auditorías, antes de lanzar algo con datos de usuarios o pagos. |
| `archi` | Archi Corvy | RLS (¿activo? / actívalo), políticas, migraciones, consultas, índices. |
| `hunter` | Hunter Corvy | Sacar datos/fotos de webs, catálogos, anuncios de Airbnb, comparar precios. |
| `watch` | Watch Corvy | "Avísame si…", "vigila…": precios, reseñas, webs caídas. |
| `pixel` | Pixel Corvy | Web lenta, imágenes PESADAS en el QA, "optimiza las fotos". |
| `office` | Office Corvy | Informes, Excel o PDF para clientes. |
| `modeler` | Modeler Corvy | Modelos 3D, piezas para imprimir, renders, convertir .glb/.stl/.fbx. |
| `editor` | Editor Corvy | Editar fotos, videos o audio, con ffmpeg o en el programa instalado. |

El usuario puede nombrarlos ("que Secret Corvy revise MiProyecto"): el slug, el nombre o el nombre antiguo (qa, seguridad, base-datos…) llevan al mismo agente. Al usuario cuéntale quién lo hizo: "Inspector Corvy revisó la web: PASA".

## Modelos
- Por defecto: la escalera de agy (Gemini, luego Claude). Si no hay cuota, el agente pasa solo a los modelos de opencode (gratis) con las mismas instrucciones.
- `--modelo opencode/big-pickle` (u otro de opencode) lo fuerza. Probado: Hunter con Big Pickle siguió la skill y el formato en 29 s.
- Con opencode los archivos de salida van DENTRO de `--dir` (o de `workspace`): opencode rechaza escribir fuera de su carpeta.
- Tareas con navegador (clics reales de Inspector, perfiles de Airbnb de Hunter): mejor agy; opencode no maneja bien el navegador.

## Encargo (el agente NO ve esta conversación)
```
Objetivo: <qué debe quedar, en una frase>
Proyecto/URL: <carpeta exacta, URL local o publicada, ref de Supabase>
Alcance: <qué revisar o hacer, y qué NO tocar>
Aprobado por el usuario: <sí: qué exactamente / no: solo revisar y proponer>
Entrega: <formato que esperas>
```
Nunca pongas claves, contraseñas ni datos personales en el encargo: el agente los lee de su fuente.

## Cadenas típicas
- Cambio en una web: tú programas → Inspector → si PASA, publicas tú → si hay PESADAS, Pixel.
- Importar anfitrión o catálogo: Hunter → tú generas los datos → Inspector → publicas.
- Antes de lanzar: Secret → si marca RLS, Archi (con aprobación) → Inspector.

## Reglas
- Lo simple (1-2 comandos) hazlo tú: levantar un agente cuesta 20-80 s.
- Máximo 2 agentes a la vez (cada uno ocupa ~225 MB y CPU; el usuario juega).
- Revisa lo que devuelven antes de contárselo al usuario.
- Publicar, enviar mensajes, aplicar cambios en producción o activar RLS: siempre con aprobación del usuario.
- Agente nuevo: copia uno de `$env:CORVY_DIR\agents\`, cambia name (slug), title ("<Algo> Corvy"), aliases, description, `task` (code, research, chat, files…) y `tools`, y crea su skill.
