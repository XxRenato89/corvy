// Markdown básico de las respuestas, como datos: se dibuja con nodos de Vue y nunca como HTML.
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n](?:[^\n]*?[^*\n])?\*\*)|(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))|(https?:\/\/[^\s<>)\]]+)|(\[[^\]\n]+\]\(file:[^)\n]*\))|(?<![\w*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![\w*])/g;

// Código citado: [soporte.js](file:///C:/…/soporte.js#L35-L42) -> nombre y línea, sin la ruta del PC.
function fileRef(source) {
  const [, label, href] = source.match(/^\[([^\]]+)\]\((.+)\)$/);
  const line = href.match(/#?L(\d+)(?:-L?(\d+))?$/);
  return { type: 'file', name: label.replace(/`/g, '').split(/[\\/]/).pop(), line: line ? `L${line[1]}${line[2] && line[2] !== line[1] ? `-${line[2]}` : ''}` : '' };
}

export function parseInline(text) {
  const source = String(text ?? '');
  const nodes = [];
  let last = 0;
  const pushText = (value) => { if (value) nodes.push({ type: 'text', value }); };
  for (const match of source.matchAll(INLINE)) {
    pushText(source.slice(last, match.index));
    let end = match.index + match[0].length;
    if (match[1]) nodes.push({ type: 'code', value: match[1].slice(1, -1) });
    else if (match[2]) nodes.push({ type: 'bold', children: parseInline(match[2].slice(2, -2)) });
    else if (match[3]) {
      const [, label, href] = match[3].match(/^\[([^\]]+)\]\((.+)\)$/);
      nodes.push({ type: 'link', href, label });
    } else if (match[4]) {
      const href = match[4].replace(/[.,;:!?]+$/, '');
      end = match.index + href.length;
      nodes.push({ type: 'link', href, label: href });
    } else if (match[5]) nodes.push(fileRef(match[5]));
    else nodes.push({ type: 'italic', children: parseInline(match[6]) });
    last = end;
  }
  pushText(source.slice(last));
  return nodes;
}

const FENCE = /^\s*```\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,4})\s+(.+?)\s*#*$/;
const RULE = /^\s*(?:-{3,}|\*{3,})\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const UL = /^\s*[-*•]\s+(.+)$/;
const OL = /^\s*(\d+)[.)]\s+(.+)$/;
const startsBlock = (line) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || UL.test(line) || OL.test(line);

export function parseBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fence = line.match(FENCE);
    if (fence) {
      const code = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++]);
      i++;
      blocks.push({ type: 'code', lang: fence[1], value: code.join('\n') });
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, children: parseInline(heading[2]) });
      i++;
      continue;
    }
    if (RULE.test(line)) { blocks.push({ type: 'rule' }); i++; continue; }
    if (QUOTE.test(line)) {
      const quoted = [];
      while (i < lines.length && QUOTE.test(lines[i])) quoted.push(lines[i++].match(QUOTE)[1]);
      blocks.push({ type: 'quote', children: parseInline(quoted.join('\n')) });
      continue;
    }

    const ordered = OL.test(line);
    if (ordered || UL.test(line)) {
      const pattern = ordered ? OL : UL;
      const textOf = (m) => (ordered ? m[2] : m[1]);
      const items = [];
      const start = ordered ? Number(line.match(OL)[1]) : 1;
      while (i < lines.length) {
        const current = lines[i];
        const item = current.match(pattern);
        if (item) { items.push(textOf(item)); i++; continue; }
        if (/^\s{2,}\S/.test(current) && !startsBlock(current)) { items[items.length - 1] += `\n${current.trim()}`; i++; continue; }
        // Una línea en blanco no corta la lista si sigue otro elemento del mismo tipo.
        if (!current.trim() && pattern.test(lines[i + 1] || '')) { i++; continue; }
        break;
      }
      blocks.push({ type: ordered ? 'ol' : 'ul', start, items: items.map(parseInline) });
      continue;
    }

    const paragraph = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) paragraph.push(lines[i++]);
    blocks.push({ type: 'p', children: parseInline(paragraph.join('\n')) });
  }
  return blocks;
}

const inlineText = (nodes) => nodes.map((n) => {
  if (n.children) return inlineText(n.children);
  if (n.type === 'file') return n.name;
  if (n.type === 'link') return n.label === n.href ? n.href : `${n.label} (${n.href})`;
  return n.value;
}).join('');

/** El mismo contenido sin marcas de formato: para copiar, leer en voz alta y avisos. */
export function plainText(text) {
  return parseBlocks(text).map((b) => {
    if (b.type === 'code') return b.value;
    if (b.type === 'rule') return '';
    if (b.items) return b.items.map((item, i) => `${b.type === 'ol' ? `${b.start + i}.` : '•'} ${inlineText(item)}`).join('\n');
    return inlineText(b.children);
  }).filter(Boolean).join('\n\n');
}
