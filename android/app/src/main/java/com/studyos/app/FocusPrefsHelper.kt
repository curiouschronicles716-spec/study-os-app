package com.studyos.app

import android.app.AppOpsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.widget.Toast
import org.json.JSONArray

object FocusPrefsHelper {

    val KNOWN_APP_PACKAGES: Map<String, List<String>> = mapOf(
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
        "games" to listOf("com.tencent.ig", "com.dts.freefireth", "com.supercell.clashofclans", "com.roblox.client"),
        "chrome" to listOf("com.android.chrome", "com.chrome.beta", "com.chrome.dev"),
        "google chrome" to listOf("com.android.chrome", "com.chrome.beta"),
        "zoom" to listOf("us.zoom.videomeetings"),
        "meet" to listOf("com.google.android.apps.meetings", "com.google.android.apps.tachyon"),
        "google meet" to listOf("com.google.android.apps.meetings", "com.google.android.apps.tachyon"),
        "classroom" to listOf("com.google.android.apps.classroom"),
        "google classroom" to listOf("com.google.android.apps.classroom"),
        "drive" to listOf("com.google.android.apps.docs"),
        "google drive" to listOf("com.google.android.apps.docs"),
        "docs" to listOf("com.google.android.apps.docs.editors.docs"),
        "google docs" to listOf("com.google.android.apps.docs.editors.docs"),
        "teams" to listOf("com.microsoft.teams"),
        "microsoft teams" to listOf("com.microsoft.teams"),
        "anki" to listOf("com.ichi2.anki"),
        "notion" to listOf("notion.id"),
        "physics wallah" to listOf("xyz.penpencil.physicswala"),
        "pw" to listOf("xyz.penpencil.physicswala"),
        "udemy" to listOf("com.udemy.android"),
        "coursera" to listOf("org.coursera.android"),
        "khan academy" to listOf("org.khanacademy.android"),
        "pdf" to listOf("com.adobe.reader", "com.foxit.mobile.pdf.lite", "com.google.android.apps.pdfviewer"),
        "adobe acrobat" to listOf("com.adobe.reader"),
        "calculator" to listOf("com.google.android.calculator", "com.miui.calculator", "com.sec.android.app.popupcalculator", "com.android.calculator2"),
        "clock" to listOf("com.google.android.deskclock", "com.android.deskclock", "com.sec.android.app.clockpackage"),
        "phone" to listOf("com.google.android.dialer", "com.android.dialer", "com.samsung.android.dialer"),
        "dictionary" to listOf("com.merriamwebster", "livio.pack.lang.en_us")
    )

    val SYSTEM_WHITELIST_FRAGMENTS = listOf(
        "com.android.systemui",
        "com.android.settings",
        "com.google.android.packageinstaller",
        "com.android.permissioncontroller",
        "com.android.intentresolver",
        "com.miui.securitycenter",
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

    @Volatile
    private var lastToastMs: Long = 0L

    @Volatile
    private var lastBlockHomeMs: Long = 0L

    private val mainHandler = Handler(Looper.getMainLooper())

    fun hasUsageAccess(context: Context): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName
            )
        }
        if (mode == AppOpsManager.MODE_ALLOWED) return true
        if (mode == AppOpsManager.MODE_DEFAULT) {
            return context.checkCallingOrSelfPermission(android.Manifest.permission.PACKAGE_USAGE_STATS) == PackageManager.PERMISSION_GRANTED
        }
        return false
    }

    fun isFocusLockEnforcedNow(context: Context): Boolean {
        val prefs = context.getSharedPreferences(StudyOSNativePlugin.PREFS_NAME, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(StudyOSNativePlugin.KEY_FOCUS_ACTIVE, false)) return false

        val unlockUntilMs = prefs.getLong(StudyOSNativePlugin.KEY_UNLOCK_UNTIL_MS, 0L)
        if (unlockUntilMs > 0L) {
            if (System.currentTimeMillis() < unlockUntilMs) {
                return false
            } else {
                prefs.edit().putLong(StudyOSNativePlugin.KEY_UNLOCK_UNTIL_MS, 0L).commit()
            }
        }
        return true
    }

    fun shouldBlockPackage(context: Context, pkgRaw: String): Boolean {
        if (pkgRaw.isBlank()) return false
        val pkg = pkgRaw.lowercase()
        if (pkg == context.packageName.lowercase()) return false
        if (pkg == "android" || SYSTEM_WHITELIST_FRAGMENTS.any { pkg.contains(it) }) return false
        if (!isFocusLockEnforcedNow(context)) return false

        val prefs = context.getSharedPreferences(StudyOSNativePlugin.PREFS_NAME, Context.MODE_PRIVATE)
        val classMode = prefs.getBoolean(StudyOSNativePlugin.KEY_CLASS_MODE, false)
        val allowedList = parseJsonList(prefs.getString(StudyOSNativePlugin.KEY_ALLOWED_APPS, "[]"))
        val appLabel = resolveAppLabel(context, pkgRaw).lowercase()

        if (classMode) {
            // Strict Allowlist Mode: block EVERY non-system app except user-selected allowed apps
            return !matchesList(pkg, appLabel, allowedList)
        }

        val blockedList = parseJsonList(prefs.getString(StudyOSNativePlugin.KEY_BLOCKED_APPS, "[]"))
        if (blockedList.isEmpty()) return false
        if (matchesList(pkg, appLabel, allowedList)) return false
        return matchesList(pkg, appLabel, blockedList)
    }

    fun triggerBlockRedirect(context: Context, onAccessibilityHome: (() -> Unit)? = null) {
        val now = System.currentTimeMillis()
        if (now - lastBlockHomeMs > 450L) {
            lastBlockHomeMs = now
            var redirectedViaAccessibility = false
            if (onAccessibilityHome != null) {
                try {
                    onAccessibilityHome()
                    redirectedViaAccessibility = true
                } catch (_: Exception) {
                    redirectedViaAccessibility = false
                }
            }
            if (!redirectedViaAccessibility) {
                try {
                    val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                        addCategory(Intent.CATEGORY_HOME)
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
                    }
                    context.startActivity(homeIntent)
                } catch (_: Exception) {
                    // Fallback: try bringing Study OS MainActivity forward
                    try {
                        val selfIntent = Intent(context, MainActivity::class.java).apply {
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                        }
                        context.startActivity(selfIntent)
                    } catch (_: Exception) {
                        // Ignore if OS strictly blocks background activity start
                    }
                }
            }
        }
        if (now - lastToastMs > 2500L) {
            lastToastMs = now
            val prefs = context.getSharedPreferences(StudyOSNativePlugin.PREFS_NAME, Context.MODE_PRIVATE)
            val classMode = prefs.getBoolean(StudyOSNativePlugin.KEY_CLASS_MODE, false)
            val msg = if (classMode) {
                "ক্লাস মোড চালু — শুধু নির্বাচিত অ্যাপ ব্যবহার করা যাবে"
            } else {
                "Study OS Focus Mode Active — App Blocked"
            }
            mainHandler.post {
                Toast.makeText(
                    context.applicationContext,
                    msg,
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    fun parseJsonList(raw: String?): List<String> {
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

    fun resolveAppLabel(context: Context, packageName: String): String {
        return try {
            val pm = context.applicationContext.packageManager
            val info = pm.getApplicationInfo(packageName, 0)
            pm.getApplicationLabel(info).toString()
        } catch (_: Exception) {
            ""
        }
    }

    fun matchesList(pkg: String, label: String, entries: List<String>): Boolean {
        for (entry in entries) {
            val parenStart = entry.lastIndexOf('(')
            if (parenStart > 0 && entry.endsWith(")")) {
                val pkgFromParen = entry.substring(parenStart + 1, entry.length - 1).trim()
                val nameFromParen = entry.substring(0, parenStart).trim()
                if (pkgFromParen.isNotEmpty() && (pkg == pkgFromParen || pkg.startsWith("$pkgFromParen."))) {
                    return true
                }
                if (nameFromParen.isNotEmpty() && label.isNotEmpty() && (label == nameFromParen || (nameFromParen.length >= 3 && label.contains(nameFromParen)))) {
                    return true
                }
            }

            if (pkg == entry || (entry.contains('.') && pkg.contains(entry))) return true
            if (label.isNotEmpty() && (label == entry || (entry.length >= 3 && label.contains(entry)))) return true
            val knownPkgs = KNOWN_APP_PACKAGES[entry]
            if (knownPkgs != null && knownPkgs.any { pkg == it || pkg.startsWith("$it.") }) {
                return true
            }
        }
        return false
    }
}
