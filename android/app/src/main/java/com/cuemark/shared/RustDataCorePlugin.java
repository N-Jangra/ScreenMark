package com.cuemark.shared;

import android.app.ActivityManager;
import android.content.Context;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Optional JNI-backed bounded cache. IndexedDB remains the durable database. */
@CapacitorPlugin(name = "RustDataCore")
public final class RustDataCorePlugin extends Plugin {
    private static final String TAG = "CueMarkRustDataCore";
    private static final boolean AVAILABLE = loadLibrary();
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "CueMark-RustDataCore");
        thread.setDaemon(true);
        return thread;
    });

    private static boolean loadLibrary() {
        try { System.loadLibrary("cuemark_data_core"); return true; }
        catch (UnsatisfiedLinkError | SecurityException error) {
            Log.w(TAG, "Native data cache unavailable; IndexedDB fallback remains active", new Exception(error));
            return false;
        }
    }

    private static native long nativeSetBudget(long bytes);
    private static native boolean nativePutDetail(String key, String revision, String json);
    private static native String nativeGetDetail(String key, String revision);
    private static native String nativeSanitizeTransferRecord(String json);
    private static native String nativePlanTransferPatches(String json);
    private static native boolean nativeRemoveDetail(String key);
    private static native void nativeClear();
    private static native String nativeStats();

    @PluginMethod
    public void isAvailable(PluginCall call) {
        call.resolve(new JSObject().put("available", AVAILABLE));
    }

    @PluginMethod
    public void configure(PluginCall call) {
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false).put("budgetBytes", 0)); return; }
        String mode = call.getString("mode");
        ActivityManager manager = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
        long memoryClass = manager == null ? 128L : Math.max(64, manager.getMemoryClass());
        long auto = Math.max(1024L * 1024L, Math.min(8L * 1024L * 1024L, memoryClass * 1024L * 1024L / 64L));
        long budget = "off".equals(mode) ? 0L : "minimum".equals(mode) ? 1024L * 1024L : "low".equals(mode) ? 3L * 1024L * 1024L : auto;
        EXECUTOR.execute(() -> {
            try { call.resolve(new JSObject().put("available", true).put("budgetBytes", nativeSetBudget(budget))); }
            catch (Throwable error) { call.reject("Could not configure the Rust detail cache", new Exception(error)); }
        });
    }

    @PluginMethod
    public void putDetail(PluginCall call) {
        String key = call.getString("key"), revision = call.getString("revision"), json = call.getString("json");
        if (key == null || revision == null || json == null) { call.reject("Detail cache requires key, revision, and JSON"); return; }
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false).put("cached", false)); return; }
        if (key.length() > 512 || revision.length() > 256 || json.length() > 4 * 1024 * 1024) {
            call.resolve(new JSObject().put("available", true).put("cached", false).put("reason", "record-too-large")); return;
        }
        EXECUTOR.execute(() -> {
            try { call.resolve(new JSObject().put("available", true).put("cached", nativePutDetail(key, revision, json))); }
            catch (Throwable error) { call.reject("Could not cache detail record in Rust", new Exception(error)); }
        });
    }

    @PluginMethod
    public void getDetail(PluginCall call) {
        String key = call.getString("key"), revision = call.getString("revision");
        if (key == null || revision == null) { call.reject("Detail cache requires key and revision"); return; }
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false).put("hit", false)); return; }
        EXECUTOR.execute(() -> {
            try {
                String json = nativeGetDetail(key, revision);
                JSObject result = new JSObject().put("available", true).put("hit", json != null);
                if (json != null) result.put("json", json);
                call.resolve(result);
            } catch (Throwable error) { call.reject("Could not read Rust detail cache", new Exception(error)); }
        });
    }

    @PluginMethod
    public void sanitizeTransferRecord(PluginCall call) {
        String json = call.getString("json");
        if (json == null) { call.reject("Transfer record JSON is required"); return; }
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false)); return; }
        if (json.length() > 1024 * 1024) { call.resolve(new JSObject().put("available", true).put("processed", false)); return; }
        EXECUTOR.execute(() -> {
            try {
                String cleaned = nativeSanitizeTransferRecord(json);
                JSObject result = new JSObject().put("available", true).put("processed", cleaned != null);
                if (cleaned != null) result.put("json", cleaned);
                call.resolve(result);
            } catch (Throwable error) { call.reject("Could not sanitize transfer record in Rust", new Exception(error)); }
        });
    }

    @PluginMethod
    public void planTransferPatches(PluginCall call) {
        String json = call.getString("json");
        if (json == null) { call.reject("Transfer patch plan JSON is required"); return; }
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false)); return; }
        if (json.length() > 1024 * 1024) { call.resolve(new JSObject().put("available", true).put("processed", false)); return; }
        EXECUTOR.execute(() -> {
            try {
                String patches = nativePlanTransferPatches(json);
                JSObject result = new JSObject().put("available", true).put("processed", patches != null);
                if (patches != null) result.put("json", patches);
                call.resolve(result);
            } catch (Throwable error) { call.reject("Could not plan transfer restore patches in Rust", new Exception(error)); }
        });
    }

    @PluginMethod
    public void removeDetail(PluginCall call) {
        String key = call.getString("key");
        if (key == null) { call.reject("Detail cache requires key"); return; }
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false).put("removed", false)); return; }
        EXECUTOR.execute(() -> {
            try { call.resolve(new JSObject().put("available", true).put("removed", nativeRemoveDetail(key))); }
            catch (Throwable error) { call.reject("Could not remove Rust detail cache entry", new Exception(error)); }
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false)); return; }
        EXECUTOR.execute(() -> {
            try { nativeClear(); call.resolve(new JSObject().put("available", true)); }
            catch (Throwable error) { call.reject("Could not clear Rust detail cache", new Exception(error)); }
        });
    }

    @PluginMethod
    public void stats(PluginCall call) {
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false)); return; }
        EXECUTOR.execute(() -> {
            try {
                JSONObject stats = new JSONObject(nativeStats());
                JSObject result = new JSObject();
                for (String key : new String[]{"budgetBytes", "usedBytes", "entries", "hits", "misses", "evictions", "rejectedOversize"}) result.put(key, stats.optLong(key));
                call.resolve(result.put("available", true));
            } catch (Throwable error) { call.reject("Could not read Rust cache statistics", new Exception(error)); }
        });
    }
}
