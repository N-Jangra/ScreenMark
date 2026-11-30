package com.cuemark.shared;

import android.app.ActivityManager;
import android.content.Context;
import android.net.Uri;
import android.os.Debug;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.Base64;
import android.webkit.WebView;
import android.webkit.JavascriptInterface;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;
import org.json.JSONArray;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Set;
import java.util.Map;
import java.util.WeakHashMap;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/** Optional JNI-backed bounded cache. IndexedDB remains the durable database. */
@CapacitorPlugin(name = "RustDataCore")
public final class RustDataCorePlugin extends Plugin {
    private static final String TAG = "CueMarkRustDataCore";
    private static final String DIRECT_BRIDGE_NAME = "RustDataCoreDirect";
    private static final int DIRECT_MAX_FRAME_BYTES = 4 * 1024 * 1024 + 5;
    private static final int DIRECT_SINGLE_SYNC_MAX_BYTES = 64 * 1024;
    private static final Set<WebView> DIRECT_WEBVIEWS = Collections.newSetFromMap(new WeakHashMap<>());
    private static final Map<WebView, DirectSyncBridge> DIRECT_SYNC_BRIDGES = new WeakHashMap<>();
    private static final String DIRECT_SYNC_NAME = "RustDataCoreSync";
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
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
    private static native long nativeGetDetailSize(String key, String revision);
    private static native String nativeGetDetailSmall(String key, String revision, long maxBytes);
    private static native String nativePutDetailBatch(String rowsJson);
    private static native String nativeGetDetailBatch(String rowsJson);
    private static native byte[] nativePutDetailBatchDirect(byte[] rowsJson);
    private static native byte[] nativeGetDetailBatchDirect(byte[] rowsJson);
    private static native String nativeRemoveDetailBatch(String keysJson);
    private static native String nativeSanitizeTransferRecord(String json);
    private static native String nativePlanTransferPatches(String json);
    private static native boolean nativeRemoveDetail(String key);
    private static native void nativeClear();
    private static native String nativeStats();

    @Override
    public void load() {
        super.load();
        if (!AVAILABLE || getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)) return;
        synchronized (DIRECT_WEBVIEWS) {
            DirectSyncBridge syncBridge = DIRECT_SYNC_BRIDGES.get(webView);
            if (syncBridge == null) {
                syncBridge = new DirectSyncBridge();
                webView.addJavascriptInterface(syncBridge, DIRECT_SYNC_NAME);
                DIRECT_SYNC_BRIDGES.put(webView, syncBridge);
            }
            if (DIRECT_WEBVIEWS.contains(webView)) return;
            DirectSyncBridge registeredSyncBridge = syncBridge;
            try {
                WebViewCompat.addWebMessageListener(webView, DIRECT_BRIDGE_NAME,
                        Collections.singleton("https://localhost"), (view, message, origin, isMainFrame, reply) -> {
                            if (!isMainFrame || !isTrustedAppOrigin(origin) || message.getType() != WebMessageCompat.TYPE_ARRAY_BUFFER) return;
                            handleDirectBatch(message.getArrayBuffer(), reply, registeredSyncBridge);
                        });
                DIRECT_WEBVIEWS.add(webView);
                Log.i(TAG, "Experimental binary Rust transport installed for https://localhost");
            } catch (RuntimeException error) {
                Log.w(TAG, "Experimental binary Rust transport unavailable; Capacitor remains active", error);
            }
        }
    }

    private static boolean isTrustedAppOrigin(Uri origin) {
        return origin != null && "https".equalsIgnoreCase(origin.getScheme())
                && "localhost".equalsIgnoreCase(origin.getHost()) && (origin.getPort() == -1 || origin.getPort() == 443);
    }

    /** Binary frame: uint32 request id, uint8 operation, then UTF-8 JSON. */
    private static void handleDirectBatch(byte[] frame, JavaScriptReplyProxy reply, DirectSyncBridge syncBridge) {
        if (frame == null || frame.length < 5 || frame.length > DIRECT_MAX_FRAME_BYTES) return;
        ByteBuffer request = ByteBuffer.wrap(frame).order(ByteOrder.LITTLE_ENDIAN);
        int requestId = request.getInt();
        byte operation = request.get();
        if (operation < 0 || operation > 4) return;
        byte[] body = new byte[frame.length - 5];
        request.get(body);
        if (operation == 0) {
            replyDirect(requestId, 0, syncBridge.tokenPayload(), reply);
            return;
        }
        byte batchOperation = operation;
        boolean onUiThread = Looper.myLooper() == Looper.getMainLooper();
        if (onUiThread && operation == 3 && body.length <= DIRECT_SINGLE_SYNC_MAX_BYTES) {
            long started = System.nanoTime();
            byte[] result = nativePutDetailBatchDirect(body);
            double nativeMs = (System.nanoTime() - started) / 1_000_000.0;
            replyDirect(requestId, nativeMs, result, reply);
            return;
        }
        if (operation == 3) batchOperation = 1;
        if (onUiThread && operation == 4) {
            try {
                JSONArray rows = new JSONArray(new String(body, StandardCharsets.UTF_8));
                if (rows.length() != 1) throw new IllegalArgumentException("Single read frame requires one row");
                JSONArray row = rows.getJSONArray(0);
                if (row.length() != 2) throw new IllegalArgumentException("Single read row requires key and revision");
                long entryBytes = nativeGetDetailSize(row.getString(0), row.getString(1));
                if (entryBytes >= 0 && entryBytes <= DIRECT_SINGLE_SYNC_MAX_BYTES) {
                    long started = System.nanoTime();
                    byte[] result = nativeGetDetailBatchDirect(body);
                    double nativeMs = (System.nanoTime() - started) / 1_000_000.0;
                    replyDirect(requestId, nativeMs, result, reply);
                    return;
                }
            } catch (Exception ignored) {
                // Malformed or unsupported single frames use the validated batch path below.
            }
        }
        if (operation == 4) batchOperation = 2;
        final byte nativeOperation = batchOperation;
        EXECUTOR.execute(() -> {
            byte[] resultBytes;
            double nativeMs;
            try {
                long started = System.nanoTime();
                resultBytes = nativeOperation == 1 ? nativePutDetailBatchDirect(body) : nativeGetDetailBatchDirect(body);
                nativeMs = (System.nanoTime() - started) / 1_000_000.0;
                if (resultBytes == null) resultBytes = "{\"error\":\"Direct Rust batch operation is unavailable\"}".getBytes(StandardCharsets.UTF_8);
            } catch (Throwable error) {
                nativeMs = 0;
                try { resultBytes = new JSONObject().put("error", error.getMessage() == null ? "Rust batch operation failed" : error.getMessage()).toString().getBytes(StandardCharsets.UTF_8); }
                catch (Exception ignored) { resultBytes = "{\"error\":\"Rust batch operation failed\"}".getBytes(StandardCharsets.UTF_8); }
            }
            replyDirect(requestId, nativeMs, resultBytes, reply);
        });
    }

    /** Synchronous calls are restricted to a random capability issued only to the trusted main-frame origin. */
    private static final class DirectSyncBridge {
        private final String token;

        DirectSyncBridge() {
            byte[] secret = new byte[32];
            new SecureRandom().nextBytes(secret);
            token = Base64.encodeToString(secret, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        }

        byte[] tokenPayload() {
            try { return new JSONObject().put("token", token).toString().getBytes(StandardCharsets.UTF_8); }
            catch (Exception error) { return "{}".getBytes(StandardCharsets.UTF_8); }
        }

        private boolean authorized(String supplied) {
            return supplied != null && MessageDigest.isEqual(token.getBytes(StandardCharsets.UTF_8), supplied.getBytes(StandardCharsets.UTF_8));
        }

        @JavascriptInterface
        public String getDetail(String suppliedToken, String key, String revision) {
            if (!AVAILABLE || !authorized(suppliedToken) || key == null || revision == null || key.length() > 512 || revision.length() > 256) return "";
            long started = System.nanoTime();
            String json = nativeGetDetailSmall(key, revision, DIRECT_SINGLE_SYNC_MAX_BYTES);
            double nativeMs = (System.nanoTime() - started) / 1_000_000.0;
            if ("LARGE\n".equals(json)) return json;
            return nativeMs + "\n" + (json == null ? "null" : json);
        }

        @JavascriptInterface
        public String putDetail(String suppliedToken, String key, String revision, String json) {
            if (!AVAILABLE || !authorized(suppliedToken) || key == null || revision == null || json == null
                    || key.length() > 512 || revision.length() > 256 || json.getBytes(StandardCharsets.UTF_8).length > DIRECT_SINGLE_SYNC_MAX_BYTES) return "";
            long started = System.nanoTime();
            boolean cached = nativePutDetail(key, revision, json);
            double nativeMs = (System.nanoTime() - started) / 1_000_000.0;
            return nativeMs + "\n" + (cached ? "true" : "false");
        }
    }

    private static void replyDirect(int requestId, double nativeMs, byte[] resultBytes, JavaScriptReplyProxy reply) {
        if (resultBytes == null) resultBytes = "{\"error\":\"Rust batch operation is unavailable\"}".getBytes(StandardCharsets.UTF_8);
        if (resultBytes.length > 4 * 1024 * 1024) resultBytes = "{\"error\":\"Rust batch response exceeds 4 MiB\"}".getBytes(StandardCharsets.UTF_8);
        ByteBuffer response = ByteBuffer.allocate(12 + resultBytes.length).order(ByteOrder.LITTLE_ENDIAN);
        response.putInt(requestId).putDouble(nativeMs).put(resultBytes);
        byte[] responseBytes = response.array();
        Runnable post = () -> {
            try { reply.postMessage(responseBytes); }
            catch (RuntimeException error) { Log.w(TAG, "Could not return experimental Rust response", error); }
        };
        if (Looper.myLooper() == Looper.getMainLooper()) post.run();
        else MAIN_HANDLER.post(post);
    }

    private static String inflateBatch(String encoded) throws Exception {
        if (encoded == null || encoded.length() > 6 * 1024 * 1024) throw new IllegalArgumentException("Compressed Rust batch is missing or too large");
        byte[] compressed = Base64.decode(encoded, Base64.DEFAULT);
        try (InputStream input = new GZIPInputStream(new ByteArrayInputStream(compressed)); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192]; int count;
            while ((count = input.read(buffer)) != -1) {
                if (output.size() + count > 4 * 1024 * 1024) throw new IllegalArgumentException("Inflated Rust batch exceeds 4 MiB");
                output.write(buffer, 0, count);
            }
            return output.toString("UTF-8");
        }
    }

    private static String deflateBatch(String value) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (GZIPOutputStream gzip = new GZIPOutputStream(output)) { gzip.write(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)); }
        return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
    }

    private static JSObject batchResponse(String results, double nativeMs) throws Exception {
        JSObject response = new JSObject().put("available", true).put("nativeMs", nativeMs);
        // Tiny result arrays (including write success flags) cost more to gzip
        // and decode than they save over the Capacitor bridge.
        if (results.length() > 512 * 1024) response.put("resultsGzip", deflateBatch(results));
        else response.put("results", results);
        return response;
    }

    /** Drop disposable native detail payloads when Android reports memory pressure. */
    public static void trimCacheForMemoryPressure() {
        if (!AVAILABLE) return;
        EXECUTOR.execute(() -> {
            try { nativeClear(); }
            catch (Throwable error) { Log.w(TAG, "Could not trim Rust detail cache", error); }
        });
    }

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
    public void putDetailBatch(PluginCall call) {
        String rows = call.getString("rows"), rowsGzip = call.getString("rowsGzip");
        if ((rows == null && rowsGzip == null) || (rows != null && rows.length() > 4 * 1024 * 1024) || (rowsGzip != null && rowsGzip.length() > 6 * 1024 * 1024)) { call.reject("Rust detail cache batch is missing or too large"); return; }
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false)); return; }
        final String rowsInput = rows;
        EXECUTOR.execute(() -> {
            try {
                String nativeRows = rowsInput == null ? inflateBatch(rowsGzip) : rowsInput;
                long started = System.nanoTime();
                String results = nativePutDetailBatch(nativeRows);
                double nativeMs = (System.nanoTime() - started) / 1_000_000.0;
                call.resolve(batchResponse(results, nativeMs));
            }
            catch (Throwable error) { call.reject("Could not cache detail batch in Rust", new Exception(error)); }
        });
    }

    @PluginMethod
    public void getDetailBatch(PluginCall call) {
        String rows = call.getString("rows");
        if (rows == null || rows.length() > 4 * 1024 * 1024) { call.reject("Rust detail cache batch is missing or too large"); return; }
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false)); return; }
        EXECUTOR.execute(() -> {
            try {
                long started = System.nanoTime();
                String results = nativeGetDetailBatch(rows);
                double nativeMs = (System.nanoTime() - started) / 1_000_000.0;
                call.resolve(batchResponse(results, nativeMs));
            }
            catch (Throwable error) { call.reject("Could not read detail batch from Rust", new Exception(error)); }
        });
    }

    @PluginMethod
    public void removeDetailBatch(PluginCall call) {
        String keys = call.getString("keys");
        if (keys == null || keys.length() > 4 * 1024 * 1024) { call.reject("Rust detail cache key batch is missing or too large"); return; }
        if (!AVAILABLE) { call.resolve(new JSObject().put("available", false)); return; }
        EXECUTOR.execute(() -> {
            try { call.resolve(new JSObject().put("available", true).put("results", nativeRemoveDetailBatch(keys))); }
            catch (Throwable error) { call.reject("Could not remove detail batch from Rust", new Exception(error)); }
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

    @PluginMethod
    public void memoryStats(PluginCall call) {
        Debug.MemoryInfo info = new Debug.MemoryInfo();
        Debug.getMemoryInfo(info);
        call.resolve(new JSObject()
            .put("pssKb", info.getTotalPss())
            .put("privateDirtyKb", info.getTotalPrivateDirty())
            .put("nativeHeapKb", android.os.Debug.getNativeHeapAllocatedSize() / 1024L));
    }
}
