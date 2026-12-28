package com.cuemark.screenmark;

import android.os.Bundle;
import android.content.ComponentCallbacks2;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.util.Log;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import com.cuemark.shared.RustDataCorePlugin;
import androidx.lifecycle.Lifecycle;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "ScreenMark";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private boolean rendererGone = false;
    private boolean recoveryScheduled = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BackupFolderPlugin.class);
        registerPlugin(CacheManagerPlugin.class);
        registerPlugin(EncryptedStorePlugin.class);
        registerPlugin(BackupSchedulerPlugin.class);
        registerPlugin(ShareIntentPlugin.class);
        registerPlugin(ProviderSessionPlugin.class);
        registerPlugin(ScrollbarControlPlugin.class);
        registerPlugin(LaunchStatePlugin.class);
        registerPlugin(RustDataCorePlugin.class);
        registerPlugin(com.cuemark.shared.UpdaterPlugin.class);
        registerPlugin(com.cuemark.shared.CompanionPlugin.class);
        super.onCreate(savedInstanceState);
        com.cuemark.shared.AppLock.onCreate(this);
        preferSmoothDisplay();
        // Android may kill the process when its task is dismissed from
        // Recents without calling onDestroy(). A task restored after ordinary
        // background process death receives savedInstanceState; a newly
        // created task does not. Let the web app reset its route only in the
        // latter case.
        getSharedPreferences(LaunchStatePlugin.PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putBoolean(LaunchStatePlugin.RESET_HOME_KEY, savedInstanceState == null)
                .apply();
        if (getBridge() != null && getBridge().getWebView() != null) {
            // Keep Android's edge-stretch overscroll from moving fixed WebView UI
            // such as the bottom navigation during the app's custom pull-to-refresh.
            getBridge().getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                    rendererGone = true;
                    Log.w(TAG, "WebView renderer exited (crash=" + detail.didCrash() + ", url=" + webView.getUrl() + "); scheduling activity recovery");
                    recoverRendererWhenResumed();
                    return true;
                }
            });
        }
    }

    /** Asks for up to 90 Hz at the current resolution. The system may still keep 60 Hz, e.g. in battery saver. */
    private void preferSmoothDisplay() {
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.M) return;
        android.view.Display display = getWindowManager().getDefaultDisplay();
        android.view.Display.Mode current = display.getMode();
        android.view.Display.Mode best = current;
        for (android.view.Display.Mode mode : display.getSupportedModes()) {
            if (mode.getPhysicalWidth() == current.getPhysicalWidth() && mode.getPhysicalHeight() == current.getPhysicalHeight()
                    && mode.getRefreshRate() <= 91f && mode.getRefreshRate() > best.getRefreshRate()) best = mode;
        }
        android.view.WindowManager.LayoutParams params = getWindow().getAttributes();
        params.preferredDisplayModeId = best.getModeId();
        getWindow().setAttributes(params);
    }

    @Override
    public void onStart() {
        super.onStart();
        com.cuemark.shared.AppLock.onStart(this);
    }

    @Override
    public void onStop() {
        com.cuemark.shared.AppLock.onStop(this);
        super.onStop();
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW
                || level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL
                || level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND) {
            RustDataCorePlugin.trimCacheForMemoryPressure();
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        com.cuemark.shared.AppLock.onResume(this);
        if (rendererGone) recoverRendererWhenResumed();
    }

    private void recoverRendererWhenResumed() {
        if (!rendererGone || recoveryScheduled || isFinishing()) return;
        if (!getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) return;
        recoveryScheduled = true;
        mainHandler.postDelayed(() -> {
            recoveryScheduled = false;
            if (!rendererGone || isFinishing() || isChangingConfigurations()) return;
            if (!getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) return;
            rendererGone = false;
            Log.w(TAG, "Recreating activity after WebView renderer exit");
            recreate();
        }, 300);
    }

}
