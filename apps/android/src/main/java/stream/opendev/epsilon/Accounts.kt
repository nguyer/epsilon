package stream.opendev.epsilon

import android.annotation.SuppressLint
import android.app.Activity
import android.content.SharedPreferences
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.*
import android.widget.*
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.UUID

// Each server only gets to update its own display name and open the native page.
// The saved list and other servers' sessions are never exposed to web content.
class Accounts(private val activity: Activity, private val prefs: SharedPreferences) {
    private val handler = Handler(Looper.getMainLooper())
    private var logoutPage: WebView? = null
    private val multiple get() = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
    private val saved: List<Account> get() = prefs.getStringSet("servers", emptySet()).orEmpty().mapNotNull { key ->
        val origin = serverOrigin(prefs.getString("origin:$key", key).orEmpty()) ?: return@mapNotNull null
        Account(origin, key.takeUnless { it == origin })
    }
    // Opening the sign-in form must not replace the last selected account.
    private var pending: Account? = null
    private var submittedAddress: String? = null
    val current: Account? get() {
        val origin = serverOrigin(prefs.getString("server", "").orEmpty()) ?: return null
        val account = Account(origin, prefs.getString("profile", null))
        return account.takeUnless { prefs.getString("user:${it.key}", null) == "" }
    }
    val busy get() = logoutPage != null
    fun isLogin() = pending != null || current == null

    fun beginLogin(account: Account) {
        pending = account
        // Keep the isolated store reusable if the user cancels or closes the app.
        prefs.edit().putStringSet("servers", saved.map { it.key }.toSet() + account.key)
            .putString("origin:${account.key}", account.origin)
            .putString("user:${account.key}", "").apply()
    }

    fun select(account: Account) {
        submittedAddress = null
        pending = null
        prefs.edit().putStringSet("servers", saved.map { it.key }.toSet() + account.key)
            .putString("origin:${account.key}", account.origin)
            .putString("server", account.origin).putString("profile", account.profile).apply()
    }

    fun forServer(origin: String): Account? {
        saved.firstOrNull { it.origin == origin && prefs.getString("user:${it.key}", null) == "" }?.let { return it }
        if (saved.none { Uri.parse(it.origin).host == Uri.parse(origin).host }) return Account(origin)
        return if (multiple) additional(origin) else null
    }

    private fun additional(origin: String) = Account(origin, UUID.randomUUID().toString())

    private fun configure(page: WebView, account: Account): Boolean {
        val id = account.profile ?: return true
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return false
        return runCatching { WebViewCompat.setProfile(page, id) }.isSuccess
    }

    fun attach(page: WebView, account: Account, ready: () -> Unit, show: () -> Unit): Boolean {
        if (!configure(page, account)) return false
        val origin = account.origin
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return true
        WebViewCompat.addWebMessageListener(page, "epsilonAccountsV1", setOf(origin)) { view, message, source, main, reply ->
            if (!main || !view.isAttachedToWindow || serverOrigin(source.toString()) != origin) return@addWebMessageListener
            val body = runCatching { JSONObject(message.data!!) }.getOrNull() ?: return@addWebMessageListener
            val result = JSONObject().put("reply", body.optString("id"))
            when (body.optString("action")) {
                "identity" -> {
                    ready()
                    val name = body.opt("name") as? String
                    val key = account.key
                    val edit = prefs.edit().putString("user:$key", name?.take(180).orEmpty())
                    (body.opt("churchName") as? String)?.let {
                        edit.putString("church:$origin", it.trim().take(120).ifBlank { null })
                    }
                    if (name == null || body.has("photo") || name != prefs.getString("user:$key", null)) {
                        val photo = body.optString("photo")
                        edit.putString("photo:$key", photo.takeIf {
                            name != null && it.startsWith("data:image/jpeg;base64,") && it.length < 64000
                        })
                    }
                    edit.putString("language", body.optString("language").takeIf { it in listOf("en","es") })
                    edit.putString("appearance", body.optString("appearance").takeIf { it in listOf("light","dark") })
                    edit.apply()
                    if (pending == account && !name.isNullOrBlank()) select(account)
                }
                "open" -> {
                    ready()
                    handler.post { if (view.isAttachedToWindow) show() }
                }
                else -> result.put("error", "Unsupported command")
            }
            reply.postMessage(result.toString())
        }
        return true
    }

    private var picker: WebView? = null

    val showing get() = picker != null
    private var closing = false

    private fun slide(page: WebView, end: Float, complete: () -> Unit = {}) {
        page.animate().translationX(end).setDuration(260)
            .setInterpolator(android.view.animation.PathInterpolator(0.16f, 1f, 0.3f, 1f))
            .withEndAction { complete() }.start()
    }

    fun hide(forward: Boolean = false) {
        val page = picker ?: return
        closing = true
        slide(page, page.width.toFloat() * (if (forward) -1 else 1)) {
            if (picker === page) dismiss()
        }
    }

    fun back() {
        if (!busy && !closing) picker?.evaluateJavascript("window.switcherBack?.()", null)
    }

    fun dismiss() {
        closing = false
        picker?.let {
            it.animate().cancel()
            (it.parent as? android.view.ViewGroup)?.removeView(it)
            it.destroy()
        }
        picker = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun show(open: (Account, Boolean) -> Unit, signedOut: () -> Unit, fromLogin: Boolean) {
        dismiss()
        val page = WebView(activity)
        picker = page
        val loginAddress = if (fromLogin) {
            submittedAddress ?: pending?.origin ?: prefs.getString("server", null)
        } else null
        submittedAddress = null
        pending = null
        val entering = fromLogin || current != null
        if (entering) page.translationX = activity.resources.displayMetrics.widthPixels.toFloat() * (if (fromLogin) -1 else 1)
        val origin = "https://switcher.invalid"
        // This WebView never navigates to user-provided addresses. The privileged
        // picker port exists only here, separate from the server's own WebView.
        page.settings.apply {
            javaScriptEnabled = true
            allowContentAccess = false
            allowFileAccess = false
            blockNetworkLoads = true
        }
        page.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
        }
        fun render(error: String? = null) {
            if (picker !== page) return
            val rows = org.json.JSONArray()
            for (account in saved.sortedBy { it != current }) {
                val name = prefs.getString("user:${account.key}", null)
                if (name == "") continue
                rows.put(JSONObject().put("address", account.origin).put("id", account.key)
                    .put("churchName", prefs.getString("church:" + account.origin, null))
                    .put("name", name).put("photo", prefs.getString("photo:${account.key}", null)))
            }
            val state = JSONObject().put("accounts", rows).put("current", current?.key)
                .put("loginAddress", loginAddress)
                .put("appearance", prefs.getString("appearance", null))
                .put("language", prefs.getString("language", null)).put("error", error)
            page.evaluateJavascript("window.updateAccounts($state)", null)
        }
        fun choose(account: Account?, forward: Boolean = false) {
            closing = true
            handler.post {
                if (picker !== page) return@post
                if (account == null) activity.finish() else open(account, forward)
            }
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Toast.makeText(activity, R.string.profile_unavailable, Toast.LENGTH_LONG).show()
            activity.finish()
            return
        }
        WebViewCompat.addWebMessageListener(page, "switcher", setOf(origin)) { view, message, source, main, _ ->
            if (!main || picker !== view || serverOrigin(source.toString()) != origin || busy || closing) return@addWebMessageListener
            val body = runCatching { JSONObject(message.data!!) }.getOrNull() ?: return@addWebMessageListener
            val value = body.optString("value")
            when (body.optString("action")) {
                "ready" -> render()
                "painted" -> if (entering) slide(page, 0f)
                "back" -> choose(current)
                "connect" -> {
                    val address = serverOrigin(value)
                    if (address == null) render("address")
                    else forServer(address)?.let {
                        submittedAddress = value
                        choose(it, true)
                    } ?: render("unsupported")
                }
                "select" -> saved.find { it.key == value }?.let { choose(it) }
                "logout" -> saved.find { it.key == value }?.let { account ->
                    signOut(account) { ok ->
                        if (ok) LocalFiles(activity, account).forget()
                        if (ok) prefs.edit().putString("user:$value", "").remove("photo:$value").apply()
                        if (ok && current?.key == value) signedOut()
                        render(if (ok) null else "logout")
                    }
                }
            }
        }
        activity.addContentView(page, FrameLayout.LayoutParams(-1, -1))
        page.requestFocus()
        val html = activity.assets.open("switcher.html").bufferedReader().use { it.readText() }
        page.loadDataWithBaseURL("$origin/", html, "text/html", "utf-8", null)
    }

    // Run a fixed same-origin request in a separate WebView. No cookie or token
    // crosses the bridge. Only remove the offline identity after a confirmed POST.
    @SuppressLint("SetJavaScriptEnabled")
    private fun signOut(account: Account, done: (Boolean) -> Unit) {
        val page = WebView(activity)
        val origin = account.origin
        if (!configure(page, account)) {
            page.destroy()
            done(false)
            return
        }
        logoutPage = page
        fun complete(ok: Boolean) {
            handler.post {
                if (logoutPage === page) {
                    close()
                    done(ok)
                }
            }
        }
        handler.postDelayed({ if (logoutPage === page) complete(false) }, 10000)
        page.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowContentAccess = false
            allowFileAccess = false
        }
        page.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
        }
        page.webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView, title: String?) {
                if (title == "signed-out" || title == "failed") complete(title == "signed-out")
            }
        }
        page.loadDataWithBaseURL("$origin/", """
            <!doctype html><script>
            (async () => {
              try {
                const response = await fetch('/api/auth/logout', { method: 'POST', redirect: 'error' });
                if (!response.ok || !(await response.json()).ok) throw Error();
                localStorage.removeItem('epsilon.offline.account.v1');
                localStorage.removeItem('epsilon.offline.logoutPending');
                document.title = 'signed-out';
              } catch { document.title = 'failed'; }
            })();
            </script>
        """.trimIndent(), "text/html", "utf-8", null)
    }

    fun close() {
        handler.removeCallbacksAndMessages(null)
        logoutPage?.destroy()
        logoutPage = null
    }
}
