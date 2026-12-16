---
name: pc
description: Estado y ajustes del PC Windows - CPU, RAM, disco, GPU (uso, temperatura, ventilador), procesos, energía, volumen, red y programas.
---

# PC

- Estado en una línea (usa esto antes de armar comandos propios):
  `node "$env:CORVY_DIR\src\pc\pc.js" [sys|gpu|top]`
  - `gpu`: uso, VRAM, temperatura, ventilador, reloj, consumo y qué programas la usan.
  - `top`: procesos con más RAM.
- Ventanas (funcionan desde segundo plano, sin tareas programadas ni SendKeys):
  `node "$env:CORVY_DIR\src\server\actions.js" pc.windows` lista las abiertas;
  `pc.focus '{"title":"brave"}'`, `pc.close '{"title":"notepad"}'`, `pc.move '{"title":"emulator","monitor":2}'` (1 = principal; `title` es parte del título o del proceso, o usa `id` con el PID).
  No crees tareas programadas para enfocar, mover o abrir ventanas: la guardia las bloquea y estas acciones ya lo hacen.
- Cerrar un programa: `Stop-Process -Name <nombre>` solo si el usuario lo pidió; nunca procesos del sistema (svchost, csrss, winlogon, dwm, explorer) ni node/powershell de Corvy.
- Volumen, energía, bloquear o apagar pantalla: el panel ya tiene botones; si lo pide por chat, hazlo con PowerShell y confirma en una línea.
- Apagar o reiniciar el PC: pide confirmación siempre.
- Instalar programas: `winget install --id <Id> -e --silent` tras confirmar el nombre exacto con `winget search`.
- Temperatura de GPU sobre 85 °C: avisa y nombra el programa que más la usa.

## Maximizar ventanas y transmisiones en Discord (2026-12-13)
- Para maximizar cualquier ventana (ej. Discord), usar pc-ctl.js focus <app> y pc-ctl.js hotkey win+up en una sola llamada, sin buscar coordenadas del boton Maximizar.
- Para expandir una transmision en Discord: enfocar Discord, hacer clic en el recuadro EN VIVO para expandirlo en la llamada y maximizar la ventana con win+up.
