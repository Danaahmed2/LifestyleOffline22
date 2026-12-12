package com.lifestylehabits.offline;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Receives the daily alarm (shows the notification) and the "phone restarted" signal (sets the alarm again). */
public class ReminderReceiver extends BroadcastReceiver {
    static final String ACTION_REMIND = "com.lifestylehabits.app.REMIND";

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_REMIND.equals(action)) {
            if (Reminders.isEnabled(context) && Reminders.notificationsAllowed(context)) Reminders.show(context);
        } else if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            if (Reminders.isEnabled(context)) Reminders.schedule(context);
        }
    }
}
