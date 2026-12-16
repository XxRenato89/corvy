package com.corvy.voice

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CorvyVoiceModule : Module() {
  private val ctx: Context get() = requireNotNull(appContext.reactContext) { "Sin contexto de Android" }.applicationContext
  private val prefs get() = ctx.getSharedPreferences(VoiceService.PREFS, Context.MODE_PRIVATE)
  private val link by lazy { Link(prefs) }
  private var speakerInUse: Speaker? = null
  private val speaker: Speaker get() = synchronized(this) { speakerInUse ?: Speaker(ctx, link).also { speakerInUse = it } }
  @Volatile private var downloading = false

  override fun definition() = ModuleDefinition {
    Name("CorvyVoice")
    Events("onState", "onDownload")

    OnCreate {
      VoiceService.onState = { s, t -> runCatching { sendEvent("onState", mapOf("state" to s, "text" to t)) } }
    }
    OnDestroy {
      VoiceService.onState = null
      speakerInUse?.release()
      speakerInUse = null
    }

    Function("getStatus") {
      val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
      mapOf(
        "enabled" to prefs.getBoolean("enabled", false), "ready" to VoiceModel.ready(ctx), "downloading" to downloading,
        "state" to VoiceService.current, "text" to VoiceService.detail,
        "voice" to (prefs.getString("voice", "") ?: ""), "rate" to prefs.getFloat("rate", 1f).toDouble(), "speak" to prefs.getBoolean("speak", true),
        "batteryFree" to pm.isIgnoringBatteryOptimizations(ctx.packageName)
      )
    }

    Function("configure") { c: Map<String, Any?> ->
      val e = prefs.edit()
      (c["routes"] as? List<*>)?.let { list -> e.putString("routes", list.filterIsInstance<String>().joinToString("\n")) }
      (c["token"] as? String)?.let { e.putString("token", it) }
      (c["voice"] as? String)?.let { e.putString("voice", it) }
      (c["rate"] as? Number)?.let { e.putFloat("rate", it.toFloat().coerceIn(0.7f, 1.5f)) }
      (c["speak"] as? Boolean)?.let { e.putBoolean("speak", it) }
      e.apply()
    }

    AsyncFunction("download") {
      if (downloading) throw CodedException("BUSY", "La descarga ya está en curso", null)
      downloading = true
      try {
        if (!VoiceModel.ready(ctx)) VoiceModel.download(ctx) { sendEvent("onDownload", mapOf("pct" to it)) }
      } catch (e: Exception) {
        throw CodedException("DOWNLOAD", e.message ?: "No pude descargar el modelo", e)
      } finally {
        downloading = false
      }
    }

    // Debe llamarse con la app a la vista: Android no deja abrir el micrófono desde el fondo.
    Function("start") {
      prefs.edit().putBoolean("enabled", true).apply()
      VoiceService.paused = false
      val i = Intent(ctx, VoiceService::class.java)
      if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
      true
    }
    Function("stop") {
      prefs.edit().putBoolean("enabled", false).apply()
      ctx.stopService(Intent(ctx, VoiceService::class.java))
    }
    // La app graba una nota o un dictado: el servicio suelta el micrófono mientras tanto.
    Function("setPaused") { on: Boolean -> VoiceService.paused = on }

    AsyncFunction("getVoices") { speaker.voices() }
    AsyncFunction("preview") { text: String, voice: String, rate: Double ->
      VoiceService.paused = true
      try {
        speaker.stop()
        speaker.say(text, voice, rate.toFloat())
      } finally {
        VoiceService.paused = false
      }
    }

    Function("openBatterySettings") {
      val list = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      runCatching { ctx.startActivity(details) }.onFailure { ctx.startActivity(list) }
      true
    }
  }
}
