package com.studyos.app

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(StudyOSNativePlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
