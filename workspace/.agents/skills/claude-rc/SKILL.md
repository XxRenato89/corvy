---
name: claude-rc
description: "Abrir una consola visible de cmd con claude /rc en la sesion interactiva de Windows, leer su salida y enviarle instrucciones sin errores."
---

# Claude Code Remote Control (/rc) en Windows

Procedimiento probado para lanzar cmd.exe /k claude /rc visible en el escritorio del usuario y enviarle un prompt.

## 1. Lanzar cmd visible
Usar Register-ScheduledTask con -LogonType Interactive -RunLevel Highest para que aparezca en el escritorio del usuario:
- Guardar PIDs previos de cmd
- Registrar tarea con cmd.exe /k claude /rc y WorkingDirectory en el proyecto
- Ejecutar la tarea, esperar 3s, desregistrarla y obtener el nuevo PID de cmd.

## 2. Esperar prompt leyendo CONOUT$
Usar FreeConsole() + AttachConsole($newPid) + CreateFile('CONOUT$', 0x80000000, 3, ...) + ReadConsoleOutputCharacter hasta detectar auto mode, remote-control is active o >.

## 3. Enviar instruccion con C# SendInput
- Verificar antes que el usuario NO este en pantalla completa jugando (ej. League of Legends), porque SwitchToThisWindow cambia el foco.
- En una tarea interactiva (-LogonType Interactive -RunLevel Highest), compilar un helper C# que:
  1. Llame AttachConsole($newPid) -> GetConsoleWindow() -> SwitchToThisWindow(hwnd, true).
  2. Envie cada caracter del prompt con SendInput (KEYEVENTF_UNICODE = 4 down, 6 up) uno por uno con Thread.Sleep(2) (no enviar todo en un solo array grande porque puede repetir caracteres; no usar SendKeys ni WriteConsoleInput con structs Explicit).
  3. Envie VK_RETURN (0x0D) al final.
- Confirmar en CONOUT$ que Claude empezo a procesar el prompt.

## 4. Script listo para usar
Antes de ejecutarlo, verificar que no haya un juego en pantalla completa (porque SwitchToThisWindow cambia el foco). Luego ejecutar:
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:CORVY_DIR\workspace\.agents\skills\claude-rc\scripts\claude-rc.ps1" -ProjectDir "<ruta>" -Prompt "<instruccion>"
Si el script responde "Hay un juego o una app en pantalla completa", pregúntale al usuario con [PREGUNTA] si la abres igual; si dice que sí, repite con -Force. Windows también marca así un video en pantalla completa o el modo presentación, no solo juegos.
