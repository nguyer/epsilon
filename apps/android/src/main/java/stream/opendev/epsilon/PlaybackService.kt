package stream.opendev.epsilon

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder

// Keep the process running while the page's native mixer is playing.
// The page still owns all voices and stops the service on teardown.
class PlaybackService : Service() {
    override fun onBind(intent: Intent): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val title = getString(R.string.audio_playback)
        val channel = NotificationChannel("playback", title, NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java)!!.createNotificationChannel(channel)
        val open = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val notification = Notification.Builder(this, channel.id)
            .setSmallIcon(R.drawable.epsilon_mark)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(title)
            .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(true)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
        startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_NOT_STICKY
}
