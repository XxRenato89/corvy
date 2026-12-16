package com.corvy.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Voz de las respuestas. "pc:<id>" usa una voz de Corvy generada en el PC; otro nombre es una voz del teléfono.
 * Si el PC no contesta, habla el teléfono: nunca se queda mudo.
 */
class Speaker(private val ctx: Context, private val link: Link) {
  private val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
  private val ready = CountDownLatch(1)
  @Volatile private var ok = false
  @Volatile private var player: MediaPlayer? = null
  @Volatile private var done: CountDownLatch? = null
  @Volatile private var stopped = false
  private val tts: TextToSpeech = TextToSpeech(ctx.applicationContext) { ok = it == TextToSpeech.SUCCESS; ready.countDown() }

  fun voices(): List<Map<String, Any>> {
    if (!ready.await(8, TimeUnit.SECONDS) || !ok) return emptyList()
    val seen = HashMap<String, Int>()
    return (tts.voices ?: emptySet())
      .filter { it.locale.language == "es" && it.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) != true }
      .sortedWith(compareBy({ it.isNetworkConnectionRequired }, { it.locale.country }, { it.name }))
      .map {
        val place = it.locale.getDisplayCountry(Locale("es")).ifBlank { "Español" }
        val n = (seen[place] ?: 0) + 1
        seen[place] = n
        mapOf("id" to it.name, "name" to "$place $n", "hint" to if (it.isNetworkConnectionRequired) "Necesita internet" else "Del teléfono")
      }
  }

  fun stop() {
    stopped = true
    runCatching { player?.stop() }
    if (ok) tts.stop()
    done?.countDown()
  }

  /** Habla y espera a terminar. No llamar desde el hilo principal. */
  fun say(text: String, voice: String, rate: Float) {
    stopped = false
    val focus = if (Build.VERSION.SDK_INT >= 26) AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(attrs).build() else null
    if (focus != null) audio.requestAudioFocus(focus)
    try {
      if (voice.startsWith("pc:")) {
        try {
          playFromPc(text, voice.substring(3), rate)
          return
        } catch (e: Exception) {
          if (stopped) return
        }
      }
      local(text, voice, rate)
    } finally {
      if (focus != null) audio.abandonAudioFocusRequest(focus)
    }
  }

  private fun playFromPc(text: String, id: String, rate: Float) {
    val f = File(ctx.cacheDir, "corvy-respuesta.wav")
    f.writeBytes(link.audio("/api/voice/tts", JSONObject().put("text", text).put("voice", id).put("speed", rate.toDouble())))
    if (stopped) return
    val latch = CountDownLatch(1).also { done = it }
    val p = MediaPlayer()
    try {
      player = p
      p.setAudioAttributes(attrs)
      p.setDataSource(f.path)
      p.setOnCompletionListener { latch.countDown() }
      p.setOnErrorListener { _, _, _ -> latch.countDown(); true }
      p.prepare()
      p.start()
      latch.await(90, TimeUnit.SECONDS)
    } finally {
      player = null
      p.release()
    }
  }

  private fun local(text: String, voice: String, rate: Float) {
    if (!ready.await(8, TimeUnit.SECONDS) || !ok || stopped) return
    tts.setAudioAttributes(attrs)
    val v = tts.voices?.firstOrNull { it.name == voice }
    if (v != null) tts.voice = v else tts.language = Locale("es", "MX")
    tts.setSpeechRate(rate)
    val latch = CountDownLatch(1).also { done = it }
    tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
      override fun onStart(id: String?) {}
      override fun onDone(id: String?) { latch.countDown() }
      @Deprecated("Lo pide la clase base") override fun onError(id: String?) { latch.countDown() }
      override fun onError(id: String?, code: Int) { latch.countDown() }
    })
    if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, Bundle(), "corvy") == TextToSpeech.SUCCESS) latch.await(90, TimeUnit.SECONDS)
  }

  fun release() {
    stop()
    runCatching { tts.shutdown() }
  }
}
