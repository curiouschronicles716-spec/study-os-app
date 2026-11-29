package com.studyos.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class StudyOSNotificationReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent == null) return
        val notifId = intent.getIntExtra(StudyOSNotificationHelper.EXTRA_NOTIF_ID, (System.currentTimeMillis() % 100000).toInt())
        val title = intent.getStringExtra(StudyOSNotificationHelper.EXTRA_TITLE) ?: "Study OS"
        val body = intent.getStringExtra(StudyOSNotificationHelper.EXTRA_BODY) ?: ""
        val actionTab = intent.getStringExtra(StudyOSNotificationHelper.EXTRA_ACTION_TAB) ?: "home"
        val kind = intent.getStringExtra(StudyOSNotificationHelper.EXTRA_KIND) ?: "general"

        // If break timer ended while app was in background, immediately clear temporary break unlock so app blocker re-engages
        if (kind == "break_over") {
            val prefs = context.getSharedPreferences(StudyOSNativePlugin.PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putLong(StudyOSNativePlugin.KEY_UNLOCK_UNTIL_MS, 0L).commit()
        }

        StudyOSNotificationHelper.showNotification(context, notifId, title, body, actionTab)
    }
}
