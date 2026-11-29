package com.studyos.app

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.widget.Toast
import org.json.JSONArray

class FocusBlockerAccessibilityService : AccessibilityService() {

    private var lastToastMs: Long = 0L
    private var lastBlockHomeMs: Long = 0L
    private val mainHandler = Handler(Looper.getMainLooper())

    companion object {
        @Volatile
        var isServiceConnected: Boolean = false

        private val KNOWN_APP_PACKAGES: Map<String, List<String>> = mapOf(
            "youtube" to listOf("com.google.android.youtube", "app.revanced.android.youtube", "com.google.android.apps.youtube.kids"),
            "facebook" to listOf("com.facebook.katana", "com.facebook.lite", "com.facebook.orca"),
            "instagram" to listOf("com.instagram.android", "com.instagram.lite"),
            "tiktok" to listOf("com.zhiliaoapp.musically", "com.ss.android.ugc.trill"),
            "whatsapp" to listOf("com.whatsapp", "com.whatsapp.w4b"),
            "twitter" to listOf("com.twitter.android"),
            "x / twitter" to listOf("com.twitter.android"),
            "netflix" to listOf("com.netflix.mediaclient"),
            "discord" to listOf("com.discord"),
            "reddit" to listOf("com.reddit.frontpage"),
            "telegram" to listOf("org.telegram.messenger", "org.thunderdog.challegram"),
            "snapchat" to listOf("com.snapchat.android"),
            "games" to listOf("com.tencent.ig", "com.dts.freefireth", "com.supercell.clashofclans", "com.roblox.client")
        )

        private val SYSTEM_WHITELIST_FRAGMENTS = listOf(
            "com.android.systemui",
            "com.android.settings",
            "com.google.android.packageinstaller",
            "com.android.permissioncontroller",
            "launcher",
            "trebuchet",
            "nexuslauncher",
            "miui.home",
            "lawnchair",
            "inputmethod",
            "gboard",
            "swiftkey",
            "telecom",
            "dialer",
            "incallui"
        )
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        isServiceConnected = true
    }

    override fun onUnbind(intent: Intent?): Boolean {
        isServiceConnected = false
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        isServiceConnected = false
        super.onDestroy()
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
        val pkg = pkgRaw.lowercase()

        if (pkg == applicationContext.packageName.lowercase()) return
        if (SYSTEM_WHITELIST_FRAGMENTS.any { pkg.contains(it) }) return

        val prefs = getSharedPreferences(StudyOSNativePlugin.PREFS_NAME, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(StudyOSNativePlugin.KEY_FOCUS_ACTIVE, false)) return

        // Check temporary break unlock window — automatically relocks the exact instant break expires!
        val unlockUntilMs = prefs.getLong(StudyOSNativePlugin.KEY_UNLOCK_UNTIL_MS, 0L)
        if (unlockUntilMs > 0L) {
            if (System.currentTimeMillis() < unlockUntilMs) {
                return
            } else {
                prefs.edit().putLong(StudyOSNativePlugin.KEY_UNLOCK_UNTIL_MS, 0L).commit()
            }
        }

        val blockedList = parseJsonList(prefs.getString(StudyOSNativePlugin.KEY_BLOCKED_APPS, "[]"))
        if (blockedList.isEmpty()) return
        val allowedList = parseJsonList(prefs.getString(StudyOSNativePlugin.KEY_ALLOWED_APPS, "[]"))

        val appLabel = resolveAppLabel(pkgRaw).lowercase()

        if (matchesList(pkg, appLabel, allowedList)) return

        if (matchesList(pkg, appLabel, blockedList)) {
            val now = System.currentTimeMillis()
            if (now - lastBlockHomeMs > 350L) {
                lastBlockHomeMs = now
                performGlobalAction(GLOBAL_ACTION_HOME)
            }
            if (now - lastToastMs > 2500L) {
                lastToastMs = now
                mainHandler.post {
                    Toast.makeText(
                        applicationContext,
                        "Study OS Focus Mode Active — App Blocked",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }
    }

    override fun onInterrupt() {
        // No-op
    }

    private fun parseJsonList(raw: String?): List<String> {
        if (raw.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(raw)
            val out = ArrayList<String>(arr.length())
            for (i in 0 until arr.length()) {
                val item = arr.optString(i, "").trim().lowercase()
                if (item.isNotEmpty()) out.add(item)
            }
            out
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun resolveAppLabel(packageName: String): String {
        return try {
            val pm = applicationContext.packageManager
            val info = pm.getApplicationInfo(packageName, 0)
            pm.getApplicationLabel(info).toString()
        } catch (_: Exception) {
            ""
        }
    }

    private fun matchesList(pkg: String, label: String, entries: List<String>): Boolean {
        for (entry in entries) {
            if (pkg == entry || pkg.contains(entry)) return true
            if (label.isNotEmpty() && (label == entry || label.contains(entry))) return true
            val knownPkgs = KNOWN_APP_PACKAGES[entry]
            if (knownPkgs != null && knownPkgs.any { pkg == it || pkg.startsWith("$it.") }) {
                return true
            }
        }
        return false
    }
}
