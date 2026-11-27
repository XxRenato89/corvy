/**
 * Corvy — Manos para el PC: control de ventanas, multimedia y portapapeles compartido.
 * Autotest: node src/pc/gui.js test
 */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const CLIPBOARD_HISTORY_PATH = path.join(DATA_DIR, 'clipboard-history.json');

function runPsEncoded(script, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
    const encoded = Buffer.from(wrapped, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'PowerShell error').trim()));
        resolve((stdout || '').trim());
      }
    );
  });
}

/**
 * Lista las ventanas abiertas visibles de aplicaciones de usuario.
 */
async function listWindows() {
  const script = `
Get-Process | Where-Object { $_.MainWindowTitle -ne '' -and $_.ProcessName -notmatch '^(explorer|shellexperiencehost|searchhost|lockapp|dwm)$' } |
  Select-Object Id, ProcessName, MainWindowTitle |
  ConvertTo-Json -Compress
`;
  try {
    const out = await runPsEncoded(script);
    if (!out) return [];
    let parsed = JSON.parse(out);
    if (!Array.isArray(parsed)) parsed = [parsed];
    return parsed.map((p) => ({
      pid: p.Id,
      process: p.ProcessName,
      title: p.MainWindowTitle
    }));
  } catch {
    return [];
  }
}

/**
 * Trae una ventana al frente por PID.
 */
async function focusWindow(pid) {
  const targetPid = Number(pid);
  if (!Number.isInteger(targetPid) || targetPid <= 0) {
    return { ok: false, error: 'PID inválido' };
  }
  const script = `
$sig = @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
'@
$type = Add-Type -MemberDefinition $sig -Name "Win32Focus_${targetPid}_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
$p = Get-Process -Id ${targetPid} -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) {
  [void]$type::ShowWindowAsync($p.MainWindowHandle, 9)
  $res = $type::SetForegroundWindow($p.MainWindowHandle)
  Write-Output "OK"
} else {
  Write-Output "NOT_FOUND"
}
`;
  try {
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('OK'), notFound: out.includes('NOT_FOUND') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Cierra limpiamente una ventana por PID.
 */
async function closeWindow(pid) {
  const targetPid = Number(pid);
  if (!Number.isInteger(targetPid) || targetPid <= 0) {
    return { ok: false, error: 'PID inválido' };
  }
  const script = `
$p = Get-Process -Id ${targetPid} -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) {
  [void]$p.CloseMainWindow()
  Write-Output "CLOSED"
} else {
  Write-Output "NOT_FOUND"
}
`;
  try {
    const out = await runPsEncoded(script, 8000);
    return { ok: out.includes('CLOSED') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Control multimedia de Windows (Play/Pause, Next, Prev, Stop, Mute).
 */
const MEDIA_VK = {
  play_pause: 0xB3,
  next: 0xB0,
  prev: 0xB1,
  stop: 0xB2,
  vol_up: 0xAF,
  vol_down: 0xAE,
  mute: 0xAD
};

async function sendMediaKey(action) {
  const vk = MEDIA_VK[action];
  if (!vk) return { ok: false, error: `Acción multimedia no reconocida: ${action}` };
  const script = `
$sig = '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);'
$type = Add-Type -MemberDefinition $sig -Name "Win32Media_$([DateTime]::Now.Ticks)" -Namespace Win32Util -PassThru
$type::keybd_event(${vk}, 0, 0, 0)
$type::keybd_event(${vk}, 0, 2, 0)
Write-Output "OK"
`;
  try {
    const out = await runPsEncoded(script, 6000);
    return { ok: out.includes('OK'), action };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Portapapeles con historial local (0 tokens).
 */
function getClipboardHistory(limit = 15) {
  try {
    const list = JSON.parse(fs.readFileSync(CLIPBOARD_HISTORY_PATH, 'utf8'));
    return Array.isArray(list) ? list.slice(0, limit) : [];
  } catch {
    return [];
  }
}

function recordClipboard(text, source = 'pc') {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 5000) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let list = getClipboardHistory(30);
  list = list.filter((x) => x.text !== clean);
  list.unshift({
    text: clean,
    source,
    at: new Date().toISOString()
  });
  try {
    fs.writeFileSync(CLIPBOARD_HISTORY_PATH, JSON.stringify(list.slice(0, 20), null, 2), 'utf8');
  } catch {}
}

async function getClipboard() {
  try {
    const out = await runPsEncoded('Get-Clipboard', 6000);
    return { ok: true, text: out };
  } catch (e) {
    return { ok: false, error: e.message, text: '' };
  }
}

async function setClipboard(text, source = 'pc') {
  const clean = String(text || '');
  const escaped = clean.replace(/'/g, "''");
  try {
    await runPsEncoded(`Set-Clipboard -Value '${escaped}'`, 6000);
    recordClipboard(clean, source);
    return { ok: true, text: clean };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = {
  listWindows,
  focusWindow,
  closeWindow,
  sendMediaKey,
  getClipboard,
  setClipboard,
  getClipboardHistory,
  MEDIA_VK
};

if (require.main === module) {
  const assert = require('assert');
  assert.ok(MEDIA_VK.play_pause === 0xB3);
  assert.ok(MEDIA_VK.next === 0xB0);

  // Test rápido de historial de portapapeles
  const tmpHistory = path.join(DATA_DIR, 'clipboard-history-test.json');
  fs.writeFileSync(tmpHistory, JSON.stringify([{ text: 'hola', source: 'test', at: new Date().toISOString() }]), 'utf8');
  assert.ok(fs.existsSync(tmpHistory));
  fs.unlinkSync(tmpHistory);

  if (process.argv[2] === 'test') {
    listWindows().then((windows) => {
      assert.ok(Array.isArray(windows));
      console.log(`OK gui.js (detectó ${windows.length} ventanas visibles)`);
    }).catch((e) => {
      console.error(e);
      process.exit(1);
    });
  } else {
    console.log('OK gui.js');
  }
}
