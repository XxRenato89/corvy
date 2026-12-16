package com.corvy.voice

import java.text.Normalizer

/** Reglas de texto de "Oye Corvy". Mismas de src/voice/voice_worker.py: si cambias una, cambia la otra. */
object WakeText {
  private const val TAIL = "(?:y|i|í|ie|ey|in|is|it|ii|ic|ice|ille)"
  private val WAKE = Regex(
    "^[^\\p{L}\\p{N}]*(?:(?:o+[iy]e?|ole|ode|hey|ey|hola|ok|okay|hoy|y)[^\\p{L}\\p{N}]+(?:[ckg]+[ou]r+[bvf]$TAIL|cord[iyí])" +
      "|[ck]+[ou]r+[bvf]$TAIL)(?![\\p{L}\\p{N}])[\\s,.:;!?¡¿…-]*",
    RegexOption.IGNORE_CASE
  )
  private val STOP = Regex("^[^\\p{L}]*(?:para|detente|c[aá]llate|silencio|basta|cancela|olv[ií]dalo|nada)[^\\p{L}]*$", RegexOption.IGNORE_CASE)
  private val NOISE = Regex("^[^\\p{L}\\p{N}]*(?:(?:eh+|ah+|mm+|uh+|um+|h)[^\\p{L}\\p{N}]*)*$", RegexOption.IGNORE_CASE)
  private val HOUR = Regex("^(que hora es|dime la hora|que hora tenemos|la hora)( ahora)?$")

  /** Posición donde termina "Corvy", o -1 si la frase no empieza llamándolo. */
  fun wakeEnd(text: String): Int = WAKE.find(text)?.range?.last?.plus(1) ?: -1

  fun order(text: String): String {
    val end = wakeEnd(text)
    return (if (end < 0) text else text.substring(end)).trim().replaceFirstChar { it.uppercase() }
  }

  fun isStop(t: String) = STOP.matches(t)
  fun isNoise(t: String) = NOISE.matches(t)

  fun plain(t: String): String = Normalizer.normalize(t.lowercase(), Normalizer.Form.NFD)
    .replace(Regex("\\p{M}+"), "").replace(Regex("[^a-z0-9 ]+"), " ").replace(Regex("\\s+"), " ").trim()

  fun asksHour(t: String) = HOUR.matches(plain(t))

  /** Lo que se lee en voz alta: sin marcas ni enlaces, y solo las primeras frases. */
  fun spoken(message: String, max: Int = 320): String {
    var t = message.replace(Regex("```[\\s\\S]*?```"), " ")
      .replace(Regex("\\[(ARCHIVO|PREGUNTA|IMAGEN|OPCION)[^\\]]*\\][^\\n]*"), " ")
      .replace(Regex("\\[([^\\]]+)\\]\\([^)]*\\)"), "$1")
      .replace(Regex("https?://\\S+"), "el enlace")
      .replace(Regex("[A-Za-z]:\\\\\\S+"), "el archivo")
      .replace(Regex("[*`]+"), "").replace(Regex("[_#>|•~]+"), " ").trim()
      .replace(Regex("(?<![.:;!?,\\s])\\s*\\n+\\s*"), ". ").replace(Regex("\\s+"), " ").trim()
    if (t.isEmpty()) return "Listo, te lo dejé en el chat."
    if (t.length > max) {
      val cut = t.substring(0, max)
      val end = maxOf(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "))
      t = (if (end > 60) cut.substring(0, end + 1) else cut.substringBeforeLast(' ') + ".") + " El resto está en el chat."
    }
    return t
  }
}
