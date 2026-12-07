Mini-Corvy (Agente Remoto y Control Total)
==========================================

1. En tu PC principal con Corvy corriendo, genera el kit listo con:
   node scripts/export-mini.js
   (O directo al pendrive: node scripts/export-mini.js E:\Mini-Corvy)

2. En el PC destino (Windows con internet):
   - Abre "Mini-Corvy.exe" (o "Iniciar-MiniCorvy.bat" si usas la carpeta con Node).
   - Acepta el permiso de Administrador.
   - Sin menús ni perfiles: Mini-Corvy automáticamente:
     1) Instala y conecta Tailscale con tu auth-key para red remota.
     2) Levanta su puente remoto y se enlaza a tu corvyOS principal.
     3) Deja el PC listo bajo tu control total (pantalla, ventanas, mouse, teclado, UI, archivos y energía).

3. Desde tu corvyOS (PC o celular) selecciona este PC para controlarlo en vivo.
