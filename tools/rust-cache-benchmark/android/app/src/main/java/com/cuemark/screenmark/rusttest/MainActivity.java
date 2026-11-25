package com.cuemark.screenmark.rusttest;

import android.app.Activity;
import android.os.Bundle;
import android.os.Debug;
import android.os.Process;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    static { System.loadLibrary("screenmark_rust_cache"); }
    private long handle;
    private TextView result;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        handle = CacheBridge.cacheCreate(24L * 1024 * 1024, 8L * 1024 * 1024);
        LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setPadding(28, 36, 28, 28);
        TextView title = new TextView(this); title.setText("ScreenMark · Rust cache MVP"); title.setTextSize(23); title.setGravity(Gravity.CENTER_VERTICAL);
        TextView description = new TextView(this); description.setText("Offline synthetic workload: 1,200 poster blobs (48 KiB each), 80 detail records (128 KiB each), repeated 8 times. Rust byte limits: 24 MiB images + 8 MiB details."); description.setTextSize(15); description.setPadding(0, 14, 0, 20);
        Button run = new Button(this); run.setText("Run cache benchmark");
        result = new TextView(this); result.setTextSize(14); result.setPadding(0, 20, 0, 0);
        run.setOnClickListener(v -> runSamples(false));
        Button stress = new Button(this); stress.setText("Run hot-set benchmark");
        stress.setOnClickListener(v -> runSamples(true));
        root.addView(title); root.addView(description); root.addView(run); root.addView(stress); root.addView(result);
        ScrollView scroll = new ScrollView(this); scroll.addView(root); setContentView(scroll);
    }
    private void runSamples(boolean hot) {
        StringBuilder report = new StringBuilder(hot ? "Five hot-set samples\n\n" : "Five normal samples\n\n");
        for (int i = 0; i < 5; i++) {
            report.append("Sample ").append(i + 1).append("\n").append(CacheBridge.runWorkload(handle, 1200, 48 * 1024, 80, 128 * 1024, 8, hot));
            Runtime runtime = Runtime.getRuntime();
            report.append("\nDalvik used: ").append(runtime.totalMemory() - runtime.freeMemory()).append(" bytes; native heap allocated: ").append(Debug.getNativeHeapAllocatedSize()).append(" bytes\n\n");
        }
        result.setText(report.toString());
    }
    @Override protected void onDestroy() { if (handle != 0) CacheBridge.cacheDestroy(handle); super.onDestroy(); }
}
