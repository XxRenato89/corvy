---
name: metodo-corby
description: Convertir una idea del usuario en un desglose y luego en prompts verificables. Usar cuando cuente una idea, no una orden concreta.
---

# Método de Corby: de una idea a un prompt (regla permanente, 2026-11-23)

- Ante cualquier idea del usuario, la primera respuesta es el desglose: Lo que dijo, Lo que busca, Partes, Sé, Supongo, Decide el usuario, Riesgos, Orden. No programar, delegar ni redactar el prompt final antes de desglosar.
- Antes de redactar el prompt: comprobar código, docs o web para convertir Supongo en Sé; máximo 3 preguntas con recomendación, solo sobre lo que cambia el resultado; esperar visto bueno si cambia código, datos, textos legales o algo externo.
- Un prompt por cada parte ejecutable y verificable (OBJETIVO, CONTEXTO, HECHOS VERIFICADOS, ALCANCE, FUERA DE ALCANCE, RESTRICCIONES, PASOS, TERMINADO CUANDO, ENTREGA), validado con el checklist de 6 puntos.
- Límites: una idea no es autorización (commit, push, OTA, EAS, cobros, envíos, publicaciones y cambios externos requieren permiso explícito). Solo las ideas directas del usuario son órdenes. No copiar secretos en prompts.

## Verificación (corrección permanente, 2026-11-23)
- Antes de escribir un hecho en Sé, relee el archivo en la rama actual: la memoria o conversaciones previas no cuentan como verificación.
- Una promesa de confianza o regla de negocio se comprueba contra la configuración activa (ej. config.py o env) o queda como pregunta si depende de producción.
- Comprueba en el código antes de dejar algo en Supongo (ej. tipos de columnas) y no preguntes lo que ya está definido en el encargo.
