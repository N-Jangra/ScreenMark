package com.cuemark.shared;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;

import androidx.annotation.RequiresApi;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Downloads a release APK of this app from GitHub and hands it to Android's installer. */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    private static final String RELEASES = "https://github.com/N-Jangra/%s/releases/download/";
    private final AtomicBoolean busy = new AtomicBoolean(false);

    private interface NameTest { boolean test(String name); }

    private static final String APK_TYPE = "application/vnd.android.package-archive";

    @Override
    public void load() {
        new Thread(() -> {
            try {
                removeInstalledDownloads();
            } catch (Exception ignored) {
                // Leftover downloads are harmless; the next start tries again.
            }
        }).start();
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url", "");
        String repo = getContext().getPackageName().contains("savepoint") ? "SavePoint" : "ScreenMark";
        if (!url.startsWith(String.format(RELEASES, repo)) || !url.endsWith(".apk")) {
            call.reject("That download is not a release of this app.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(settings);
            call.reject("Allow this app to install updates, then tap the button again.");
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            call.reject("A download is already running.");
            return;
        }
        new Thread(() -> {
            try {
                install(download(url));
                call.resolve();
            } catch (Exception error) {
                call.reject("The download failed: " + error.getMessage());
            } finally {
                busy.set(false);
            }
        }).start();
    }

    /** Saves the APK in Downloads. Before Android 10 that needs a storage permission, so the app's cache is used there. */
    private Uri download(String url) throws IOException {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            File folder = new File(getContext().getCacheDir(), "updates");
            if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("no space for the download");
            File target = new File(folder, "update.apk");
            try (OutputStream out = new FileOutputStream(target)) {
                copy(url, out);
            }
            return FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", target);
        }
        ContentResolver resolver = getContext().getContentResolver();
        String name = Uri.parse(url).getLastPathSegment();
        removeDownloads(name::equals);
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, APK_TYPE);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri target = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (target == null) throw new IOException("could not create the file in Downloads");
        boolean complete = false;
        try {
            try (OutputStream out = resolver.openOutputStream(target)) {
                if (out == null) throw new IOException("could not write to Downloads");
                copy(url, out);
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(target, done, null, null);
            complete = true;
            return target;
        } finally {
            if (!complete) resolver.delete(target, null, null);
        }
    }

    private void copy(String url, OutputStream out) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(30000);
        try {
            if (connection.getResponseCode() != 200) throw new IOException("GitHub answered with " + connection.getResponseCode());
            long total = connection.getContentLength(), done = 0;
            int shown = -1;
            try (InputStream in = connection.getInputStream()) {
                byte[] buffer = new byte[65536];
                for (int read; (read = in.read(buffer)) != -1; ) {
                    out.write(buffer, 0, read);
                    done += read;
                    int percent = total > 0 ? (int) (done * 100 / total) : 0;
                    if (percent != shown) {
                        shown = percent;
                        notifyListeners("downloadProgress", new JSObject().put("percent", percent));
                    }
                }
            }
            if (total > 0 && done != total) throw new IOException("the file arrived incomplete");
        } finally {
            connection.disconnect();
        }
    }

    /** Once a version is installed, its downloaded APK is no longer needed. */
    private void removeInstalledDownloads() throws PackageManager.NameNotFoundException {
        PackageManager manager = getContext().getPackageManager();
        PackageInfo installed = manager.getPackageInfo(getContext().getPackageName(), 0);
        File cached = new File(getContext().getCacheDir(), "updates/update.apk");
        if (cached.isFile()) {
            PackageInfo info = manager.getPackageArchiveInfo(cached.getPath(), 0);
            if (info == null || info.versionCode <= installed.versionCode) cached.delete();
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        Pattern release = Pattern.compile((getContext().getPackageName().contains("savepoint") ? "savepoint" : "screenmark")
                + "-(\\d+(?:\\.\\d+)*)-release(?: \\(\\d+\\))?\\.apk");
        removeDownloads(name -> {
            Matcher match = release.matcher(name);
            return match.matches() && !isNewer(match.group(1), installed.versionName);
        });
    }

    private static boolean isNewer(String candidate, String current) {
        String[] a = candidate.split("\\."), b = String.valueOf(current).split("[^0-9]+");
        for (int i = 0; i < Math.max(a.length, b.length); i++) {
            int left = i < a.length ? Integer.parseInt(a[i]) : 0;
            int right = i < b.length && !b[i].isEmpty() ? Integer.parseInt(b[i]) : 0;
            if (left != right) return left > right;
        }
        return false;
    }

    /** Deletes matching files from Downloads, only ones this app put there. */
    @RequiresApi(Build.VERSION_CODES.Q)
    private void removeDownloads(NameTest wanted) {
        ContentResolver resolver = getContext().getContentResolver();
        String[] columns = { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME };
        String mine = MediaStore.MediaColumns.OWNER_PACKAGE_NAME + "=?";
        try (Cursor rows = resolver.query(MediaStore.Downloads.EXTERNAL_CONTENT_URI, columns, mine, new String[] { getContext().getPackageName() }, null)) {
            while (rows != null && rows.moveToNext()) {
                if (rows.getString(1) != null && wanted.test(rows.getString(1))) {
                    resolver.delete(ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, rows.getLong(0)), null, null);
                }
            }
        }
    }

    /** Android checks the signature itself and refuses an APK that was signed by someone else. */
    private void install(Uri apk) {
        Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(apk, APK_TYPE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }
}
