package com.cuemark.shared;

import android.Manifest;
import android.content.Context;
import android.os.Build;

import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.util.concurrent.TimeUnit;

/** App lock, release reminders and the home-screen widget. */
@CapacitorPlugin(name = "Companion", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class CompanionPlugin extends Plugin {
    static final String PREFS = "companion";
    private static final String TAG = "release-reminder";

    @PluginMethod
    public void lockState(PluginCall call) {
        call.resolve(new JSObject().put("enabled", AppLock.isEnabled(getContext())).put("available", AppLock.isAvailable(getContext())));
    }

    /** Turning the lock on or off both ask for the fingerprint or screen lock first. */
    @PluginMethod
    public void setLock(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        if (!AppLock.isAvailable(getContext())) {
            call.reject("Set up a screen lock or fingerprint in Android settings first.");
            return;
        }
        getActivity().runOnUiThread(() -> AppLock.authenticate(getActivity(), enabled ? "Turn on app lock" : "Turn off app lock", ok -> {
            if (ok) {
                AppLock.setEnabled(getActivity(), enabled);
                CompanionWidget.refresh(getContext());
            }
            call.resolve(new JSObject().put("enabled", AppLock.isEnabled(getContext())));
        }));
    }

    @PluginMethod
    public void allowReminders(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "remindersAnswered");
            return;
        }
        remindersAnswered(call);
    }

    @PermissionCallback
    private void remindersAnswered(PluginCall call) {
        boolean granted = androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        call.resolve(new JSObject().put("granted", granted));
    }

    /** Replaces every scheduled reminder with the given list of {id, title, text, at (epoch ms)}. */
    @PluginMethod
    public void setReminders(PluginCall call) {
        JSArray items = call.getArray("items", new JSArray());
        Context context = getContext();
        WorkManager work = WorkManager.getInstance(context);
        work.cancelAllWorkByTag(TAG);
        int scheduled = 0;
        for (int index = 0; index < items.length(); index++) {
            JSONObject item = items.optJSONObject(index);
            if (item == null) continue;
            long delay = item.optLong("at") - System.currentTimeMillis();
            if (delay <= 0) continue;
            Data data = new Data.Builder()
                .putString("id", item.optString("id"))
                .putString("title", item.optString("title"))
                .putString("text", item.optString("text"))
                .build();
            work.enqueueUniqueWork(TAG + ":" + item.optString("id"), ExistingWorkPolicy.REPLACE,
                new OneTimeWorkRequest.Builder(ReleaseReminderWorker.class)
                    .setInitialDelay(delay, TimeUnit.MILLISECONDS).setInputData(data).addTag(TAG).build());
            scheduled++;
        }
        call.resolve(new JSObject().put("scheduled", scheduled));
    }

    @PluginMethod
    public void setWidget(PluginCall call) {
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("widgetData", call.getData().toString())
            .apply();
        CompanionWidget.refresh(getContext());
        call.resolve();
    }
}
