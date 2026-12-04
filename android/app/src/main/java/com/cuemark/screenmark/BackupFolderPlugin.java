package com.cuemark.screenmark;

import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.database.Cursor;
import android.os.ParcelFileDescriptor;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.webkit.WebView;
import android.os.Looper;
import android.os.Handler;
import android.util.Log;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import org.json.JSONArray;

import java.io.InputStream;
import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.FileDescriptor;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import android.util.Base64;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.zip.CRC32;
import java.util.Collections;
import java.util.Set;
import java.util.WeakHashMap;

import com.getcapacitor.JSArray;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream;

// Lets the user pick a folder (via Android's Storage Access Framework tree picker)
// to store ScreenMark backups in, and persists access to it across app restarts so
// exports/imports never need to re-prompt once a folder has been chosen.
@CapacitorPlugin(name = "BackupFolder")
public class BackupFolderPlugin extends Plugin {
    private static final String PACK_BRIDGE_NAME = "ScreenMarkArtPackDirect";
    private static final int PACK_MAX_FRAME_BYTES = 4 * 1024 * 1024;
    private static final int PACK_MAX_MIGRATION_IMAGE_BYTES = 16 * 1024 * 1024;
    private static final int PACK_MAX_MIGRATION_BATCH_BYTES = 8 * 1024 * 1024;
    private static final Set<WebView> PACK_WEBVIEWS = Collections.newSetFromMap(new WeakHashMap<>());
    private static final Handler PACK_MAIN = new Handler(Looper.getMainLooper());
    // SAF providers can be slow (especially cloud-backed folders). Keep all
    // file work serialized on one background thread so the WebView and Android
    // main thread remain responsive while preserving operation ordering.
    private final ExecutorService storageExecutor = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "ScreenMark-Storage");
        thread.setDaemon(true);
        return thread;
    });
    // Large per-title packs must not queue behind individual folder syncs.
    private final ExecutorService packExecutor = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "ScreenMark-ArtPack");
        thread.setDaemon(true);
        return thread;
    });

    @Override
    public void load() {
        super.load();
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)) return;
        synchronized (PACK_WEBVIEWS) {
            if (PACK_WEBVIEWS.contains(webView)) return;
            try {
                WebViewCompat.addWebMessageListener(webView, PACK_BRIDGE_NAME, Collections.singleton("https://localhost"),
                    (view, message, origin, isMainFrame, reply) -> {
                        if (!isMainFrame || origin == null || !"https".equalsIgnoreCase(origin.getScheme())
                                || !"localhost".equalsIgnoreCase(origin.getHost()) || message.getType() != WebMessageCompat.TYPE_ARRAY_BUFFER) return;
                        handlePackReadFrame(message.getArrayBuffer(), reply);
                    });
                PACK_WEBVIEWS.add(webView);
            } catch (RuntimeException error) { Log.w("ScreenMarkArtPack", "Binary pack bridge unavailable; Capacitor fallback remains", error); }
        }
    }

    private void handlePackReadFrame(byte[] frame, JavaScriptReplyProxy reply) {
        if (frame == null || frame.length < 5 || frame.length > PACK_MAX_FRAME_BYTES) return;
        ByteBuffer input = ByteBuffer.wrap(frame).order(ByteOrder.LITTLE_ENDIAN);
        int requestId = input.getInt();
        byte[] json = new byte[frame.length - 4]; input.get(json);
        packExecutor.execute(() -> {
            byte[] payload;
            try {
                JSONObject request = new JSONObject(new String(json, StandardCharsets.UTF_8));
                Uri tree = Uri.parse(request.getString("uri"));
                JSONArray pathValues = request.getJSONArray("dirPath"), keyValues = request.getJSONArray("keys");
                JSArray path = new JSArray(), keys = new JSArray();
                for (int index = 0; index < pathValues.length(); index++) path.put(pathValues.getString(index));
                for (int index = 0; index < keyValues.length(); index++) keys.put(keyValues.getString(index));
                Uri directory = getOrCreateDir(tree, jsArrayToStringArray(path));
                Uri packUri = findChildDocument(tree, directory, "art.pack");
                Uri indexUri = findChildDocument(tree, directory, "art.index");
                JSONObject savedIndex = indexUri == null ? new JSONObject() : parsePackIndex(readOptionalDocument(indexUri));
                JSONArray rows = new JSONArray(); ByteArrayOutputStream imageData = new ByteArrayOutputStream();
                boolean usedSeek = false;
                if (packUri != null) {
                    try (ParcelFileDescriptor descriptor = getContext().getContentResolver().openFileDescriptor(packUri, "r")) {
                        if (descriptor != null && isCompletePackIndex(savedIndex, descriptor)) {
                            for (int index = 0; index < keys.length(); index++) {
                                String key = keys.getString(index); JSONObject indexed = savedIndex.optJSONObject(key);
                                if (indexed == null) continue;
                                long offset = indexed.getLong("offset"), dataOffset = indexed.getLong("dataOffset");
                                int length = indexed.getInt("length"), recordLength = checkedPackRecordLength(offset, dataOffset, length);
                                byte[] recordBytes = readDescriptorRange(descriptor, offset, recordLength);
                                PackScan one = scanPack(recordBytes, false); JSONObject entry = one.entries.optJSONObject(key);
                                if (entry == null || !entry.optString("sig").equals(indexed.optString("sig"))) throw new IOException("Pack index mismatch for " + key);
                                byte[] bytes = java.util.Arrays.copyOfRange(recordBytes, entry.getInt("dataOffset"), entry.getInt("dataOffset") + entry.getInt("length"));
                                if (imageData.size() + bytes.length > PACK_MAX_FRAME_BYTES - 1024 * 1024) break;
                                int dataStart = imageData.size(); imageData.write(bytes);
                                rows.put(new JSONObject().put("key", key).put("sig", entry.optString("sig")).put("mime", entry.optString("mime", "application/octet-stream"))
                                    .put("kind", entry.optString("kind", "other")).put("offset", dataStart).put("length", bytes.length));
                            }
                            usedSeek = true;
                        }
                    } catch (Exception seekError) { rows = new JSONArray(); imageData = new ByteArrayOutputStream(); }
                    if (!usedSeek) {
                        byte[] pack = readOptionalDocument(packUri); PackScan scan = scanPack(pack, false);
                        for (int index = 0; index < keys.length(); index++) {
                            String key = keys.getString(index); JSONObject entry = scan.entries.optJSONObject(key);
                            if (entry == null) continue;
                            byte[] bytes = java.util.Arrays.copyOfRange(pack, entry.getInt("dataOffset"), entry.getInt("dataOffset") + entry.getInt("length"));
                            if (imageData.size() + bytes.length > PACK_MAX_FRAME_BYTES - 1024 * 1024) break;
                            int dataStart = imageData.size(); imageData.write(bytes);
                            rows.put(new JSONObject().put("key", key).put("sig", entry.optString("sig")).put("mime", entry.optString("mime", "application/octet-stream"))
                                .put("kind", entry.optString("kind", "other")).put("offset", dataStart).put("length", bytes.length));
                        }
                    }
                }
                byte[] metadata = new JSONObject().put("entries", rows).toString().getBytes(StandardCharsets.UTF_8);
                payload = ByteBuffer.allocate(4 + metadata.length + imageData.size()).order(ByteOrder.LITTLE_ENDIAN).putInt(metadata.length).put(metadata).put(imageData.toByteArray()).array();
            } catch (Exception error) {
                try { byte[] metadata = new JSONObject().put("error", error.getMessage() == null ? "Pack read failed" : error.getMessage()).toString().getBytes(StandardCharsets.UTF_8); payload = ByteBuffer.allocate(4 + metadata.length).order(ByteOrder.LITTLE_ENDIAN).putInt(metadata.length).put(metadata).array(); }
                catch (Exception ignored) { byte[] metadata = "{\"error\":\"Pack read failed\"}".getBytes(StandardCharsets.UTF_8); payload = ByteBuffer.allocate(4 + metadata.length).order(ByteOrder.LITTLE_ENDIAN).putInt(metadata.length).put(metadata).array(); }
            }
            if (payload.length > PACK_MAX_FRAME_BYTES - 8) { byte[] metadata = "{\"error\":\"Pack response exceeds 4 MiB\"}".getBytes(StandardCharsets.UTF_8); payload = ByteBuffer.allocate(4 + metadata.length).order(ByteOrder.LITTLE_ENDIAN).putInt(metadata.length).put(metadata).array(); }
            ByteBuffer response = ByteBuffer.allocate(8 + payload.length).order(ByteOrder.LITTLE_ENDIAN).putInt(requestId).putInt(payload.length).put(payload);
            byte[] result = response.array();
            Runnable post = () -> { try { reply.postMessage(result); } catch (RuntimeException error) { Log.w("ScreenMarkArtPack", "Could not return pack response", error); } };
            if (Looper.myLooper() == Looper.getMainLooper()) post.run(); else PACK_MAIN.post(post);
        });
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
            | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "pickFolderResult");
    }

    @ActivityCallback
    private void pickFolderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        if (result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null) {
            call.reject("User cancelled folder selection");
            return;
        }

        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("No folder was returned");
            return;
        }

        int accessFlags = result.getData().getFlags()
            & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        if ((accessFlags & Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0
            || (accessFlags & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == 0) {
            call.reject("Android did not grant read and write access to that folder. Choose another folder.");
            return;
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(treeUri, accessFlags);
        } catch (SecurityException e) {
            call.reject("Android could not keep access to that folder. Choose another folder.", e);
            return;
        }

        JSObject result_ = new JSObject();
        result_.put("uri", treeUri.toString());
        call.resolve(result_);
    }

    // ---- Chunked export: "Save as" picker or backup folder, then many small writes (no giant bridge message). ----
    // Own thread so an export is never stuck behind a long folder sync.
    private final ExecutorService exportExecutor = Executors.newSingleThreadExecutor(runnable -> { Thread t = new Thread(runnable, "ScreenMark-Export"); t.setDaemon(true); return t; });
    private OutputStream exportStream;

    private synchronized void closeExportStream() {
        OutputStream stream = exportStream;
        exportStream = null;
        if (stream != null) {
            try { stream.flush(); } catch (Exception ignored) {}
            try { stream.close(); } catch (Exception ignored) {}
        }
    }

    @PluginMethod
    public void createDocument(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mimeType", "application/json"));
        intent.putExtra(Intent.EXTRA_TITLE, call.getString("fileName", "screenmark-backup.json"));
        startActivityForResult(call, intent, "createDocumentResult");
    }

    @ActivityCallback
    private void createDocumentResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("cancelled");
            return;
        }
        Uri uri = result.getData().getData();
        exportExecutor.execute(() -> {
            try {
                closeExportStream();
                exportStream = getContext().getContentResolver().openOutputStream(uri, "wt");
                if (exportStream == null) throw new Exception("Could not open the chosen file");
                // Small text exports pass their content up front, so saving still completes if
                // Android discards the WebView while the system picker is open.
                String inline = call.getString("content");
                if (inline != null) {
                    exportStream.write(inline.getBytes(StandardCharsets.UTF_8));
                    closeExportStream();
                }
                JSObject out = new JSObject();
                out.put("uri", uri.toString());
                call.resolve(out);
            } catch (Exception e) { closeExportStream(); call.reject("Could not create the file: " + e.getMessage(), e); }
        });
    }

    @PluginMethod
    public void beginFolderExport(PluginCall call) {
        exportExecutor.execute(() -> {
            try {
                closeExportStream();
                String treeUriStr = call.getString("uri"), fileName = call.getString("fileName");
                if (treeUriStr == null || fileName == null) { call.reject("Missing 'uri' or 'fileName'"); return; }
                Uri treeUri = Uri.parse(treeUriStr);
                Uri dirUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri));
                Uri existing = findChildDocument(treeUri, dirUri, fileName);
                String mimeType = fileName.toLowerCase().endsWith(".sqx") ? "application/octet-stream" : fileName.toLowerCase().endsWith(".gz") ? "application/gzip" : "application/json";
                Uri target = existing != null ? existing : DocumentsContract.createDocument(getContext().getContentResolver(), dirUri, mimeType, fileName);
                if (target == null) throw new Exception("Failed to create the file in the backup folder");
                exportStream = getContext().getContentResolver().openOutputStream(target, "wt");
                if (exportStream == null) throw new Exception("Could not open the file for writing");
                JSObject out = new JSObject();
                out.put("uri", target.toString());
                call.resolve(out);
            } catch (Exception e) { closeExportStream(); call.reject("Could not start the export: " + e.getMessage(), e); }
        });
    }

    @PluginMethod
    public void writeDocumentChunk(PluginCall call) {
        String content = call.getString("content");
        // base64 chunks carry binary data (gzip-compressed backups); plain chunks are UTF-8 text.
        boolean base64 = Boolean.TRUE.equals(call.getBoolean("base64", false));
        exportExecutor.execute(() -> {
            try {
                if (exportStream == null) throw new Exception("No export file is open");
                byte[] bytes = content == null ? new byte[0] : base64 ? android.util.Base64.decode(content, android.util.Base64.DEFAULT) : content.getBytes(StandardCharsets.UTF_8);
                exportStream.write(bytes);
                call.resolve();
            } catch (Exception e) { closeExportStream(); call.reject("Write failed: " + e.getMessage(), e); }
        });
    }

    @PluginMethod
    public void closeDocument(PluginCall call) {
        exportExecutor.execute(() -> { closeExportStream(); call.resolve(); });
    }

    @PluginMethod
    public void writeFile(PluginCall call) {
        storageExecutor.execute(() -> doWriteFile(call));
    }

    private void doWriteFile(PluginCall call) {
        String treeUriStr = call.getString("uri");
        String fileName = call.getString("fileName");
        String content = call.getString("content");

        if (treeUriStr == null || fileName == null || content == null) {
            call.reject("Missing 'uri', 'fileName', or 'content' parameter");
            return;
        }

        try {
            Uri treeUri = Uri.parse(treeUriStr);
            Uri dirUri = DocumentsContract.buildDocumentUriUsingTree(
                treeUri,
                DocumentsContract.getTreeDocumentId(treeUri)
            );

            Uri existing = findChildDocument(treeUri, dirUri, fileName);
            Uri targetUri = existing != null
                ? existing
                : DocumentsContract.createDocument(getContext().getContentResolver(), dirUri, "application/json", fileName);

            if (targetUri == null) {
                call.reject("Failed to create backup file in the selected folder");
                return;
            }

            OutputStream stream = getContext().getContentResolver().openOutputStream(targetUri, "wt");
            if (stream == null) throw new Exception("Failed to open backup file for writing");
            try (OutputStream out = stream) { out.write(content.getBytes(StandardCharsets.UTF_8)); }

            JSObject result = new JSObject();
            result.put("success", true);
            result.put("uri", targetUri.toString());
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to write backup file: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        storageExecutor.execute(() -> doReadFile(call));
    }

    private void doReadFile(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("Missing 'uri' parameter");
            return;
        }

        try {
            Uri uri = Uri.parse(uriStr);
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            InputStream stream = getContext().getContentResolver().openInputStream(uri);
            if (stream == null) throw new Exception("Failed to open file for reading");
            try (InputStream in = stream) {
                int bytesRead;
                while ((bytesRead = in.read(chunk)) != -1) buffer.write(chunk, 0, bytesRead);
            }

            JSObject result = new JSObject();
            result.put("content", buffer.toString("UTF-8"));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to read backup file: " + e.getMessage(), e);
        }
    }

    // Reads an arbitrary file's raw bytes as base64 — unlike readFile (which decodes
    // as UTF-8 text), this is safe for binary formats like the .tar backup archive.
    @PluginMethod
    public void readBinaryFile(PluginCall call) {
        storageExecutor.execute(() -> doReadBinaryFile(call));
    }

    private void doReadBinaryFile(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("Missing 'uri' parameter");
            return;
        }

        try {
            Uri uri = Uri.parse(uriStr);
            int maxBytes = Math.max(0, call.getInt("maxBytes", 0));
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            long totalBytes = 0;
            InputStream stream = getContext().getContentResolver().openInputStream(uri);
            if (stream == null) throw new Exception("Failed to open file for reading");
            try (InputStream in = stream) {
                int bytesRead;
                while ((bytesRead = in.read(chunk)) != -1) {
                    totalBytes += bytesRead;
                    if (maxBytes > 0 && totalBytes > maxBytes) throw new Exception("Binary file exceeds the requested size limit");
                    buffer.write(chunk, 0, bytesRead);
                }
            }

            JSObject result = new JSObject();
            result.put("base64Content", Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to read binary file: " + e.getMessage(), e);
        }
    }

    // Diagnostic for the folder-pack spike. SAF providers may expose a seekable
    // descriptor or a pipe; probe the actual selected provider instead of
    // assuming that a single sequential read can serve random pack records.
    @PluginMethod
    public void probeSeekableRead(PluginCall call) {
        storageExecutor.execute(() -> {
            String uriStr = call.getString("uri");
            if (uriStr == null) {
                call.reject("Missing 'uri' parameter");
                return;
            }
            try (ParcelFileDescriptor descriptor = getContext().getContentResolver().openFileDescriptor(Uri.parse(uriStr), "r")) {
                if (descriptor == null) throw new IOException("Provider returned no file descriptor");
                FileDescriptor fd = descriptor.getFileDescriptor();
                JSObject result = new JSObject();
                try {
                    long size = Os.lseek(fd, 0, OsConstants.SEEK_END);
                    long offset = Math.max(0, Math.min(size - 1, 4096));
                    Os.lseek(fd, offset, OsConstants.SEEK_SET);
                    byte[] sample = new byte[16];
                    int bytesRead = Os.read(fd, sample, 0, sample.length);
                    result.put("seekable", true);
                    result.put("sizeBytes", size);
                    result.put("probeOffset", offset);
                    result.put("bytesRead", bytesRead);
                } catch (ErrnoException seekError) {
                    result.put("seekable", false);
                    result.put("reason", seekError.getMessage());
                }
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Could not probe SAF file seekability: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void packAppend(PluginCall call) {
        packExecutor.execute(() -> {
            try {
                String uriValue = call.getString("uri");
                if (uriValue == null) throw new Exception("Missing pack folder");
                Uri tree = Uri.parse(uriValue);
                JSArray path = call.getArray("dirPath"), additions = call.getArray("entries");
                if (path == null || additions == null) throw new Exception("Missing pack folder or entries");
                call.resolve(appendPackBatch(tree, path, additions));
            } catch (Exception error) { call.reject("Could not append artwork pack: " + error.getMessage(), error); }
        });
    }

    @PluginMethod
    public void packRead(PluginCall call) {
        packExecutor.execute(() -> {
            try {
                String uriValue = call.getString("uri");
                Uri tree = Uri.parse(uriValue);
                JSArray path = call.getArray("dirPath"), keys = call.getArray("keys");
                if (uriValue == null || path == null || keys == null) throw new Exception("Missing pack folder or keys");
                Uri directory = getOrCreateDir(tree, jsArrayToStringArray(path));
                Uri packUri = findChildDocument(tree, directory, "art.pack");
                if (packUri == null) { JSObject empty = new JSObject(); empty.put("entries", new JSArray()); empty.put("indexRebuilt", false); call.resolve(empty); return; }
                Uri indexUri = findChildDocument(tree, directory, "art.index");
                byte[] savedIndexBytes = indexUri == null ? new byte[0] : readOptionalDocument(indexUri);
                JSONObject savedIndex = parsePackIndex(savedIndexBytes);
                try {
                    try (ParcelFileDescriptor descriptor = getContext().getContentResolver().openFileDescriptor(packUri, "r")) {
                        if (descriptor != null && isCompletePackIndex(savedIndex, descriptor)) {
                            JSArray output = readPackRowsBySeek(descriptor, savedIndex, keys);
                            JSObject result = new JSObject(); result.put("entries", output);
                            result.put("seekable", true); result.put("indexRebuilt", false); call.resolve(result); return;
                        }
                    }
                } catch (Exception ignored) { /* A sequential read below is the provider-safe fallback. */ }

                byte[] packBytes = readOptionalDocument(packUri);
                PackScan scan = scanPack(packBytes, false);
                boolean rebuilt = !validPackIndex(savedIndexBytes, scan.entries);
                if (rebuilt) {
                    indexUri = getOrCreateFile(tree, directory, "art.index", "application/json");
                    try (OutputStream out = getContext().getContentResolver().openOutputStream(indexUri, "wt")) {
                        if (out == null) throw new IOException("Could not rebuild art.index");
                        out.write(new JSONObject().put("version", 1).put("entries", scan.entries).toString().getBytes(StandardCharsets.UTF_8)); out.flush();
                    }
                }
                JSArray output = readPackRowsFromBytes(packBytes, scan.entries, keys);
                JSObject result = new JSObject(); result.put("entries", output);
                result.put("seekable", false); result.put("indexRebuilt", rebuilt); call.resolve(result);
            } catch (Exception error) { call.reject("Could not read artwork pack: " + error.getMessage(), error); }
        });
    }

    @PluginMethod
    public void packMigrate(PluginCall call) {
        packExecutor.execute(() -> {
            try {
                String uriValue = call.getString("uri");
                JSArray path = call.getArray("dirPath");
                if (uriValue == null || path == null) throw new Exception("Missing folder or title path");
                Uri tree = Uri.parse(uriValue), directory = getOrCreateDir(tree, jsArrayToStringArray(path));
                Uri packUri = findChildDocument(tree, directory, "art.pack");
                Uri indexUri = findChildDocument(tree, directory, "index.json");
                if (indexUri == null) throw new IOException("Missing title index");
                JSONObject titleIndex = new JSONObject(new String(readOptionalDocument(indexUri), StandardCharsets.UTF_8));
                JSONArray refs = titleIndex.optJSONArray("localImageFiles");
                JSONArray requestedRefs = call.getArray("refs");
                if (requestedRefs != null && requestedRefs.length() > 0) refs = new JSONArray(requestedRefs.toString());
                if (refs == null || refs.length() == 0) { call.resolve(new JSObject().put("success", true).put("migrated", 0)); return; }
                PackScan existing = packUri == null ? new PackScan(new JSONObject(), 0) : scanPack(readOptionalDocument(packUri), true);
                int migrated = 0;
                java.util.Map<String, String> childIds = listChildIds(tree, directory);
                JSArray verifiedRecords = new JSArray();
                JSONArray additions = new JSONArray(); long batchBytes = 0;
                for (int index = 0; index < refs.length(); index++) {
                    JSONObject ref = refs.optJSONObject(index);
                    if (ref == null) continue;
                    String fileName = ref.optString("fileName", ""), key = ref.optString("packKey", "");
                    if (key.isEmpty()) key = "legacy:" + fileName;
                    String sig = ref.optString("signature", fileName);
                    JSONObject current = existing.entries.optJSONObject(key);
                    if (fileName.isEmpty() || current != null && current.optString("sig").equals(sig)) continue;
                    String imageId = childIds.get(fileName);
                    if (imageId == null) continue;
                    Uri image = DocumentsContract.buildDocumentUriUsingTree(tree, imageId);
                    byte[] bytes = readOptionalDocumentBounded(image, PACK_MAX_MIGRATION_IMAGE_BYTES);
                    if (bytes.length == 0) continue;
                    if (additions.length() > 0 && batchBytes + bytes.length > PACK_MAX_MIGRATION_BATCH_BYTES) {
                        existing = appendAndVerifyMigrationBatch(tree, path, directory, additions, verifiedRecords);
                        additions = new JSONArray(); batchBytes = 0;
                    }
                    String mime = ref.optString("mimeType", "application/octet-stream");
                    JSONObject entry = new JSONObject().put("key", key).put("sig", sig).put("mime", mime).put("kind", "legacy")
                        .put("base64Content", Base64.encodeToString(bytes, Base64.NO_WRAP));
                    additions.put(entry); batchBytes += bytes.length;
                    migrated++;
                    if (batchBytes >= PACK_MAX_MIGRATION_BATCH_BYTES) {
                        existing = appendAndVerifyMigrationBatch(tree, path, directory, additions, verifiedRecords);
                        additions = new JSONArray(); batchBytes = 0;
                    }
                }
                if (additions.length() > 0) existing = appendAndVerifyMigrationBatch(tree, path, directory, additions, verifiedRecords);
                call.resolve(new JSObject().put("success", true).put("migrated", migrated).put("verifiedRecords", verifiedRecords));
            } catch (Exception error) { call.reject("Could not migrate legacy artwork: " + error.getMessage(), error); }
        });
    }

    private PackScan appendAndVerifyMigrationBatch(Uri tree, JSArray path, Uri directory, JSONArray additions, JSArray verifiedRecords) throws Exception {
        JSArray batch = new JSArray();
        for (int index = 0; index < additions.length(); index++) batch.put(additions.getJSONObject(index));
        PackScan verified = (PackScan) appendPackBatchScanned(tree, path, batch)[1];
        if (verified == null) throw new IOException("Migrated pack could not be verified");
        for (int index = 0; index < additions.length(); index++) {
            JSONObject expected = additions.getJSONObject(index), actual = verified.entries.optJSONObject(expected.getString("key"));
            if (actual == null || !actual.optString("sig").equals(expected.getString("sig"))) throw new IOException("Migrated pack record failed verification: " + expected.getString("key"));
            verifiedRecords.put(new JSObject().put("key", expected.getString("key")).put("sig", expected.getString("sig")));
        }
        return verified;
    }

    private JSObject appendPackBatch(Uri tree, JSArray path, JSArray additions) throws Exception {
        return (JSObject) appendPackBatchScanned(tree, path, additions)[0];
    }

    // Same as appendPackBatch, and also hands back the scan of the verified pack so a migration does not read the whole pack again.
    private Object[] appendPackBatchScanned(Uri tree, JSArray path, JSArray additions) throws Exception {
        if (additions.length() == 0) return new Object[] { new JSObject().put("success", true).put("appended", 0), null };
        java.util.HashMap<String, Long> crcByKey = new java.util.HashMap<>();
        Uri directory = getOrCreateDir(tree, jsArrayToStringArray(path));
        Uri packUri = getOrCreateFile(tree, directory, "art.pack", "application/octet-stream");
        byte[] current = readOptionalDocument(packUri); PackScan scan = scanPack(current, true);
        if (scan.validBytes < current.length) {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(packUri, "wt")) {
                if (out == null) throw new IOException("Could not truncate a damaged pack tail");
                out.write(current, 0, scan.validBytes);
            }
        }
        java.util.ArrayList<byte[]> records = new java.util.ArrayList<>(); long appendBytes = 0;
        java.util.ArrayList<JSONObject> rows = new java.util.ArrayList<>();
        for (int index = 0; index < additions.length(); index++) {
            JSONObject entry = additions.getJSONObject(index);
            String key = entry.getString("key"), sig = entry.getString("sig"), mime = entry.optString("mime", "application/octet-stream"), kind = entry.optString("kind", "other");
            byte[] data = Base64.decode(entry.getString("base64Content"), Base64.DEFAULT), record = encodePackRecord(key, sig, mime, kind, entry, data);
            long recordCrc = Integer.toUnsignedLong(ByteBuffer.wrap(record, record.length - 4, 4).order(ByteOrder.LITTLE_ENDIAN).getInt());
            JSONObject previous = scan.entries.optJSONObject(key);
            if (previous != null && previous.optString("sig").equals(sig) && previous.optLong("crc32", -1) == recordCrc) continue;
            records.add(record); appendBytes += record.length; crcByKey.put(key, recordCrc);
            rows.add(entry);
        }
        if (!records.isEmpty()) {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(packUri, scan.validBytes == 0 ? "wt" : "wa")) {
                if (out == null) throw new IOException("Could not open art.pack for append");
                for (byte[] record : records) out.write(record);
                out.flush();
            }
        }
        byte[] written = readOptionalDocument(packUri); PackScan verified = scanPack(written, false);
        java.util.LinkedHashMap<String, JSONObject> expectedByKey = new java.util.LinkedHashMap<>();
        for (JSONObject entry : rows) expectedByKey.put(entry.getString("key"), entry);
        for (JSONObject entry : expectedByKey.values()) {
            String key = entry.getString("key"); JSONObject actual = verified.entries.optJSONObject(key);
            long expectedCrc = crcByKey.getOrDefault(key, -2L);
            if (actual == null || !actual.optString("sig").equals(entry.getString("sig")) || actual.optLong("crc32", -1) != expectedCrc) {
                throw new IOException("Appended pack record failed signature/checksum verification: " + key);
            }
        }
        PackCompaction compaction = compactPackIfNeeded(tree, directory, packUri, written, verified);
        packUri = compaction.packUri; written = compaction.packBytes; verified = compaction.scan;
        Uri indexUri = getOrCreateFile(tree, directory, "art.index", "application/json");
        byte[] index = new JSONObject().put("version", 1).put("entries", verified.entries).toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream out = getContext().getContentResolver().openOutputStream(indexUri, "wt")) {
            if (out == null) throw new IOException("Could not write art.index");
            out.write(index); out.flush();
        }
        if (!validPackIndex(readOptionalDocument(indexUri), verified.entries)) throw new IOException("Published art.index verification failed");
        if (compaction.previousUri != null) {
            try { deleteDocumentClearing(compaction.previousUri); } catch (Exception ignored) {}
        }
        return new Object[] { new JSObject().put("success", true).put("appended", records.size()).put("packBytes", written.length).put("indexEntries", verified.entries.length()).put("appendBytes", appendBytes), verified };
    }

    private static final class PackCompaction {
        final Uri packUri, previousUri;
        final byte[] packBytes;
        final PackScan scan;
        PackCompaction(Uri packUri, Uri previousUri, byte[] packBytes, PackScan scan) {
            this.packUri = packUri; this.previousUri = previousUri; this.packBytes = packBytes; this.scan = scan;
        }
    }

    private PackCompaction compactPackIfNeeded(Uri tree, Uri directory, Uri packUri, byte[] packBytes, PackScan scan) throws Exception {
        long liveBytes = 0;
        java.util.ArrayList<JSONObject> live = new java.util.ArrayList<>();
        java.util.Iterator<String> keys = scan.entries.keys();
        while (keys.hasNext()) {
            JSONObject row = scan.entries.getJSONObject(keys.next());
            long start = row.getLong("offset"), dataOffset = row.getLong("dataOffset"), length = row.getLong("length"), end = dataOffset + length + 4L;
            if (start < 0 || end > packBytes.length || end <= start) throw new IOException("Invalid live SPK1 record range");
            liveBytes += end - start; live.add(row);
        }
        long deadBytes = packBytes.length - liveBytes;
        if (deadBytes <= 8L * 1024 * 1024 || deadBytes * 3 <= packBytes.length) return new PackCompaction(packUri, null, packBytes, scan);
        if (liveBytes > Integer.MAX_VALUE) throw new IOException("Live SPK1 records exceed the supported pack size");
        live.sort(java.util.Comparator.comparingLong(row -> row.optLong("offset")));
        ByteArrayOutputStream compact = new ByteArrayOutputStream((int) liveBytes);
        for (JSONObject row : live) {
            int start = row.getInt("offset");
            long recordEnd = row.getLong("dataOffset") + row.getLong("length") + 4L;
            if (recordEnd > Integer.MAX_VALUE) throw new IOException("SPK1 record exceeds the supported pack size");
            int end = (int) recordEnd;
            compact.write(packBytes, start, end - start);
        }
        byte[] compactBytes = compact.toByteArray(); PackScan compactScan = scanPack(compactBytes, false);
        if (compactScan.entries.length() != scan.entries.length()) throw new IOException("Compacted SPK1 entry count mismatch");
        Uri tempUri = getOrCreateFile(tree, directory, "art.pack.tmp", "application/octet-stream");
        try (OutputStream out = getContext().getContentResolver().openOutputStream(tempUri, "wt")) {
            if (out == null) throw new IOException("Could not write compacted art.pack.tmp");
            out.write(compactBytes); out.flush();
        }
        byte[] checkedBytes = readOptionalDocument(tempUri); PackScan checked = scanPack(checkedBytes, false);
        if (checked.entries.length() != scan.entries.length()) throw new IOException("Compacted SPK1 verification failed");
        Uri stalePrevious = findChildDocument(tree, directory, "art.pack.previous");
        if (stalePrevious != null) deleteDocumentClearing(stalePrevious);
        Uri previous = DocumentsContract.renameDocument(getContext().getContentResolver(), packUri, "art.pack.previous");
        if (previous == null) throw new IOException("Could not preserve the old artwork pack during compaction");
        Uri published;
        try {
            published = DocumentsContract.renameDocument(getContext().getContentResolver(), tempUri, "art.pack");
            if (published == null) throw new IOException("Could not publish compacted art.pack");
        } catch (Exception error) {
            try { DocumentsContract.renameDocument(getContext().getContentResolver(), previous, "art.pack"); } catch (Exception ignored) {}
            throw error;
        }
        return new PackCompaction(published, previous, checkedBytes, checked);
    }

    private static final class PackScan {
        final JSONObject entries; final int validBytes;
        PackScan(JSONObject entries, int validBytes) { this.entries = entries; this.validBytes = validBytes; }
    }

    private byte[] readOptionalDocument(Uri uri) throws IOException {
        if (uri == null) return new byte[0];
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(); byte[] chunk = new byte[32768];
        InputStream stream = getContext().getContentResolver().openInputStream(uri);
        if (stream == null) throw new IOException("Could not open artwork document");
        try (InputStream in = stream) { int count; while ((count = in.read(chunk)) != -1) buffer.write(chunk, 0, count); }
        return buffer.toByteArray();
    }

    private byte[] readOptionalDocumentBounded(Uri uri, int maxBytes) throws IOException {
        if (uri == null) return new byte[0];
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(Math.min(maxBytes, 256 * 1024)); byte[] chunk = new byte[32768];
        InputStream stream = getContext().getContentResolver().openInputStream(uri);
        if (stream == null) throw new IOException("Could not open artwork document");
        try (InputStream in = stream) {
            int count;
            while ((count = in.read(chunk)) != -1) {
                if (buffer.size() + count > maxBytes) throw new IOException("Legacy artwork exceeds 16 MiB migration limit");
                buffer.write(chunk, 0, count);
            }
        }
        return buffer.toByteArray();
    }

    private byte[] encodePackRecord(String key, String sig, String mime, String kind, JSONObject source, byte[] data) throws Exception {
        JSONObject header = new JSONObject().put("key", key).put("sig", sig).put("mime", mime).put("kind", kind);
        if (source.has("season")) header.put("season", source.get("season"));
        if (source.has("number")) header.put("number", source.get("number"));
        byte[] headerBytes = header.toString().getBytes(StandardCharsets.UTF_8);
        ByteBuffer buffer = ByteBuffer.allocate(16 + headerBytes.length + data.length).order(ByteOrder.LITTLE_ENDIAN);
        buffer.put(new byte[]{0x53, 0x50, 0x4b, 0x31}).putInt(headerBytes.length).put(headerBytes).putInt(data.length).put(data);
        CRC32 crc = new CRC32(); crc.update(buffer.array(), 0, buffer.position()); buffer.putInt((int) crc.getValue());
        return buffer.array();
    }

    private PackScan scanPack(byte[] bytes, boolean allowTruncatedTail) throws Exception {
        JSONObject entries = new JSONObject(); int offset = 0;
        ByteBuffer input = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        while (offset < bytes.length) {
            int start = offset;
            if (bytes.length - offset < 8) { if (allowTruncatedTail) break; throw new IOException("Truncated SPK1 record"); }
            if (bytes[offset] != 0x53 || bytes[offset + 1] != 0x50 || bytes[offset + 2] != 0x4b || bytes[offset + 3] != 0x31) throw new IOException("Invalid SPK1 magic at " + offset);
            int headerLength = input.getInt(offset + 4), headerStart = offset + 8, dataLengthOffset = headerStart + headerLength;
            if (headerLength < 2 || headerLength > 1024 * 1024 || dataLengthOffset + 4 > bytes.length) { if (allowTruncatedTail) break; throw new IOException("Invalid SPK1 header length"); }
            JSONObject header = new JSONObject(new String(bytes, headerStart, headerLength, StandardCharsets.UTF_8));
            String key = header.optString("key"), sig = header.optString("sig");
            int length = input.getInt(dataLengthOffset), dataOffset = dataLengthOffset + 4, end = dataOffset + length + 4;
            if (key.isEmpty() || sig.isEmpty() || length < 0 || end < dataOffset || end > bytes.length) { if (allowTruncatedTail && end > bytes.length) break; throw new IOException("Invalid SPK1 record metadata"); }
            CRC32 crc = new CRC32(); crc.update(bytes, start, end - start - 4);
            long saved = Integer.toUnsignedLong(input.getInt(end - 4));
            if (crc.getValue() != saved) throw new IOException("SPK1 checksum mismatch for " + key);
            header.put("offset", start).put("dataOffset", dataOffset).put("length", length).put("crc32", saved);
            entries.put(key, header); offset = end;
        }
        return new PackScan(entries, offset);
    }

    private boolean validPackIndex(byte[] bytes, JSONObject scanned) {
        try {
            JSONObject wrapper = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            JSONObject saved = wrapper.optJSONObject("entries");
            if (wrapper.optInt("version") != 1 || saved == null) return false;
            if (saved.length() != scanned.length()) return false;
            java.util.Iterator<String> keys = scanned.keys();
            while (keys.hasNext()) { String key = keys.next(); if (saved.optJSONObject(key) == null || saved.optJSONObject(key).optLong("offset", -1) != scanned.optJSONObject(key).optLong("offset", -2)) return false; }
            return true;
        } catch (Exception ignored) { return false; }
    }

    private JSONObject parsePackIndex(byte[] bytes) {
        try {
            JSONObject wrapper = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            return wrapper.optInt("version") == 1 ? wrapper.optJSONObject("entries") : null;
        }
        catch (Exception ignored) { return new JSONObject(); }
    }

    private boolean isCompletePackIndex(JSONObject index, ParcelFileDescriptor descriptor) {
        try {
            java.io.FileDescriptor fd = descriptor.getFileDescriptor();
            long packLength = Os.lseek(fd, 0, OsConstants.SEEK_END), maxEnd = 0;
            java.util.Iterator<String> keys = index.keys();
            while (keys.hasNext()) {
                JSONObject row = index.optJSONObject(keys.next());
                if (row == null) return false;
                long offset = row.getLong("offset"), dataOffset = row.getLong("dataOffset");
                int length = row.getInt("length");
                if (offset < 0 || dataOffset < offset || length < 0) return false;
                maxEnd = Math.max(maxEnd, dataOffset + length + 4L);
            }
            return maxEnd == packLength;
        } catch (Exception ignored) { return false; }
    }

    private JSArray readPackRowsBySeek(ParcelFileDescriptor descriptor, JSONObject index, JSArray keys) throws Exception {
        JSArray output = new JSArray();
        for (int position = 0; position < keys.length(); position++) {
            String key = keys.getString(position); JSONObject indexed = index.optJSONObject(key);
            if (indexed == null) continue;
            long offset = indexed.getLong("offset"), dataOffset = indexed.getLong("dataOffset");
            int length = indexed.getInt("length"), recordLength = checkedPackRecordLength(offset, dataOffset, length);
            byte[] recordBytes = readDescriptorRange(descriptor, offset, recordLength);
            PackScan recordScan = scanPack(recordBytes, false);
            JSONObject record = recordScan.entries.optJSONObject(key);
            if (record == null || !record.optString("sig").equals(indexed.optString("sig"))) throw new IOException("Pack index mismatch for " + key);
            byte[] data = java.util.Arrays.copyOfRange(recordBytes, record.getInt("dataOffset"), record.getInt("dataOffset") + record.getInt("length"));
            JSObject value = new JSObject(); value.put("key", key); value.put("sig", record.optString("sig"));
            value.put("mime", record.optString("mime", "application/octet-stream")); value.put("kind", record.optString("kind", "other"));
            value.put("base64Content", Base64.encodeToString(data, Base64.NO_WRAP)); output.put(value);
        }
        return output;
    }

    private JSArray readPackRowsFromBytes(byte[] pack, JSONObject index, JSArray keys) throws Exception {
        JSArray output = new JSArray();
        for (int position = 0; position < keys.length(); position++) {
            String key = keys.getString(position); JSONObject row = index.optJSONObject(key);
            if (row == null) continue;
            int start = row.getInt("dataOffset"), length = row.getInt("length");
            byte[] data = java.util.Arrays.copyOfRange(pack, start, start + length);
            JSObject value = new JSObject(); value.put("key", key); value.put("sig", row.optString("sig"));
            value.put("mime", row.optString("mime", "application/octet-stream")); value.put("kind", row.optString("kind", "other"));
            value.put("base64Content", Base64.encodeToString(data, Base64.NO_WRAP)); output.put(value);
        }
        return output;
    }

    private byte[] readDescriptorRange(ParcelFileDescriptor descriptor, long offset, int length) throws Exception {
        if (offset < 0 || length < 0 || length > 64 * 1024 * 1024) throw new IOException("Invalid SPK1 image size");
        byte[] bytes = new byte[length]; FileDescriptor fd = descriptor.getFileDescriptor();
        Os.lseek(fd, offset, OsConstants.SEEK_SET); int read = 0;
        while (read < length) { int count = Os.read(fd, bytes, read, length - read); if (count <= 0) throw new IOException("Short read from SPK1 record"); read += count; }
        return bytes;
    }

    private int checkedPackRecordLength(long offset, long dataOffset, int dataLength) throws IOException {
        long recordLength = dataOffset - offset + dataLength + 4L;
        if (offset < 0 || dataOffset < offset || dataLength < 0 || recordLength < 0 || recordLength > 64L * 1024 * 1024) {
            throw new IOException("Invalid SPK1 record range");
        }
        return (int) recordLength;
    }

    @PluginMethod
    public void listFiles(PluginCall call) {
        storageExecutor.execute(() -> doListFiles(call));
    }

    private void doListFiles(PluginCall call) {
        String treeUriStr = call.getString("uri");
        if (treeUriStr == null) {
            call.reject("Missing 'uri' parameter");
            return;
        }

        try {
            Uri treeUri = Uri.parse(treeUriStr);
            String documentId;
            try {
                documentId = DocumentsContract.getDocumentId(treeUri);
            } catch (IllegalArgumentException treeRootUri) {
                // A picked SAF tree URI has no /document/<id> segment; its tree ID is
                // the directory to list. Nested URIs have both segments and use their
                // document ID so listing screenmark-db does not list the selected root.
                documentId = DocumentsContract.getTreeDocumentId(treeUri);
            }
            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(
                treeUri,
                documentId
            );

            JSObject result = new JSObject();
            com.getcapacitor.JSArray files = new com.getcapacitor.JSArray();

            Cursor cursor = getContext().getContentResolver().query(
                childrenUri,
                new String[] {
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED
                },
                null, null, null
            );

            if (cursor != null) {
                while (cursor.moveToNext()) {
                String docId = cursor.getString(0);
                String name = cursor.getString(1);
                Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);

                JSObject file = new JSObject();
                file.put("name", name);
                file.put("uri", docUri.toString());
                if (!cursor.isNull(2)) file.put("size", cursor.getLong(2));
                if (!cursor.isNull(3)) file.put("lastModified", cursor.getLong(3));
                files.put(file);
                }
                cursor.close();
            }

            result.put("files", files);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to list files: " + e.getMessage(), e);
        }
    }

    // Deletes a single file by its own document URI. Used only for rotating old
    // auto-backup archives — never called on a folder, so this can't cascade into
    // deleting screenmark-db/ or any of its contents.
    @PluginMethod
    public void deleteFile(PluginCall call) {
        storageExecutor.execute(() -> doDeleteFile(call));
    }

    private void doDeleteFile(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("Missing 'uri' parameter");
            return;
        }

        try {
            Uri uri = Uri.parse(uriStr);
            boolean deleted = deleteDocumentClearing(uri);
            JSObject result = new JSObject();
            result.put("success", deleted);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to delete file: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void hasPersistedFolder(PluginCall call) {
        storageExecutor.execute(() -> doHasPersistedFolder(call));
    }

    @PluginMethod
    public void rememberFolder(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null || uri.isEmpty()) {
            call.reject("Missing folder URI");
            return;
        }
        getContext().getSharedPreferences("screenmark_backup_location", android.content.Context.MODE_PRIVATE)
            .edit().putString("uri", uri).apply();
        call.resolve(new JSObject().put("success", true));
    }

    @PluginMethod
    public void getRememberedFolder(PluginCall call) {
        String uri = getContext().getSharedPreferences("screenmark_backup_location", android.content.Context.MODE_PRIVATE)
            .getString("uri", "");
        call.resolve(new JSObject().put("uri", uri));
    }

    private void doHasPersistedFolder(PluginCall call) {
        String treeUriStr = call.getString("uri");
        boolean valid = false;

        if (treeUriStr != null && !treeUriStr.isEmpty()) {
            try {
                Uri treeUri = Uri.parse(treeUriStr);
                for (android.content.UriPermission perm : getContext().getContentResolver().getPersistedUriPermissions()) {
                    if (perm.getUri().equals(treeUri) && perm.isWritePermission()) {
                        Uri rootUri = DocumentsContract.buildDocumentUriUsingTree(
                            treeUri,
                            DocumentsContract.getTreeDocumentId(treeUri)
                        );
                        try (Cursor cursor = getContext().getContentResolver().query(
                            rootUri,
                            new String[] {
                                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                                DocumentsContract.Document.COLUMN_MIME_TYPE
                            },
                            null, null, null
                        )) {
                            if (cursor != null && cursor.moveToFirst()) {
                                String mimeType = cursor.getString(1);
                                boolean isDirectory = DocumentsContract.Document.MIME_TYPE_DIR.equals(mimeType);
                                // Some SAF providers report zero flags for a writable
                                // tree. The persisted write grant is the authoritative
                                // permission; querying the directory proves the location
                                // is still reachable.
                                valid = isDirectory;
                            }
                        }
                        break;
                    }
                }
            } catch (Exception ignored) {
                // A revoked grant, removed SD card, or unavailable cloud provider
                // is reported to JavaScript as an invalid storage location.
                valid = false;
            }
        }

        JSObject result = new JSObject();
        result.put("valid", valid);
        call.resolve(result);
    }

    // One listing of a folder as name -> document id, so a loop over many files does not list the folder once per file.
    private java.util.Map<String, String> listChildIds(Uri treeUri, Uri parentDocUri) {
        java.util.HashMap<String, String> map = new java.util.HashMap<>();
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, DocumentsContract.getDocumentId(parentDocUri));
        Cursor cursor = getContext().getContentResolver().query(childrenUri, new String[] { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null);
        if (cursor != null) {
            while (cursor.moveToNext()) map.put(cursor.getString(1), cursor.getString(0));
            cursor.close();
        }
        return map;
    }

    private Uri findChildDocument(Uri treeUri, Uri parentDocUri, String childName) {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(
            treeUri,
            DocumentsContract.getDocumentId(parentDocUri)
        );

        Cursor cursor = getContext().getContentResolver().query(
            childrenUri,
            new String[] {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME
            },
            null, null, null
        );

        Uri found = null;
        if (cursor != null) {
            while (cursor.moveToNext()) {
                String docId = cursor.getString(0);
                String name = cursor.getString(1);
                // The document provider appends .json to files created with the application/json type, so the pack
                // index created as "art.index" is listed as "art.index.json". Match both so it is found, not recreated.
                if (childName.equals(name) || ("art.index".equals(childName) && "art.index.json".equals(name))) {
                    found = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                    break;
                }
            }
            cursor.close();
        }
        return found;
    }

    // Resolves dirPath (e.g. ["screenmark-db", "series", "cobra_kai"]) under the tree root,
    // creating any missing folder along the way. Each segment requires its own SAF
    // round-trip since there is no path-based lookup or recursive mkdir in DocumentsContract.
    // Folder URIs already resolved, keyed by tree + path prefix. Resolving a path lists every parent folder (the games folder holds
    // about a thousand entries), and this used to repeat for each file touched, which made artwork work take minutes per title on slow
    // storage. Entries expire quickly and are all dropped whenever a document is deleted.
    private static final long DIR_CACHE_TTL_MS = 120000L;
    private final java.util.Map<String, Object[]> dirCache = new java.util.concurrent.ConcurrentHashMap<>();

    private boolean deleteDocumentClearing(Uri uri) throws java.io.FileNotFoundException {
        dirCache.clear();
        return DocumentsContract.deleteDocument(getContext().getContentResolver(), uri);
    }

    private Uri getOrCreateDir(Uri treeUri, String[] pathSegments) throws Exception {
        String base = treeUri.toString() + "\u0000";
        long now = System.currentTimeMillis();
        Uri currentDir = DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri));
        int start = 0;
        for (int length = pathSegments.length; length > 0; length--) {
            Object[] hit = dirCache.get(base + String.join("\u0001", java.util.Arrays.copyOfRange(pathSegments, 0, length)));
            if (hit != null && now - (Long) hit[1] < DIR_CACHE_TTL_MS) { currentDir = (Uri) hit[0]; start = length; break; }
        }
        for (int index = start; index < pathSegments.length; index++) {
            String segment = pathSegments[index];
            Uri existing = findChildDocument(treeUri, currentDir, segment);
            if (existing != null) {
                currentDir = existing;
            } else {
                Uri created = DocumentsContract.createDocument(
                    getContext().getContentResolver(),
                    currentDir,
                    DocumentsContract.Document.MIME_TYPE_DIR,
                    segment
                );
                if (created == null) {
                    throw new Exception("Failed to create folder: " + segment);
                }
                currentDir = created;
            }
            dirCache.put(base + String.join("\u0001", java.util.Arrays.copyOfRange(pathSegments, 0, index + 1)), new Object[] { currentDir, System.currentTimeMillis() });
        }
        return currentDir;
    }

    private Uri getOrCreateFile(Uri treeUri, Uri parentDirUri, String fileName, String mimeType) throws Exception {
        Uri existing = findChildDocument(treeUri, parentDirUri, fileName);
        if (existing != null) return existing;

        Uri created = DocumentsContract.createDocument(
            getContext().getContentResolver(),
            parentDirUri,
            mimeType,
            fileName
        );
        if (created == null) {
            throw new Exception("Failed to create file: " + fileName);
        }
        return created;
    }

    // Writes textContent to <root>/<dirPath...>/<fileName>, creating any missing folders.
    // Used by the screenmark-db/ category/item folder-tree mirror.
    @PluginMethod
    public void writeNestedFile(PluginCall call) {
        storageExecutor.execute(() -> doWriteNestedFile(call));
    }

    private void doWriteNestedFile(PluginCall call) {
        String treeUriStr = call.getString("uri");
        JSArray dirPathArr = call.getArray("dirPath");
        String fileName = call.getString("fileName");
        String content = call.getString("content");

        if (treeUriStr == null || dirPathArr == null || fileName == null || content == null) {
            call.reject("Missing 'uri', 'dirPath', 'fileName', or 'content' parameter");
            return;
        }

        try {
            Uri treeUri = Uri.parse(treeUriStr);
            String[] dirPath = jsArrayToStringArray(dirPathArr);
            Uri dirUri = getOrCreateDir(treeUri, dirPath);
            Uri fileUri = getOrCreateFile(treeUri, dirUri, fileName, "application/json");

            OutputStream stream = getContext().getContentResolver().openOutputStream(fileUri, "wt");
            if (stream == null) throw new Exception("Failed to open file for writing");
            try (OutputStream out = stream) { out.write(content.getBytes(StandardCharsets.UTF_8)); }

            JSObject result = new JSObject();
            result.put("success", true);
            result.put("uri", fileUri.toString());
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to write nested file: " + e.getMessage(), e);
        }
    }

    // Writes base64Content (decoded to raw bytes) to <root>/<dirPath...>/<fileName>.
    // Used for .thumbnail files in the screenmark-db/ folder-tree mirror.
    // ---- Streamed file writes (large library database) -------------------------------------------------------------------
    // The portable database is written title by title instead of as one giant string: open, write chunks, close. Everything runs on
    // the single storage thread, so chunks arrive in order and never interleave with other folder writes.
    private final java.util.HashMap<String, OutputStream> folderStreams = new java.util.HashMap<>();
    private final java.util.HashMap<String, InputStream> folderReadStreams = new java.util.HashMap<>();

    @PluginMethod
    public void openFolderReadStream(PluginCall call) {
        storageExecutor.execute(() -> {
            try {
                String uri = call.getString("uri"), id = call.getString("id");
                if (uri == null || id == null) throw new Exception("Missing 'uri' or 'id'");
                InputStream input = getContext().getContentResolver().openInputStream(Uri.parse(uri));
                if (input == null) throw new Exception("Failed to open file for streaming");
                synchronized (folderReadStreams) {
                    InputStream old = folderReadStreams.put(id, input);
                    if (old != null) try { old.close(); } catch (Exception ignored) {}
                }
                call.resolve();
            } catch (Exception e) { call.reject("Could not open the file stream: " + e.getMessage(), e); }
        });
    }

    @PluginMethod
    public void readFolderStream(PluginCall call) {
        storageExecutor.execute(() -> {
            try {
                String id = call.getString("id");
                int length = Math.max(1024, Math.min(512 * 1024, call.getInt("length", 256 * 1024)));
                InputStream input; synchronized (folderReadStreams) { input = folderReadStreams.get(id); }
                if (input == null) throw new Exception("No open file stream");
                byte[] bytes = new byte[length];
                int total = 0;
                while (total < length) {
                    int read = input.read(bytes, total, length - total);
                    if (read < 0) break;
                    total += read;
                }
                JSObject result = new JSObject();
                result.put("base64Content", Base64.encodeToString(total == length ? bytes : java.util.Arrays.copyOf(bytes, total), Base64.NO_WRAP));
                result.put("bytesRead", total);
                result.put("done", total < length);
                call.resolve(result);
            } catch (Exception e) { closeFolderReadStreamQuietly(call.getString("id")); call.reject("File stream read failed: " + e.getMessage(), e); }
        });
    }

    @PluginMethod
    public void closeFolderReadStream(PluginCall call) {
        storageExecutor.execute(() -> {
            String id = call.getString("id");
            InputStream input; synchronized (folderReadStreams) { input = folderReadStreams.remove(id); }
            try { if (input != null) input.close(); call.resolve(); }
            catch (Exception e) { call.reject("Could not close the file stream: " + e.getMessage(), e); }
        });
    }

    private void closeFolderReadStreamQuietly(String id) {
        InputStream input; synchronized (folderReadStreams) { input = folderReadStreams.remove(id); }
        if (input != null) try { input.close(); } catch (Exception ignored) {}
    }

    @PluginMethod
    public void openFolderStream(PluginCall call) {
        storageExecutor.execute(() -> {
            try {
                String treeUriStr = call.getString("uri"), fileName = call.getString("fileName"), id = call.getString("id");
                if (treeUriStr == null || fileName == null || id == null) { call.reject("Missing 'uri', 'fileName' or 'id'"); return; }
                Uri treeUri = Uri.parse(treeUriStr);
                JSArray dirPathArr = call.getArray("dirPath");
                Uri dirUri = dirPathArr != null && dirPathArr.length() > 0
                    ? getOrCreateDir(treeUri, jsArrayToStringArray(dirPathArr))
                    : DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri));
                Uri fileUri = getOrCreateFile(treeUri, dirUri, fileName, "application/json");
                OutputStream stream = getContext().getContentResolver().openOutputStream(fileUri, "wt");
                if (stream == null) throw new Exception("Failed to open file for writing");
                synchronized (folderStreams) { OutputStream old = folderStreams.put(id, new java.io.BufferedOutputStream(stream, 64 * 1024)); if (old != null) { try { old.close(); } catch (Exception ignored) {} } }
                call.resolve();
            } catch (Exception e) { call.reject("Could not open the file for streaming: " + e.getMessage(), e); }
        });
    }

    @PluginMethod
    public void writeFolderStream(PluginCall call) {
        storageExecutor.execute(() -> {
            try {
                String id = call.getString("id"), content = call.getString("content");
                OutputStream stream; synchronized (folderStreams) { stream = folderStreams.get(id); }
                if (stream == null) throw new Exception("No open stream");
                if (content != null) stream.write(content.getBytes(StandardCharsets.UTF_8));
                call.resolve();
            } catch (Exception e) { closeFolderStreamQuietly(call.getString("id")); call.reject("Stream write failed: " + e.getMessage(), e); }
        });
    }

    @PluginMethod
    public void closeFolderStream(PluginCall call) {
        storageExecutor.execute(() -> {
            try {
                String id = call.getString("id");
                OutputStream stream; synchronized (folderStreams) { stream = folderStreams.remove(id); }
                if (stream != null) { stream.flush(); stream.close(); }
                call.resolve();
            } catch (Exception e) { call.reject("Could not finish the file: " + e.getMessage(), e); }
        });
    }

    @PluginMethod
    public void renameFolderFile(PluginCall call) {
        storageExecutor.execute(() -> {
            Uri previous = null;
            try {
                String treeUriStr = call.getString("uri"), fromName = call.getString("fromName"), toName = call.getString("toName");
                if (treeUriStr == null || fromName == null || toName == null) throw new Exception("Missing folder or file name");
                Uri treeUri = Uri.parse(treeUriStr);
                JSArray dirPath = call.getArray("dirPath");
                Uri directory = dirPath != null && dirPath.length() > 0
                    ? getOrCreateDir(treeUri, jsArrayToStringArray(dirPath))
                    : DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri));
                Uri source = findChildDocument(treeUri, directory, fromName);
                if (source == null) throw new Exception("Temporary database file is missing");
                Uri old = findChildDocument(treeUri, directory, toName);
                String previousName = toName + ".previous";
                Uri stalePrevious = findChildDocument(treeUri, directory, previousName);
                if (stalePrevious != null) deleteDocumentClearing(stalePrevious);
                if (old != null) {
                    previous = DocumentsContract.renameDocument(getContext().getContentResolver(), old, previousName);
                    if (previous == null) throw new Exception("Could not preserve the previous database");
                }
                Uri renamed = DocumentsContract.renameDocument(getContext().getContentResolver(), source, toName);
                if (renamed == null) throw new Exception("Could not publish the completed database");
                if (previous != null) deleteDocumentClearing(previous);
                call.resolve();
            } catch (Exception e) {
                try {
                    if (previous != null) {
                        Uri treeUri = Uri.parse(call.getString("uri"));
                        JSArray dirPath = call.getArray("dirPath");
                        Uri directory = dirPath != null && dirPath.length() > 0
                            ? getOrCreateDir(treeUri, jsArrayToStringArray(dirPath))
                            : DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri));
                        Uri target = findChildDocument(treeUri, directory, call.getString("toName"));
                        if (target == null) DocumentsContract.renameDocument(getContext().getContentResolver(), previous, call.getString("toName"));
                    }
                } catch (Exception ignored) {}
                call.reject("Could not publish the completed database: " + e.getMessage(), e);
            }
        });
    }

    private void closeFolderStreamQuietly(String id) {
        OutputStream stream; synchronized (folderStreams) { stream = folderStreams.remove(id); }
        if (stream != null) { try { stream.close(); } catch (Exception ignored) {} }
    }


    @PluginMethod
    public void writeNestedBinaryFile(PluginCall call) {
        storageExecutor.execute(() -> doWriteNestedBinaryFile(call));
    }

    private void doWriteNestedBinaryFile(PluginCall call) {
        String treeUriStr = call.getString("uri");
        JSArray dirPathArr = call.getArray("dirPath");
        String fileName = call.getString("fileName");
        String base64Content = call.getString("base64Content");

        if (treeUriStr == null || dirPathArr == null || fileName == null || base64Content == null) {
            call.reject("Missing 'uri', 'dirPath', 'fileName', or 'base64Content' parameter");
            return;
        }

        try {
            Uri treeUri = Uri.parse(treeUriStr);
            String[] dirPath = jsArrayToStringArray(dirPathArr);
            Uri dirUri = getOrCreateDir(treeUri, dirPath);
            Uri fileUri = getOrCreateFile(treeUri, dirUri, fileName, "application/octet-stream");

            byte[] bytes = Base64.decode(base64Content, Base64.DEFAULT);

            OutputStream stream = getContext().getContentResolver().openOutputStream(fileUri, "wt");
            if (stream == null) throw new Exception("Failed to open file for writing");
            try (OutputStream out = stream) { out.write(bytes); }

            JSObject result = new JSObject();
            result.put("success", true);
            result.put("uri", fileUri.toString());
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to write nested binary file: " + e.getMessage(), e);
        }
    }

    private String[] jsArrayToStringArray(JSArray arr) throws Exception {
        java.util.List<Object> list = arr.toList();
        String[] out = new String[list.size()];
        for (int i = 0; i < list.size(); i++) {
            out[i] = String.valueOf(list.get(i));
        }
        return out;
    }

    // Recursively archives everything under <root>/<sourceDirPath...> (i.e. screenmark-db/)
    // into a POSIX tar, and writes it as <root>/<tarFileName> — a sibling of the
    // source folder, not inside it. Walking + tarring natively avoids round-tripping
    // every file's bytes through the JS bridge twice (once to read, once to re-write).
    @PluginMethod
    public void exportTarArchive(PluginCall call) {
        storageExecutor.execute(() -> doExportTarArchive(call));
    }

    // Reads both the legacy root-level database.json entry and the current
    // screenmark-db/database.json entry. SAF stream reading stays off the UI thread.
    @PluginMethod
    public void readTarEntry(PluginCall call) {
        storageExecutor.execute(() -> doReadTarEntry(call));
    }

    private void doReadTarEntry(PluginCall call) {
        String uriStr = call.getString("uri");
        String requested = call.getString("entryName");
        if (uriStr == null || requested == null) {
            call.reject("Missing 'uri' or 'entryName' parameter");
            return;
        }
        try (InputStream raw = getContext().getContentResolver().openInputStream(Uri.parse(uriStr))) {
            if (raw == null) throw new IOException("Failed to open archive");
            try (TarArchiveInputStream tar = new TarArchiveInputStream(raw)) {
                TarArchiveEntry entry;
                while ((entry = tar.getNextTarEntry()) != null) {
                    String name = entry.getName();
                    boolean databaseAlias = requested.endsWith("_database.json") && name.endsWith("/database.json");
                    if (!entry.isDirectory() && (requested.equals(name) ||
                        ("database.json".equals(requested) && name.endsWith("/database.json")) || databaseAlias)) {
                        // Avoid unbounded allocation from a damaged or malicious archive.
                        final int maxBytes = 256 * 1024 * 1024;
                        if (entry.getSize() < 0 || entry.getSize() > maxBytes) {
                            throw new IOException("Archive database entry is too large");
                        }
                        ByteArrayOutputStream bytes = new ByteArrayOutputStream(
                            (int) Math.min(entry.getSize(), 1024 * 1024));
                        byte[] chunk = new byte[8192];
                        int count;
                        while ((count = tar.read(chunk)) != -1) {
                            if (bytes.size() + count > maxBytes) throw new IOException("Archive database entry is too large");
                            bytes.write(chunk, 0, count);
                        }
                        JSObject result = new JSObject();
                        result.put("content", bytes.toString("UTF-8"));
                        call.resolve(result);
                        return;
                    }
                }
            }
            call.reject("Database entry was not found in the archive");
        } catch (Exception e) {
            call.reject("Failed to read TAR archive: " + e.getMessage(), e);
        }
    }

    private void doExportTarArchive(PluginCall call) {
        String treeUriStr = call.getString("uri");
        JSArray sourceDirPathArr = call.getArray("sourceDirPath");
        String tarFileName = call.getString("tarFileName");

        if (treeUriStr == null || sourceDirPathArr == null || tarFileName == null) {
            call.reject("Missing 'uri', 'sourceDirPath', or 'tarFileName' parameter");
            return;
        }

        try {
            Uri treeUri = Uri.parse(treeUriStr);
            String[] sourceDirPath = jsArrayToStringArray(sourceDirPathArr);
            String extraJsonFileName = call.getString("extraJsonFileName");
            Uri sourceDirUri = getOrCreateDir(treeUri, sourceDirPath);
            String rootFolderName = sourceDirPath[sourceDirPath.length - 1];

            Uri rootDir = DocumentsContract.buildDocumentUriUsingTree(
                treeUri,
                DocumentsContract.getTreeDocumentId(treeUri)
            );
            Uri tarUri = getOrCreateFile(treeUri, rootDir, tarFileName, "application/x-tar");

            OutputStream stream = getContext().getContentResolver().openOutputStream(tarUri, "wt");
            if (stream == null) throw new Exception("Failed to open tar file for writing");
            try (TarArchiveOutputStream tar = new TarArchiveOutputStream(stream, "UTF-8")) {
                tar.setLongFileMode(TarArchiveOutputStream.LONGFILE_POSIX);
                tar.setBigNumberMode(TarArchiveOutputStream.BIGNUMBER_POSIX);
                tar.setAddPaxHeadersForNonAsciiNames(true);
                // Keep the historical root entry so old restore clients continue
                // to work; its source is the already-written folder database, not
                // a large duplicate JSON string passed over the JS bridge.
                Uri databaseUri = findChildDocument(treeUri, sourceDirUri, "database.json");
                if (databaseUri != null && extraJsonFileName != null) {
                    addFileToTar(treeUri, databaseUri, extraJsonFileName, tar);
                }
                addDirToTar(treeUri, sourceDirUri, rootFolderName, tar);
                tar.finish();
            }

            JSObject result = new JSObject();
            result.put("success", true);
            result.put("uri", tarUri.toString());
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to export tar archive: " + e.getMessage(), e);
        }
    }

    private void addDirToTar(Uri treeUri, Uri dirUri, String archivePathPrefix, TarArchiveOutputStream tar) throws Exception {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(
            treeUri,
            DocumentsContract.getDocumentId(dirUri)
        );

        Cursor cursor = getContext().getContentResolver().query(
            childrenUri,
            new String[] {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE
            },
            null, null, null
        );

        if (cursor == null) return;

        try (Cursor rows = cursor) {
            while (rows.moveToNext()) {
                String docId = rows.getString(0);
                String name = rows.getString(1);
                String mimeType = rows.getString(2);
                Uri childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                String archivePath = archivePathPrefix + "/" + name;

                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mimeType)) {
                    addDirToTar(treeUri, childUri, archivePath, tar);
                } else {
                    addFileToTar(treeUri, childUri, archivePath, tar);
                }
            }
        }
    }

    private void addFileToTar(Uri treeUri, Uri fileUri, String archivePath, TarArchiveOutputStream tar) throws Exception {
        long size = queryDocumentSize(treeUri, fileUri);
        File staged = null;
        if (size < 0) {
            // SAF usually reports file sizes. If a cloud provider does not, stage
            // one file at a time so TAR can still write a known-size entry without
            // retaining the library or file contents in heap memory.
            staged = File.createTempFile("screenmark-tar-", ".part", getContext().getCacheDir());
            try (InputStream in = getContext().getContentResolver().openInputStream(fileUri);
                 OutputStream out = new FileOutputStream(staged)) {
                if (in == null) throw new IOException("Failed to open backup item");
                size = copy(in, out);
            }
        }
        try {
            TarArchiveEntry entry = new TarArchiveEntry(archivePath);
            entry.setSize(size);
            tar.putArchiveEntry(entry);
            try (InputStream in = staged == null
                    ? getContext().getContentResolver().openInputStream(fileUri)
                    : new FileInputStream(staged)) {
                if (in == null) throw new IOException("Failed to open backup item");
                long copied = copy(in, tar);
                if (copied != size) throw new IOException("Backup item changed while it was being archived");
            }
            tar.closeArchiveEntry();
        } finally {
            if (staged != null && staged.exists()) staged.delete();
        }
    }

    private long queryDocumentSize(Uri treeUri, Uri fileUri) {
        try (Cursor cursor = getContext().getContentResolver().query(fileUri,
                new String[] { DocumentsContract.Document.COLUMN_SIZE }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return cursor.getLong(0);
        } catch (Exception ignored) {}
        return -1;
    }

    private long copy(InputStream in, OutputStream out) throws IOException {
        byte[] chunk = new byte[32 * 1024];
        long total = 0;
        int count;
        while ((count = in.read(chunk)) != -1) {
            out.write(chunk, 0, count);
            total += count;
        }
        return total;
    }

}
