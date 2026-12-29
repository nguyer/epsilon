package stream.opendev.epsilon

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import org.json.JSONTokener
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.UUID
import kotlin.concurrent.thread

/** NSD discovers only Epsilon sessions. The socket exchanges one SDP each way. */
@Suppress("DEPRECATION")
class LocalSlides(context: Context, private val notify: (String) -> Unit) {
    private val manager = context.getSystemService(NsdManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val type = "_epsilon-slides._tcp."
    private var registration: NsdManager.RegistrationListener? = null
    private var discovery: NsdManager.DiscoveryListener? = null
    private val peers = mutableMapOf<String, NsdServiceInfo>()
    private val pending = mutableMapOf<String, NsdServiceInfo>()
    private var resolving: NsdServiceInfo? = null
    private var server: ServerSocket? = null
    private val connections = mutableMapOf<String, Socket>()
    private val sent = mutableSetOf<String>()
    private var generation = 0

    private fun emit(action: String, value: Any? = null, peer: String? = null) {
        notify(JSONObject().put("action", action).put("value", value).put("peer", peer).toString())
    }

    private fun drop(id: String) {
        sent.remove(id)
        val socket = connections.remove(id)
        runCatching { socket?.close() }
    }

    fun stop() {
        generation++
        connections.keys.toList().forEach(::drop)
        runCatching { server?.close() }
        server = null
        registration?.let { runCatching { manager.unregisterService(it) } }
        discovery?.let { runCatching { manager.stopServiceDiscovery(it) } }
        registration = null
        discovery = null
        peers.clear()
        pending.clear()
    }

    private fun fail() {
        stop()
        emit("failed")
    }

    fun handle(body: JSONObject) {
        val value = body.optString("value")
        val id = body.optString("peer").ifEmpty { connections.keys.singleOrNull() ?: "" }
        runCatching {
            when (body.optString("action")) {
                "stop" -> stop()
                "drop" -> drop(id)
                "host" -> { stop(); host(generation, value, body) }
                "search" -> { stop(); search(generation) }
                "join" -> join(generation, peers[value] ?: return fail())
                "signal" -> {
                    val socket = connections[id] ?: return
                    if (id in sent || !value.startsWith("v=0") || value.length > 32768) return
                    sent.add(id)
                    thread {
                        runCatching { socket.getOutputStream().write((JSONObject.quote(value) + "\n").toByteArray()) }
                            .onFailure { lost(id, socket) }
                    }
                }
                else -> Unit
            }
        }.onFailure { fail() }
    }

    private fun host(version: Int, name: String, labels: JSONObject) {
        val listener = ServerSocket(0)
        server = listener
        val info = NsdServiceInfo().apply {
            serviceName = runCatching { UUID.fromString(name) }.getOrElse { UUID.randomUUID() }.toString()
            serviceType = type
            port = listener.localPort
            for (key in listOf("device", "username", "kind", "title")) {
                val text = labels.optString(key)
                if (text.isNotEmpty()) setAttribute(key, text.take(201).let { if (it.toByteArray().size <= 240) it else it.take(80) })
            }
        }
        val callback = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(service: NsdServiceInfo) {
                main.post {
                    if (version == generation) emit("hosting", service.serviceName)
                    else runCatching { manager.unregisterService(this) }
                }
            }
            override fun onRegistrationFailed(service: NsdServiceInfo, error: Int) {
                main.post { if (version == generation) fail() }
            }
            override fun onServiceUnregistered(service: NsdServiceInfo) {}
            override fun onUnregistrationFailed(service: NsdServiceInfo, error: Int) {}
        }
        registration = callback
        manager.registerService(info, NsdManager.PROTOCOL_DNS_SD, callback)
        thread {
            runCatching {
                while (!listener.isClosed) {
                    val socket = listener.accept()
                    main.post {
                        if (version != generation || connections.size >= 8) socket.close()
                        else attach(socket)
                    }
                }
            }.onFailure { main.post { if (generation == version) fail() } }
        }
    }

    private fun search(version: Int) {
        val callback = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, error: Int) {
                main.post { if (version == generation) fail() }
            }
            override fun onStopDiscoveryFailed(serviceType: String, error: Int) {}
            override fun onServiceFound(info: NsdServiceInfo) {
                main.post {
                    if (version != generation || discovery !== this || peers.size + pending.size >= 32) return@post
                    if (!info.serviceName.matches(Regex("[a-fA-F0-9-]{36}"))) return@post
                    if (!peers.containsKey(info.serviceName)) {
                        pending.putIfAbsent(info.serviceName, info)
                        resolveNext()
                    }
                }
            }
            override fun onServiceLost(info: NsdServiceInfo) {
                main.post {
                    if (discovery !== this) return@post
                    pending.remove(info.serviceName)
                    if (peers.remove(info.serviceName) != null) publishHosts()
                }
            }
        }
        discovery = callback
        manager.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, callback)
    }

    private fun publishHosts() {
        val details = JSONObject()
        for ((id, info) in peers) {
            val device = info.attributes["device"]?.decodeToString() ?: continue
            val username = info.attributes["username"]?.decodeToString() ?: continue
            details.put(id, JSONObject().put("device", device).put("username", username)
                .put("title", info.attributes["title"]?.decodeToString())
                .put("kind", info.attributes["kind"]?.decodeToString()))
        }
        notify(JSONObject().put("action", "hosts").put("value", org.json.JSONArray(peers.keys.toList()))
            .put("details", details).toString())
    }

    // Older Android NSD implementations allow only one active resolution.
    private fun resolveNext() {
        if (resolving != null || discovery == null) return
        val info = pending.values.firstOrNull() ?: return
        resolving = info
        fun complete(service: NsdServiceInfo?) {
            main.post {
                resolving = null
                if (pending[info.serviceName] === info) {
                    pending.remove(info.serviceName)
                    if (service != null && discovery != null) {
                        peers[info.serviceName] = service
                        publishHosts()
                    }
                }
                resolveNext()
            }
        }
        runCatching {
            manager.resolveService(info, object : NsdManager.ResolveListener {
                override fun onResolveFailed(service: NsdServiceInfo, error: Int) = complete(null)
                override fun onServiceResolved(service: NsdServiceInfo) = complete(service)
            })
        }.onFailure { complete(null) }
    }

    private fun join(version: Int, service: NsdServiceInfo) {
        val search = discovery ?: return
        discovery = null
        manager.stopServiceDiscovery(search)
        pending.clear()
        thread {
            val socket = Socket()
            runCatching {
                val host = requireNotNull(service.host)
                require(service.port in 1024..65535 && !host.isLoopbackAddress && !host.isAnyLocalAddress)
                socket.connect(InetSocketAddress(host, service.port), 8000)
                main.post { if (generation == version) attach(socket) else socket.close() }
            }.onFailure {
                socket.close()
                main.post { if (generation == version) fail() }
            }
        }
    }

    private fun lost(id: String, socket: Socket) {
        main.post { if (connections[id] === socket) { drop(id); emit("lost", peer = id) } }
    }

    private fun attach(socket: Socket) {
        val id = UUID.randomUUID().toString()
        connections[id] = socket
        emit("connected", peer = id)
        thread {
            runCatching {
                val input = socket.getInputStream().buffered()
                val line = StringBuilder()
                while (true) {
                    val byte = input.read()
                    if (byte == 10) break
                    require(byte in 0..127 && line.length < 65536)
                    line.append(byte.toChar())
                }
                val sdp = JSONTokener(line.toString()).nextValue() as String
                require(sdp.startsWith("v=0"))
                main.post { if (connections[id] === socket) emit("signal", sdp, id) }
                input.read()
            }
            lost(id, socket)
        }
    }
}