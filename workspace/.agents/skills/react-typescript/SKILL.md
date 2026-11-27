---
name: react-typescript
description: Buenas prácticas de React, TypeScript y Node (midudev). Aplicar solo lo que ya use el proyecto; no sumar librerías ni capas nuevas.
---

# React, TypeScript y Node (midudev)

Fuente: https://www.youtube.com/@midudev y https://cursoreact.dev

Aplica estas reglas al código que estés tocando. No reescribas código que funciona para cumplirlas ni agregues librerías (como Zod) si el proyecto no las usa.

- Nunca uses el índice del array como key en listas; usa un id único y estable.
- Estado inmutable: spread, toSorted y toReversed en vez de mutar arrays.
- Fetch en React: maneja loading, error y data, verifica response.ok y usa AbortController al desmontar.
- Extrae lógica o fetching repetido a custom hooks; usa composición o children en vez de if/else internos; pasa solo las props necesarias.
- TypeScript: evita any (usa unknown y narrowing). Si el proyecto ya usa Zod, valida con él las entradas de la API; centraliza errores donde el proyecto ya lo haga.
