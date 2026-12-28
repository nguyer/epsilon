package stream.opendev.epsilon

import android.webkit.WebViewClient
import java.net.URI

fun serverOrigin(address: String): String? = runCatching {
    val text = address.trim()
    val uri = URI(if ("://" in text) text else "https://$text")
    require(uri.scheme.equals("https", true) && uri.host != null && uri.rawUserInfo == null)
    require(uri.rawPath in listOf("", "/") && uri.rawQuery == null && uri.rawFragment == null)
    require(uri.port == -1 || uri.port in 1..65535)
    "https://" + uri.host.lowercase() + if (uri.port in listOf(-1,443)) "" else ":${uri.port}"
}.getOrNull()

fun isServerUnavailable(status: Int) = status == 408 || status in 500..599

// Only replace a failed navigation to this account's home page, never an
// authentication response, certificate error or navigation to a different server.
fun canRecoverOffline(origin: String, url: String, code: Int, disconnected: Boolean): Boolean {
    if (url != "$origin/") return false
    return when (code) {
        WebViewClient.ERROR_HOST_LOOKUP, WebViewClient.ERROR_CONNECT,
        WebViewClient.ERROR_TIMEOUT, WebViewClient.ERROR_IO -> true
        WebViewClient.ERROR_UNKNOWN -> disconnected
        else -> false
    }
}

// The first account retains the original WebView data store. Subsequent
// accounts get permanent profile IDs, independent of username changes.
data class Account(val origin: String, val profile: String? = null) {
    val key get() = profile ?: origin
}
