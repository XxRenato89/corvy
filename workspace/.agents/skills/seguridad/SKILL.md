---
name: seguridad
description: Revisar la seguridad de un proyecto web o API (secretos, inyección SQL, XSS, CSRF/CORS, autenticación, RLS de Supabase, dependencias, cabeceras). Úsala al auditar, antes de publicar algo con datos de usuarios o cuando el usuario pregunte si algo es seguro.
---

# Seguridad (enseñado por Claude, 2026-11-30)

Para una auditoría completa delega al agente: `node "$env:CORVY_DIR\src\ai\agents.js" seguridad --dir "<proyecto>" "Audita <qué> de <proyecto>"`.

Busca con `git grep -nE "<patrón>"` dentro del proyecto (rg no está instalado). Cada hallazgo necesita evidencia: archivo:línea o la salida de un comando.

## 1. Secretos (lo primero, es lo más común)
- `git grep -nE "(sk_live|sk_test|sbp_|service_role|eyJhbGci|AKIA[0-9A-Z]{16}|-----BEGIN|password\s*=|api[_-]?key\s*=)"`
- `git ls-files | Select-String -Pattern "\.env$|\.env\.|credentials|\.pem$|claves|cuentas"`: archivos de secretos versionados.
- `git log --all -p -S "<prefijo del secreto>" --oneline | Select-Object -First 5`: si alguna vez se subió, sigue en el historial (hay que rotarlo, no basta con borrarlo).
- Archivos de claves en texto plano fuera de git (`*CLAVES*.txt`): avisar, recomendar gestor de contraseñas o variables de entorno.
- La `anon key` de Supabase y las claves `NEXT_PUBLIC_`/`EXPO_PUBLIC_` son públicas por diseño: no son hallazgo. La `service_role` en el frontend SÍ es crítico.

## 2. Inyección SQL
- `git grep -nE "(execute|query|raw|text)\(\s*f?[\"'].*(\{|\+|%s|\$\{)"`: SQL armado con texto del usuario.
- Python: `f"SELECT ... {x}"`, `"..." % x`, `.format(` dentro de `execute`/`text()`. Node: plantillas `${}` dentro de `query(`. Arreglo: parámetros (`:param`, `$1`, `?`) o el ORM.
- Supabase/PostgREST: `.or(`/`.filter(` con texto del usuario sin validar.

## 3. XSS
- `git grep -nE "dangerouslySetInnerHTML|innerHTML\s*=|v-html|document\.write|insertAdjacentHTML"`: solo es hallazgo si el contenido viene del usuario o de terceros sin sanear.
- URLs del usuario en `href`/`src` sin validar el esquema (`javascript:`).

## 4. CSRF, CORS y cookies
- `git grep -nE "allow_origins|Access-Control-Allow-Origin|cors\("`: `*` junto con `credentials: true`/`allow_credentials=True` es grave.
- Cookies de sesión: `HttpOnly`, `Secure`, `SameSite=Lax|Strict`. Formularios que cambian datos con cookie de sesión: necesitan token CSRF o SameSite estricto.

## 5. Autenticación y permisos
- Cada endpoint que lee o cambia datos de un usuario verifica QUIÉN es (token válido) y que el recurso es SUYO (no basta el id en la URL: IDOR).
- JWT: verificar firma y expiración, nunca `verify=False`/`decode` sin verificar.
- Roles de admin: comprobados en el servidor, nunca solo en el frontend.

## 6. Base de datos (Supabase)
- `node "$env:CORVY_DIR\src\tools\supabase-sql.js" rls <ref>`: tablas SIN RLS = cualquiera con la clave pública las lee y escribe. Crítico si tienen datos personales.
- `... advisors <ref>`: avisos de seguridad del propio Supabase.
- Sin token de gestión: `... anon-check https://<ref>.supabase.co <anonKey> <tabla...>` dice si la clave pública lee filas (no muestra datos).
- Para activar RLS o crear políticas: Archi Corvy (`archi`) (con aprobación del usuario).

## 7. Dependencias
- Node: `npm audit --omit=dev --audit-level=high`. Python: `uv pip list --outdated` / `pip-audit` si está. Reporta solo altas y críticas con versión que lo arregla.

## 8. Cabeceras y transporte (web publicada)
- `curl.exe -sI <url>`: `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options` o `frame-ancestors`, `Referrer-Policy`. Faltantes = MEDIO/BAJO.

## 9. Otros
- Subida de archivos: tipo y tamaño validados en el servidor; nunca ejecutar ni servir como HTML.
- Webhooks (Mercado Pago, Didit): verificar la firma.
- Límite de intentos en login, OTP y formularios públicos (honeypot no basta).
- SSRF: el servidor no debe pedir URLs que manda el usuario sin lista permitida.

## Reglas
- Solo lectura por defecto. Nunca rotar claves, borrar historial de git, cambiar contraseñas ni tocar producción sin el usuario.
- Nunca copies un secreto en la respuesta: archivo:línea y los primeros 4 caracteres.
- Prioriza por impacto real en ESTE proyecto: un hallazgo crítico bien explicado vale más que 20 teóricos.
