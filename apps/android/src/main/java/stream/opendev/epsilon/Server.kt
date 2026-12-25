package stream.opendev.epsilon

import java.net.URI

fun serverOrigin(address: String): String? = runCatching {
    val text = address.trim()
    val uri = URI(if ("://" in text) text else "https://$text")
    require(uri.scheme.equals("https", true) && uri.host != null && uri.rawUserInfo == null)
    require(uri.rawPath in listOf("", "/") && uri.rawQuery == null && uri.rawFragment == null)
    require(uri.port == -1 || uri.port in 1..65535)
    "https://" + uri.host.lowercase() + if (uri.port in listOf(-1,443)) "" else ":${uri.port}"
}.getOrNull()

// The first account retains the original WebView data store. Subsequent
// accounts get permanent profile IDs, independent of username changes.
data class Account(val origin: String, val profile: String? = null) {
    val key get() = profile ?: origin
}
