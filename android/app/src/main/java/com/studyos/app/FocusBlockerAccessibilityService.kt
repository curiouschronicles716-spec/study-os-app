package com.studyos.app

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent

class FocusBlockerAccessibilityService : AccessibilityService() {

    companion object {
        @Volatile
        var isServiceConnected: Boolean = false

        @Volatile
        var instance: FocusBlockerAccessibilityService? = null
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        isServiceConnected = true
        instance = this
    }

    override fun onUnbind(intent: Intent?): Boolean {
        isServiceConnected = false
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        isServiceConnected = false
        if (instance === this) instance = null
        super.onDestroy()
    }

    fun performHomeBlock() {
        performGlobalAction(GLOBAL_ACTION_HOME)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        if (
            event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            event.eventType != AccessibilityEvent.TYPE_WINDOWS_CHANGED
        ) {
            return
        }

        val pkgRaw = event.packageName?.toString()?.takeIf { it.isNotBlank() }
            ?: rootInActiveWindow?.packageName?.toString()?.takeIf { it.isNotBlank() }
            ?: return

        if (FocusPrefsHelper.shouldBlockPackage(applicationContext, pkgRaw)) {
            FocusPrefsHelper.triggerBlockRedirect(applicationContext) {
                performGlobalAction(GLOBAL_ACTION_HOME)
            }
        }
    }

    override fun onInterrupt() {
        // No-op
    }
}
