/**
 * Corvy — Sistema de aprendizaje continuo y auto-mejora:
 *   1. saveRule / listRules: guarda reglas de diseño (Forja learned-rules.md) o código/trabajo (data/learned-patterns.md).
 *   2. saveFeedback: registra correcciones del usuario (anti-patrones) para no repetir el mismo error.
 *   3. compactRules: deduplica y consolida reglas por sección cuando la base crece.
 *   4. rulesForComponent / auditProject: cruza las reglas aprendidas por componente contra los archivos reales (.tsx/.vue/.jsx) de un proyecto.
 *   5. saveSkill: crea o mejora skills propias en workspace/.agents/skills/<nombre>/SKILL.md con respaldo previo.
 * Uso CLI:
 *   node src/ai/learn.js [test]
 *   node src/ai/learn.js audit <ruta_proyecto> [componente]
 *   node src/ai/learn.js rules [componente]
 *   node src/ai/learn.js compact
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SKILLS_DIR = path.join(ROOT, 'workspace', '.agents', 'skills');
const SKILL_HISTORY_DIR = path.join(ROOT, 'data', 'skill-history');
// Forja (diseño) no se publica: en un clon nuevo no existe. Si no está instalada, las reglas de diseño viven en
// data/learned-design.md (privado) en vez de crear una carpeta "forja" a medias sin SKILL.md.
const FORJA_LEARNED_PATH = fs.existsSync(path.join(SKILLS_DIR, 'forja', 'SKILL.md'))
  ? path.join(SKILLS_DIR, 'forja', 'references', 'learned-rules.md')
  : path.join(ROOT, 'data', 'learned-design.md');
const CORVY_LEARNED_PATH = path.join(ROOT, 'data', 'learned-patterns.md');
const BLUEPRINTS_PATH = path.join(ROOT, 'data', 'project-blueprints.json');

const HEADER_DESIGN = [
  '# Reglas de Diseño Aprendidas (Forja)',
  '',
  'Reglas prácticas extraídas por Corvy desde reels, videos y referencias del usuario. Antes de entregar una pantalla en Forja o editar componentes UI, aplica únicamente las reglas que correspondan a los componentes presentes.',
  ''
].join('\n');

// Lo único que va en cada prompt. Todo lo demás vive en skills que Corvy lee cuando aplican.
const GOLD_MAX = 12;
const HEADER_CODE = [
  '# Reglas de Oro del usuario',
  '',
  'Correcciones generales que Corvy aplica siempre. Lo específico de un proyecto, tecnología o diseño va en su skill.',
  '',
  '## Correcciones del Usuario (Reglas de Oro)',
  ''
].join('\n');

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const COMPONENT_TAGS = {
  search: /\b(buscador(es)?|search|filtro(s)?|debounce|autocomplet|acentos|lupa)\b/i,
  datepicker: /\b(date\s*picker|calendario|fecha(s)?|rango|noches|dias de 2 letras|checkin|checkout)\b/i,
  chart: /\b(grafica(s)?|grafico(s)?|chart|sparkline|metrica(s)?|tendencia|tooltip|variacion|marcador(es)?|tabular-nums)\b/i,
  table: /\b(tabla(s)?|table|columna(s)?|fila(s)?|paginacion|ordenamiento|tabular)\b/i,
  form: /\b(formulario(s)?|input(s)?|checkout|pago|tarjeta|onblur|validacion|apellido(s)?|login|contrasena|dropdown|select)\b/i,
  empty: /\b(empty\s*state|sin datos|vacio|skeleton(s)?|spinner(s)?|carga progresiva|shimmer)\b/i,
  nav: /\b(sidebar|navegacion|icono(s)?|menu|zona del pulgar|fitts|movil|carrusel|slides|tabs)\b/i,
  button: /\b(boton(es)?|cta|primario|secundario|destructiv|doble negacion|confirmacion)\b/i,
  layout: /\b(jerarquia|tipograf|color|contraste|escala de grises|espaciado|borde(s)?|proximidad|hick|consistencia|12px)\b/i
};

function detectComponentTags(text) {
  const t = norm(text);
  const tags = Object.entries(COMPONENT_TAGS).filter(([, re]) => re.test(t)).map(([k]) => k);
  return tags.length ? tags : ['layout'];
}

function targetFile(category = 'design') {
  const c = String(category || 'design').toLowerCase();
  return c === 'design' || c === 'forja' || c === 'ui'
    ? { path: FORJA_LEARNED_PATH, header: HEADER_DESIGN, kind: 'design' }
    : { path: CORVY_LEARNED_PATH, header: HEADER_CODE, kind: 'code' };
}

function ensureFile(filePath, header) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, header, 'utf8');
}

const skillSlug = (name) => norm(name).replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
const skillFileOf = (slug) => path.join(SKILLS_DIR, slug, 'SKILL.md');
const listSkillNames = () => { try { return fs.readdirSync(SKILLS_DIR).filter((d) => fs.existsSync(skillFileOf(d))); } catch { return []; } };

function backupSkill(slug) {
  const f = skillFileOf(slug);
  if (!fs.existsSync(f)) return;
  fs.mkdirSync(SKILL_HISTORY_DIR, { recursive: true });
  fs.copyFileSync(f, path.join(SKILL_HISTORY_DIR, `${slug}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.md`));
}

const cleanRules = (rules) => (Array.isArray(rules) ? rules : [rules]).map((r) => String(r || '').replace(/\s+/g, ' ').trim()).filter((r) => r.length >= 4);

// Lo repetible (patrón, diseño, procedimiento, datos de un proyecto) se suma a una skill existente o a una nueva.
function saveToSkill({ skill, description = '', title = '', source = '', rules = [] } = {}) {
  const slug = skillSlug(skill);
  if (!slug || slug.length < 2) return { ok: false, message: `Indica "skill": una existente (${listSkillNames().join(', ')}) o un nombre nuevo con "description".` };
  const file = skillFileOf(slug);
  const exists = fs.existsSync(file);
  if (!exists && !String(description).trim()) return { ok: false, message: `La skill "${slug}" no existe. Si el tema no encaja en ninguna (${listSkillNames().join(', ')}), créala pasando también "description" (cuándo leerla, máx. 140 caracteres).` };
  const current = exists ? fs.readFileSync(file, 'utf8') : '';
  const currentLow = norm(current);
  const list = cleanRules(rules).filter((r) => !currentLow.includes(norm(r)));
  if (!list.length) return { ok: true, added: 0, path: file, message: `Esas reglas ya estaban en la skill "${slug}".` };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  backupSkill(slug);
  const date = new Date().toISOString().slice(0, 10);
  const head = `## ${String(title || 'Aprendido').trim()} (${date})${source ? ` — ${source}` : ''}`;
  const base = exists ? current.trimEnd() : ['---', `name: ${slug}`, `description: "${String(description).replace(/"/g, "'").replace(/\s+/g, ' ').trim().slice(0, 140)}"`, '---', '', `# ${title || slug}`].join('\n');
  fs.writeFileSync(file, `${base}\n\n${head}\n${list.map((r) => `- ${r}`).join('\n')}\n`, 'utf8');
  return { ok: true, added: list.length, path: file, message: `${exists ? 'Agregué' : 'Creé la skill y agregué'} ${list.length} regla(s) en "${slug}".` };
}

const goldCount = () => { try { return fs.readFileSync(CORVY_LEARNED_PATH, 'utf8').split(/\r?\n/).filter((l) => l.startsWith('- ')).length; } catch { return 0; } };

function saveRule({ category = 'design', title = '', source = '', rules = [], skill = '', description = '' } = {}) {
  if (skill) return saveToSkill({ skill, description, title, source, rules });
  const t = targetFile(category);
  if (t.kind === 'code') return saveToSkill({ skill, description, title, source, rules });
  ensureFile(t.path, t.header);
  const existing = fs.readFileSync(t.path, 'utf8');
  const existingLow = norm(existing);
  const list = (Array.isArray(rules) ? rules : [rules])
    .map((r) => String(r || '').replace(/\s+/g, ' ').trim())
    .filter((r) => r.length >= 4 && !existingLow.includes(norm(r)));
  if (!list.length) {
    return { ok: true, added: 0, path: t.path, message: 'Esas reglas ya estaban guardadas.' };
  }
  const date = new Date().toISOString().slice(0, 10);
  const head = `## ${String(title || 'Reglas aprendidas').trim()} (${date})${source ? ` — ${source}` : ''}`;
  const block = `\n${head}\n${list.map((r) => `- ${r}`).join('\n')}\n`;
  fs.appendFileSync(t.path, block, 'utf8');
  return {
    ok: true,
    added: list.length,
    category: t.kind,
    path: t.path,
    message: `Guardé ${list.length} regla(s) en ${t.kind === 'design' ? 'Forja (learned-rules.md)' : 'patrones de Corvy (learned-patterns.md)'}.`
  };
}

// Corrección del usuario: si es de un proyecto o tema va a su skill; si es general, a las Reglas de Oro (con tope).
function saveFeedback({ mistake = '', correction = '', context = '', skill = '', description = '' } = {}) {
  const m = String(mistake || '').replace(/\s+/g, ' ').trim();
  const c = String(correction || '').replace(/\s+/g, ' ').trim();
  if (!c) return { ok: false, message: 'Indica la corrección a guardar (correction).' };
  const line = m ? `Evitar: ${m} -> Hacer siempre: ${c}${context ? ` (${context})` : ''}` : `${c}${context ? ` (${context})` : ''}`;
  if (skill) return saveToSkill({ skill, description, title: 'Correcciones del usuario', rules: [line] });
  ensureFile(CORVY_LEARNED_PATH, HEADER_CODE);
  const raw = fs.readFileSync(CORVY_LEARNED_PATH, 'utf8');
  if (norm(raw).includes(norm(line))) return { ok: true, added: 0, path: CORVY_LEARNED_PATH, message: 'Esa corrección ya estaba guardada.' };
  if (goldCount() >= GOLD_MAX) return { ok: false, message: `Ya hay ${GOLD_MAX} Reglas de Oro. Guarda esta corrección en la skill del tema con "skill", o fusiona dos reglas parecidas antes de agregar otra.` };
  fs.writeFileSync(CORVY_LEARNED_PATH, `${raw.trimEnd()}\n- ${line}\n`, 'utf8');
  return { ok: true, added: 1, path: CORVY_LEARNED_PATH, message: 'Guardé la corrección en las Reglas de Oro.' };
}

function compactFile(filePath, header) {
  if (!fs.existsSync(filePath)) return { before: 0, after: 0 };
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const sections = new Map();
  let curSec = 'General';
  let before = 0;
  let after = 0;
  const seenBullets = new Set();

  for (const line of lines) {
    const h = line.match(/^##\s+(.+)$/);
    if (h) {
      curSec = h[1].trim();
      if (!sections.has(curSec)) sections.set(curSec, []);
      continue;
    }
    const b = line.match(/^-\s+(.+)$/);
    if (b) {
      before++;
      const clean = b[1].replace(/\s+/g, ' ').trim();
      const key = norm(clean).replace(/[^a-z0-9]/g, '').slice(0, 140);
      if (!key || seenBullets.has(key)) continue;
      seenBullets.add(key);
      if (!sections.has(curSec)) sections.set(curSec, []);
      sections.get(curSec).push(`- ${clean}`);
      after++;
    }
  }

  const out = [header.trim()];
  for (const [sec, items] of sections) {
    if (!items.length) continue;
    out.push(`\n## ${sec}\n${items.join('\n')}`);
  }
  fs.writeFileSync(filePath, out.join('\n') + '\n', 'utf8');
  return { before, after, removed: before - after };
}

function compactRules(category = 'all') {
  ensureFile(FORJA_LEARNED_PATH, HEADER_DESIGN);
  ensureFile(CORVY_LEARNED_PATH, HEADER_CODE);
  const c = String(category || 'all').toLowerCase();
  const d = (c === 'all' || c === 'design') ? compactFile(FORJA_LEARNED_PATH, HEADER_DESIGN) : null;
  const p = (c === 'all' || c === 'code') ? compactFile(CORVY_LEARNED_PATH, HEADER_CODE) : null;
  const parts = [];
  if (d) parts.push(`Diseño: ${d.after} reglas únicas (${d.removed} duplicadas eliminadas)`);
  if (p) parts.push(`Código/Correcciones: ${p.after} reglas únicas (${p.removed} duplicadas eliminadas)`);
  return { ok: true, design: d, code: p, message: parts.join(' · ') };
}

function parseTaggedRules() {
  ensureFile(FORJA_LEARNED_PATH, HEADER_DESIGN);
  const raw = fs.readFileSync(FORJA_LEARNED_PATH, 'utf8');
  let curTitle = '';
  const rules = [];
  for (const line of raw.split(/\r?\n/)) {
    const h = line.match(/^##\s+(.+)$/);
    if (h) { curTitle = h[1].trim(); continue; }
    const b = line.match(/^-\s+(.+)$/);
    if (b) {
      const text = b[1].trim();
      const tags = detectComponentTags(`${curTitle} ${text}`);
      rules.push({ text, section: curTitle, tags });
    }
  }
  return rules;
}

function rulesForComponent(component = 'all') {
  const c = norm(component || 'all').trim();
  const all = parseTaggedRules();
  if (!c || c === 'all' || c === 'todos') return all;
  return all.filter((r) => r.tags.includes(c) || norm(r.text).includes(c) || norm(r.section).includes(c));
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.expo', '.next', 'dist', 'build', 'android', 'ios', '.designs']);
function walkUiFiles(dir, depth = 5, out = []) {
  if (depth < 0 || out.length >= 250 || !fs.existsSync(dir)) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (out.length >= 250) break;
    if (e.name.startsWith('.') && e.isDirectory()) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walkUiFiles(full, depth - 1, out);
    } else if (/\.(tsx|jsx|vue)$/i.test(e.name) && !/\.test\.|\.spec\./i.test(e.name)) {
      out.push(full);
    }
  }
  return out;
}

function gitChangedFiles(root) {
  try {
    const out = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 6000 });
    return out.split(/\r?\n/)
      .map((l) => l.slice(3).trim().replace(/^.*->\s*/, '').replace(/^"|"$/g, ''))
      .filter(Boolean)
      .map((rel) => path.resolve(root, rel))
      .filter((p) => fs.existsSync(p) && /\.(tsx|jsx|vue|js|ts)$/i.test(p));
  } catch {
    return [];
  }
}

// Una subcarpeta (apps/api) suma a la skill de su proyecto padre si ya existe; si no, a proyecto-<carpeta>.
function projectSkillFor(root) {
  for (let dir = root; path.dirname(dir) !== dir; dir = path.dirname(dir)) {
    const slug = `proyecto-${skillSlug(path.basename(dir))}`;
    if (fs.existsSync(skillFileOf(slug))) return slug;
  }
  return `proyecto-${skillSlug(path.basename(root))}`;
}

/**
 * Escanea un proyecto y aprende su estructura de carpetas, stack y patrones de código.
 * Guarda el blueprint en data/project-blueprints.json y las convenciones en la skill proyecto-<nombre>.
 */
function learnRepo({ projectPath, save = true } = {}) {
  const root = path.resolve(String(projectPath || ROOT));
  if (!fs.existsSync(root)) return { ok: false, message: `No existe la carpeta: ${root}` };
  const name = path.basename(root);

  // 1. Estructura de carpetas (2 niveles relevantes)
  const folders = [];
  const topDirs = fs.readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name))
    .map((e) => e.name);
  for (const d of topDirs) {
    let subs = [];
    try {
      subs = fs.readdirSync(path.join(root, d), { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name))
        .map((e) => e.name)
        .slice(0, 12);
    } catch {}
    folders.push(subs.length ? `${d}/{${subs.join(',')}}` : d);
  }

  // 2. Stack y scripts desde package.json (raíz + subpaquetes de 1er nivel)
  const pkgs = [path.join(root, 'package.json'), ...topDirs.map((d) => path.join(root, d, 'package.json'))].filter((p) => fs.existsSync(p));
  const deps = new Set();
  const scripts = {};
  for (const p of pkgs) {
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      const scope = path.dirname(p) === root ? 'root' : path.basename(path.dirname(p));
      for (const k of Object.keys({ ...j.dependencies, ...j.devDependencies })) deps.add(k);
      if (j.scripts) scripts[scope] = Object.keys(j.scripts).slice(0, 8);
    } catch {}
  }
  const KNOWN_STACK = ['vue', 'react', 'react-native', 'expo', 'next', 'vite', 'tailwindcss', 'lucide-vue-next', 'lucide-react', '@supabase/supabase-js', 'prisma', 'express', 'fastify'];
  const stack = KNOWN_STACK.filter((k) => deps.has(k));

  // 3. Muestreo de archivos de código para inferir convenciones reales
  const codeFiles = [];
  function walkCode(dir, depth = 4) {
    if (depth < 0 || codeFiles.length >= 120) return;
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (codeFiles.length >= 120) break;
      if (e.name.startsWith('.') && e.isDirectory()) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walkCode(full, depth - 1); }
      else if (/\.(js|ts|tsx|jsx|vue)$/i.test(e.name)) codeFiles.push(full);
    }
  }
  walkCode(root);

  let cjsCount = 0, esmCount = 0, aliasAtCount = 0, inlineTestCount = 0, cssVarCount = 0, tsCount = 0;
  for (const f of codeFiles.slice(0, 60)) {
    if (/\.tsx?$/i.test(f)) tsCount++;
    let src = '';
    try { src = fs.readFileSync(f, 'utf8').slice(0, 4000); } catch { continue; }
    if (/\brequire\s*\(|module\.exports\b/.test(src)) cjsCount++;
    if (/\bimport\s+[\s\S]{1,80}\bfrom\s+['"]|\bexport\s+(default|function|const)\b/.test(src)) esmCount++;
    if (/from\s+['"]@\//.test(src)) aliasAtCount++;
    if (/require\.main\s*===\s*module/.test(src)) inlineTestCount++;
    if (/var\(--(?:col|color|bg|surface|accent)/.test(src)) cssVarCount++;
  }

  const conventions = [];
  if (cjsCount && esmCount) conventions.push(`Módulos mixtos: backend en CommonJS (require/module.exports, ${cjsCount} archivos) y frontend en ESM (import/export, ${esmCount} archivos)`);
  else if (esmCount > cjsCount) conventions.push(`Módulos ESM (import/export)${tsCount ? ' con TypeScript' : ''}`);
  else if (cjsCount) conventions.push('Módulos CommonJS (require / module.exports) sin transpilador');
  if (aliasAtCount > 0) conventions.push('Imports de frontend usan alias "@/..."');
  if (inlineTestCount > 2) conventions.push(`Autotests integrados al final de cada módulo con "if (require.main === module)" (${inlineTestCount} módulos)`);
  if (cssVarCount > 2) conventions.push('Estilos basados en tokens CSS (var(--col-*), var(--color-*), var(--bg), var(--accent))');

  const blueprint = {
    name,
    path: root,
    updatedAt: new Date().toISOString().slice(0, 10),
    folders,
    stack,
    scripts,
    conventions
  };

  let allBlueprints = {};
  try { allBlueprints = JSON.parse(fs.readFileSync(BLUEPRINTS_PATH, 'utf8')); } catch {}
  allBlueprints[name] = blueprint;
  fs.mkdirSync(path.dirname(BLUEPRINTS_PATH), { recursive: true });
  fs.writeFileSync(BLUEPRINTS_PATH, JSON.stringify(allBlueprints, null, 2), 'utf8');

  if (save) {
    const rules = [
      `Estructura de carpetas de ${name}: ${folders.join(', ')}. Respetar esta ubicación al crear o mover módulos.`,
      ...(stack.length ? [`Stack de ${name}: ${stack.join(', ')}.`] : []),
      ...conventions.map((c) => `${name}: ${c}.`)
    ];
    saveToSkill({
      skill: projectSkillFor(root),
      description: `Proyecto ${name} (${root}): estructura, stack y convenciones. Leer antes de trabajar ahí.`,
      title: `Arquitectura y patrones de ${name}`, source: root, rules
    });
  }

  const summary = [
    `PROYECTO APRENDIDO: ${name} (${codeFiles.length} archivos analizados)`,
    `• Carpetas: ${folders.join(' | ')}`,
    `• Stack: ${stack.join(', ') || 'Node.js / nativo'}`,
    `• Convenciones:\n  - ${conventions.join('\n  - ') || 'Estándar del repositorio'}`
  ].join('\n');
  return { ok: true, blueprint, message: summary };
}

function auditProject({ projectPath, component = 'all', diffOnly = false } = {}) {
  const root = path.resolve(String(projectPath || ROOT));
  if (!fs.existsSync(root)) return { ok: false, message: `No existe la ruta: ${root}` };
  const files = diffOnly ? gitChangedFiles(root) : walkUiFiles(root);
  if (!files.length) {
    return { ok: true, filesScanned: 0, groups: {}, message: diffOnly ? `Sin archivos UI/código modificados en git diff (${path.basename(root)}).` : `No encontré componentes (.tsx/.jsx/.vue) en ${root}` };
  }

  const FILE_PATTERNS = {
    search: {
      detect: /\b(search|buscador|buscar|filter|filtro)\b/i,
      check: (src) => {
        const issues = [];
        if (!/normalize\s*\(\s*['"]NFD['"]\s*\)/i.test(src)) issues.push('Falta normalización de acentos (normalize("NFD")) para búsqueda en español');
        if (!/setTimeout|debounce|useDeferredValue/i.test(src)) issues.push('Sin debounce visible al escribir');
        return issues;
      }
    },
    datepicker: {
      detect: /\b(calendar|date\s*picker|DateSelection|DateTime|fecha)\b/i,
      check: (src) => {
        const issues = [];
        if (!/tabular-nums/i.test(src)) issues.push('Usar números tabulares y abreviaturas de 2 letras (Lu/Ma/Mi) con rango claro');
        return issues;
      }
    },
    chart: {
      detect: /\b(chart|graph|grafic|sparkline|earnings|metric|stats)\b/i,
      check: (src) => {
        const issues = [];
        if (!/tabular-nums/i.test(src)) issues.push('Falta tabular-nums en cifras/contadores para evitar saltos de layout');
        return issues;
      }
    },
    table: {
      detect: /<table\b|\bDataTable\b|\bTableRow\b|\bthead\b/i,
      check: (src) => {
        const issues = [];
        if (!/tabular-nums|text-right/i.test(src)) issues.push('Alinear números/acciones a la derecha con tabular-nums');
        return issues;
      }
    },
    form: {
      detect: /\b(checkout|payment|login|signin|register|form|TextInput|input)\b/i,
      check: (src) => {
        const issues = [];
        if (/confirmPassword|confirmar/i.test(src) && /login|signin/i.test(src)) issues.push('Login debe pedir solo correo y contraseña');
        return issues;
      }
    },
    empty: {
      detect: /\b(sin datos|no hay|empty|favorit|skeleton|loading)\b/i,
      check: (src) => {
        const issues = [];
        if (/sin datos|no hay resultados/i.test(src)) issues.push('Reemplazar "Sin datos" plano por empty state explicativo + 1 CTA');
        return issues;
      }
    }
  };

  const want = norm(component || 'all');
  const groups = {};
  for (const f of files) {
    let src = '';
    try { src = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(root, f).replace(/\\/g, '/');
    const probeText = `${path.basename(f)} ${src.slice(0, 6000)}`;
    const tinyFont = src.match(/text-\[(?:8|9|10|11)px\]|fontSize:\s*(?:8|9|10|11)\b/);

    for (const [tag, cfg] of Object.entries(FILE_PATTERNS)) {
      if (want !== 'all' && want !== 'todos' && want !== tag) continue;
      if (!cfg.detect.test(probeText)) continue;
      if (!groups[tag]) groups[tag] = [];
      const issues = cfg.check(src);
      if (tinyFont) issues.push(`Tipografía menor a 12px detectada (${tinyFont[0]}); mínimo recomendado 12px`);
      groups[tag].push({ file: rel, issues });
    }
  }

  const lines = [`AUDITORÍA UX POR COMPONENTE: ${path.basename(root)} (${files.length} archivos escaneados)`];
  for (const [tag, hits] of Object.entries(groups)) {
    const rules = rulesForComponent(tag).slice(0, 5);
    lines.push(`\n=== [${tag.toUpperCase()}] (${hits.length} archivo(s)) ===`);
    for (const h of hits.slice(0, 8)) {
      lines.push(`• ${h.file}${h.issues.length ? ` -> ${h.issues.join('; ')}` : ''}`);
    }
    if (rules.length) {
      lines.push(`Reglas aprendidas a aplicar en [${tag}]:`);
      for (const r of rules) lines.push(`  - ${r.text}`);
    }
  }
  return { ok: true, project: root, filesScanned: files.length, groups, message: lines.join('\n') };
}

function saveSkill({ name, description = '', content = '', append = false } = {}) {
  const slug = String(name || '').toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (!slug || slug.length < 2) return { ok: false, message: 'Nombre de skill inválido.' };
  const bodyText = String(content || '').trim();
  if (!bodyText) return { ok: false, message: 'Falta el contenido (content) de la skill.' };

  const skillDir = path.join(SKILLS_DIR, slug);
  const skillFile = path.join(skillDir, 'SKILL.md');
  fs.mkdirSync(skillDir, { recursive: true });

  if (fs.existsSync(skillFile)) {
    fs.mkdirSync(SKILL_HISTORY_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    fs.copyFileSync(skillFile, path.join(SKILL_HISTORY_DIR, `${slug}-${stamp}.md`));
  }

  if (append && fs.existsSync(skillFile)) {
    fs.appendFileSync(skillFile, `\n\n${bodyText}\n`, 'utf8');
    return { ok: true, path: skillFile, message: `Skill "${slug}" ampliada (respaldo guardado en data/skill-history).` };
  }

  const hasFrontmatter = /^---\r?\n[\s\S]+?\r?\n---/.test(bodyText);
  const full = hasFrontmatter
    ? `${bodyText}\n`
    : ['---', `name: ${slug}`, `description: "${String(description || `Skill ${slug} aprendida por Corvy`).replace(/"/g, "'")}"`, '---', '', bodyText, ''].join('\n');
  fs.writeFileSync(skillFile, full, 'utf8');
  return { ok: true, path: skillFile, message: `Skill "${slug}" guardada en ${skillFile}.` };
}

function listRules(category = 'all') {
  ensureFile(FORJA_LEARNED_PATH, HEADER_DESIGN);
  ensureFile(CORVY_LEARNED_PATH, HEADER_CODE);
  const c = String(category || 'all').toLowerCase();
  const parts = [];
  if (c === 'all' || c === 'design' || c === 'forja') {
    if (fs.existsSync(FORJA_LEARNED_PATH)) parts.push(fs.readFileSync(FORJA_LEARNED_PATH, 'utf8').trim());
  }
  if (c === 'all' || c === 'code' || c === 'workflow') {
    if (fs.existsSync(CORVY_LEARNED_PATH)) parts.push(fs.readFileSync(CORVY_LEARNED_PATH, 'utf8').trim());
  }
  return parts.filter(Boolean).join('\n\n---\n\n');
}

// Solo las Reglas de Oro van en cada prompt.
function summaryForPrompt() {
  ensureFile(CORVY_LEARNED_PATH, HEADER_CODE);
  const lines = fs.readFileSync(CORVY_LEARNED_PATH, 'utf8').split(/\r?\n/).filter((l) => l.startsWith('- '));
  return [...new Set(lines)].join('\n');
}

module.exports = {
  FORJA_LEARNED_PATH, CORVY_LEARNED_PATH, BLUEPRINTS_PATH,
  saveRule, saveToSkill, saveFeedback, compactRules, projectSkillFor,
  rulesForComponent, auditProject, learnRepo, saveSkill,
  listRules, summaryForPrompt
};

if (require.main === module) {
  const assert = require('assert');
  const cmd = (process.argv[2] || 'test').toLowerCase();
  if (cmd === 'repo') {
    const r = learnRepo({ projectPath: process.argv[3] || ROOT, save: !process.argv.includes('--no-save') });
    console.log(r.message);
    process.exit(r.ok ? 0 : 1);
  }
  if (cmd === 'audit') {
    const diffOnly = process.argv.includes('--diff');
    const args = process.argv.slice(3).filter((a) => !a.startsWith('--'));
    const r = auditProject({ projectPath: args[0] || ROOT, component: args[1] || 'all', diffOnly });
    console.log(r.message);
    process.exit(r.ok ? 0 : 1);
  }
  if (cmd === 'rules') {
    const list = rulesForComponent(process.argv[3] || 'all');
    for (const r of list) console.log(`[${r.tags.join(',')}] ${r.text}`);
    process.exit(0);
  }
  if (cmd === 'compact') {
    console.log(compactRules(process.argv[3] || 'all').message);
    process.exit(0);
  }
  ensureFile(FORJA_LEARNED_PATH, HEADER_DESIGN);
  ensureFile(CORVY_LEARNED_PATH, HEADER_CODE);
  assert.ok(fs.existsSync(FORJA_LEARNED_PATH));
  assert.ok(fs.existsSync(CORVY_LEARNED_PATH));
  const searchRules = rulesForComponent('search');
  assert.ok(Array.isArray(searchRules));
  const summary = summaryForPrompt();
  assert.ok(summary.length < 3000, 'solo las Reglas de Oro llegan al prompt');
  const os = require('os');
  const slug = `zz-test-${process.pid}`;
  assert.strictEqual(saveRule({ category: 'code', title: 'X', rules: ['Regla de prueba uno'] }).ok, false, 'código sin skill se rechaza');
  assert.strictEqual(saveToSkill({ skill: slug, rules: ['Regla de prueba uno'] }).ok, false, 'skill nueva exige description');
  assert.strictEqual(saveToSkill({ skill: slug, description: 'Prueba', title: 'Tema', rules: ['Regla de prueba uno'] }).added, 1);
  assert.strictEqual(saveRule({ skill: slug, rules: ['regla de prueba UNO', 'Regla de prueba dos'] }).added, 1, 'no duplica');
  const body = fs.readFileSync(skillFileOf(slug), 'utf8');
  assert.ok(body.startsWith('---\nname: ' + slug) && body.includes('- Regla de prueba dos'));
  fs.rmSync(path.dirname(skillFileOf(slug)), { recursive: true, force: true });
  for (const f of fs.readdirSync(SKILL_HISTORY_DIR)) if (f.startsWith(slug)) fs.rmSync(path.join(SKILL_HISTORY_DIR, f));
  // Una subcarpeta usa la skill de su proyecto padre (sin depender de cómo se llame la carpeta donde se clonó Corvy).
  const proj = `proyecto-${slug}`;
  saveToSkill({ skill: proj, description: 'Prueba', title: 'Tema', rules: ['Regla de prueba uno'] });
  assert.strictEqual(projectSkillFor(path.join(os.tmpdir(), slug, 'apps', 'api')), proj, 'subcarpeta usa la skill del proyecto padre');
  assert.strictEqual(projectSkillFor(path.join(os.tmpdir(), 'otra-app')), 'proyecto-otra-app');
  fs.rmSync(path.dirname(skillFileOf(proj)), { recursive: true, force: true });
  for (const f of fs.readdirSync(SKILL_HISTORY_DIR)) if (f.startsWith(proj)) fs.rmSync(path.join(SKILL_HISTORY_DIR, f));
  console.log(`OK learn.js — ${parseTaggedRules().length} reglas indexadas por componente`);
}
