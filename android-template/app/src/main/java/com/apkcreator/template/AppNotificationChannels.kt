package com.apkcreator.template

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.os.Build

object AppNotificationChannels {
    const val DEFAULT_ID = "apk_creator_default"
    const val SILENT_ID = "apk_creator_silent"

    fun create(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(DEFAULT_ID) == null) {
            manager.createNotificationChannel(
                NotificationChannel(DEFAULT_ID, "App notifications", NotificationManager.IMPORTANCE_DEFAULT)
            )
        }
        if (manager.getNotificationChannel(SILENT_ID) == null) {
            val channel = NotificationChannel(SILENT_ID, "Silent notifications", NotificationManager.IMPORTANCE_DEFAULT)
            channel.setSound(null, null)
            manager.createNotificationChannel(channel)
        }
    }
}
