package stream.opendev.epsilon

import android.webkit.WebViewClient
import org.junit.Assert.*
import org.junit.Test

class BridgeTest {
    @Test fun backgroundPlaybackCanRefillButCannotCreateVoices() {
        assertTrue(allowStreamCommand(false, 0))
        assertFalse(allowStreamCommand(false, 1))
        assertTrue(allowStreamCommand(true, 1))
        for (op in 2..7) assertTrue(allowStreamCommand(false, op))
    }

    @Test fun restrictServerToOneHttpsOrigin() {
        assertEquals("https://example.org", serverOrigin(" Example.org:443/ "))
        assertEquals("https://example.org:3002", serverOrigin("https://example.org:3002"))
        listOf("", "http://example.org", "https://example.org/path", "a@b", "a:70000",
            "https://*.example.org", "a?x", "a#x", "file:///tmp").forEach {
            assertNull(it, serverOrigin(it))
        }
    }

    @Test fun offlineRecoveryIsLimitedToHomeAndConnectionErrors() {
        val origin = "https://example.org:3002"
        val home = "$origin/"
        assertTrue(canRecoverOffline(origin, home, WebViewClient.ERROR_HOST_LOOKUP, false))
        assertTrue(canRecoverOffline(origin, home, WebViewClient.ERROR_CONNECT, true))
        assertTrue(canRecoverOffline(origin, home, WebViewClient.ERROR_TIMEOUT, false))
        assertTrue(canRecoverOffline(origin, home, WebViewClient.ERROR_UNKNOWN, true))
        assertFalse(canRecoverOffline(origin, home, WebViewClient.ERROR_UNKNOWN, false))
        assertFalse(canRecoverOffline(origin, home, WebViewClient.ERROR_FAILED_SSL_HANDSHAKE, true))
        assertFalse(canRecoverOffline(origin, home, WebViewClient.ERROR_AUTHENTICATION, true))
        for (url in listOf("https://example.org/", "https://other.example:3002/", home + "api")) {
            assertFalse(canRecoverOffline(origin, url, WebViewClient.ERROR_IO, true))
        }
    }

    @Test fun serverOutagesAllowRecoveryButAccessDenialsDoNot() {
        for (code in listOf(408, 500, 502, 503, 504)) assertTrue(isServerUnavailable(code))
        for (code in listOf(200, 401, 403, 404, 429)) assertFalse(isServerUnavailable(code))
    }

    @Test fun splitPacketsRunningStatusAndRealtime() {
        val messages = mutableListOf<List<Int>>()
        val stream = MidiStream { status, a, b -> messages.add(listOf(status,a,b)) }
        fun packet(vararg data: Int) {
            stream.read(byteArrayOf(1) + data.map { it.toByte() }.toByteArray() + byteArrayOf(2), 1, data.size)
        }
        packet(0xb1, 20)
        packet(0xf8, 127, 20, 0, 0xc0, 5, 6, 0xf0, 65, 2, 0xf7, 60)
        packet(0x90, 42, 100, 0x80, 42, 0)
        assertEquals(listOf(listOf(177,20,127), listOf(177,20,0), listOf(192,5,0),
            listOf(192,6,0), listOf(144,42,100), listOf(128,42,0)), messages)
    }
}
