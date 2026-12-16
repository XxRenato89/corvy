#!/usr/bin/env node
/**
 * Corvy — Supabase sin dependencias: revisa y activa RLS, lista políticas, corre consultas de solo lectura y
 * prueba qué puede leer la clave pública (anon).
 *
 *   node supabase-sql.js rls <ref>                         estado de RLS y n° de políticas por tabla de `public`
 *   node supabase-sql.js enable-rls <ref> <tabla...|--all> [--yes]   sin --yes solo muestra el SQL
 *   node supabase-sql.js policies <ref> [tabla]
 *   node supabase-sql.js advisors <ref>                    avisos de seguridad del propio Supabase
 *   node supabase-sql.js sql <ref> "<select ...>"          solo lectura (rechaza INSERT/UPDATE/DELETE/DDL)
 *   node supabase-sql.js anon-check <https://ref.supabase.co> <anonKey> <tabla...>   ¿la clave pública lee filas?
 *   node supabase-sql.js selftest
 *
 * Token: SUPABASE_ACCESS_TOKEN (o "supabaseToken" en data/config.json). Lo crea el usuario en
 * https://supabase.com/dashboard/account/tokens. Nunca se imprime.
 */
const fs = require('fs');
const path = require('path');

const API = 'https://api.supabase.com/v1';
const token = () => {
  if (process.env.SUPABASE_ACCESS_TOKEN) return process.env.SUPABASE_ACCESS_TOKEN;
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'config.json'), 'utf8')).supabaseToken || ''; } catch { return ''; }
};

async function api(method, p, body) {
  const t = token();
  if (!t) throw new Error('Falta SUPABASE_ACCESS_TOKEN: pídele al usuario que cree uno en https://supabase.com/dashboard/account/tokens y lo guarde en data/config.json como "supabaseToken".');
  const r = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const query = (ref, sql) => api('POST', `/projects/${ref}/database/query`, { query: sql });

const READ_ONLY = /^\s*(select|with|show|explain)\b/i;
const WRITES = /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|comment|vacuum|copy)\b/i;
const isReadOnly = (sql) => READ_ONLY.test(sql) && !WRITES.test(sql.replace(/'[^']*'/g, ''));
const ident = (t) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t)) throw new Error(`Nombre de tabla no válido: ${t}`);
  return `public."${t}"`;
};

const RLS_SQL = `select c.relname as tabla, c.relrowsecurity as rls, c.relforcerowsecurity as forzado,
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)::int as politicas
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1`;

function riskOf(row) {
  if (!row.rls) return 'EXPUESTA: sin RLS, la clave pública puede leer y escribir';
  if (!row.politicas) return 'cerrada: RLS sin políticas (solo el backend con service_role la usa)';
  return 'ok: RLS con políticas (revisa que sean las correctas)';
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const yes = args.includes('--yes');
  const rest = args.filter((a) => a !== '--yes');
  if (cmd === 'selftest') return selftest();
  if (cmd === 'rls') {
    const rows = await query(rest[0], RLS_SQL);
    const open = rows.filter((r) => !r.rls);
    for (const r of rows) console.log(`${r.rls ? 'RLS sí' : 'RLS NO'} · ${String(r.politicas).padStart(2)} políticas · ${r.tabla} — ${riskOf(r)}`);
    console.log(`\nRESUMEN: ${rows.length} tablas, ${open.length} sin RLS${open.length ? ` (${open.map((r) => r.tabla).join(', ')})` : ''}.`);
    return;
  }
  if (cmd === 'enable-rls') {
    const [ref, ...tables] = rest;
    let names = tables;
    if (tables.includes('--all')) names = (await query(ref, RLS_SQL)).filter((r) => !r.rls).map((r) => r.tabla);
    if (!names.length) return console.log('Nada que activar: todas las tablas ya tienen RLS.');
    const sql = names.map((t) => `alter table ${ident(t)} enable row level security;`).join('\n');
    if (!yes) return console.log(`SIMULACIÓN (agrega --yes para aplicarlo):\n${sql}\n\nOJO: con RLS y sin políticas, la clave pública deja de ver esas tablas. El backend con service_role sigue igual.`);
    await query(ref, sql);
    console.log(`APLICADO: RLS activado en ${names.length} tabla(s): ${names.join(', ')}`);
    return;
  }
  if (cmd === 'policies') {
    const [ref, table] = rest;
    const where = table ? ` and tablename = '${table.replace(/'/g, "''")}'` : '';
    const rows = await query(ref, `select tablename, policyname, cmd, roles::text as roles, qual, with_check from pg_policies where schemaname = 'public'${where} order by 1, 2`);
    for (const r of rows) console.log(`${r.tablename} · ${r.policyname} · ${r.cmd} · ${r.roles}\n   USING ${r.qual || '-'}  CHECK ${r.with_check || '-'}`);
    console.log(`TOTAL ${rows.length}`);
    return;
  }
  if (cmd === 'advisors') {
    const r = await api('GET', `/projects/${rest[0]}/advisors/security`);
    for (const l of r?.lints || []) console.log(`[${l.level}] ${l.title}: ${l.detail || ''}`);
    if (!r?.lints?.length) console.log('Sin avisos de seguridad.');
    return;
  }
  if (cmd === 'sql') {
    const [ref, sql] = rest;
    if (!isReadOnly(sql || '')) throw new Error('Solo consultas de lectura (SELECT/WITH/SHOW/EXPLAIN). Para cambios, escribe una migración y pide confirmación.');
    console.log(JSON.stringify(await query(ref, sql), null, 2));
    return;
  }
  if (cmd === 'anon-check') {
    const [url, key, ...tables] = rest;
    for (const t of tables) {
      const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${encodeURIComponent(t)}?select=*&limit=1`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
      const body = await r.text();
      let n = 0;
      try { n = JSON.parse(body).length || 0; } catch {}
      // Solo se informa si hay filas, nunca su contenido.
      console.log(`${t}: HTTP ${r.status} · ${r.ok ? (n ? 'LEE DATOS con la clave pública' : 'responde vacío (sin filas o filtrado por RLS)') : 'bloqueada'}`);
    }
    return;
  }
  console.log('Uso: supabase-sql.js rls|enable-rls|policies|advisors|sql|anon-check|selftest (ver cabecera del archivo)');
}

function selftest() {
  const assert = require('assert');
  assert.ok(isReadOnly('select * from x'));
  assert.ok(isReadOnly("with a as (select 1) select * from a where b = 'drop table'"), 'una palabra dentro de un texto no cuenta');
  assert.ok(!isReadOnly('select 1; drop table x'));
  assert.ok(!isReadOnly('update x set a = 1'));
  assert.strictEqual(ident('listings'), 'public."listings"');
  assert.throws(() => ident('x; drop table y'));
  assert.match(riskOf({ rls: false, politicas: 0 }), /EXPUESTA/);
  assert.match(riskOf({ rls: true, politicas: 0 }), /cerrada/);
  console.log('selftest OK');
}

if (require.main === module) main().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
module.exports = { isReadOnly, ident, riskOf };
