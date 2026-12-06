package com.studyos.app

import android.Manifest
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.util.Base64
import android.view.accessibility.AccessibilityManager
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.util.Calendar
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

@CapacitorPlugin(
    name = "StudyOSNative",
    permissions = [
        Permission(
            strings = [Manifest.permission.POST_NOTIFICATIONS],
            alias = "notifications"
        )
    ]
)
class StudyOSNativePlugin : Plugin() {

    private val pendingLocalFiles = ConcurrentHashMap<String, File>()

    companion object {
        const val PREFS_NAME = "studyos_focus_prefs"
        const val KEY_FOCUS_ACTIVE = "focus_active"
        const val KEY_CLASS_MODE = "class_mode_active"
        const val KEY_BLOCKED_APPS = "blocked_apps_json"
        const val KEY_ALLOWED_APPS = "allowed_apps_json"
        const val KEY_TASK_TITLE = "task_title"
        const val KEY_UNLOCK_UNTIL_MS = "unlock_until_ms"
    }

    private fun hasUsageAccessInternal(): Boolean {
        return FocusPrefsHelper.hasUsageAccess(context)
    }

    private fun isAccessibilityEnabledInternal(): Boolean {
        val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
        val enabledServices = am?.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
        var listedInActiveManager = false
        if (enabledServices != null) {
            for (info in enabledServices) {
                val svcId = info.id ?: ""
                if (svcId.contains(context.packageName) && svcId.contains("FocusBlockerAccessibilityService")) {
                    listedInActiveManager = true
                    break
                }
            }
        }
        return FocusBlockerAccessibilityService.isServiceConnected || listedInActiveManager
    }

    private fun hasOverlayPermissionInternal(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        return Settings.canDrawOverlays(context)
    }

    private fun isXiaomiDeviceInternal(): Boolean {
        val manu = (Build.MANUFACTURER ?: "").lowercase()
        val brand = (Build.BRAND ?: "").lowercase()
        return manu.contains("xiaomi") || brand.contains("xiaomi") || brand.contains("redmi") || brand.contains("poco")
    }

    private fun hasNotificationPermissionInternal(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = getPermissionState("notifications") == PermissionState.GRANTED
            if (!granted) return false
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    private fun isIgnoringBatteryOptimizationsInternal(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
        return pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    @PluginMethod
    fun hasUsageAccessPermission(call: PluginCall) {
        val ret = JSObject()
        ret.put("granted", hasUsageAccessInternal())
        call.resolve(ret)
    }

    @PluginMethod
    fun openUsageAccessSettings(call: PluginCall) {
        val ret = JSObject()
        try {
            val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
                data = Uri.fromParts("package", context.packageName, null)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            ret.put("opened", true)
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(fallback)
                ret.put("opened", true)
            } catch (_: Exception) {
                ret.put("opened", false)
            }
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun isAccessibilityServiceEnabled(call: PluginCall) {
        val ret = JSObject()
        ret.put("enabled", isAccessibilityEnabledInternal())
        call.resolve(ret)
    }

    @PluginMethod
    fun openAccessibilitySettings(call: PluginCall) {
        val ret = JSObject()
        try {
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            ret.put("opened", true)
        } catch (_: Exception) {
            ret.put("opened", false)
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun openBatteryOptimizationSettings(call: PluginCall) {
        val ret = JSObject()
        try {
            val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            ret.put("opened", true)
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", context.packageName, null)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(fallback)
                ret.put("opened", true)
            } catch (_: Exception) {
                ret.put("opened", false)
            }
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun openOverlayPermissionSettings(call: PluginCall) {
        val ret = JSObject()
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:${context.packageName}")
                ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", context.packageName, null)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
            }
            context.startActivity(intent)
            ret.put("opened", true)
        } catch (_: Exception) {
            ret.put("opened", false)
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun openMiuiPermissionsSettings(call: PluginCall) {
        val ret = JSObject()
        val candidates = listOf(
            Intent("miui.intent.action.APP_PERM_EDITOR").apply {
                setClassName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity")
                putExtra("extra_pkgname", context.packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            },
            Intent("miui.intent.action.APP_PERM_EDITOR").apply {
                putExtra("extra_pkgname", context.packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            },
            Intent().apply {
                setClassName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            },
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", context.packageName, null)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        )
        var opened = false
        for (intent in candidates) {
            try {
                context.startActivity(intent)
                opened = true
                break
            } catch (_: Exception) {
                // try next candidate
            }
        }
        ret.put("opened", opened)
        call.resolve(ret)
    }

    @PluginMethod
    fun getNativeCapabilities(call: PluginCall) {
        val ret = JSObject()
        val usageOk = hasUsageAccessInternal()
        val accOk = isAccessibilityEnabledInternal()
        val overlayOk = hasOverlayPermissionInternal()
        ret.put("isNativeAndroid", true)
        ret.put("usageAccessGranted", usageOk)
        ret.put("accessibilityEnabled", accOk)
        ret.put("overlayPermissionGranted", overlayOk)
        ret.put("focusGuardReady", accOk || (usageOk && overlayOk))
        ret.put("focusGuardRunning", FocusGuardService.isRunning)
        ret.put("isXiaomiDevice", isXiaomiDeviceInternal())
        ret.put("notificationsGranted", hasNotificationPermissionInternal())
        ret.put("batteryOptimizationIgnored", isIgnoringBatteryOptimizationsInternal())
        call.resolve(ret)
    }


    @PluginMethod
    fun beginOpenLocalFile(call: PluginCall) {
        val rawName = call.getString("fileName") ?: "document.pdf"
        val safeName = rawName.replace(Regex("[^a-zA-Z0-9._-]"), "_").takeLast(80).ifEmpty { "document.pdf" }
        try {
            val cutoff = System.currentTimeMillis() - 3600_000L
            context.cacheDir.listFiles()?.forEach { f ->
                if (f.name.startsWith("studyos_viewer_") && f.lastModified() < cutoff) {
                    f.delete()
                }
            }
        } catch (_: Exception) {
            // ignore cleanup error
        }
        val token = UUID.randomUUID().toString().replace("-", "")
        val outFile = File(context.cacheDir, "studyos_viewer_${token}_${safeName}")
        if (outFile.exists()) outFile.delete()
        pendingLocalFiles[token] = outFile
        val ret = JSObject()
        ret.put("token", token)
        call.resolve(ret)
    }

    @PluginMethod
    fun appendLocalFileChunk(call: PluginCall) {
        val token = call.getString("token") ?: ""
        val chunk = call.getString("base64Chunk") ?: ""
        val outFile = pendingLocalFiles[token]
        if (outFile == null || chunk.isEmpty()) {
            val ret = JSObject()
            ret.put("ok", false)
            call.resolve(ret)
            return
        }
        try {
            val bytes = Base64.decode(chunk, Base64.DEFAULT)
            FileOutputStream(outFile, true).use { fos ->
                fos.write(bytes)
            }
            val ret = JSObject()
            ret.put("ok", true)
            call.resolve(ret)
        } catch (_: Exception) {
            val ret = JSObject()
            ret.put("ok", false)
            call.resolve(ret)
        }
    }

    @PluginMethod
    fun finishOpenLocalFile(call: PluginCall) {
        val token = call.getString("token") ?: ""
        val mimeType = call.getString("mimeType") ?: "application/pdf"
        val outFile = pendingLocalFiles.remove(token)
        val ret = JSObject()
        if (outFile == null || !outFile.exists()) {
            ret.put("ok", false)
            call.resolve(ret)
            return
        }
        try {
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", outFile)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            ret.put("ok", true)
        } catch (_: Exception) {
            ret.put("ok", false)
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun hasNotificationPermission(call: PluginCall) {
        val ret = JSObject()
        ret.put("granted", hasNotificationPermissionInternal())
        call.resolve(ret)
    }

    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsPermissionCallback")
            return
        }
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            try {
                val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                        putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                } else {
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", context.packageName, null)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                }
                context.startActivity(intent)
            } catch (_: Exception) {
                // ignore
            }
        }
        val ret = JSObject()
        ret.put("granted", hasNotificationPermissionInternal())
        call.resolve(ret)
    }

    @PermissionCallback
    private fun notificationsPermissionCallback(call: PluginCall) {
        val ret = JSObject()
        ret.put("granted", hasNotificationPermissionInternal())
        call.resolve(ret)
    }

    @PluginMethod
    fun showLocalNotification(call: PluginCall) {
        val id = call.getInt("id") ?: (System.currentTimeMillis() % 100000).toInt()
        val title = call.getString("title") ?: "Study OS"
        val body = call.getString("body") ?: ""
        val actionTab = call.getString("actionTab") ?: "home"
        StudyOSNotificationHelper.showNotification(context, id, title, body, actionTab)
        val ret = JSObject()
        ret.put("ok", true)
        call.resolve(ret)
    }

    @PluginMethod
    fun scheduleLocalNotification(call: PluginCall) {
        val id = call.getInt("id") ?: (System.currentTimeMillis() % 100000).toInt()
        val title = call.getString("title") ?: "Study OS"
        val body = call.getString("body") ?: ""
        val triggerAtMs = call.getDouble("triggerAtMs")?.toLong() ?: (System.currentTimeMillis() + 60000L)
        val actionTab = call.getString("actionTab") ?: "home"
        val kind = call.getString("kind") ?: "general"
        StudyOSNotificationHelper.scheduleNotification(context, id, title, body, triggerAtMs, actionTab, kind)
        val ret = JSObject()
        ret.put("ok", true)
        call.resolve(ret)
    }

    @PluginMethod
    fun cancelLocalNotification(call: PluginCall) {
        val id = call.getInt("id") ?: 0
        if (id != 0) {
            StudyOSNotificationHelper.cancelScheduledNotification(context, id)
        }
        val ret = JSObject()
        ret.put("ok", true)
        call.resolve(ret)
    }

    @PluginMethod
    fun showFocusOngoingNotification(call: PluginCall) {
        val title = call.getString("title") ?: "Study OS Focus Active"
        val body = call.getString("body") ?: ""
        StudyOSNotificationHelper.showOngoingFocusNotification(context, title, body)
        val ret = JSObject()
        ret.put("ok", true)
        call.resolve(ret)
    }

    @PluginMethod
    fun cancelFocusOngoingNotification(call: PluginCall) {
        StudyOSNotificationHelper.cancelOngoingFocusNotification(context)
        val ret = JSObject()
        ret.put("ok", true)
        call.resolve(ret)
    }

    @PluginMethod
    fun consumePendingActionTab(call: PluginCall) {
        val prefs = context.getSharedPreferences(StudyOSNotificationHelper.PREFS_LAUNCH, Context.MODE_PRIVATE)
        val tab = prefs.getString(StudyOSNotificationHelper.KEY_PENDING_TAB, "") ?: ""
        if (tab.isNotEmpty()) {
            prefs.edit().remove(StudyOSNotificationHelper.KEY_PENDING_TAB).apply()
        }
        val ret = JSObject()
        ret.put("tab", tab)
        call.resolve(ret)
    }

    private fun queryUsageForDays(days: Int): JSArray {
        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (days > 1) {
                add(Calendar.DAY_OF_YEAR, -(days - 1))
            }
        }
        val startMs = cal.timeInMillis
        val now = System.currentTimeMillis()

        val totalForegroundMs = HashMap<String, Long>()
        val lastUsedMap = HashMap<String, Long>()

        if (days <= 1) {
            val foregroundStart = HashMap<String, Long>()
            try {
                val events = usm.queryEvents(startMs, now)
                val event = UsageEvents.Event()
                while (events.hasNextEvent()) {
                    events.getNextEvent(event)
                    val pkg = event.packageName ?: continue
                    if (pkg == context.packageName) continue

                    @Suppress("DEPRECATION")
                    val isResumed = event.eventType == UsageEvents.Event.ACTIVITY_RESUMED ||
                        event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND
                    @Suppress("DEPRECATION")
                    val isPaused = event.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
                        event.eventType == UsageEvents.Event.MOVE_TO_BACKGROUND ||
                        event.eventType == UsageEvents.Event.ACTIVITY_STOPPED

                    if (isResumed) {
                        foregroundStart[pkg] = event.timeStamp
                        lastUsedMap[pkg] = maxOf(lastUsedMap[pkg] ?: 0L, event.timeStamp)
                    } else if (isPaused) {
                        val startTs = foregroundStart.remove(pkg)
                        if (startTs != null && event.timeStamp >= startTs) {
                            totalForegroundMs[pkg] = (totalForegroundMs[pkg] ?: 0L) + (event.timeStamp - startTs)
                            lastUsedMap[pkg] = maxOf(lastUsedMap[pkg] ?: 0L, event.timeStamp)
                        }
                    }
                }
                for ((pkg, startTs) in foregroundStart) {
                    if (now > startTs) {
                        totalForegroundMs[pkg] = (totalForegroundMs[pkg] ?: 0L) + (now - startTs)
                    }
                }
            } catch (_: Exception) {
                // Fall back to aggregated usage stats below
            }
        } else {
            try {
                val agg = usm.queryAndAggregateUsageStats(startMs, now)
                if (agg != null) {
                    for ((pkg, u) in agg) {
                        if (pkg == context.packageName) continue
                        if (u.totalTimeInForeground > 0) {
                            totalForegroundMs[pkg] = u.totalTimeInForeground
                            lastUsedMap[pkg] = maxOf(lastUsedMap[pkg] ?: 0L, u.lastTimeUsed)
                        }
                    }
                }
            } catch (_: Exception) {
                // Fall back to daily list below
            }
        }

        if (totalForegroundMs.isEmpty()) {
            val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, startMs, now)
            if (stats != null) {
                for (u in stats) {
                    val pkg = u.packageName ?: continue
                    if (pkg == context.packageName) continue
                    if (u.totalTimeInForeground > 0) {
                        totalForegroundMs[pkg] = (totalForegroundMs[pkg] ?: 0L) + u.totalTimeInForeground
                        lastUsedMap[pkg] = maxOf(lastUsedMap[pkg] ?: 0L, u.lastTimeUsed)
                    }
                }
            }
        }

        val pm = context.packageManager
        val rows = ArrayList<Triple<String, String, Long>>()
        for ((pkg, ms) in totalForegroundMs) {
            val mins = ms / 60000L
            if (mins <= 0L) continue
            if (pkg == "com.android.systemui" || pkg.contains("launcher", ignoreCase = true)) continue
            val label = try {
                val appInfo = pm.getApplicationInfo(pkg, 0)
                pm.getApplicationLabel(appInfo).toString()
            } catch (_: Exception) {
                pkg
            }
            rows.add(Triple(label, pkg, mins))
        }

        rows.sortByDescending { it.third }

        val appsArray = JSArray()
        for ((label, pkg, mins) in rows.take(50)) {
            val item = JSObject()
            item.put("appName", label)
            item.put("packageName", pkg)
            item.put("minutes", mins)
            item.put("lastTimeUsed", lastUsedMap[pkg] ?: 0L)
            appsArray.put(item)
        }
        return appsArray
    }

    @PluginMethod
    fun getTodayAppUsage(call: PluginCall) {
        val ret = JSObject()
        if (!hasUsageAccessInternal()) {
            ret.put("granted", false)
            ret.put("apps", JSArray())
            call.resolve(ret)
            return
        }
        ret.put("granted", true)
        ret.put("apps", queryUsageForDays(1))
        call.resolve(ret)
    }

    @PluginMethod
    fun getAppUsageRange(call: PluginCall) {
        val days = (call.getInt("days") ?: 1).coerceIn(1, 90)
        val ret = JSObject()
        if (!hasUsageAccessInternal()) {
            ret.put("granted", false)
            ret.put("days", days)
            ret.put("apps", JSArray())
            call.resolve(ret)
            return
        }
        ret.put("granted", true)
        ret.put("days", days)
        ret.put("apps", queryUsageForDays(days))
        call.resolve(ret)
    }

    @PluginMethod
    fun getInstalledApps(call: PluginCall) {
        val pm = context.packageManager
        val launcherIntent = Intent(Intent.ACTION_MAIN, null).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }
        val resolveInfos = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentActivities(launcherIntent, PackageManager.ResolveInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentActivities(launcherIntent, 0)
            }
        } catch (_: Exception) {
            emptyList()
        }

        val seen = HashSet<String>()
        val list = ArrayList<Pair<String, String>>()
        for (ri in resolveInfos) {
            val pkg = ri.activityInfo?.packageName ?: continue
            if (pkg == context.packageName || !seen.add(pkg)) continue
            val lowerPkg = pkg.lowercase()
            if (lowerPkg == "com.android.systemui" || lowerPkg.contains("launcher")) continue
            val label = try {
                ri.loadLabel(pm).toString().trim().ifEmpty { pkg }
            } catch (_: Exception) {
                pkg
            }
            list.add(Pair(label, pkg))
        }
        list.sortBy { it.first.lowercase() }

        val appsArray = JSArray()
        for ((label, pkg) in list) {
            val obj = JSObject()
            obj.put("appName", label)
            obj.put("packageName", pkg)
            appsArray.put(obj)
        }
        val ret = JSObject()
        ret.put("apps", appsArray)
        call.resolve(ret)
    }

    @PluginMethod
    fun setFocusLockState(call: PluginCall) {
        val active = call.getBoolean("active", false) ?: false
        val classMode = call.getBoolean("classMode", false) ?: false
        val blocked = call.getArray("blockedApps") ?: JSArray()
        val allowed = call.getArray("allowedApps") ?: JSArray()
        val taskTitle = call.getString("taskTitle") ?: ""
        val unlockUntilMs = call.getDouble("unlockUntilMs")?.toLong() ?: 0L

        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putBoolean(KEY_FOCUS_ACTIVE, active)
            .putBoolean(KEY_CLASS_MODE, classMode)
            .putString(KEY_BLOCKED_APPS, blocked.toString())
            .putString(KEY_ALLOWED_APPS, allowed.toString())
            .putString(KEY_TASK_TITLE, taskTitle)
            .putLong(KEY_UNLOCK_UNTIL_MS, unlockUntilMs)
            .commit()

        if (active) {
            FocusGuardService.start(context, taskTitle)
        } else {
            FocusGuardService.stop(context)
        }

        val ret = JSObject()
        ret.put("ok", true)
        call.resolve(ret)
    }

    @PluginMethod
    fun getFocusLockState(call: PluginCall) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val active = prefs.getBoolean(KEY_FOCUS_ACTIVE, false)
        val classMode = prefs.getBoolean(KEY_CLASS_MODE, false)
        val unlockUntilMs = prefs.getLong(KEY_UNLOCK_UNTIL_MS, 0L)
        val blocked = try {
            JSArray(JSONArray(prefs.getString(KEY_BLOCKED_APPS, "[]")).toString())
        } catch (_: Exception) {
            JSArray()
        }
        val allowed = try {
            JSArray(JSONArray(prefs.getString(KEY_ALLOWED_APPS, "[]")).toString())
        } catch (_: Exception) {
            JSArray()
        }
        val ret = JSObject()
        ret.put("active", active)
        ret.put("classMode", classMode)
        ret.put("unlockUntilMs", unlockUntilMs)
        ret.put("blockedApps", blocked)
        ret.put("allowedApps", allowed)
        call.resolve(ret)
    }
}
