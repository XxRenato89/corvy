#!/usr/bin/env node
/**
 * Corvy (Office Corvy) — Captura imagen del portapapeles (Win+Shift+S) y corre OCR local de Windows (0 tokens).
 *
 *   node src/tools/clipboard-ocr.js read
 *   node src/tools/clipboard-ocr.js selftest
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const visionTools = require('../media/vision-tools');

function saveClipboardImage(outPath) {
  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$img = [System.Windows.Forms.Clipboard]::GetImage()
if ($null -eq $img) { Write-Output "NO_IMAGE"; exit 0 }
$img.Save('${outPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
Write-Output "OK"
`;
  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    timeout: 8000,
    encoding: 'utf8',
    windowsHide: true
  }).trim();
  return out.includes('OK') && fs.existsSync(outPath);
}

async function readClipboardOcr() {
  const tmp = path.join(os.tmpdir(), `corvy-clip-${Date.now().toString(36)}.png`);
  try {
    if (!saveClipboardImage(tmp)) return { ok: false, error: 'No hay ninguna imagen en el portapapeles (usa Win+Shift+S).' };
    const [text] = await visionTools.runOcrOnFiles([tmp]);
    return { ok: true, text: String(text || '').trim() };
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

function selftest() {
  const assert = require('assert');
  assert.strictEqual(typeof readClipboardOcr, 'function');
  assert.strictEqual(typeof visionTools.runOcrOnFiles, 'function');
  console.log('OK clipboard-ocr.js');
}

module.exports = { readClipboardOcr };

if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === 'selftest') selftest();
  else if (cmd === 'read') {
    readClipboardOcr().then((r) => {
      if (!r.ok) { console.error(r.error); process.exit(1); }
      console.log(r.text || '(sin texto detectado)');
    });
  } else console.log('Uso: node src/tools/clipboard-ocr.js read | selftest');
}
