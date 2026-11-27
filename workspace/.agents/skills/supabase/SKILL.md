---
name: supabase
description: Supabase RLS y PostGIS: políticas seguras y rápidas. Usar al crear o revisar tablas, policies o consultas espaciales.
---

# Supabase RLS y PostGIS

Fuente: https://supabase.com/docs/guides/database/postgres/row-level-security

- Habilita RLS en toda tabla pública y especifica el rol en la policy (TO authenticated / anon).
- Envuelve auth.uid() y auth.jwt() en (SELECT auth.uid()) dentro de las policies para que se evalúen una vez por consulta y no por fila.
- Indexa las columnas usadas en policies con B-Tree (user_id, org_id) y las geográficas con GiST, sin envolver la columna en funciones.
- Consultas espaciales complejas: funciones RPC con SECURITY INVOKER para respetar el RLS del usuario.
- Cambios en un Supabase real requieren autorización explícita del usuario.
