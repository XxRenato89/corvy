/**
 * Corvy — Vigilante de descargas (0 tokens): aplica reglas locales sobre archivos nuevos en Descargas.
 * Autotest: node src/downloads-watcher.js
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_RULES = {
  autoConvertOgg: true,
  notifyLargeMb: 100
};

const TEMP_EXT_RE = /\.(crdownload|part|tmp|download)$/i;

function normalizeRules(raw = {}) {
  return {
    autoConvertOgg: raw.autoConvertOgg !== false,
    notifyLargeMb: Number.isFinite(Number(raw.notifyLargeMb)) ? Math.max(0, Number(raw.notifyLargeMb)) : DEFAULT_RULES.notifyLargeMb
  };
}

function startDownloadsWatcher({ dirs = [], mediaTools, getRules, onConverted, onLargeFile, onDocument, debounceMs = 1500 } = {}) {
  const watchers = [];
  const pending = new Map();
  const seen = new Map();
  let stopped = false;

  const uniqueDirs = [...new Set((dirs || []).map((d) => String(d || '').trim()).filter(Boolean))];

  async function processFile(filePath) {
    if (stopped) return;
    const base = path.basename(filePath);
    if (!base || TEMP_EXT_RE.test(base) || /-corvy\.[^.]+$/i.test(base)) return;

    let st;
    try { st = fs.statSync(filePath); } catch { return; }
    if (!st.isFile() || st.size === 0) return;

    const sig = `${st.size}:${Math.floor(st.mtimeMs)}`;
    if (seen.get(filePath) === sig) return;
    seen.set(filePath, sig);
    if (seen.size > 400) {
      const oldest = seen.keys().next().value;
      if (oldest) seen.delete(oldest);
    }

    const rules = normalizeRules(typeof getRules === 'function' ? getRules() : DEFAULT_RULES);
    const ext = path.extname(base).toLowerCase();

    if (rules.autoConvertOgg && (ext === '.ogg' || ext === '.oga' || ext === '.opus') && mediaTools?.convert) {
      const expectedOut = filePath.replace(/\.[^.\\/]+$/, '') + '-corvy.mp3';
      if (!fs.existsSync(expectedOut)) {
        try {
          const outPath = await mediaTools.convert(filePath, 'mp3');
          onConverted?.({ sourcePath: filePath, outPath, name: base });
        } catch {}
      }
      return;
    }

    const thresholdBytes = rules.notifyLargeMb * 1024 * 1024;
    if (thresholdBytes > 0 && st.size >= thresholdBytes) {
      const sizeMb = Math.round((st.size / (1024 * 1024)) * 10) / 10;
      onLargeFile?.({ filePath, name: base, sizeMb, sizeBytes: st.size });
    }

    if (/\.(pdf|docx?|pptx?|xlsx?|txt|md|csv|rtf|odt|odp)$/i.test(ext) && st.size <= 40 * 1024 * 1024) {
      try { await onDocument?.({ filePath, name: base, ext, sizeBytes: st.size }); } catch {}
    }
  }

  function schedule(filePath) {
    if (stopped) return;
    clearTimeout(pending.get(filePath));
    const t = setTimeout(() => {
      pending.delete(filePath);
      processFile(filePath).catch(() => {});
    }, debounceMs);
    pending.set(filePath, t);
  }

  for (const dir of uniqueDirs) {
    try {
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
      const w = fs.watch(dir, { persistent: false }, (_ev, fileName) => {
        if (!fileName) return;
        schedule(path.join(dir, String(fileName)));
      });
      w.on('error', () => {});
      watchers.push(w);
    } catch {}
  }

  return {
    dirs: uniqueDirs,
    stop() {
      stopped = true;
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
      for (const w of watchers) { try { w.close(); } catch {} }
      watchers.length = 0;
    },
    _processNow: processFile
  };
}

module.exports = { DEFAULT_RULES, normalizeRules, startDownloadsWatcher };

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-dl-test-'));
    try {
      const bigFile = path.join(tmp, 'sample.bin');
      fs.writeFileSync(bigFile, Buffer.alloc(1536, 1));
      const oggFile = path.join(tmp, 'nota.ogg');
      fs.writeFileSync(oggFile, 'fake-ogg');

      const converted = [];
      const larges = [];
      const watcher = startDownloadsWatcher({
        dirs: [tmp],
        mediaTools: {
          async convert(p, fmt) {
            const out = p.replace(/\.[^.]+$/, '') + `-corvy.${fmt}`;
            fs.writeFileSync(out, 'mp3-bytes');
            return out;
          }
        },
        getRules: () => ({ autoConvertOgg: true, notifyLargeMb: 0.001 }),
        onConverted: (ev) => converted.push(ev),
        onLargeFile: (ev) => larges.push(ev)
      });

      await watcher._processNow(oggFile);
      await watcher._processNow(bigFile);
      await watcher._processNow(bigFile); // deduplicado
      watcher.stop();

      assert.strictEqual(converted.length, 1);
      assert.ok(converted[0].outPath.endsWith('nota-corvy.mp3'));
      assert.strictEqual(larges.length, 1);
      assert.strictEqual(larges[0].name, 'sample.bin');
      console.log('downloads-watcher.js autotest OK');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  })();
}
