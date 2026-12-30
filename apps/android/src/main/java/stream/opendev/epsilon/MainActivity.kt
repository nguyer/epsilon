package stream.opendev.epsilon

import android.Manifest.permission.*
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Insets
import android.media.midi.MidiManager
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Bundle
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.*
import android.widget.*
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.UUID

class MainActivity : Activity() {
    private val preferences by lazy { getPreferences(MODE_PRIVATE) }
    private val accounts by lazy { Accounts(this, preferences) }
    private var web: WebView? = null
    private var outputVisible = false
    private var video: PresentationVideo? = null
    private var slides: LocalSlides? = null
    private var session: String? = null
    private var inputs: MidiInputs? = null
    private var picker: BluetoothPicker? = null
    private var permissionSession: String? = null
    private var files: ValueCallback<Array<Uri>>? = null
    private val permissions = arrayOf(BLUETOOTH_SCAN, BLUETOOTH_CONNECT)
    private val decoders = DecoderBank()
    private var active = false
    private val diagnostics by lazy { AudioDiagnostics(applicationContext) }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        OfflineSyncJob.foreground(this)
        window.setDecorFitsSystemWindows(false)
        findViewById<FrameLayout>(android.R.id.content).setOnApplyWindowInsetsListener { view, insets ->
            val edges: Insets = insets.getInsets(WindowInsets.Type.systemBars() or
                WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
            view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
            WindowInsets.CONSUMED
        }
        val saved = accounts.current
        if (saved == null) switchAccounts() else open(saved)
    }

    private fun setOutputVisible(visible: Boolean) {
        if (outputVisible == visible) return
        outputVisible = visible
        // The camera inset stays outside the WebView even with the bars hidden.
        // Letterbox it in black without putting slide content behind the lens.
        findViewById<FrameLayout>(android.R.id.content).setBackgroundColor(
            if (visible) Color.BLACK else Color.TRANSPARENT
        )
        applySystemBars()
    }

    private fun applySystemBars() {
        val bars = window.insetsController ?: return
        if (outputVisible) {
            bars.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars.hide(WindowInsets.Type.systemBars())
        } else {
            bars.systemBarsBehavior = WindowInsetsController.BEHAVIOR_DEFAULT
            bars.show(WindowInsets.Type.systemBars())
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && outputVisible) applySystemBars()
    }

    private fun switchAccounts() {
        if (accounts.showing) return
        setOutputVisible(false)
        video?.clear()
        slides?.stop()
        web?.importantForAccessibility = android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        val fromLogin = web != null && accounts.isLogin()
        if (fromLogin) dispose()
        accounts.show(::open, ::dispose, fromLogin)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun open(account: Account, forward: Boolean = false) {
        if (!forward && web != null && accounts.current?.key == account.key) {
            web?.importantForAccessibility = android.view.View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
            accounts.hide()
            return
        }
        dispose()
        val origin = account.origin
        val page = WebView(this)
        val storage = if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
            LocalFiles(this, account) else null
        val client = BrowserClient(page, origin, storage)
        if (!accounts.attach(page, account, client::ready, ::switchAccounts)) {
            page.destroy()
            accounts.dismiss()
            toast(R.string.profile_unavailable)
            switchAccounts()
            return
        }
        if (forward) accounts.beginLogin(account) else accounts.select(account)
        web = page
        page.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        page.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                files?.onReceiveValue(null)
                files = callback
                val intent = params.createIntent().putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                runCatching { startActivityForResult(intent, 2) }.onFailure {
                    files = null
                    callback.onReceiveValue(null)
                }
                return true
            }
        }
        page.webViewClient = client
        if (storage != null) {
            val files = storage
            val movies = PresentationVideo(page, files)
            video = movies
            WebViewCompat.addWebMessageListener(page, "epsilonVideoV1", setOf(origin)) { view, message, source, main, reply ->
                if (!main || view !== web || serverOrigin(source.toString()) != origin) return@addWebMessageListener
                val data = runCatching { JSONObject(message.data!!) }.getOrNull() ?: return@addWebMessageListener
                val ok = !accounts.showing && runCatching {
                    if (data.optString("action") == "outputScreen") {
                        setOutputVisible(data.getBoolean("visible"))
                        true
                    } else movies.command(data, reply)
                }.getOrDefault(false)
                reply.postMessage(JSONObject().put("reply", data.optString("id")).put("value", ok).toString())
            }
            var events: androidx.webkit.JavaScriptReplyProxy? = null
            val local = LocalSlides(this) { data ->
                if (web === page) events?.postMessage(data)
            }
            slides = local
            WebViewCompat.addWebMessageListener(page, "epsilonSlidesV2", setOf(origin)) { view, message, source, main, reply ->
                if (!main || view !== web || serverOrigin(source.toString()) != origin) return@addWebMessageListener
                val body = runCatching { JSONObject(message.data!!) }.getOrNull() ?: return@addWebMessageListener
                // loadDataWithBaseURL keeps reporting the home URL after pushState.
                events = reply
                when (body.optString("action")) {
                    "deviceName" -> {
                        val name = runCatching { android.provider.Settings.Global.getString(contentResolver, "device_name") }.getOrNull()
                        reply.postMessage(JSONObject().put("action","deviceName")
                            .put("kind", if (resources.configuration.smallestScreenWidthDp >= 600) "tablet" else "phone")
                            .put("value", name?.takeIf { it.isNotBlank() } ?: android.os.Build.MODEL).toString())
                    }
                    "host", "search" -> view.evaluateJavascript(
                        "location.pathname === '/slides' || location.pathname.startsWith('/slides/')"
                    ) { allowed ->
                        if (web === page && events === reply && !accounts.showing) {
                            if (allowed == "true") local.handle(body)
                            else reply.postMessage("{\"action\":\"denied\"}")
                        }
                    }
                    else -> local.handle(body)
                }
            }
            WebViewCompat.addWebMessageListener(page, "epsilonStorageV1", setOf(origin)) { view, message, source, main, reply ->
                if (!main || view !== web || serverOrigin(source.toString()) != origin) return@addWebMessageListener
                val body = runCatching { JSONObject(message.data!!) }.getOrNull() ?: return@addWebMessageListener
                if (body.optString("action") == "network") {
                    reply.postMessage(JSONObject().put("reply", body.optString("id"))
                        .put("value", if (OfflineSyncJob.wifi(this)) "wifi" else "other").toString())
                    return@addWebMessageListener
                }
                files.execute(body) { result ->
                    runOnUiThread { if (view === web) reply.postMessage(result.toString()) }
                }
            }
            WebViewCompat.addWebMessageListener(page, "epsilonAudioV1", setOf(origin)) { view, message, source, main, reply ->
                if (!main || view !== web || serverOrigin(source.toString()) != origin) return@addWebMessageListener
                val body = runCatching { JSONObject(message.data!!) }.getOrNull() ?: return@addWebMessageListener
                val result = JSONObject().put("reply", body.optString("id"))
                fun respond(ok: Boolean) {
                    if (!ok) result.put("error", "Output unavailable")
                    if (view === web) reply.postMessage(result.toString())
                }
                runCatching {
                    when (body.getString("action")) {
                        "list" -> result.put("value", diagnostics.list())
                        "stop" -> diagnostics.stop()
                        "decode" -> {
                            decoders.command(body) { value ->
                                if (value != null) result.put("value", value)
                                respond(value != null)
                            }
                            return@addWebMessageListener
                        }
                        "stream" -> {
                            val op = body.getInt("op")
                            check(allowStreamCommand(active, op))
                            if (op == 6 && body.optBoolean("nativePolling")) {
                                // WebView timers may be throttled when the activity is hidden.
                                diagnostics.poll(body) { status ->
                                    if (view === web && status != null) result.put("value", status)
                                    respond(status != null)
                                }
                                return@addWebMessageListener
                            }
                            result.put("value", diagnostics.streamCommand(body))
                        }
                        "mix" -> {
                            check(active && hasWindowFocus())
                            diagnostics.mix(body)
                        }
                        "test", "preview" -> {
                            check(active && hasWindowFocus())
                            val preview = body.getString("action") == "preview"
                            diagnostics.play(body.getString("device"), if (preview) 0 else body.getInt("channel"),
                                if (preview) body.getString("session") else null, ::respond)
                            return@addWebMessageListener
                        }
                        else -> error("Unsupported command")
                    }
                }.also { respond(it.isSuccess) }
            }
        }
        val manager = getSystemService(MidiManager::class.java)
        if (manager != null && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(page, "epsilonMidiV1", setOf(origin)) { view, message, source, main, reply ->
                if (!main || view !== web || serverOrigin(source.toString()) != origin) return@addWebMessageListener
                val body = runCatching { JSONObject(message.data!!) }.getOrNull() ?: return@addWebMessageListener
                val result = JSONObject().put("reply", body.optString("id"))
                runCatching {
                    val token = UUID.fromString(body.getString("session")).toString()
                    when (body.getString("action")) {
                        "start" -> {
                            stopMidi()
                            session = token
                            inputs = MidiInputs(manager, { event ->
                                if (session == token && active && picker == null)
                                    reply.postMessage(event.put("session", token).toString())
                            }, { toast(R.string.failed) })
                            try { inputs!!.start() } catch (error: Exception) {
                                stopMidi()
                                throw error
                            }
                        }
                        "stop" -> if (session == token) stopMidi()
                        "pair" -> {
                            require(active && session == token && permissionSession == null)
                            if (permissions.all { checkSelfPermission(it) == PERMISSION_GRANTED }) pair()
                            else {
                                permissionSession = token
                                requestPermissions(permissions, 1)
                            }
                        }
                        else -> error("Unsupported command")
                    }
                }.onFailure { result.put("error", "MIDI unavailable") }
                reply.postMessage(result.toString())
            }
        } else if (manager != null) toast(R.string.outdated)
        findViewById<FrameLayout>(android.R.id.content).addView(page, 0)
        if (accounts.showing) accounts.hide(forward)
        client.start()
    }

    private enum class Startup { SERVER, READING, BUNDLE, READY, FAILED }

    private inner class BrowserClient(
        private val page: WebView,
        private val origin: String,
        private val storage: LocalFiles?
    ) : WebViewClient() {
        private val home = "$origin/"
        private var state = Startup.SERVER
        private val timeout = Runnable {
            if (web === page && !isFinishing) {
                val message = getString(R.string.startup_timeout)
                when (state) {
                    Startup.SERVER -> recover(message)
                    Startup.READING, Startup.BUNDLE -> showError(message)
                    else -> Unit
                }
            }
        }

        fun start() {
            state = Startup.SERVER
            page.loadUrl(home)
            if (storage != null) page.postDelayed(timeout, if (storage.hasSavedIdentity()) 4000L else 12000L)
        }

        // A proxy error page or an empty shell can finish loading successfully.
        // Wait for the app's origin-checked account message instead.
        fun ready() {
            if (state == Startup.READING || state == Startup.FAILED) return
            page.removeCallbacks(timeout)
            if (state == Startup.BUNDLE) page.clearHistory()
            state = Startup.READY
        }

        fun detach() {
            state = Startup.FAILED
            page.removeCallbacks(timeout)
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (!request.isForMainFrame || serverOrigin("${uri.scheme}://${uri.encodedAuthority}") == origin) return false
            if (request.hasGesture() && uri.scheme == "https")
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
            return true
        }

        override fun onPageStarted(view: WebView, url: String, icon: Bitmap?) {
            if (view === web) {
                setOutputVisible(false)
                video?.clear()
                slides?.stop()
            }
            decoders.clear()
            diagnostics.close()
            stopMidi()
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (state != Startup.SERVER || web !== view || isFinishing || !request.isForMainFrame) return
            val message = "HTTP " + response.statusCode
            if (request.method == "GET" && request.url.toString() == home && isServerUnavailable(response.statusCode))
                recover(message)
            else showError(message)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame || web !== view || isFinishing ||
                state == Startup.READING || state == Startup.BUNDLE || state == Startup.FAILED) return
            if (request.method == "GET" && canRecoverOffline(origin, request.url.toString(), error.errorCode,
                    getSystemService(ConnectivityManager::class.java)?.activeNetwork == null))
                recover(error.description)
            else showError(error.description)
        }

        private fun recover(message: CharSequence) {
            if (storage == null || !storage.hasSavedIdentity()) {
                showError(message)
                return
            }
            state = Startup.READING
            page.removeCallbacks(timeout)
            page.stopLoading()
            page.postDelayed(timeout, 12000L)
            // Retain the selected profile and HTTPS origin for the storage bridge.
            kotlin.concurrent.thread(name = "Offline shell") {
                val html = runCatching {
                    assets.open("offline.html").bufferedReader().use { it.readText() }
                }.getOrNull()
                runOnUiThread {
                    if (web !== page || isFinishing || state != Startup.READING) return@runOnUiThread
                    if (html != null && storage.hasSavedIdentity()) {
                        state = Startup.BUNDLE
                        page.loadDataWithBaseURL(home, html, "text/html", "utf-8", home)
                    } else showError(message)
                }
            }
        }

        private fun showError(message: CharSequence) {
            detach()
            page.stopLoading()
            AlertDialog.Builder(this@MainActivity).setTitle(R.string.error)
                .setMessage(message)
                .setPositiveButton(R.string.retry) { _, _ -> if (web === page) start() }
                .setNegativeButton(R.string.change) { _, _ -> switchAccounts() }
                .setCancelable(false).show()
        }
    }

    private fun toast(text: Int) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    private fun pair() {
        picker?.close()
        picker = BluetoothPicker(this, { inputs?.pair(it) }, {
            picker = null
            inputs?.refresh()
        }).also { it.show() }
    }

    override fun onRequestPermissionsResult(requestCode: Int, names: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, names, results)
        val token = permissionSession
        permissionSession = null
        if (requestCode != 1 || token == null || token != session) return
        if (permissions.all { checkSelfPermission(it) == PERMISSION_GRANTED }) pair()
        else toast(R.string.bluetooth)
    }

    @Deprecated("Platform file picker")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 2) return
        val uris = if (resultCode == RESULT_OK) data?.clipData?.let { clip ->
            (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
        } ?: listOfNotNull(data?.data) else emptyList()
        files?.onReceiveValue(uris.filter { it.scheme == "content" }.toTypedArray().takeIf { it.isNotEmpty() })
        files = null
    }

    @Deprecated("WebView history")
    override fun onBackPressed() {
        val page = web
        when {
            accounts.busy -> return
            accounts.showing || page == null -> accounts.back()
            outputVisible -> page.evaluateJavascript(
                """document.querySelector('dialog.remote-output[open]')?.dispatchEvent(new Event('cancel',{cancelable:true})) != null"""
            ) { handled ->
                if (handled != "true" && web === page && outputVisible) {
                    setOutputVisible(false)
                    if (page.canGoBack()) page.goBack() else moveTaskToBack(true)
                }
            }
            accounts.isLogin() -> switchAccounts()
            page.canGoBack() -> page.goBack()
            else -> moveTaskToBack(true)
        }
    }

    override fun onStart() {
        super.onStart()
        OfflineSyncJob.foreground(this)
    }

    override fun onStop() {
        OfflineSyncJob.background()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        active = true
        inputs?.refresh()
    }

    override fun onPause() {
        // Only cancel diagnostic tones. The active mixer belongs to the page.
        diagnostics.stop()
        active = false
        super.onPause()
    }

    private fun stopMidi() {
        session = null
        picker?.close()
        picker = null
        inputs?.close()
        inputs = null
    }

    private fun dispose() {
        setOutputVisible(false)
        video?.close()
        video = null
        slides?.stop()
        slides = null
        decoders.clear()
        diagnostics.close()
        stopMidi()
        files?.onReceiveValue(null)
        files = null
        web?.let {
            (it.webViewClient as? BrowserClient)?.detach()
            (it.parent as? android.view.ViewGroup)?.removeView(it)
            it.destroy()
        }
        web = null
    }

    override fun onDestroy() {
        dispose()
        accounts.dismiss()
        accounts.close()
        decoders.destroy()
        super.onDestroy()
    }
}
