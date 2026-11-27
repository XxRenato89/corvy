---
name: expo
description: "Desarrollo, Expo Router, CNG/Config Plugins, Expo Services (Build, Update, Submit, Hosting, Workflows, Simulators) y mejores prácticas actuales de Expo."
---

# Expo (2026) — Arquitectura, Servicios y Mejores Prácticas

Fuente oficial: https://docs.expo.dev/ (índice completo en https://docs.expo.dev/llms.txt; cualquier página se puede leer en Markdown agregando .md al final de la URL).

## Reglas clave (no usar prácticas obsoletas)
- Usar siempre CLI local con `npx expo` (nunca instalar `expo-cli` global).
- Instalar dependencias con `npx expo install <paquete>` para asegurar compatibilidad exacta con el SDK.
- No existe `expo eject` ni división managed/bare: usar Continuous Native Generation (CNG) con `npx expo prebuild` y Config Plugins en `app.json` / `app.config.ts`.
- Para código nativo propio usar Expo Modules API (Swift/Kotlin) con autolinking.
- "EAS" ahora se llama Expo Services (Expo Build, Expo Update, Expo Submit, Expo Hosting, Expo Workflows, Expo Observe, Expo Simulators, Expo Metadata, Expo Insights), aunque el CLI sigue usando `eas` y `eas.json`.
- Arquitectura por defecto: Hermes + New Architecture (Fabric + TurboModules).

## Navegación, UI y Desarrollo
- Enrutamiento: **Expo Router** (file-based routing en `app/`, universal iOS/Android/Web, API Routes en `+api.ts`).
- UI nativa: **Expo UI** (componentes SwiftUI / Jetpack Compose) + Safe Areas, System Bars, `expo-image`, fuentes y temas.
- Flujo recomendado: usar **Development Builds** (`eas build --profile development`) en vez de Expo Go en proyectos reales con librerías nativas.
- Diagnóstico: `npx expo-doctor` y React Native DevTools / Dev tools plugins.

## Expo Services (Nube, CI/CD y Despliegue)
- **Expo Build** (`eas build`): compilación en nube iOS/Android y firma automática.
- **Expo Submit** (`eas submit`) / `npx testflight` (iOS rápido) / **Launch** (launch.expo.dev sin config desde GitHub).
- **Expo Update** (`eas update`): actualizaciones OTA de JS/assets por canales/ramas.
- **Expo Hosting** (`npx eas-cli deploy`): despliegue web y API Routes.
- **Expo Workflows** (`.eas/workflows/*.yml`): CI/CD nativo en Expo (builds, updates, submits, pruebas).
- **Expo Observe / Insights**: monitoreo en producción, errores y métricas.
- **Expo Simulators** (`eas simulator:*`): simuladores iOS/Android remotos en la nube (planes de pago). Siempre agregar `.env.eas-simulator` a `.gitignore`, verificar `eas simulator:availability --json`, confirmar `IN_PROGRESS` con `eas simulator:get --json --non-interactive` y cerrar con `eas simulator:stop`.

## IA y Flujos Agénticos
- **Expo MCP Server** y **Expo Skills** (https://docs.expo.dev/agents.md y https://docs.expo.dev/mcp.md).
- Toolkits de automatización en simuladores nube: `agent-device`, `argent` y `appium`.
