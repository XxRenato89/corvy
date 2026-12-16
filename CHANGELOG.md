# Cambios

## Sin publicar

- **«Oye Corvy» en el PC:** palabra de activación, transcripción y voz sin internet ni GPU, con voz elegible, filtro opcional de tu voz y un orbe en el escritorio con el estado.
- **«Oye Corvy» en Android:** la app escucha en segundo plano con un servicio propio y responde con la voz que elijas (del teléfono o del PC).
- **Notas de voz locales:** con la voz instalada, las notas y el dictado dejan de enviarse a Google.
- **Más órdenes al instante:** volumen exacto («volumen al 30»), brillo, bloquear el PC y pedidos con «¿puedes…?», sin IA.
- **Arreglado: Corvy no iniciaba al clonarlo.** `src/tools/` quedaba fuera del repositorio por una regla de `.gitignore`.
- **Sin rutas fijas:** navegadores, Tailscale, Steam, Android, respaldos y perfiles de GPU se buscan en cualquier disco y carpeta de programas (`src/paths.js`), o se indican en `data/config.json`.

## 1.1.0 (2026-11-27)

- **Menos tokens:** las instrucciones fijas de Corvy bajaron de ~23K a ~12K caracteres. El detalle de navegador, video, hardware y aprendizaje pasó a las skills `navegador` y `aprender`, que se leen solo cuando hacen falta. Las sesiones de agy se reinician cada 8 turnos, o antes si un turno cargó mucho contexto.
- **Atajos sin IA:** los pedidos repetidos (aunque los digas distinto) se proponen como botón; si la última vez se resolvieron solo con acciones seguras, el botón las repite al instante y sin gastar tokens.
- **Interfaz a tu gusto:** pídele a Corvy cambiar el color, ocultar pestañas, agregar botones propios o ajustar el CSS; lo guarda en `data/ui.json` y el panel lo aplica al instante (skill `interfaz`).
- **Funciones opcionales:** en Sobre ti › Funciones se apagan Gmail, Google Calendar y WhatsApp Web. Lo apagado desaparece del panel y no se le explica al modelo.
- **Sin preferencias del autor:** las carpetas de proyectos, el idioma de fechas y dictado (español del sistema o `locale` en la configuración), la hora del resumen matinal (al despertar, según tu horario) y la ruta de Node se detectan en cada PC. Forja Studio e iCUE solo aparecen si están instalados.
- **Inacap eliminado:** calendario, SIGA, avisos de entregas y su pestaña en el Hub (ahora "Correo").
- **Extensión 1.1:** agrupa en el grupo "Corvy" las pestañas en que trabaja, marca con un borde la página donde actúa y trae un popup y un panel lateral rediseñados.
- **WhatsApp:** `wa-send` abre el chat solo y reintenta si WhatsApp no estaba listo; en grupos lee bien el nombre.
- **Dictado en vivo en Brave y Firefox:** si el navegador no trae reconocimiento de voz (Brave falla con "network"), el chat graba tramos de ~3,5 s, los transcribe en el PC mientras hablas y escribe el texto en orden.
- **Bandeja:** menú oscuro con el estado en vivo, punto de color en el ícono (activo, trabajando, en pausa) y clic izquierdo para abrir corvyOS.
- **Instalación:** `npm run instalar` (dependencias, panel, MarkItDown si hay Python, inicio con Windows). Los tests corren en GitHub Actions sobre Windows.
- **README nuevo** tipo presentación.

## 1.0.0 (2026-11-27)

- Primera versión pública.
