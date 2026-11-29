package com.studyos.app

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

object StudyOSNotificationHelper {
    const val CHANNEL_ALERTS_ID = "study_os_alerts"
    const val CHANNEL_FOCUS_ID = "study_os_focus_ongoing"
    const val EXTRA_NOTIF_ID = "extra_notif_id"
    const val EXTRA_TITLE = "extra_title"
    const val EXTRA_BODY = "extra_body"
    const val EXTRA_ACTION_TAB = "extra_action_tab"
    const val EXTRA_KIND = "extra_kind"
    const val PREFS_LAUNCH = "studyos_launch_prefs"
    const val KEY_PENDING_TAB = "pending_action_tab"
    const val ONGOING_FOCUS_ID = 99001

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        if (nm.getNotificationChannel(CHANNEL_ALERTS_ID) == null) {
            val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val audioAttr = AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .build()
            val alertChannel = NotificationChannel(
                CHANNEL_ALERTS_ID,
                "Study OS Alerts & Reminders",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Focus alerts, break timers, revision reminders, and exam notifications"
                enableLights(true)
                lightColor = Color.parseColor("#0D9488")
                enableVibration(true)
                vibrationPattern = longArrayOf(0L, 180L, 100L, 180L)
                setSound(soundUri, audioAttr)
                setShowBadge(true)
                lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
            }
            nm.createNotificationChannel(alertChannel)
        }

        if (nm.getNotificationChannel(CHANNEL_FOCUS_ID) == null) {
            val focusChannel = NotificationChannel(
                CHANNEL_FOCUS_ID,
                "Focus Mode Active Timer",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shows active Focus Mode session status"
                setShowBadge(false)
                setSound(null, null)
            }
            nm.createNotificationChannel(focusChannel)
        }
    }

    fun showNotification(
        context: Context,
        notifId: Int,
        title: String,
        body: String,
        actionTab: String = "home"
    ) {
        ensureChannels(context)
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_ACTION_TAB, actionTab)
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        val contentIntent = PendingIntent.getActivity(context, notifId, launchIntent, piFlags)

        val smallIcon = context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_popup_reminder

        val builder = NotificationCompat.Builder(context, CHANNEL_ALERTS_ID)
            .setSmallIcon(smallIcon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setColor(Color.parseColor("#0D9488"))
            .setContentIntent(contentIntent)

        try {
            NotificationManagerCompat.from(context).notify(notifId, builder.build())
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS permission not granted yet on Android 13+
        }
    }

    fun showOngoingFocusNotification(context: Context, title: String, body: String) {
        ensureChannels(context)
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_ACTION_TAB, "home")
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        val contentIntent = PendingIntent.getActivity(context, ONGOING_FOCUS_ID, launchIntent, piFlags)
        val smallIcon = context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_lock_idle_alarm

        val builder = NotificationCompat.Builder(context, CHANNEL_FOCUS_ID)
            .setSmallIcon(smallIcon)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setColor(Color.parseColor("#0D9488"))
            .setContentIntent(contentIntent)

        try {
            NotificationManagerCompat.from(context).notify(ONGOING_FOCUS_ID, builder.build())
        } catch (_: SecurityException) {
            // ignore
        }
    }

    fun cancelOngoingFocusNotification(context: Context) {
        NotificationManagerCompat.from(context).cancel(ONGOING_FOCUS_ID)
    }

    fun scheduleNotification(
        context: Context,
        notifId: Int,
        title: String,
        body: String,
        triggerAtMs: Long,
        actionTab: String = "home",
        kind: String = "general"
    ) {
        ensureChannels(context)
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, StudyOSNotificationReceiver::class.java).apply {
            putExtra(EXTRA_NOTIF_ID, notifId)
            putExtra(EXTRA_TITLE, title)
            putExtra(EXTRA_BODY, body)
            putExtra(EXTRA_ACTION_TAB, actionTab)
            putExtra(EXTRA_KIND, kind)
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        val pendingIntent = PendingIntent.getBroadcast(context, notifId, intent, piFlags)

        val safeTrigger = maxOf(System.currentTimeMillis() + 1000L, triggerAtMs)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, safeTrigger, pendingIntent)
            } else {
                am.set(AlarmManager.RTC_WAKEUP, safeTrigger, pendingIntent)
            }
        } catch (_: Exception) {
            // ignore alarm restriction fallback
        }
    }

    fun cancelScheduledNotification(context: Context, notifId: Int) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, StudyOSNotificationReceiver::class.java)
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        val pendingIntent = PendingIntent.getBroadcast(context, notifId, intent, piFlags)
        am.cancel(pendingIntent)
        NotificationManagerCompat.from(context).cancel(notifId)
    }
}
