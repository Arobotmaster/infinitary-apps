package com.getinfinitary.app

import android.content.Context
import android.content.pm.ApplicationInfo
import org.json.JSONObject
import java.io.File

/**
 * The raw data FCM delivered, one JSON line per message, kept only by a debuggable build: the Phase 2 gate's journey
 * reads it to show the relay's messages hold only sealed text and the format number (docs/android.md, "The Phase 2
 * gate"). A release build is never debuggable, so it writes nothing.
 */
object RawFcm {
    const val FILE = "fcm-raw.jsonl"

    fun file(context: Context) = File(context.noBackupFilesDir, FILE)

    fun record(context: Context, data: Map<String, String>, high: Boolean) {
        if (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) return
        val line = JSONObject().put("data", JSONObject(data)).put("priority", if (high) "high" else "normal")
            .put("at", System.currentTimeMillis())
        synchronized(this) { file(context).appendText(line.toString() + "\n") }
    }
}
