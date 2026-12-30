package stream.opendev.epsilon

import android.content.Context
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.concurrent.Executors

// Each native profile gets a private root. No path is supplied by the site.
class LocalFiles(context: Context, account: Account) {
    private val root = File(context.noBackupFilesDir, "offline-v1/" +
        MessageDigest.getInstance("SHA-256").digest((account.origin + "|" + account.key).toByteArray())
            .joinToString("") { "%02x".format(it) })

    companion object {
        private val queue = Executors.newSingleThreadExecutor()
        private val name = Regex("index|identity|[a-f0-9]{32,64}")
        private val stores = setOf("prefs", "audio", "services", "practice", "slides", "assets")
        private const val CHUNK = 384 * 1024
    }

    fun movie(key: String): File {
        require(Regex("[a-f0-9]{32,64}").matches(key))
        return File(root, "assets/$key")
    }

    fun hasSavedIdentity() = File(root, "prefs/identity").isFile

    fun forget() {
        queue.execute { File(root, "prefs/identity").delete() }
    }

    fun execute(body: JSONObject, reply: (JSONObject) -> Unit) {
        queue.execute {
            val result = JSONObject().put("reply", body.optString("id"))
            runCatching { result.put("value", command(body)) }
                .onFailure { result.put("error", "Local storage unavailable") }
            reply(result)
        }
    }

    private fun command(body: JSONObject): Any {
        val store = body.getString("store")
        require(store in stores)
        val dir = File(root, store)
        check(dir.isDirectory || dir.mkdirs())
        val action = body.getString("action")
        if (action == "list") return org.json.JSONArray(dir.list()!!.filter { name.matches(it) })
        if (action == "available") return dir.usableSpace
        if (action == "usage") return dir.listFiles()!!.sumOf { it.length() }
        val key = body.getString("key")
        require(name.matches(key))
        val file = File(dir, key)
        val offset = body.optLong("offset", 0)
        require(offset >= 0)
        when (action) {
            "remove" -> check(!file.exists() || file.delete())
            "read" -> {
                if (!file.exists()) return JSONObject.NULL
                return RandomAccessFile(file, "r").use {
                    val size = it.length()
                    require(offset <= size)
                    val bytes = ByteArray(minOf(size - offset, CHUNK.toLong()).toInt())
                    it.seek(offset)
                    it.readFully(bytes)
                    JSONObject().put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)).put("size", size)
                }
            }
            "write" -> {
                val data = body.getString("data")
                require(data.length <= CHUNK * 4 / 3)
                val bytes = Base64.decode(data, Base64.NO_WRAP)
                val temp = File(dir, ".$key.part")
                try {
                    RandomAccessFile(temp, "rw").use {
                        if (offset == 0L) it.setLength(0)
                        check(it.length() == offset)
                        it.seek(offset)
                        it.write(bytes)
                    }
                    if (body.getBoolean("last")) check(temp.renameTo(file))
                } catch (e: Exception) {
                    temp.delete()
                    throw e
                }
            }
            else -> error("Unknown storage command")
        }
        return true
    }
}
