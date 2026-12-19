---
name: aprender
description: Guardar lo aprendido (reglas, correcciones del usuario, patrones de un proyecto), auditar un proyecto con esas reglas o mapear su arquitectura.
---

# Aprender y mejorar

Todo pasa por `node "$env:CORVY_DIR\src\server\actions.js" <acción> '<json>'` o `node "$env:CORVY_DIR\src\ai\learn.js" ...`.

- Guardar algo repetible (patrón, regla de diseño, procedimiento, dato de un proyecto):
  `learn.save '{"skill":"nombre","title":"Tema","source":"URL","rules":["Regla 1"]}'`.
  Usa una skill existente si el tema encaja; crea una nueva solo si no, agregando `"description"` (cuándo leerla). Reglas de diseño de interfaces: `"category":"design"` sin skill. Lo que solo sirve para esta conversación no se guarda.
- El usuario te corrigió o rechazó un enfoque: regístralo de inmediato con
  `learn.feedback '{"mistake":"qué falló","correction":"qué prefiere el usuario","skill":"nombre"}'`.
  Con `skill` queda en esa skill (solo se lee cuando aplica, no gasta tokens siempre). Sin `skill` va a las Reglas de Oro, que se cargan en cada pedido y tienen tope de 12: úsalas solo para preferencias generales.
- Reescribir una skill completa: `learn.skill '{"name":"nombre","description":"...","content":"..."}'`.
- Auditar un proyecto real con las reglas guardadas (buscadores, calendarios, gráficos, tablas, formularios, estados vacíos), sin inventar rediseños:
  `node "$env:CORVY_DIR\src\ai\learn.js" audit "<ruta_proyecto>" [search|datepicker|chart|table|form|empty|all] [--diff]` y edita los componentes reales.
- Aprender la arquitectura de un proyecto antes de crear o mover archivos:
  `node "$env:CORVY_DIR\src\ai\learn.js" repo "<ruta_proyecto>"` (guarda estructura, stack y convenciones en la skill `proyecto-<nombre>`).

- "Estudia esto esta noche" / "agrega este video a lo que tienes que estudiar": súmalo a la cola del estudio nocturno
  `node "$env:CORVY_DIR\src\ai\study.js" add "<url>" --tema diseño|backend|seguridad|frontend|datos|devops|general`.
  Corre sola 1 a 3 h antes del reinicio de la cuota semanal con la cuota que sobra; las reglas quedan candidatas y solo
  pasan a las skills si se validan (prueba de código o comparación visual). Revisar: `study.js status`, `study.js rules candidata`,
  `study.js approve <id|all>`, `study.js discard <id|all> <motivo>`, `study.js revert <lote>`, `study.js report`.

Datos personales (RUT, teléfonos, correos, direcciones, cuentas) nunca se guardan en skills ni reglas.
