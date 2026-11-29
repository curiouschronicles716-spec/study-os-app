package com.studyos.app

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.webkit.WebSettings
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(StudyOSNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        StudyOSNotificationHelper.ensureChannels(this)
        handleNotificationIntent(intent)
        disableWebViewForceDark()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNotificationIntent(intent)
    }

    private fun handleNotificationIntent(intent: Intent?) {
        val tab = intent?.getStringExtra(StudyOSNotificationHelper.EXTRA_ACTION_TAB) ?: return
        if (tab.isBlank()) return
        val prefs = getSharedPreferences(StudyOSNotificationHelper.PREFS_LAUNCH, Context.MODE_PRIVATE)
        prefs.edit().putString(StudyOSNotificationHelper.KEY_PENDING_TAB, tab).apply()
        bridge?.webView?.post {
            bridge?.webView?.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('studyos-open-tab',{detail:'" + tab.replace("'", "") + "'}));",
                null
            )
        }
    }

    private fun disableWebViewForceDark() {
        val webView = bridge?.webView ?: return
        val ws = webView.settings ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ws.isAlgorithmicDarkeningAllowed = false
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            @Suppress("DEPRECATION")
            ws.forceDark = WebSettings.FORCE_DARK_OFF
        }
    }
}
