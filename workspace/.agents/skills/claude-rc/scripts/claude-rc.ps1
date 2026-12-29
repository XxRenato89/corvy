<#
Canal entre Corvy y Claude Code en una consola visible.
  estado                                              sesiones abiertas
  abrir  -ProjectDir <ruta> [-Session <id>|ultima] [-Prompt <texto>]
  enviar -Session <id> -Prompt <texto>                escribe y espera la respuesta
  leer   -Session <id>                                ultima respuesta
Escribe en la consola por su PID: no cambia el foco ni necesita administrador.
#>
param(
    [ValidateSet('estado', 'abrir', 'enviar', 'leer', '_teclas')]
    [string]$Accion = 'abrir',
    [string]$ProjectDir,
    [string]$Session,
    [string]$Prompt,
    [int]$TimeoutSec = 600,
    [int]$ConsolePid,
    [string]$Base64
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$claudeDir = Join-Path $env:USERPROFILE '.claude'
$uuid = '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'

function Get-LiveSession([string]$Id) {
    foreach ($file in Get-ChildItem (Join-Path $claudeDir 'sessions') -Filter *.json -ErrorAction SilentlyContinue) {
        try { $s = Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { continue }
        if ($s.kind -ne 'interactive' -or ($Id -and $s.sessionId -ne $Id)) { continue }
        if (Get-Process -Id $s.pid -ErrorAction SilentlyContinue | Where-Object ProcessName -in 'claude', 'node') { $s }
    }
}

function Get-Transcript([string]$Id) {
    Get-ChildItem (Join-Path $claudeDir 'projects') -Directory |
        ForEach-Object { Join-Path $_.FullName "$Id.jsonl" } |
        Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}

# Lee desde un byte dado; Claude mantiene el archivo abierto.
function Read-Entries([string]$Path, [long]$From = 0) {
    $fs = [IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite,Delete')
    try {
        [void]$fs.Seek($From, 'Begin')
        $text = (New-Object IO.StreamReader $fs, ([Text.Encoding]::UTF8)).ReadToEnd()
    } finally { $fs.Dispose() }
    foreach ($line in $text -split "`n") {
        if ($line -notmatch '"type":"(user|assistant)"') { continue }
        try { $e = $line | ConvertFrom-Json } catch { continue }
        if ($e.type -in 'user', 'assistant' -and -not $e.isSidechain) { $e }
    }
}

# Texto que Claude escribio desde el ultimo mensaje recibido.
function Get-Reply($Entries) {
    $out = @()
    foreach ($e in $Entries) {
        if ($e.type -eq 'user') {
            if ($e.message.content -is [string]) { $out = @() }
            continue
        }
        $out += @($e.message.content | Where-Object type -eq 'text' | ForEach-Object text)
    }
    ($out -join "`n`n").Trim()
}

function Send-Message([string]$Id, [string]$Text) {
    $live = Get-LiveSession $Id | Select-Object -First 1
    if (-not $live) { throw "La sesion $Id no esta abierta. Usa -Accion abrir -Session $Id." }
    # Con un permiso en pantalla, el Enter lo aprobaria: solo se escribe si Claude espera un mensaje.
    if ($live.status -ne 'idle') { throw "Claude no esta libre (estado: $($live.status)). Espera, o avisa al usuario si pide un permiso." }
    # El prefijo identifica a Corvy y evita que el texto empiece con ! o / (comandos).
    $line = 'Mensaje de Corvy: ' + ($Text -replace '[\x00-\x1f\x7f]+', ' ').Trim()
    if ($line.Length -gt 4000) { throw 'Mensaje de mas de 4000 caracteres: guardalo en un archivo y envia la ruta.' }

    $path = Get-Transcript $Id
    $from = if ($path) { (Get-Item -LiteralPath $path).Length } else { 0 }
    $b64 = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($line))
    # Proceso aparte: AttachConsole obliga a soltar la consola propia.
    $sent = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -Accion _teclas -ConsolePid $live.pid -Base64 $b64
    if ("$sent".Trim() -ne 'OK') { throw "No pude escribir en la consola de Claude: $sent" }

    $sw = [Diagnostics.Stopwatch]::StartNew()
    $received = $false
    while ($sw.Elapsed.TotalSeconds -lt $TimeoutSec) {
        Start-Sleep -Milliseconds 700
        if (-not $path) { $path = Get-Transcript $Id }
        $now = Get-LiveSession $Id | Select-Object -First 1
        if (-not $now) { throw 'La consola de Claude se cerro antes de responder.' }
        if (-not $received -and $path) {
            $received = [bool](Read-Entries $path $from | Where-Object { $_.type -eq 'user' -and $_.message.content -is [string] })
            if (-not $received -and $sw.Elapsed.TotalSeconds -gt 20) { throw 'Claude no recibio el mensaje; revisa su ventana.' }
        }
        if (-not $received) { continue }
        if ($now.status -eq 'idle') {
            $reply = Get-Reply (Read-Entries $path $from)
            if ($reply) { return $reply }
        } elseif ($now.status -ne 'busy') {
            return "[Claude espera al usuario en su ventana (estado: $($now.status)). No respondas por el.]"
        }
    }
    "[Claude sigue trabajando tras $TimeoutSec s. Consulta despues con -Accion leer -Session $Id]"
}

if ($Session -and $Session -ne 'ultima' -and $Session -notmatch $uuid) { throw 'Id de sesion invalido.' }

switch ($Accion) {
    '_teclas' {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class ClaudeKeys {
    [DllImport("kernel32.dll")] static extern bool FreeConsole();
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr tmpl);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool WriteConsoleInputW(IntPtr h, KEY[] recs, uint n, out uint written);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct KEY { public ushort type; public int down; public ushort repeat; public ushort vk; public ushort scan; public char ch; public uint ctrl; }
    static bool Press(IntPtr h, char c, ushort vk) {
        var r = new KEY[2];
        for (int i = 0; i < 2; i++) { r[i].type = 1; r[i].down = 1 - i; r[i].repeat = 1; r[i].vk = vk; r[i].ch = c; }
        uint n;
        return WriteConsoleInputW(h, r, 2, out n) && n == 2;
    }
    public static string Send(uint pid, string text) {
        FreeConsole();
        if (!AttachConsole(pid)) return "AttachConsole " + Marshal.GetLastWin32Error();
        IntPtr h = CreateFile("CONIN$", 0xC0000000u, 3u, IntPtr.Zero, 3u, 0u, IntPtr.Zero);
        if (h == new IntPtr(-1)) return "CONIN " + Marshal.GetLastWin32Error();
        foreach (char c in text) {
            if (!Press(h, c, 0)) return "WriteConsoleInput " + Marshal.GetLastWin32Error();
            Thread.Sleep(2);
        }
        Thread.Sleep(400); // aparte del texto, para que no cuente como salto de linea pegado
        return Press(h, '\r', 0x0D) ? "OK" : "Enter " + Marshal.GetLastWin32Error();
    }
}
'@
        [ClaudeKeys]::Send([uint32]$ConsolePid, [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($Base64)))
    }

    'estado' {
        $all = @(Get-LiveSession)
        if (-not $all) { 'No hay sesiones de Claude abiertas.' }
        foreach ($s in $all) { "[sesion-claude: $($s.sessionId)] $($s.status) | $($s.name) | $($s.cwd)" }
    }

    'abrir' {
        if (-not $ProjectDir) { throw 'Falta -ProjectDir.' }
        $dir = (Resolve-Path -LiteralPath $ProjectDir).ProviderPath.TrimEnd('\')
        if ($Session -eq 'ultima') {
            $folder = Join-Path $claudeDir ('projects\' + ($dir -replace '[^a-zA-Z0-9]', '-'))
            # Solo conversaciones de consola, no las de src/ai/claude.js.
            $Session = Get-ChildItem $folder -Filter *.jsonl -ErrorAction SilentlyContinue |
                Sort-Object LastWriteTime -Descending |
                Where-Object { Select-String -LiteralPath $_.FullName -Pattern '"entrypoint":"cli"' -SimpleMatch -Quiet } |
                Select-Object -First 1 -ExpandProperty BaseName
            if (-not $Session) { throw "No hay sesiones previas de Claude en $dir." }
        }
        if ($Session -and (Get-LiveSession $Session)) {
            "La sesion ya esta abierta; uso esa ventana."
        } else {
            $flag = if ($Session) { '--resume' } else { $Session = [guid]::NewGuid().ToString(); '--session-id' }
            Start-Process cmd.exe -ArgumentList "/k claude $flag $Session" -WorkingDirectory $dir
            $sw = [Diagnostics.Stopwatch]::StartNew()
            while (-not (Get-LiveSession $Session | Where-Object status -eq 'idle')) {
                if ($sw.Elapsed.TotalSeconds -gt 60) { throw "Claude no quedo listo en 60 s; puede haber una pregunta en su ventana. [sesion-claude: $Session]" }
                Start-Sleep -Milliseconds 500
            }
            Start-Sleep -Seconds 2
        }
        "[sesion-claude: $Session]"
        if ($Prompt) { Send-Message $Session $Prompt }
    }

    'enviar' {
        if (-not $Session -or $Session -eq 'ultima' -or -not $Prompt) { throw 'Uso: -Accion enviar -Session <id> -Prompt <texto>' }
        Send-Message $Session $Prompt
    }

    'leer' {
        if (-not $Session -or $Session -eq 'ultima') { throw 'Uso: -Accion leer -Session <id>' }
        $path = Get-Transcript $Session
        if (-not $path) { throw 'No existe esa sesion.' }
        $live = Get-LiveSession $Session | Select-Object -First 1
        "[estado: $(if ($live) { $live.status } else { 'cerrada' })]"
        Get-Reply (Read-Entries $path)
    }
}
