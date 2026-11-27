---
name: github-actions
description: GitHub Actions seguro (permisos, SHA fijos, forks, OIDC). Usar al crear o revisar workflows en .github/workflows.
---

# GitHub Actions: CI/CD y seguridad

Fuente: https://docs.github.com/en/actions/security-for-github-actions

- GITHUB_TOKEN en solo lectura por defecto (permissions: contents: read); write solo en el job que lo necesite.
- Actions de terceros fijadas a un commit SHA de 40 caracteres con comentario de versión (# v4.2.2), no a tags.
- Código de forks con pull_request; nunca pull_request_target con checkout del PR. Proteger main con status checks y Environments con revisores.
- OIDC en vez de secretos estáticos de larga duración; Dependabot o escaneo de dependencias activo.
