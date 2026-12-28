package com.cuemark.shared;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

public class ReleaseReminderWorker extends Worker {
    private static final String CHANNEL = "releases";

    public ReleaseReminderWorker(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        if (!manager.areNotificationsEnabled()) return Result.success();
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager.class)
                .createNotificationChannel(new NotificationChannel(CHANNEL, "Release reminders", NotificationManager.IMPORTANCE_DEFAULT));
        }
        String id = String.valueOf(getInputData().getString("id"));
        Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        PendingIntent tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        try {
            manager.notify(id.hashCode(), new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_popup_reminder)
                .setContentTitle(getInputData().getString("title"))
                .setContentText(getInputData().getString("text"))
                .setContentIntent(tap)
                .setAutoCancel(true)
                .build());
        } catch (SecurityException ignored) {
            // Notification permission was withdrawn after the check above.
        }
        return Result.success();
    }
}
