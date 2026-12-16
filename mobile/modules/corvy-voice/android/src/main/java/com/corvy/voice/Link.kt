package com.corvy.voice

import android.content.SharedPreferences
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Conexión con Corvy en el PC: prueba la red de la casa, Tailscale y el túnel, y recuerda la que respondió. */
class Link(private val prefs: SharedPreferences) {
  class Refused(m: String) : IOException(m)

  @Volatile private var good: String? = null

  private fun routes(): List<String> {
    val all = (prefs.getString("routes", "") ?: "").split("\n").filter { it.startsWith("http") }
    return (listOfNotNull(good).filter { it in all } + all).distinct()
  }

  private fun <T> request(path: String, type: String?, body: ByteArray?, readMs: Int, read: (HttpURLConnection) -> T): T {
    var error: Exception = IOException("Sin dirección del PC")
    for (base in routes()) {
      var sent = false
      var c: HttpURLConnection? = null
      try {
        c = URL(base + path).openConnection() as HttpURLConnection
        c.connectTimeout = 2500
        c.readTimeout = readMs
        c.setRequestProperty("x-corvy-token", prefs.getString("token", ""))
        if (body != null) {
          c.requestMethod = "POST"
          c.doOutput = true
          c.setRequestProperty("Content-Type", type)
          c.setFixedLengthStreamingMode(body.size)
        }
        c.connect()
        if (body != null) {
          c.outputStream.use { it.write(body) }
          sent = true
        }
        val code = c.responseCode
        if (code == 200) return read(c).also { good = base }
        val msg = runCatching { JSONObject(c.errorStream.bufferedReader().readText()).optString("message") }.getOrNull()
        // Respondió Corvy con un error: probar otra ruta repetiría la orden. Un 5xx puede ser del túnel: se prueba otra.
        if (code < 500) throw Refused(if (msg.isNullOrBlank()) "El PC respondió $code" else msg)
        sent = false
        error = IOException("El PC respondió $code")
      } catch (e: Refused) {
        throw e
      } catch (e: Exception) {
        if (sent) throw e // la orden pudo llegar: no se envía dos veces
        error = e
      } finally {
        c?.disconnect()
      }
    }
    throw error
  }

  private val json = { c: HttpURLConnection -> JSONObject(c.inputStream.bufferedReader().readText()) }

  fun get(path: String): JSONObject = request(path, null, null, 15000, json)
  fun post(path: String, body: JSONObject): JSONObject = request(path, "application/json", body.toString().toByteArray(), 45000, json)
  fun wav(path: String, body: ByteArray): JSONObject = request(path, "audio/wav", body, 15000, json)
  fun audio(path: String, body: JSONObject): ByteArray = request(path, "application/json", body.toString().toByteArray(), 30000) { it.inputStream.readBytes() }

  companion object {
    fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")
  }
}
