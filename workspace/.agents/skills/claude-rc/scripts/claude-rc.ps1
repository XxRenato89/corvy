param(
    [Parameter(Mandatory = $true)]
    [string]$ProjectDir,

    [Parameter(Mandatory = $true)]
    [string]$Prompt,

    [int]$TimeoutSec = 30,

    [switch]$Force
)

$ErrorActionPreference = 'Stop'

# shortcut: Windows no marca todos los juegos en ventana sin bordes; el control de foco de abajo cubre esos casos.
Add-Type -Namespace CorvyRc -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);'
$shellState = 0
if (-not $Force -and [CorvyRc.Shell]::SHQueryUserNotificationState([ref]$shellState) -eq 0 -and $shellState -in 2, 3, 4) {
    throw "Hay un juego o una app en pantalla completa: no abro la consola para no interrumpir."
}

# 1. Lanzar cmd visible con claude /rc en la sesion interactiva
$beforePids = @(Get-Process -Name 'cmd' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$taskName = "CorvyClaudeRC_$(Get-Random)"
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/k claude /rc' -WorkingDirectory $ProjectDir
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest
Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 3
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue

$cmdProc = Get-Process -Name 'cmd' -ErrorAction SilentlyContinue |
    Where-Object { $beforePids -notcontains $_.Id } |
    Sort-Object StartTime -Descending |
    Select-Object -First 1

if (-not $cmdProc) {
    throw "No se detecto el proceso cmd.exe lanzado."
}
$targetPid = $cmdProc.Id

# 2. Esperar a que Claude muestre el prompt leyendo CONOUT$
$consoleCode = @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public class ConsoleReader {
    [DllImport("kernel32.dll")] public static extern bool FreeConsole();
    [DllImport("kernel32.dll")] public static extern bool AttachConsole(uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr tmpl);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    public static extern bool ReadConsoleOutputCharacter(IntPtr h, StringBuilder sb, uint len, uint coord, out uint read);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);

    public static string ReadScreen(uint pid) {
        FreeConsole();
        if (!AttachConsole(pid)) return "";
        IntPtr h = CreateFile("CONOUT$", 0x80000000u, 3u, IntPtr.Zero, 3u, 0u, IntPtr.Zero);
        if (h == new IntPtr(-1)) { FreeConsole(); return ""; }
        var sb = new StringBuilder(120 * 40);
        uint read = 0;
        ReadConsoleOutputCharacter(h, sb, (uint)(120 * 40), 0u, out read);
        CloseHandle(h);
        FreeConsole();
        return sb.ToString();
    }
}
'@
Add-Type -TypeDefinition $consoleCode -ErrorAction SilentlyContinue

$ready = $false
$sw = [Diagnostics.Stopwatch]::StartNew()
while ($sw.Elapsed.TotalSeconds -lt $TimeoutSec) {
    $screen = [ConsoleReader]::ReadScreen([uint32]$targetPid)
    if ($screen -match 'remote-control is active|auto mode|bypass permissions|\n\s*>') {
        $ready = $true
        break
    }
    Start-Sleep -Milliseconds 700
}

if (-not $ready) {
    throw "Claude no mostro el prompt dentro de $TimeoutSec segundos (cmd PID $targetPid)."
}

# 3. Enviar el prompt via tarea interactiva con SendInput (un caracter a la vez)
$escapedPrompt = $Prompt.Replace("'", "''")
$sendScript = Join-Path $env:TEMP "corvy_send_rc_$(Get-Random).ps1"
$resultFile = "$sendScript.result"
$sendBody = @"
`$code = @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class KeySender {
    [DllImport("kernel32.dll")] public static extern bool FreeConsole();
    [DllImport("kernel32.dll")] public static extern bool AttachConsole(uint pid);
    [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT { public uint type; public InputUnion u; }
    [StructLayout(LayoutKind.Explicit)]
    public struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    public static bool SendText(uint pid, string text) {
        FreeConsole();
        AttachConsole(pid);
        IntPtr hwnd = GetConsoleWindow();
        FreeConsole();
        if (hwnd == IntPtr.Zero) return false;
        SwitchToThisWindow(hwnd, true);
        Thread.Sleep(250);

        foreach (char c in text) {
            // SendInput escribe en la ventana activa: si el foco cambió, parar antes de teclear en otra app.
            if (GetForegroundWindow() != hwnd) return false;
            var inputs = new INPUT[2];
            inputs[0].type = 1;
            inputs[0].u.ki.wScan = (ushort)c;
            inputs[0].u.ki.dwFlags = 4; // KEYEVENTF_UNICODE
            inputs[1].type = 1;
            inputs[1].u.ki.wScan = (ushort)c;
            inputs[1].u.ki.dwFlags = 6; // KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
            SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(2);
        }

        if (GetForegroundWindow() != hwnd) return false;
        var enter = new INPUT[2];
        enter[0].type = 1; enter[0].u.ki.wVk = 0x0D;
        enter[1].type = 1; enter[1].u.ki.wVk = 0x0D; enter[1].u.ki.dwFlags = 2;
        SendInput(2, enter, Marshal.SizeOf(typeof(INPUT)));
        return true;
    }
}
'@
Add-Type -TypeDefinition `$code
`$sent = [KeySender]::SendText([uint32]$targetPid, '$escapedPrompt')
Set-Content -LiteralPath '$resultFile' -Value `$(if (`$sent) { 'OK' } else { 'SIN_FOCO' })
"@
Set-Content -Path $sendScript -Value $sendBody -Encoding UTF8

$sendTask = "CorvySendRC_$(Get-Random)"
$sAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$sendScript`""
Register-ScheduledTask -TaskName $sendTask -Action $sAction -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $sendTask
$sendWatch = [Diagnostics.Stopwatch]::StartNew()
while (-not (Test-Path -LiteralPath $resultFile) -and $sendWatch.Elapsed.TotalSeconds -lt ($TimeoutSec + $Prompt.Length / 100)) {
    Start-Sleep -Milliseconds 200
}
$sendResult = if (Test-Path -LiteralPath $resultFile) { (Get-Content -LiteralPath $resultFile -Raw).Trim() } else { 'SIN_RESPUESTA' }
Unregister-ScheduledTask -TaskName $sendTask -Confirm:$false -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $sendScript, $resultFile -Force -ErrorAction SilentlyContinue
if ($sendResult -ne 'OK') {
    throw "No envie la instruccion porque la consola no quedo activa ($sendResult, cmd PID $targetPid)."
}

Write-Output "CMD_PID=$targetPid"
