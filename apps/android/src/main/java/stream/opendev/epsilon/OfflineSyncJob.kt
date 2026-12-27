package stream.opendev.epsilon

import android.annotation.SuppressLint
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

// A background process has no Activity. Use the selected WebView profile directly,
// without copying its cookies, or exposing the account, MIDI or audio bridges.
class OfflineSyncJob : JobService() {
    companion object {
        private const val JOB = 2701
        private var visible = false
        private var running: OfflineSyncJob? = null

        fun foreground(context: Context) {
            visible = true
            running?.finish()
            val scheduler = context.getSystemService(JobScheduler::class.java)
            if (scheduler.getPendingJob(JOB) == null) {
                scheduler.schedule(JobInfo.Builder(JOB, ComponentName(context, OfflineSyncJob::class.java))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setRequiresStorageNotLow(true)
                    .setRequiresBatteryNotLow(true)
                    .setPeriodic(60 * 60 * 1000L)
                    .setPersisted(true)
                    .build())
            }
        }

        fun background() { visible = false }

        fun wifi(context: Context): Boolean {
            val manager = context.getSystemService(ConnectivityManager::class.java)
            return manager.getNetworkCapabilities(manager.activeNetwork)
                ?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        }
    }

    private var job: JobParameters? = null
    private var page: WebView? = null
    private val handler = Handler(Looper.getMainLooper())
    private val timeout = Runnable { finish() }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onStartJob(params: JobParameters): Boolean {
        if (visible || running != null ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return false
        // Activity.getPreferences uses the local class name, which is the full
        // class name when a debug applicationIdSuffix changes the package.
        val name = MainActivity::class.java.name.removePrefix("$packageName.")
        val prefs = getSharedPreferences(name, MODE_PRIVATE)
        val origin = serverOrigin(prefs.getString("server", "").orEmpty()) ?: return false
        val account = Account(origin, prefs.getString("profile", null))
        if (prefs.getString("user:${account.key}", null).isNullOrBlank()) return false
        val files = LocalFiles(this, account)
        try {
            val browser = WebView(this)
            page = browser
            account.profile?.let {
                check(WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE))
                WebViewCompat.setProfile(browser, it)
            }
            browser.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowContentAccess = false
                allowFileAccess = false
                mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
            browser.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: android.webkit.WebResourceError) {
                    if (request.isForMainFrame && view === page) finish()
                }
            }
            WebViewCompat.addWebMessageListener(browser, "epsilonStorageV1", setOf(origin)) { view, msg, source, main, reply ->
                if (!main || page !== view || serverOrigin(source.toString()) != origin) return@addWebMessageListener
                val body = runCatching { JSONObject(msg.data!!) }.getOrNull() ?: return@addWebMessageListener
                when (body.optString("action")) {
                    "background", "network" -> reply.postMessage(JSONObject().put("reply", body.optString("id"))
                        .put("value", if (wifi(this)) "wifi" else "other").toString())
                    "finish" -> handler.post { if (page === view) finish() }
                    else -> files.execute(body) { result ->
                        handler.post { if (page === view) reply.postMessage(result.toString()) }
                    }
                }
            }
            browser.loadUrl("$origin/#epsilon-background-v1")
            running = this
            job = params
            handler.postDelayed(timeout, 8 * 60 * 1000L)
            return true
        } catch (_: Exception) {
            finish()
            return false
        }
    }

    private fun finish() {
        val params = job
        job = null
        handler.removeCallbacks(timeout)
        if (running === this) running = null
        val browser = page
        page = null
        browser?.stopLoading()
        browser?.destroy()
        if (params != null) jobFinished(params, false)
    }

    override fun onStopJob(params: JobParameters): Boolean {
        job = null
        finish()
        return false
    }

    override fun onDestroy() {
        finish()
        super.onDestroy()
    }
}
