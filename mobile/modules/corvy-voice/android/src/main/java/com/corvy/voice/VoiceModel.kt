package com.corvy.voice

import android.content.Context
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.File
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** Modelo en español que corre en el teléfono (102 MB de descarga, una sola vez, con huella comprobada). */
object VoiceModel {
  private const val BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models"
  private const val TAR = "sherpa-onnx-nemo-fast-conformer-transducer-es-1424-int8.tar.bz2"
  private const val TAR_BYTES = 107246685L
  private val FILES = mapOf(
    "encoder.int8.onnx" to "17bde3c5005f7a9d0614336ea13db7d2c3c1c4efcacfa380e962b36d768b907e",
    "decoder.int8.onnx" to "e759e0c04faa31526c34a96927bd8c69574e9b5e83360559b4f924be98f89f0e",
    "joiner.int8.onnx" to "78f941bcda8d7e3d43b89a8fd805a8e77e99d06bde4c6ceedc9ec423ee4d04bd",
    "tokens.txt" to "6191b4853e3654f053c42f6fd184ca53b402987aefdd6ff6baa68034d803ee85"
  )
  private const val VAD_SHA = "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"

  fun dir(c: Context) = File(c.filesDir, "corvy-voice")
  fun ready(c: Context) = File(dir(c), "listo").exists()

  private fun open(url: String): HttpURLConnection = (URL(url).openConnection() as HttpURLConnection).apply {
    connectTimeout = 20000
    readTimeout = 60000
    if (responseCode != 200) throw IOException("La descarga respondió $responseCode")
  }

  private class Counting(input: InputStream, val on: (Long) -> Unit) : FilterInputStream(input) {
    var total = 0L
    override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, len).also { if (it > 0) { total += it; on(total) } }
  }

  private fun save(input: InputStream, out: File, sha: String) {
    val md = MessageDigest.getInstance("SHA-256")
    out.outputStream().use { o ->
      val buf = ByteArray(1 shl 16)
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        md.update(buf, 0, n)
        o.write(buf, 0, n)
      }
    }
    if (md.digest().joinToString("") { "%02x".format(it) } != sha) {
      out.delete()
      throw IOException("${out.name} llegó dañado. Inténtalo otra vez.")
    }
  }

  fun download(c: Context, progress: (Int) -> Unit) {
    val d = dir(c).apply { deleteRecursively(); mkdirs() }
    if (d.usableSpace < 300L * 1024 * 1024) throw IOException("Faltan 300 MB libres en el teléfono")
    open("$BASE/silero_vad.onnx").inputStream.use { save(it, File(d, "silero_vad.onnx"), VAD_SHA) }
    var last = -1
    val raw = Counting(open("$BASE/$TAR").inputStream) { n ->
      val pct = (n * 100 / TAR_BYTES).toInt().coerceAtMost(99)
      if (pct != last) { last = pct; progress(pct) }
    }
    val left = FILES.toMutableMap()
    TarArchiveInputStream(BZip2CompressorInputStream(raw.buffered(1 shl 16), true)).use { tar ->
      while (left.isNotEmpty()) {
        val e = tar.nextEntry ?: break
        // Solo los cuatro archivos esperados, por su nombre: la ruta que trae el comprimido nunca se usa.
        val name = e.name.substringAfterLast('/')
        val sha = if (e.isFile) left.remove(name) else null
        if (sha != null) save(tar, File(d, name), sha)
      }
    }
    if (left.isNotEmpty()) throw IOException("La descarga quedó incompleta")
    val vocab = File(d, "tokens.txt").readLines().mapIndexed { i, l -> "${l.substringBeforeLast(' ')}\t${-i}" }
    File(d, "wake.vocab").writeText(vocab.joinToString("\n") + "\n")
    File(d, "hotwords.txt").writeText("oye corvi\nOye, Corvi\nCorvi\ncorvi\nhola corvi\nhey corvi\n")
    File(d, "listo").writeText("1")
    progress(100)
  }
}
