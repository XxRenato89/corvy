/** Corvy — Volumen de Windows con un proceso de PowerShell que queda abierto (responde en milisegundos). */
const { execFile, spawn } = require('child_process');

function runPsEncoded(script, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout, windowsHide: true, maxBuffer: 6 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'PowerShell error').trim()));
        resolve((stdout || '').trim());
      }
    );
  });
}
// Reutiliza COM IAudioEndpointVolume de Windows sin depender de binarios externos.
const WIN_AUDIO_CS = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  [PreserveSig] int f0(); [PreserveSig] int f1(); [PreserveSig] int f2(); [PreserveSig] int f3();
  [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
  [PreserveSig] int f5();
  [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
  [PreserveSig] int f7(); [PreserveSig] int f8();
  [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
  [PreserveSig] int GetMute(out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { [PreserveSig] int f0(); [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
public class CorvyAudio {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int n);
  public static string Fg() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return "||0";
    var sb = new System.Text.StringBuilder(256);
    GetWindowText(h, sb, sb.Capacity);
    int pid = 0; GetWindowThreadProcessId(h, out pid);
    string proc = "";
    try { proc = System.Diagnostics.Process.GetProcessById(pid).ProcessName; } catch {}
    RECT r; bool fs = false;
    if (GetWindowRect(h, out r)) fs = (r.R - r.L) >= GetSystemMetrics(0) - 2 && (r.B - r.T) >= GetSystemMetrics(1) - 2;
    return proc.Replace("|", " ") + "|" + sb.ToString().Replace("|", " ") + "|" + (fs ? "1" : "0");
  }
  static IAudioEndpointVolume Ep() {
    var en = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
    var iid = typeof(IAudioEndpointVolume).GUID; object o;
    dev.Activate(ref iid, 23, IntPtr.Zero, out o);
    return (IAudioEndpointVolume)o;
  }
  public static string State() {
    float v; bool m; var e = Ep();
    e.GetMasterVolumeLevelScalar(out v); e.GetMute(out m);
    return ((int)Math.Round(v * 100)) + "|" + (m ? "1" : "0");
  }
  public static string Set(int pct, int muteFlag) {
    var e = Ep(); var g = Guid.Empty;
    if (pct >= 0) {
      float s = Math.Max(0f, Math.Min(1f, pct / 100f));
      e.SetMasterVolumeLevelScalar(s, ref g);
      if (pct > 0) e.SetMute(false, ref g);
    }
    if (muteFlag == 1) e.SetMute(true, ref g);
    else if (muteFlag == 0) e.SetMute(false, ref g);
    else if (muteFlag == 2) { bool m; e.GetMute(out m); e.SetMute(!m, ref g); }
    return State();
  }
  public static void MediaKey(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
  }
}
"@
`;
let audioWorker = null;
let audioQueue = Promise.resolve();
function startAudioWorker() {
  const script = `${WIN_AUDIO_CS}
Write-Output "__READY__"
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Trim().Split(" ")
  try {
    if ($p[0] -eq "state") {
      Write-Output ("OK:" + [CorvyAudio]::State())
    } elseif ($p[0] -eq "fg") {
      Write-Output ("OK:" + [CorvyAudio]::Fg())
    } elseif ($p[0] -eq "set") {
      Write-Output ("OK:" + [CorvyAudio]::Set([int]$p[1], [int]$p[2]))
    } elseif ($p[0] -eq "media") {
      [CorvyAudio]::MediaKey([byte]$p[1])
      Write-Output ("OK:" + [CorvyAudio]::State())
    } else {
      Write-Output "ERR:cmd"
    }
  } catch {
    Write-Output ("ERR:" + $_.Exception.Message)
  }
}`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const proc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const state = { proc, ready: false, buf: '', waiter: null };
  const failWaiter = (msg) => {
    if (state.waiter) { const w = state.waiter; state.waiter = null; w.reject(new Error(msg)); }
  };
  proc.stdout.on('data', (d) => {
    state.buf += d.toString();
    let idx;
    while ((idx = state.buf.indexOf('\n')) >= 0) {
      const line = state.buf.slice(0, idx).trim();
      state.buf = state.buf.slice(idx + 1);
      if (!line) continue;
      if (line === '__READY__') {
        state.ready = true;
        if (state.waiter && state.waiter.onReady) state.waiter.onReady();
        continue;
      }
      if (state.waiter && state.waiter.resolve) {
        const w = state.waiter;
        state.waiter = null;
        if (line.startsWith('OK:')) w.resolve(line.slice(3));
        else w.reject(new Error(line.replace(/^ERR:/, '') || 'Audio error'));
      }
    }
  });
  proc.on('exit', () => {
    if (audioWorker === state) audioWorker = null;
    failWaiter('Worker de audio cerrado');
  });
  proc.on('error', (e) => {
    if (audioWorker === state) audioWorker = null;
    failWaiter(e.message);
  });
  audioWorker = state;
  return state;
}
function runAudioWorker(cmdLine) {
  const run = () => new Promise((resolve, reject) => {
    const w = audioWorker || startAudioWorker();
    const timer = setTimeout(() => {
      if (w.waiter) { w.waiter = null; try { w.proc.kill(); } catch {} audioWorker = null; reject(new Error('Audio timeout')); }
    }, 10000);
    const send = () => {
      try { w.proc.stdin.write(cmdLine + '\n'); }
      catch (e) { clearTimeout(timer); w.waiter = null; reject(e); }
    };
    w.waiter = {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
      onReady: send
    };
    if (w.ready) send();
  });
  const next = audioQueue.then(run, run);
  audioQueue = next.catch(() => {});
  return next;
}
async function getAudioState() {
  const out = await runAudioWorker('state');
  const [lvl, m] = out.split('|');
  return { level: Number(lvl) || 0, muted: m === '1' };
}
async function setAudioAction(payload = {}) {
  if (payload.action === 'media') {
    const keys = { playpause: 0xB3, next: 0xB0, prev: 0xB1, mute: 0xAD };
    const vk = keys[payload.cmd];
    if (!vk) throw new Error('Tecla multimedia desconocida');
    const out = await runAudioWorker(`media ${vk}`);
    const [lvl, m] = out.split('|');
    return { level: Number(lvl) || 0, muted: m === '1' };
  }
  const pct = typeof payload.level === 'number' ? Math.max(0, Math.min(100, Math.round(payload.level))) : -1;
  const muteFlag = payload.action === 'toggle_mute' ? 2 : (typeof payload.muted === 'boolean' ? (payload.muted ? 1 : 0) : -1);
  const out = await runAudioWorker(`set ${pct} ${muteFlag}`);
  const [lvl, m] = out.split('|');
  return { level: Number(lvl) || 0, muted: m === '1' };
}

module.exports = { runPsEncoded, WIN_AUDIO_CS, startAudioWorker, runAudioWorker, getAudioState, setAudioAction };
