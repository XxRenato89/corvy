# Componente de escritorio de Corvy (plan, 2026-11-25)

Hoy Corvy es un servidor local con API: el panel web, la app móvil y la extensión del navegador le hablan por HTTP. La idea es sumar un **componente del sistema operativo**: un programa residente en Windows que Corvy controla para actuar más rápido y de forma visible.

## Qué ya existe y se reutiliza

| Pieza | Dónde | Sirve para |
|---|---|---|
| Ícono de bandeja y vigilante | `tray/corvy-tray.ps1` | Base del componente: ya corre al iniciar sesión (`npm run autostart`). |
| Ventanas, multimedia, portapapeles | `src/pc/gui.js` | Listar, enfocar y cerrar ventanas; teclas multimedia. |
| Comandos | `src/pc/toolbox.js`, `src/server/actions.js` | Ejecutar PowerShell y acciones directas (0 tokens). |
| Navegador | `extension/`, `src/browser/` | Pestañas, clics y lectura de páginas. |
| Avisos | buzón del panel y push al teléfono (FCM) | Falta el aviso nativo de Windows. |

## Fases

1. **Avisos nativos de Windows**: notificación del sistema (toast) con título, texto y botón "Abrir" que lleva al chat del panel. Se dispara desde `notify.add` además del buzón.
2. **Barra rápida con atajo global** (por ejemplo Win+Alt+Espacio): una ventanita para escribirle o dictarle a Corvy sin abrir el panel. Muestra la respuesta y se cierra sola.
3. **Abrir y manejar programas por comando**: lista de programas instalados (menú Inicio y `winget list`), abrir por nombre, cerrar, enfocar, mover a un monitor. Sin IA para los casos comunes.
4. **Clics "lógicos" con UI Automation**: en vez de mover el mouse a coordenadas, Corvy busca el botón por su nombre en la interfaz accesible de Windows (UI Automation) y lo invoca: "en Spotify, pulsa Siguiente". Es más rápido y no falla si la ventana cambia de tamaño. Se arma con PowerShell + `UIAutomationClient` (ya viene con Windows) o un ayudante pequeño en C#.
5. **Mouse y teclado como último recurso**: para programas sin accesibilidad (juegos, apps antiguas), mover el mouse y hacer clic sobre lo que se ve en una captura. Siempre visible para el usuario (el cursor se mueve en pantalla).

## Reglas de seguridad (las mismas de hoy)

- Solo modelos con navegador y PC (Gemini y Claude en la escalera) usan los clics y el mouse; los modelos de opencode y Ollama no.
- Las acciones irreversibles (borrar, enviar, pagar, instalar, apagar) piden confirmación en el panel o en la barra rápida.
- Nunca escribe contraseñas ni datos de pago; esas pantallas las completa el usuario.
- Con un juego o una app en pantalla completa no mueve el mouse ni roba el foco (ya existe la detección en `src/pc/gaming.js`).
- Cada acción queda en el registro de actividad del panel, y el usuario puede detenerla con un botón o una tecla.

## Orden sugerido

Fases 1 y 3 primero (rápidas y sin riesgo), luego la 4, que es la que más valor da. La 2 y la 5 al final.
