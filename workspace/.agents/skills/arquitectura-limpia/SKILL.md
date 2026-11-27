---
name: arquitectura-limpia
description: Screaming Architecture. Solo al planificar un proyecto nuevo grande o reorganizar carpetas a pedido; nunca en cambios pequeños.
---

# Screaming Architecture (Uncle Bob)

Fuente: https://blog.cleancoder.com/uncle-bob/2011/09/30/Screaming-Architecture.html

Úsala solo si el usuario pide planificar un proyecto grande o reorganizar. En un proyecto existente se respeta su estructura actual.

- Las carpetas de primer nivel deben mostrar el dominio y los casos de uso (pacientes, facturas, inventario), no el framework (controllers, models, views).
- Frameworks, web, base de datos y servidores son detalles de entrega desacoplados, no el centro de la arquitectura.
- Mantén la lógica de negocio como código puro, testeable sin levantar servidor ni base de datos.
