package com.corvy.voice

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.ToneGenerator
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Calendar
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Escucha "Oye Corvy" con la pantalla apagada o en otra app. El audio se analiza en el teléfono; solo después de oír
 * "Corvy" esa frase se envía al PC (que la transcribe mejor) y la orden entra por /api/chat/send, como en el chat.
 * Android exige una notificación fija mientras el micrófono está abierto: ahí está el botón Detener.
 */
class VoiceService : Service() {
  private class Heard(val samples: FloatArray, val whileSpeaking: Boolean)

  private val prefs by lazy { getSharedPreferences(PREFS, Context.MODE_PRIVATE) }
  private val link by lazy { Link(prefs) }
  private val speaker by lazy { Speaker(this, link) }
  private val heard = ArrayBlockingQueue<Heard>(3)
  private val orders = Executors.newCachedThreadPool()
  private val turn = AtomicInteger()
  @Volatile private var running = false
  @Volatile private var awakeUntil = 0L
  @Volatile private var speaking = false
  @Volatile private var spokeAt = 0L
  private var wakeLock: PowerManager.WakeLock? = null
  @Volatile private var chatId = ""
  @Volatile private var chatAt = 0L

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      prefs.edit().putBoolean("enabled", false).apply()
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      val n = notification("Preparando la escucha…")
      if (Build.VERSION.SDK_INT >= 30) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) else startForeground(NOTE_ID, n)
    } catch (e: Exception) {
      // Desde Android 12 no se puede abrir el micrófono si la app no está a la vista (p. ej. si el sistema reinicia el servicio).
      Log.w(TAG, "No se pudo iniciar: ${e.message}")
      askToReopen()
      stopSelf()
      return START_NOT_STICKY
    }
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return fail("Falta el permiso de micrófono")
    if (!VoiceModel.ready(this)) return fail("Falta descargar el modelo de voz")
    if (!running) {
      running = true
      @SuppressLint("WakelockTimeout") // dura lo mismo que la escucha y se suelta en onDestroy
      wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "corvy:voz").apply { acquire() }
      speaker // prepara la voz ahora para que la primera respuesta no tarde
      Thread({ listen() }, "corvy-oido").start()
      Thread({ understand() }, "corvy-voz").start()
    }
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    turn.incrementAndGet()
    speaker.release()
    orders.shutdownNow()
    runCatching { wakeLock?.release() }
    if (current != "error") state("off")
    super.onDestroy()
  }

  private fun fail(msg: String): Int {
    Log.w(TAG, msg)
    state("error", msg)
    stopSelf()
    return START_NOT_STICKY
  }

  private fun model(name: String) = File(VoiceModel.dir(this), name).path

  @SuppressLint("MissingPermission")
  private fun listen() {
    val vad = try {
      Vad(null, VadModelConfig(
        sileroVadModelConfig = SileroVadModelConfig(model = model("silero_vad.onnx"), threshold = 0.5f, minSilenceDuration = 0.55f, minSpeechDuration = 0.2f, windowSize = BLOCK, maxSpeechDuration = 15f),
        sampleRate = RATE, numThreads = 1
      ))
    } catch (e: Throwable) {
      fail("No pude cargar el detector de voz")
      return
    }
    val pcm = ShortArray(BLOCK)
    while (running) {
      if (paused) {
        Thread.sleep(200)
        continue
      }
      var rec: AudioRecord? = null
      try {
        val size = maxOf(AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), RATE * 2)
        rec = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size)
        check(rec.state == AudioRecord.STATE_INITIALIZED) { "ocupado" }
        rec.startRecording()
        if (current !in BUSY_STATES) state("idle")
        while (running && !paused) {
          var got = 0
          while (got < BLOCK) {
            val n = rec.read(pcm, got, BLOCK - got)
            check(n > 0) { "se cerró ($n)" }
            got += n
          }
          vad.acceptWaveform(FloatArray(BLOCK) { pcm[it] / 32768f })
          while (!vad.empty()) {
            val s = vad.front().samples
            vad.pop()
            heard.offer(Heard(s, speaking || System.currentTimeMillis() - spokeAt < 500)) // llena = charla de fondo: se descarta
          }
          if (awakeUntil != 0L && System.currentTimeMillis() > awakeUntil && !vad.isSpeechDetected() && heard.isEmpty()) {
            awakeUntil = 0
            if (current == "listening") state("idle")
          }
        }
      } catch (e: Exception) {
        Log.w(TAG, "Micrófono: ${e.message}")
        if (running) {
          state("busy")
          Thread.sleep(3000)
        }
      } finally {
        runCatching { rec?.stop() }
        rec?.release()
        vad.reset()
      }
      if (paused && running) state("paused")
    }
    vad.release()
  }

  private fun understand() {
    val asr = try {
      OfflineRecognizer(null, OfflineRecognizerConfig(
        modelConfig = OfflineModelConfig(
          transducer = OfflineTransducerModelConfig(encoder = model("encoder.int8.onnx"), decoder = model("decoder.int8.onnx"), joiner = model("joiner.int8.onnx")),
          tokens = model("tokens.txt"), numThreads = (Runtime.getRuntime().availableProcessors() / 2).coerceIn(2, 4),
          modelType = "nemo_transducer", modelingUnit = "bpe", bpeVocab = model("wake.vocab")
        ),
        decodingMethod = "modified_beam_search", hotwordsFile = model("hotwords.txt"), hotwordsScore = 3.5f
      ))
    } catch (e: Throwable) {
      fail("No pude cargar el modelo de voz")
      return
    }
    while (running) {
      val h = heard.poll(500, TimeUnit.MILLISECONDS) ?: continue
      try { handle(asr, h) } catch (e: Exception) { Log.w(TAG, "Voz: ${e.message}") }
    }
    asr.release()
  }

  private fun handle(asr: OfflineRecognizer, h: Heard) {
    val long = h.samples.size > 4 * RATE
    val awake = System.currentTimeMillis() - h.samples.size / (RATE / 1000) - 1000 < awakeUntil
    // En reposo bastan los primeros 4 s para saber si te diriges a Corvy.
    val t0 = System.currentTimeMillis()
    val (head, at) = read(asr, if (awake || !long) h.samples else h.samples.copyOf(4 * RATE))
    val end = WakeText.wakeEnd(head)
    val called = end >= 0
    if (!called && !awake) return
    Log.i(TAG, "Llamado en ${System.currentTimeMillis() - t0} ms")
    val rough = WakeText.order(head)
    if (h.whileSpeaking) {
      // Mientras habla solo atiende "Corvy" o "Corvy, para": así no se contesta a sí mismo.
      if (called && (WakeText.isNoise(rough) || WakeText.isStop(rough))) {
        turn.incrementAndGet()
        speaker.stop()
        if (WakeText.isNoise(rough)) arm() else state("idle")
      }
      return
    }
    if (WakeText.isNoise(rough) && !long) {
      if (called) {
        beep()
        arm()
      }
      return
    }
    awakeUntil = 0
    val mine = turn.incrementAndGet()
    if (WakeText.isStop(rough)) {
      state("idle")
      return
    }
    state("thinking", rough)
    val skip = if (called) at(end) else 0f
    orders.execute { run(mine, h.samples, rough, skip) }
  }

  /** Texto y una función que da el segundo en que empieza la letra n. */
  private fun read(asr: OfflineRecognizer, samples: FloatArray): Pair<String, (Int) -> Float> {
    val pad = RATE / 5
    val s = asr.createStream()
    try {
      s.acceptWaveform(FloatArray(samples.size + 2 * pad).also { samples.copyInto(it, pad) }, RATE)
      asr.decode(s)
      val r = asr.getResult(s)
      val raw = r.tokens.joinToString("")
      val lead = raw.length - raw.trimStart().length
      return raw.trim() to { n ->
        var pos = 0
        var t = samples.size / RATE.toFloat()
        for (i in r.tokens.indices) {
          pos += r.tokens[i].length
          if (pos - lead > n && r.tokens[i].any(Char::isLetterOrDigit)) {
            t = (r.timestamps[i] - 0.2f).coerceAtLeast(0f)
            break
          }
        }
        t
      }
    } finally {
      s.release()
    }
  }

  private fun run(mine: Int, samples: FloatArray, rough: String, skip: Float) {
    var text = rough
    try {
      if (WakeText.asksHour(rough)) return answer(mine, hour(), false) // la hora no necesita al PC
      try {
        val better = link.wav("/api/voice/order?skip=$skip", wav(samples)).optString("text").trim()
        if (better.isNotEmpty()) text = better
      } catch (e: Link.Refused) {
        Log.i(TAG, "El PC no transcribe: ${e.message}") // sigue con la transcripción del teléfono
      }
      if (mine != turn.get()) return
      state("thinking", text)
      val keep = System.currentTimeMillis() - chatAt < 600_000
      val sent = link.post("/api/chat/send", JSONObject().put("value", text).put("chatId", if (keep) chatId else ""))
      chatId = sent.optString("chatId")
      chatAt = System.currentTimeMillis()
      val job = waitFor(mine, sent.getString("jobId"), text) ?: return
      answer(mine, WakeText.spoken(job.optString("message")), true)
    } catch (e: InterruptedException) {
      Thread.currentThread().interrupt()
    } catch (e: Link.Refused) {
      answer(mine, "El PC no aceptó la orden. Revisa la conexión en los ajustes.", false)
    } catch (e: Exception) {
      Log.w(TAG, "Orden: ${e.message}")
      answer(mine, "No encuentro tu PC. Revisa que esté encendido y conectado.", false)
    }
  }

  /** Espera la respuesta. null si diste otra orden o dijiste "para". */
  private fun waitFor(mine: Int, jobId: String, text: String): JSONObject? {
    var wait = 120L
    var misses = 0
    while (true) {
      val job = try {
        link.get("/api/chat/job?id=${Link.enc(jobId)}").also { misses = 0 }
      } catch (e: Link.Refused) {
        throw e
      } catch (e: Exception) {
        if (++misses > 8) throw e
        Thread.sleep(2000)
        continue
      }
      if (mine != turn.get()) return null
      if (job.optString("status") !in setOf("queued", "running")) return job
      val next = if (job.optString("step").isNotBlank()) "executing" else "thinking"
      if (next != current) state(next, text)
      Thread.sleep(wait)
      wait = (wait + 100).coerceAtMost(1200)
    }
  }

  private fun hour(): String {
    val c = Calendar.getInstance()
    val h = c.get(Calendar.HOUR).let { if (it == 0) 12 else it }
    val m = c.get(Calendar.MINUTE)
    return (if (h == 1) "Es la una" else "Son las $h") + (if (m == 0) " en punto." else " y $m.")
  }

  private fun answer(mine: Int, text: String, followUp: Boolean) {
    if (mine != turn.get() || !running) return
    if (prefs.getBoolean("speak", true)) {
      state("speaking", text)
      speaking = true
      try {
        speaker.say(text, prefs.getString("voice", "") ?: "", prefs.getFloat("rate", 1f))
      } finally {
        speaking = false
        spokeAt = System.currentTimeMillis()
      }
    } else {
      beep()
    }
    if (mine != turn.get() || !running) return
    if (followUp) {
      Thread.sleep(500)
      arm()
    } else {
      state("idle")
    }
  }

  private fun arm() {
    awakeUntil = System.currentTimeMillis() + 8000
    state("listening")
  }

  private fun beep() {
    runCatching {
      val t = ToneGenerator(AudioManager.STREAM_MUSIC, 45)
      t.startTone(ToneGenerator.TONE_PROP_ACK, 140)
      Thread.sleep(180)
      t.release()
    }
  }

  private fun wav(s: FloatArray): ByteArray {
    val b = ByteBuffer.allocate(44 + s.size * 2).order(ByteOrder.LITTLE_ENDIAN)
    b.put("RIFF".toByteArray()).putInt(36 + s.size * 2).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1)
      .putInt(RATE).putInt(RATE * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(s.size * 2)
    for (v in s) b.putShort((v.coerceIn(-1f, 1f) * 32767).toInt().toShort())
    return b.array()
  }

  private fun state(s: String, text: String = "") {
    current = s
    detail = text
    onState?.invoke(s, text)
    if (!running) return
    val label = when (s) {
      "listening" -> "Te escucho…"
      "thinking" -> "Pensando: $text"
      "executing" -> "Ejecutando: $text"
      "speaking" -> text
      "paused" -> "En pausa mientras grabas"
      "busy" -> "Otra app usa el micrófono. Reintento solo."
      else -> "Di «Oye Corvy»"
    }
    runCatching { getSystemService(NotificationManager::class.java).notify(NOTE_ID, notification(label)) }
  }

  private fun open(): PendingIntent = PendingIntent.getActivity(
    this, 0, packageManager.getLaunchIntentForPackage(packageName) ?: Intent(), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  )

  private fun builder(): Notification.Builder {
    if (Build.VERSION.SDK_INT < 26) {
      @Suppress("DEPRECATION")
      return Notification.Builder(this)
    }
    val channel = NotificationChannel(CHANNEL, "Oye Corvy", NotificationManager.IMPORTANCE_LOW)
    channel.description = "Escucha en segundo plano"
    channel.setShowBadge(false)
    getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    return Notification.Builder(this, CHANNEL)
  }

  private fun notification(text: String): Notification {
    val stop = PendingIntent.getService(this, 1, Intent(this, VoiceService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val b = builder().setContentTitle("Corvy").setContentText(text).setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setContentIntent(open()).setOngoing(true).setOnlyAlertOnce(true)
      .addAction(Notification.Action.Builder(null, "Detener", stop).build())
    if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    return b.build()
  }

  private fun askToReopen() {
    runCatching {
      getSystemService(NotificationManager::class.java).notify(
        NOTE_ID + 1,
        builder().setContentTitle("Corvy dejó de escuchar").setContentText("Toca para volver a activar «Oye Corvy».")
          .setSmallIcon(android.R.drawable.ic_btn_speak_now).setContentIntent(open()).setAutoCancel(true).build()
      )
    }
  }

  companion object {
    const val PREFS = "corvy_voice"
    const val ACTION_STOP = "com.corvy.voice.STOP"
    private const val TAG = "CorvyVoz"
    private const val CHANNEL = "corvy-voz"
    private const val NOTE_ID = 4322
    private const val RATE = 16000
    private const val BLOCK = 512
    private val BUSY_STATES = setOf("thinking", "executing", "speaking")
    @Volatile var paused = false
    @Volatile var current = "off"
    @Volatile var detail = ""
    @Volatile var onState: ((String, String) -> Unit)? = null
  }
}
