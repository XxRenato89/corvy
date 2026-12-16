package com.corvy.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WakeTextTest {
  @Test fun reconoceElLlamado() {
    for (t in listOf("Oye, Corvi.", "Corbi", "oye corby, abre Spotify", "Hola Corvy", "oye, Cordi.")) assertTrue(t, WakeText.wakeEnd(t) >= 0)
    for (t in listOf("Compré un Corvette", "La curva es peligrosa", "Oye, corre", "oye, corde, que llegamos tarde", "Le dije a Corvy que no", "Hoy corrí cinco kilómetros"))
      assertTrue(t, WakeText.wakeEnd(t) < 0)
  }

  @Test fun separaLaOrden() {
    assertEquals("Abre Spotify.", WakeText.order("Oye, Corvi, abre Spotify."))
    assertEquals("", WakeText.order("Corvy."))
    assertTrue(WakeText.isNoise(""))
    assertTrue(WakeText.isStop("Cállate."))
    assertFalse(WakeText.isStop("Para la música"))
    assertTrue(WakeText.asksHour("¿Qué hora es?"))
  }

  @Test fun acortaLoQueLee() {
    assertEquals("Listo, mira el enlace", WakeText.spoken("**Listo**, mira https://a.cl/x"))
    assertTrue(WakeText.spoken("Una frase bastante normal. ".repeat(40)).length < 360)
  }
}
