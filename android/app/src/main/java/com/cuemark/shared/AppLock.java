package com.cuemark.shared;

import android.content.Context;
import android.graphics.Color;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

/**
 * Fingerprint / screen-lock gate. It is drawn natively over the WebView, so the library is never visible before unlocking.
 * Leaving the app for less than the grace period (file picker, camera, share sheet) does not lock it again.
 */
public final class AppLock {
    private static final long GRACE_MS = 30_000;
    private static final int AUTH = BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    private static boolean unlocked = false;
    private static long leftAt = 0;
    private static View cover;
    private static boolean prompting = false;

    public interface Result { void done(boolean ok); }

    private AppLock() {}

    public static boolean isEnabled(Context context) {
        return context.getSharedPreferences(CompanionPlugin.PREFS, Context.MODE_PRIVATE).getBoolean("appLock", false);
    }

    static boolean isAvailable(Context context) {
        return BiometricManager.from(context).canAuthenticate(AUTH) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    static void setEnabled(FragmentActivity activity, boolean enabled) {
        activity.getSharedPreferences(CompanionPlugin.PREFS, Context.MODE_PRIVATE).edit().putBoolean("appLock", enabled).apply();
        unlocked = true;
        secure(activity, enabled);
    }

    public static void onCreate(FragmentActivity activity) {
        cover = null;
        prompting = false;
        secure(activity, isEnabled(activity));
    }

    public static void onStart(FragmentActivity activity) {
        if (leftAt > 0 && SystemClock.elapsedRealtime() - leftAt > GRACE_MS) unlocked = false;
        leftAt = 0;
        if (isEnabled(activity) && !unlocked) show(activity);
    }

    public static void onResume(FragmentActivity activity) {
        if (cover != null && !prompting) unlock(activity);
    }

    public static void onStop(FragmentActivity activity) {
        if (!activity.isChangingConfigurations() && unlocked) leftAt = SystemClock.elapsedRealtime();
    }

    /** Keeps the library out of screenshots and the Recents thumbnail while the lock is on. */
    private static void secure(FragmentActivity activity, boolean on) {
        if (on) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    private static void show(FragmentActivity activity) {
        if (cover != null) return;
        // A phone whose screen lock was removed could never unlock: leave the app open instead.
        if (!isAvailable(activity)) { unlocked = true; return; }
        FrameLayout layer = new FrameLayout(activity);
        layer.setBackgroundColor(Color.BLACK);
        layer.setClickable(true);
        layer.setFocusableInTouchMode(true);
        layer.setElevation(1000f);
        Button button = new Button(activity);
        button.setText("Unlock");
        button.setOnClickListener(view -> unlock(activity));
        layer.addView(button, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        activity.addContentView(layer, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        layer.requestFocus();
        cover = layer;
    }

    private static void unlock(FragmentActivity activity) {
        authenticate(activity, "Unlock", ok -> {
            if (!ok || cover == null) return;
            unlocked = true;
            ((ViewGroup) cover.getParent()).removeView(cover);
            cover = null;
        });
    }

    static void authenticate(FragmentActivity activity, String title, Result result) {
        if (prompting) { result.done(false); return; }
        prompting = true;
        BiometricPrompt prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult auth) { prompting = false; result.done(true); }
            @Override public void onAuthenticationError(int code, @NonNull CharSequence message) { prompting = false; result.done(false); }
        });
        prompt.authenticate(new BiometricPrompt.PromptInfo.Builder().setTitle(title).setAllowedAuthenticators(AUTH).build());
    }
}
