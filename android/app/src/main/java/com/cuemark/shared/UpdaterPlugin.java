package com.cuemark.shared;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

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

/** Downloads a release APK of this app from GitHub and hands it to Android's installer. */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    private static final String RELEASES = "https://github.com/N-Jangra/%s/releases/download/";
    private final AtomicBoolean busy = new AtomicBoolean(false);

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

    private File download(String url) throws IOException {
        File folder = new File(getContext().getCacheDir(), "updates");
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("no space for the download");
        File target = new File(folder, "update.apk");
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(30000);
        try {
            if (connection.getResponseCode() != 200) throw new IOException("GitHub answered with " + connection.getResponseCode());
            long total = connection.getContentLength(), done = 0;
            int shown = -1;
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(target)) {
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
        return target;
    }

    /** Android checks the signature itself and refuses an APK that was signed by someone else. */
    private void install(File apk) {
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }
}
