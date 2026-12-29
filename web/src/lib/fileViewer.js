import { reactive } from 'vue';
import { api, store } from '@/store';

export const IMG_RE = /\.(png|jpe?g|webp|gif|svg|bmp|avif)$/i;
export const VIDEO_RE = /\.(mp4|m4v|webm|mov|ogv|mkv)$/i;
export const PDF_RE = /\.pdf$/i;
export const DOCX_RE = /\.docx$/i;
export const PPTX_RE = /\.pptx$/i;
export const OFFICE_LO_RE = /\.(doc|ppt|xls|xlsx|odt|odp|ods|rtf)$/i;

export function baseName(p) {
  return String(p || '').split(/[\\/]/).pop() || '';
}

export function downloadHref(p) {
  return `/api/download?path=${encodeURIComponent(p)}${store.dlToken ? `&dl=${encodeURIComponent(store.dlToken)}` : ''}`;
}

export function inlineHref(p) {
  return `${downloadHref(p)}&inline=1`;
}

export function officePreviewHref(p) {
  return `/api/office/preview?path=${encodeURIComponent(p)}${store.dlToken ? `&dl=${encodeURIComponent(store.dlToken)}` : ''}`;
}

export function getFileViewerKind(p) {
  const s = String(p || '');
  if (IMG_RE.test(s)) return 'image';
  if (VIDEO_RE.test(s)) return 'video';
  if (PDF_RE.test(s)) return 'pdf';
  if (DOCX_RE.test(s)) return 'docx';
  if (PPTX_RE.test(s)) return 'pptx';
  if (OFFICE_LO_RE.test(s)) return 'office-pdf';
  return null;
}

export function isPreviewableFile(p) {
  return getFileViewerKind(p) !== null;
}

export function fileViewerMeta(p) {
  const kind = getFileViewerKind(p);
  const ext = (String(p || '').split('.').pop() || '').toUpperCase();
  if (kind === 'pptx' || ext === 'PPT' || ext === 'ODP') {
    return { kind, badge: ext || 'PPT', action: 'Ver presentación', tone: 'bg-amber-500/15 text-amber-400' };
  }
  if (kind === 'docx' || ext === 'DOC' || ext === 'ODT' || ext === 'RTF') {
    return { kind, badge: ext || 'DOCX', action: 'Ver documento', tone: 'bg-sky-500/15 text-sky-400' };
  }
  if (ext === 'XLSX' || ext === 'XLS' || ext === 'ODS') {
    return { kind, badge: ext, action: 'Ver hoja de cálculo', tone: 'bg-emerald-500/15 text-emerald-400' };
  }
  if (kind === 'pdf') {
    return { kind, badge: 'PDF', action: 'Ver PDF', tone: 'bg-rose-500/15 text-rose-400' };
  }
  if (kind === 'video') {
    return { kind, badge: 'VIDEO', action: 'Reproducir video', tone: 'bg-violet-500/15 text-violet-400' };
  }
  if (kind === 'image') {
    return { kind, badge: 'IMG', action: 'Ver imagen', tone: 'bg-emerald-500/15 text-emerald-400' };
  }
  return { kind: null, badge: '', action: 'Descargar', tone: 'bg-primary/10 text-primary' };
}

export const fileViewer = reactive({
  open: false,
  list: [],
  index: 0
});

const inNativeApp = () => typeof window !== 'undefined' && !!window.ReactNativeWebView;

export function openFileViewer(path, list = null) {
  if (!path) return;
  const items = Array.isArray(list) && list.length ? [...new Set(list)] : [path];
  if (!items.includes(path)) items.unshift(path);
  fileViewer.list = items;
  fileViewer.index = Math.max(0, items.indexOf(path));
  const wasOpen = fileViewer.open;
  fileViewer.open = true;
  if (!wasOpen) {
    if (inNativeApp()) window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'overlay', open: true }));
    else history.pushState({ corvyViewer: true }, '');
  }
}

export function closeFileViewer(fromHistory = false) {
  if (!fileViewer.open) return;
  fileViewer.open = false;
  if (inNativeApp()) window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'overlay', open: false }));
  else if (!fromHistory && history.state?.corvyViewer) history.back();
}

export function stepFileViewer(delta) {
  if (fileViewer.list.length <= 1) return;
  fileViewer.index = Math.min(fileViewer.list.length - 1, Math.max(0, fileViewer.index + delta));
}

// Tarjeta de archivo del chat: nombre del tipo, sigla y color.
const CARD_TYPES = [
  [/^(bat|cmd|ps1|sh|vbs)$/, 'Script', 'bg-cyan-500/15 text-cyan-300'],
  [/^(exe|msi|apk|aab)$/, 'Instalador', 'bg-orange-500/15 text-orange-300'],
  [/^(zip|rar|7z|tar|gz)$/, 'Comprimido', 'bg-yellow-500/15 text-yellow-300'],
  [/^(html?|css|jsx?|tsx?|vue|py|json|sql|ya?ml|xml)$/, 'Código', 'bg-indigo-500/15 text-indigo-300'],
  [/^(txt|md|log)$/, 'Texto', 'bg-slate-500/20 text-slate-300'],
  [/^(csv|xlsx?|ods)$/, 'Planilla', 'bg-emerald-500/15 text-emerald-400'],
  [/^(pptx?|odp)$/, 'Presentación', 'bg-amber-500/15 text-amber-400'],
  [/^(docx?|odt|rtf)$/, 'Documento', 'bg-sky-500/15 text-sky-400'],
  [/^pdf$/, 'PDF', 'bg-rose-500/15 text-rose-400'],
  [/^(mp4|m4v|webm|mov|ogv|mkv)$/, 'Video', 'bg-violet-500/15 text-violet-400']
];
export function fileCardMeta(p) {
  const ext = (/\.([a-z0-9]+)$/i.exec(baseName(p))?.[1] || '').toLowerCase();
  const [, label, tone] = CARD_TYPES.find(([re]) => re.test(ext)) || [null, 'Archivo', 'bg-primary/10 text-primary'];
  return { label, tone, badge: ext && ext.length <= 4 ? ext.toUpperCase() : 'DOC' };
}

export function fmtSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / 1024 / 1024;
  return mb < 1024 ? `${mb.toFixed(mb < 10 ? 1 : 0).replace('.', ',')} MB` : `${(mb / 1024).toFixed(1).replace('.', ',')} GB`;
}

// Pesos ya consultados. Se piden juntos los de todas las tarjetas que aparecen a la vez; si falla, no se muestra peso.
export const fileSizes = reactive({});
const asked = new Set();
let pending = [];
export function loadFileSizes(paths) {
  const fresh = paths.filter((p) => !asked.has(p));
  if (!fresh.length) return;
  fresh.forEach((p) => asked.add(p));
  if (!pending.length) setTimeout(flushSizes, 30);
  pending.push(...fresh);
}
async function flushSizes() {
  const all = pending;
  pending = [];
  for (let i = 0; i < all.length; i += 40) {
    try {
      const { files } = await api('/api/files/info', 'POST', { paths: all.slice(i, i + 40) });
      for (const [p, info] of Object.entries(files || {})) if (info) fileSizes[p] = info.size;
    } catch {}
  }
}
