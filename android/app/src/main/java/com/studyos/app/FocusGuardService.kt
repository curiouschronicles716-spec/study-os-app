package com.studyos.app

import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

class FocusGuardService : Service() {

    companion object {
        @Volatile
        var isRunning: Boolean = false

        private const val POLL_INTERVAL_MS = 650L

        fun start(context: Context, taskTitle: String = "") {
            val intent = Intent(context, FocusGuardService::class.java).apply {
                putExtra(StudyOSNativePlugin.KEY_TASK_TITLE, taskTitle)
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Exception) {
                // Ignore foreground start restrictions if app is not allowed yet
            }
        }

        fun stop(context: Context) {
            try {
                context.stopService(Intent(context, FocusGuardService::class.java))
            } catch (_: Exception) {
                // Ignore
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var lastForegroundPkg: String = ""
    private var lastEventScanMs: Long = 0L

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (!isRunning) return
            try {
                val prefs = getSharedPreferences(StudyOSNativePlugin.PREFS_NAME, Context.MODE_PRIVATE)
                val active = prefs.getBoolean(StudyOSNativePlugin.KEY_FOCUS_ACTIVE, false)
                if (!active) {
                    stopSelf()
                    return
                }

                if (FocusPrefsHelper.isFocusLockEnforcedNow(applicationContext) &&
                    FocusPrefsHelper.hasUsageAccess(applicationContext)
                ) {
                    val topPkg = detectCurrentForegroundPackage()
                    if (topPkg.isNotBlank() && FocusPrefsHelper.shouldBlockPackage(applicationContext, topPkg)) {
                        val accInstance = FocusBlockerAccessibilityService.instance
                        FocusPrefsHelper.triggerBlockRedirect(
                            applicationContext,
                            if (accInstance != null) {
                                { accInstance.performHomeBlock() }
                            } else {
                                null
                            }
                        )
                    }
                }
            } catch (_: Exception) {
                // Keep service resilient
            }
            if (isRunning) {
                handler.postDelayed(this, POLL_INTERVAL_MS)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        lastEventScanMs = System.currentTimeMillis() - 5000L
        promoteToForeground()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        isRunning = true
        val taskTitle = intent?.getStringExtra(StudyOSNativePlugin.KEY_TASK_TITLE)
            ?: getSharedPreferences(StudyOSNativePlugin.PREFS_NAME, Context.MODE_PRIVATE)
                .getString(StudyOSNativePlugin.KEY_TASK_TITLE, "")
            ?: ""
        promoteToForeground(taskTitle)
        handler.removeCallbacks(pollRunnable)
        handler.post(pollRunnable)
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        handler.removeCallbacks(pollRunnable)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun promoteToForeground(taskTitleArg: String = "") {
        StudyOSNotificationHelper.ensureChannels(this)
        val prefs = getSharedPreferences(StudyOSNativePlugin.PREFS_NAME, Context.MODE_PRIVATE)
        val title = taskTitleArg.ifBlank {
            prefs.getString(StudyOSNativePlugin.KEY_TASK_TITLE, "") ?: "Study OS Focus Active"
        }.ifBlank { "Study OS Focus Active" }

        val unlockUntilMs = prefs.getLong(StudyOSNativePlugin.KEY_UNLOCK_UNTIL_MS, 0L)
        val isBreak = unlockUntilMs > System.currentTimeMillis()
        val classMode = prefs.getBoolean(StudyOSNativePlugin.KEY_CLASS_MODE, false)
        val body = when {
            isBreak -> "বিরতি চলছে — সময় শেষ হলে অ্যাপ লক চালু হবে"
            classMode -> "ক্লাস মোড চালু — শুধুমাত্র নির্বাচিত অ্যাপ অনুমোদিত"
            else -> "ফোকাস মোড ও অ্যাপ লক সুরক্ষা চালু আছে"
        }

        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(StudyOSNotificationHelper.EXTRA_ACTION_TAB, "home")
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        val contentIntent = PendingIntent.getActivity(this, StudyOSNotificationHelper.ONGOING_FOCUS_ID, launchIntent, piFlags)
        val smallIcon = applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_lock_idle_alarm

        val notification = NotificationCompat.Builder(this, StudyOSNotificationHelper.CHANNEL_FOCUS_ID)
            .setSmallIcon(smallIcon)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setColor(Color.parseColor("#0D9488"))
            .setContentIntent(contentIntent)
            .build()

        val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
            0
        }
        ServiceCompat.startForeground(this, StudyOSNotificationHelper.ONGOING_FOCUS_ID, notification, fgsType)
    }

    private fun detectCurrentForegroundPackage(): String {
        val usm = getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return lastForegroundPkg
        val now = System.currentTimeMillis()
        val queryStart = maxOf(now - 10000L, lastEventScanMs - 1000L)
        try {
            val events = usm.queryEvents(queryStart, now)
            val ev = UsageEvents.Event()
            var latestTs = 0L
            var latestPkg = ""
            while (events.hasNextEvent()) {
                events.getNextEvent(ev)
                val pkg = ev.packageName ?: continue
                @Suppress("DEPRECATION")
                val isResumed = ev.eventType == UsageEvents.Event.ACTIVITY_RESUMED ||
                    ev.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND
                @Suppress("DEPRECATION")
                val isPaused = ev.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
                    ev.eventType == UsageEvents.Event.MOVE_TO_BACKGROUND

                if (isResumed && ev.timeStamp >= latestTs) {
                    latestTs = ev.timeStamp
                    latestPkg = pkg
                } else if (isPaused && pkg == lastForegroundPkg && ev.timeStamp >= latestTs) {
                    // Track pauses only if nothing newer resumed after
                    if (latestPkg == pkg) latestPkg = ""
                }
            }
            lastEventScanMs = now
            if (latestPkg.isNotBlank()) {
                lastForegroundPkg = latestPkg
            }
        } catch (_: Exception) {
            // Keep last known package
        }
        return lastForegroundPkg
    }
}
