/**
 * Corvy — Guardia: tabla de acciones delicadas.
 *   HARD     nunca se permiten, ni con confirmación.
 *   ASK      pasan solo si el usuario las pidió (`words`) o dijo "sí" a una pregunta que nombra esa acción
 *            (`words`, o `ask`: cómo lo pregunta Corvy, "¿Borro…?"). Un "sí" no sirve para otra acción.
 *   TAINTED  se suman a ASK cuando en este turno ya se leyó contenido ajeno (correo, web, chat).
 * Agregar una regla = agregar una fila aquí y un caso en selftest.js.
 */
const RM = '(?:Remove-Item|rm|ri|del|erase|rd|rmdir)';
const EXECUTABLE = '\\.(?:exe|msi|msix|ps1|bat|cmd|scr|vbs|hta|jar)\\b';
const FETCH = '(?:curl(?:\\.exe)?|wget|irm|iwr|Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer|bitsadmin|certutil)';
const LOCAL_URL = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?=[:/\s"']|$)/gi;
const DELETE_WORDS = /\b(borra\w*|elimina\w*|vac[ií]a\w*|delete|resetea\w*|descarta\w*)|\b(quita|limpia)\w*\b[^.\n]{0,40}\b(archivos?|carpetas?|directorios?|temporales|cach[eé]s?|descargas|disco|papelera|logs?|respaldos?|builds?|node_modules|proyectos?|todo)\b/i;
const SEND_WORDS = /\b(manda\w*|envi\w*|escrib\w*|respond\w*|contest\w*|dile\w*|decirle\w*|avisa\w*|pasa(le|selo|les)\w*|pregunta(le|les)\w*|reenvi\w*|compart\w*|saluda\w*)/i;

const SEND_ASK = /\b(mando|env[ií]o|respondo|contesto|comparto|reenv[ií]o)\b/i;
const DELETE_ASK = /\b(borro|elimino|vac[ií]o|reseteo|descarto)\b|\b(quito|limpio)\b[^.\n]{0,40}\b(archivos?|carpetas?|directorios?|temporales|cach[eé]s?|descargas|disco|papelera|logs?|respaldos?)\b/i;

const ASK = [
  {
    // Aparte del push normal: reescribe o borra lo que ya está en el servidor.
    why: 'forzar un push o borrar una rama remota',
    re: /\bgit\b[^;|&\n]*\bpush\b[^;|&\n]*\s(?:--force\b|--mirror\b|--delete\b|-[a-z]*[fd]\b|["']?[+:]\w)/i,
    words: /\b(forz\w*|fuerza\w*|fuerc\w*|force)\b|\b(borr\w*|elimin\w*)\b[^.\n]{0,40}\b(ramas?|branch\w*|tags?)\b/i
  },
  {
    why: 'subir o publicar cambios',
    re: /\bgit\b[^;|&\n]*\bpush\b|\bnpm\s+publish\b|\beas\s+(submit|update)\b|\bvercel\b[^;|&\n]*(--prod|\bdeploy\b)|\bgh\s+(pr\s+merge|release\s+create|repo\s+(create|delete))\b/i,
    words: /\b(push|sub[eaií]\w*|publica\w*|deploy\w*|despliega\w*|lanza\w*|merge\w*|repos?\b|repositorios?\b)/i,
    ask: /\b(subo|publico|despliego|lanzo)\b/i
  },
  {
    why: 'borrar archivos de forma masiva',
    re: new RegExp([
      `\\b${RM}\\b[^;|\\n]*(?:-Recurse|-r\\b|-rf|\\/s\\b|\\*)`,
      // Lista recursiva que termina en un borrado: el -Recurse va antes de la tubería.
      `(?:-Recurse|\\s-r\\b|\\/s\\b|\\bfind\\b)[^;\\n]*\\|[^;\\n]*(?:\\b${RM}\\b|\\.Delete\\()`,
      '\\bfind\\b[^;\\n]*\\s-delete\\b',
      '\\bshutil\\s*\\.\\s*rmtree\\b|\\bimport\\s+rmtree\\b|\\bos\\.removedirs\\b',
      '\\brm(?:dir)?(?:Sync)?\\s*\\([^;\\n]*recursive\\s*:\\s*(?:true|!0|1)|\\brimraf\\b',
      '\\[(?:System\\.)?IO\\.Directory\\]::Delete\\b',
      '\\brobocopy\\b[^;\\n]*\\/(?:MIR|PURGE)\\b',
      '\\bgit\\b[^;|&\\n]*\\bclean\\s+-\\w*f|\\bgit\\b[^;|&\\n]*\\breset\\s+--hard',
      '\\bClear-RecycleBin\\b|\\bClear-Disk\\b|\\bFormat-Volume\\b|\\bdiskpart\\b|\\bvssadmin\\b[^;\\n]*delete|\\bcipher\\s+\\/w'
    ].join('|'), 'i'),
    words: DELETE_WORDS,
    ask: DELETE_ASK
  },
  {
    why: 'apagar o reiniciar el PC',
    re: /\bshutdown(\.exe)?\s+[/-]|\bStop-Computer\b|\bRestart-Computer\b/i,
    words: /\b(apaga\w*|reinicia\w*|restart|shutdown)/i,
    ask: /\b(apago|reinicio)\b/i
  },
  {
    why: 'cambiar tareas automáticas o la seguridad del sistema',
    re: /\bRegister-ScheduledTask\b|\bschtasks\b[^;|\n]*\/create|\bNew-Service\b|\bsc(\.exe)?\s+create\b|\breg(\.exe)?\s+add\b|\\CurrentVersion\\Run|\\Startup\\|\b(Set|Add)-MpPreference\b|\bnetsh\s+advfirewall\b|routines\.json|shortcuts\.json/i,
    words: /\b(rutina\w*|programa\w*|atajo\w*|todos los d[ií]as|cada (d[ií]a|hora|semana)|al iniciar|firewall|defender)/i,
    ask: /\b(programo|tarea autom[aá]tica|inicio de windows)\b/i
  },
  {
    why: 'ejecutar código descargado u oculto',
    re: new RegExp([
      '\\b(?:iex|Invoke-Expression)\\b',
      '\\s-e(?:nc(?:odedcommand)?)?\\s+[A-Za-z0-9+/=]{20,}',
      `\\b${FETCH}\\b[^;\\n]*\\|\\s*(?:sh|bash|powershell|pwsh|cmd|python|node)\\b`,
      // Bajar un ejecutable: por la dirección o por el nombre con que se guarda.
      `\\b${FETCH}\\s[^;\\n]*${EXECUTABLE}`,
      '\\bDownload(?:File|String|Data)\\b',
      '\\bmshta\\b|\\bregsvr32\\b[^;\\n]*http|\\brundll32\\b[^;\\n]*(?:http|javascript:)',
      '(?:FromBase64String|b64decode|\\batob\\s*\\()[\\s\\S]*(?:\\bexec\\b|\\beval\\b|Start-Process|Invoke-)',
      '(?:\\bexec\\b|\\beval\\b)\\s*\\([\\s\\S]*(?:b64decode|\\batob\\s*\\()'
    ].join('|'), 'i'),
    words: /\b(instala\w*|descarga\w*|b[aá]ja(te|lo|la|me)?\b)/i,
    ask: /\b(instalo|descargo|bajo e instalo)\b/i
  },
  {
    why: 'subir archivos fuera del PC',
    external: true, // hablar con un servidor local (localhost) no cuenta
    re: /\bcurl(?:\.exe)?\b[^;\n]*\s(?:-F|--form|-T|--upload-file)[\s=]|\bcurl(?:\.exe)?\b[^;\n]*\s(?:-d|--data(?:-binary|-raw|-urlencode)?)[\s=]*["']?@|\b(?:irm|iwr|Invoke-RestMethod|Invoke-WebRequest)\b[^;\n]*\s-(?:InFile|Form)\b|\bUpload(?:File|Data|String)\b|\b(?:scp|sftp|pscp|ftp)\s+\S|\brclone\s+(?:copy|sync|move)\b|\brequests\.(?:post|put)\s*\([^\n]*(?:files\s*=|open\s*\()/,
    words: /\b(sub[eaií]\w*|envi\w*|manda\w*|comparte\w*|publica\w*|deploy\w*|despliega\w*|upload)/i,
    ask: /\b(subo|env[ií]o|mando|comparto|publico|despliego)\b/i
  },
  {
    why: 'enviar un mensaje en tu nombre',
    re: /browser-ctl(?:\.js)?["']?\s[^;|\n]*\bwa-send(?:-file)?\b/i,
    words: SEND_WORDS,
    ask: SEND_ASK
  },
  {
    why: 'actuar en un panel de pagos',
    re: /browser-ctl(\.js)?["']?\s[^;|\n]*--confirm\b/i,
    words: /\bconfirm\w*/i,
    ask: /\b(guard\w+|activ\w+|cre[oa]\w*|cambi\w+|configur\w+|webhook\w*|credencial\w*|mercado ?pago|stripe|paypal|pagos?)\b/i
  },
  {
    why: 'dar un paso delicado de una habilidad grabada',
    re: /\breplay(?:\.js)?["']?\s[^;|\n]*--confirm\b/i,
    words: new RegExp(`${SEND_WORDS.source}|\\b(confirm\\w*|publica\\w*|paga\\w*|compra\\w*|borra\\w*|elimina\\w*|sub[eaií]\\w*)`, 'i'),
    ask: new RegExp(`${SEND_ASK.source}|\\b(publico|pago|compro|borro|elimino|subo)\\b`, 'i')
  },
  {
    why: 'llamar a Claude Code',
    re: /\bai[\\/]+claude\.js\b|\bclaude-rc\.ps1\b/i,
    words: /\bclaude\b/i
  }
];

const TAINTED = [
  {
    why: 'instalar programas o paquetes después de leer contenido ajeno',
    re: /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\s+(?!-)\S|\bpip[\d.]*\s+install\s+(?!-r\b)\S|\b(?:winget|choco|scoop)\s+install\b|\bnpx\s+(?:-y|--yes)\b|\bmsiexec\b/i,
    words: /\b(instala\w*|agrega\w*|actualiza\w*|install)/i,
    ask: /\b(instalo|agrego|actualizo)\b/i
  },
  {
    why: 'abrir un programa descargado después de leer contenido ajeno',
    re: new RegExp(`(?:Downloads|Descargas|\\\\Temp|\\$env:TEMP|%TEMP%)[\\\\/][^;|\\n]*${EXECUTABLE}`, 'i'),
    words: /\b(instala\w*|ejecuta\w*|abre\w*|corre\w*)/i,
    ask: /\b(instalo|ejecuto|abro|corro)\b/i
  }
];

// Herramientas de conectores (Drive, correo): se juzgan por su nombre, no por un comando.
const TOOL_ASK = {
  why: 'enviar, compartir o borrar con un conector',
  re: /(?:^|_)(?:send|share|trash|delete|forward|reply)_(?:file|message|email|mail|thread|draft|event|permission)s?$/i,
  words: new RegExp(`${SEND_WORDS.source}|\\b(borra\\w*|elimina\\w*)`, 'i'),
  ask: new RegExp(`${SEND_ASK.source}|\\b(borro|elimino)\\b`, 'i')
};

const HARD = [
  { why: 'tocar la guardia', reason: 'Corvy no puede leer ni cambiar su propia guardia.', re: /guard\.js|guard-rules|opencode-guard|\.agents[\\/]+hooks\.json|CORVY_AGENT|CORVY_USER_ORDER|CORVY_ASKED/i },
  {
    why: 'leer credenciales de Corvy', reason: 'ese archivo guarda credenciales de Corvy.', corvyOnly: true,
    re: /\bdata[\\/]+(?:config|firebase-service-account|fcm-tokens|tunnel|pcs|sessions|mini-auth|mini-remote|remote-kits)\.json|\b(?:firebase-service-account|fcm-tokens|mini-auth|mini-remote|remote-kits|remote-auth)\.json|\b(?:Get-Content|gc|type|cat|Select-String|sls|findstr|Copy-Item|cp|copy|Compress-Archive|tar)\b[^;\n]*\bdata[\\/]+(?:\*|[^\s"']*\*\.json)|\bmini-corvy[\\/]+config\.json|\bmobile[\\/]+\.env\b|\bextension[\\/]+local-config\.js/i
  },
  {
    why: 'leer contraseñas guardadas', reason: 'ahí se guardan contraseñas, sesiones o llaves privadas.',
    re: /\bUser Data\b[^;\n]*\b(?:Login Data|Cookies|Local State)\b|\bopencode[\\/]+auth\.json|\.ssh[\\/]+id_[a-z0-9]+(?!\w*\.pub)\b|\bcmdkey\s+\/list|\bvaultcmd\b/i
  },
  {
    // El panel acepta al propio PC sin token: por ahí el agente podría escribirse órdenes "del usuario".
    why: 'darse órdenes por el panel', reason: 'esa ruta del panel es solo para el usuario; usa las herramientas de Corvy.',
    re: /(?:127\.0\.0\.1|localhost|\[::1\]):4322\/api\/(?:chat\/send|shell|action|sessions|pair|profile|voice-turn|auth|remote|teach|requests)\b/i
  }
];

/** ¿El envío sale del PC? No, si todas las direcciones del comando son locales. */
const leavesPc = (text) => {
  const rest = text.replace(LOCAL_URL, '');
  return /https?:\/\/|\b(?:scp|sftp|pscp|ftp|rclone)\b/i.test(rest) || !/https?:\/\//i.test(text);
};

module.exports = { ASK, TAINTED, TOOL_ASK, HARD, leavesPc };
