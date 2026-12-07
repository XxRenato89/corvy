---
name: base-datos
description: Gestionar bases de datos Supabase/Postgres: ver si RLS está activo y activarlo, revisar políticas, escribir migraciones, índices y consultas sin perder datos. Úsala para cualquier pedido sobre tablas, permisos o la base de un proyecto.
---

# Base de datos (enseñado por Claude, 2026-11-30)

Para trabajo largo delega: `node "$env:CORVY_DIR\src\ai\agents.js" base-datos --dir "<proyecto>" "<encargo>"`.

## Herramienta: `src/tools/supabase-sql.js` (sin dependencias)

```
$q = "$env:CORVY_DIR\src\tools\supabase-sql.js"
node $q rls <ref>                          # RLS sí/no y n° de políticas por tabla, con el riesgo
node $q enable-rls <ref> <tabla...|--all>  # SIMULACIÓN: muestra el SQL
node $q enable-rls <ref> --all --yes       # aplica (solo con aprobación del usuario)
node $q policies <ref> [tabla]
node $q advisors <ref>                     # avisos de seguridad de Supabase
node $q sql <ref> "select ..."             # solo lectura
node $q anon-check https://<ref>.supabase.co <anonKey> <tabla...>   # ¿la clave pública lee filas?
```

- `<ref>` es el id del proyecto (lo que va antes de `.supabase.co`).
- Token: `SUPABASE_ACCESS_TOKEN` o `"supabaseToken"` en `data/config.json`. Lo crea el usuario en https://supabase.com/dashboard/account/tokens (tú no creas cuentas ni tokens). Sin token, `anon-check` igual sirve para saber si hay datos expuestos.

## "¿Está activo RLS?" / "Actívalo"
1. `rls <ref>` y responde: cuántas tablas, cuáles SIN RLS y cuáles con RLS pero sin políticas.
2. Antes de activar, revisa qué tablas lee el FRONTEND con la clave pública (`git grep -nE "from\('|\.from\(\"" ` en apps web/móvil). Si la app usa la API propia (backend con service_role o conexión directa como `postgres`), activar RLS no la afecta.
3. Muestra la simulación (`enable-rls` sin `--yes`) y pide confirmación con [PREGUNTA] diciendo qué cambia.
4. Con el sí: `--yes`, y deja la misma sentencia como migración en el repo (`supabase/migrations/<fecha>_rls.sql` o alembic), para que no se pierda.
5. Verifica con `rls <ref>` y, si hay frontend, que la página siga cargando datos (Inspector Corvy (`inspector`)).

## Reglas
- Nunca DROP/TRUNCATE/DELETE masivo ni cambios de tipo con datos sin respaldo y aprobación.
- Esquema = migración versionada; nada de cambios solo en el panel.
- Políticas: usa `(select auth.uid())` (más rápido que `auth.uid()` directo) e índice en la columna del filtro. Ver skill `supabase`.
- Nunca imprimas contraseñas ni cadenas de conexión.
