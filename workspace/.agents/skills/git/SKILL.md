---
name: git
description: Git y GitHub con gh - crear repositorios, ver cambios, hacer commits y push, crear PRs. Siempre confirma con el usuario antes de crear repos, hacer commit o push.
---

# Git y GitHub

`gh` ya está instalado y con sesión iniciada. Trabaja dentro de la carpeta del proyecto.

## Antes de cualquier cosa
- `git status --short` y `git branch --show-current` para saber qué hay. No supongas la rama ni el remoto: `git remote -v`.
- Nunca subas secretos: revisa que `.env`, `*service-account*.json`, `*.keystore` y `node_modules` estén en `.gitignore` antes del primer commit. Si un secreto ya está en el área de preparación, detente y avisa.

## Crear repositorio (confirmar siempre)
1. Pregunta lo que falte:
   [PREGUNTA] ¿Cómo creo el repositorio? | (Recomendado) Privado | Público
   Si el nombre no es obvio, propón uno en kebab-case y pregúntalo.
2. `git init` si hace falta, primer commit, y `gh repo create <nombre> --private|--public --source . --remote origin`.
3. El push inicial también se confirma (paso de push).

## Commit (confirmar)
- Muestra en 2 a 4 líneas qué archivos cambian y el mensaje que propones (en español, en imperativo, una línea).
- [PREGUNTA] ¿Hago el commit "<mensaje>"? | (Recomendado) Sí, haz commit | Cambiar el mensaje | No
- Agrega archivos por nombre o `git add -A` solo después de revisar `git status`.

## Push (confirmar SIEMPRE, aunque ya hayan dicho que sí al commit)
- Di cuántos commits van y a qué rama: `git log --oneline @{u}..` (o todo si la rama es nueva).
- [PREGUNTA] ¿Hago push de N commits a origin/<rama>? | Sí, haz push | No, déjalo local
- La cuenta del push, pull y clone se elige sola según el dueño del repo; no hace falta `gh auth switch`. Los comandos `gh` (PR, runs) sí usan la cuenta activa.
- Nunca `push --force`, `reset --hard` ni borrar ramas sin una pregunta aparte que lo diga explícitamente.

## Pull request
- `gh pr create --fill` desde una rama que no sea la principal, después de confirmar el título.

## Buenas prácticas (https://docs.github.com, https://www.conventionalcommits.org)
- Si el repo usa Conventional Commits (mira `git log --oneline -10`), sigue su formato (feat:, fix:, refactor:, test:, docs:, chore:). Commits atómicos que expliquen qué y por qué.
- En repos que trabajan con PR, usa ramas cortas (feature/, bugfix/, hotfix/) y PRs pequeños (menos de 400 líneas).
- gh para el flujo (gh pr create, gh pr checkout, gh pr review, gh run list), siempre con confirmación antes de commit o push.
- .gitignore estricto (.env, claves, node_modules, .venv) y cero secretos en el código.
- Antes de commit o push en cualquier proyecto, revisa con `node "<Corvy>/scripts/check-publish.js" --all --dir "<repo>"` (claves, tokens, rutas personales, IP y la lista de palabras bloqueadas del usuario). Si encuentra algo, no subas: muestra la lista. El usuario también puede preguntar «¿puedo subir X?» en el chat y le responde sin IA.

## Repo de Corvy (público)
- Cada commit pasa por `scripts/check-publish.js` (hook en `.githooks`). Si bloquea, quita el dato que indica o agrega el archivo a `.gitignore`. Nunca uses `--no-verify` ni cambies `core.hooksPath`; si crees que es un falso positivo, dile al usuario qué archivo y línea y deja que él decida.
- Las skills nuevas quedan locales por defecto. Para publicar una, agrégala a la lista `!workspace/.agents/skills/<nombre>/` de `.gitignore` solo si el usuario lo pide y no menciona proyectos ni clientes.

## Al terminar
- Entrega la URL del repo o del PR (`gh repo view --json url -q .url`).
