package com.cuemark.shared;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.TextPaint;
import android.text.TextUtils;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Home-screen widget: a status ring, the titles in progress and a six-month chart, drawn from what
 * the web app last published. Tapping it opens the app.
 */
public class CompanionWidget extends AppWidgetProvider {
    private static final int TEXT = 0xFFF8FAFC, MUTED = 0xFF94A3B8, TRACK = 0x22FFFFFF, ACCENT = 0xFF2DD4BF;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) render(context, manager, id);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        render(context, manager, id);
    }

    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : manager.getAppWidgetIds(new ComponentName(context, CompanionWidget.class))) render(context, manager, id);
    }

    private static void render(Context context, AppWidgetManager manager, int id) {
        String pkg = context.getPackageName();
        // Resources are looked up by name so this file is identical in both apps.
        int layout = context.getResources().getIdentifier("companion_widget", "layout", pkg);
        int image = context.getResources().getIdentifier("companion_widget_image", "id", pkg);
        int root = context.getResources().getIdentifier("companion_widget_root", "id", pkg);
        Bundle options = manager.getAppWidgetOptions(id);
        // Portrait size is the narrowest width with the tallest height the launcher reports.
        int width = clamp(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), 250, 180, 420);
        int height = clamp(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT), 180, 110, 480);
        // Capped so the bitmap stays well inside the widget memory limit.
        float scale = Math.min(context.getResources().getDisplayMetrics().density, 2.5f);

        String name = context.getApplicationInfo().loadLabel(context.getPackageManager()).toString();
        JSONObject data = null;
        try { data = new JSONObject(context.getSharedPreferences(CompanionPlugin.PREFS, Context.MODE_PRIVATE).getString("widgetData", "")); }
        catch (Exception ignored) { }
        // Nothing from the library is shown on the home screen while the app lock is on.
        boolean locked = AppLock.isEnabled(context);

        Bitmap bitmap = Bitmap.createBitmap(Math.round(width * scale), Math.round(height * scale), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.scale(scale, scale);
        draw(canvas, width, height, name, data, locked);

        RemoteViews views = new RemoteViews(pkg, layout);
        views.setImageViewBitmap(image, bitmap);
        String spoken = locked ? name + ". Locked." : data == null ? name : data.optString("title") + ". " + data.optString("body");
        views.setContentDescription(image, spoken);
        Intent open = context.getPackageManager().getLaunchIntentForPackage(pkg);
        views.setOnClickPendingIntent(root, PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        manager.updateAppWidget(id, views);
    }

    private static int clamp(int value, int fallback, int min, int max) {
        return Math.max(min, Math.min(max, value > 0 ? value : fallback));
    }

    private static void draw(Canvas canvas, float width, float height, String name, JSONObject data, boolean locked) {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new LinearGradient(0, 0, width, height, 0xFF1B2233, 0xFF0B0F17, Shader.TileMode.CLAMP));
        canvas.drawRoundRect(new RectF(0, 0, width, height), 22, 22, paint);
        paint.setShader(null);

        float pad = 14;
        if (locked || data == null) {
            float cx = width / 2, cy = height / 2;
            if (locked) {
                paint.setColor(ACCENT);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(3);
                canvas.drawArc(new RectF(cx - 9, cy - 32, cx + 9, cy - 8), 180, 180, false, paint);
                paint.setStyle(Paint.Style.FILL);
                canvas.drawRoundRect(new RectF(cx - 15, cy - 20, cx + 15, cy + 2), 5, 5, paint);
            }
            centered(canvas, name, cx, cy + 22, 14, TEXT, true);
            centered(canvas, locked ? "Locked. Open the app to see your list." : "Open the app to fill this widget.", cx, cy + 40, 11, MUTED, false);
            return;
        }

        // Header
        text(canvas, name.toUpperCase(), pad, pad + 9, 10, ACCENT, true, width - pad * 2);
        text(canvas, data.optString("title"), pad, pad + 27, 15, TEXT, true, width - pad * 2);
        float y = pad + 38;

        boolean tall = height >= 250;
        // Status ring with its legend
        JSONArray segments = data.optJSONArray("segments");
        if (height >= 170 && segments != null) {
            boolean narrow = width < 230;
            float size = narrow ? 58 : 70, thick = narrow ? 7 : 9, type = narrow ? 10 : 11;
            RectF ring = new RectF(pad + thick / 2, y + thick / 2, pad + size - thick / 2, y + size - thick / 2);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(thick);
            paint.setColor(TRACK);
            canvas.drawOval(ring, paint);
            float total = Math.max(1, data.optInt("total"));
            float from = -90;
            for (int i = 0; i < segments.length(); i++) {
                JSONObject segment = segments.optJSONObject(i);
                float sweep = 360 * segment.optInt("value") / total;
                paint.setColor(color(segment.optString("color")));
                canvas.drawArc(ring, from, Math.max(0.5f, sweep - (segments.length() > 1 ? 2 : 0)), false, paint);
                from += sweep;
            }
            paint.setStyle(Paint.Style.FILL);
            centered(canvas, String.valueOf(data.optInt("total")), pad + size / 2, y + size / 2 + 3, narrow ? 14 : 16, TEXT, true);
            centered(canvas, data.optString("totalLabel"), pad + size / 2, y + size / 2 + 15, 8, MUTED, false);
            float lx = pad + size + (narrow ? 9 : 14), ly = y + 9;
            for (int i = 0; i < segments.length() && i < 5; i++, ly += narrow ? 12 : 14) {
                JSONObject segment = segments.optJSONObject(i);
                paint.setColor(color(segment.optString("color")));
                canvas.drawCircle(lx + 3, ly - 3.5f, 3.5f, paint);
                String count = String.valueOf(segment.optInt("value"));
                text(canvas, segment.optString("label"), lx + 10, ly, type, MUTED, false, width - lx - 10 - pad - measure(count, type) - 4);
                right(canvas, count, width - pad, ly, type, TEXT);
            }
            y += size + (narrow ? 8 : 12);
        }

        // Titles in progress, each with its progress bar
        float chart = tall && data.optJSONArray("months") != null ? Math.min(92, height * 0.27f) : 0;
        float bottom = height - pad - chart - (chart > 0 ? 8 : 0);
        JSONArray rows = data.optJSONArray("rows");
        if (rows == null || rows.length() == 0) {
            if (y + 12 <= bottom) text(canvas, data.optString("empty"), pad, y + 11, 12, MUTED, false, width - pad * 2);
        } else {
            for (int i = 0; i < rows.length() && y + 19 <= bottom; i++, y += 25) {
                JSONObject row = rows.optJSONObject(i);
                String detail = row.optString("detail");
                float used = detail.isEmpty() ? 0 : measure(detail, 10) + 8;
                text(canvas, row.optString("title"), pad, y + 11, 12, TEXT, false, width - pad * 2 - used);
                if (!detail.isEmpty()) right(canvas, detail, width - pad, y + 11, 10, MUTED);
                float progress = (float) row.optDouble("progress", -1);
                // A title with no goal has no progress to show.
                if (progress >= 0) {
                    paint.setColor(TRACK);
                    canvas.drawRoundRect(new RectF(pad, y + 16, width - pad, y + 19), 1.5f, 1.5f, paint);
                }
                if (progress > 0) {
                    paint.setColor(ACCENT);
                    canvas.drawRoundRect(new RectF(pad, y + 16, pad + (width - pad * 2) * progress, y + 19), 1.5f, 1.5f, paint);
                }
            }
        }

        // Added per month
        if (chart > 0) {
            JSONArray months = data.optJSONArray("months");
            float top = height - pad - chart;
            text(canvas, "ADDED, LAST 6 MONTHS", pad, top + 8, 8, MUTED, true, width - pad * 2);
            int peak = 1;
            for (int i = 0; i < months.length(); i++) peak = Math.max(peak, months.optJSONObject(i).optInt("value"));
            float slot = (width - pad * 2) / Math.max(1, months.length());
            float base = height - pad - 11, room = base - top - 22;
            for (int i = 0; i < months.length(); i++) {
                JSONObject month = months.optJSONObject(i);
                int value = month.optInt("value");
                float cx = pad + slot * i + slot / 2, bar = Math.max(3, room * value / peak);
                paint.setColor(value == 0 ? TRACK : i == months.length() - 1 ? ACCENT : 0xFF8B7CF6);
                canvas.drawRoundRect(new RectF(cx - 8, base - bar, cx + 8, base), 4, 4, paint);
                if (value > 0) centered(canvas, String.valueOf(value), cx, base - bar - 3, 8, TEXT, true);
                centered(canvas, month.optString("label"), cx, height - pad + 1, 8, MUTED, false);
            }
        }
    }

    private static int color(String hex) {
        try { return android.graphics.Color.parseColor(hex); } catch (Exception ignored) { return MUTED; }
    }

    private static TextPaint textPaint(float size, int color, boolean bold) {
        TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        paint.setTextSize(size);
        paint.setColor(color);
        paint.setTypeface(Typeface.create("sans-serif", bold ? Typeface.BOLD : Typeface.NORMAL));
        return paint;
    }

    private static float measure(String value, float size) {
        return textPaint(size, TEXT, false).measureText(value);
    }

    private static void text(Canvas canvas, String value, float x, float y, float size, int color, boolean bold, float room) {
        TextPaint paint = textPaint(size, color, bold);
        canvas.drawText(TextUtils.ellipsize(value, paint, Math.max(0, room), TextUtils.TruncateAt.END).toString(), x, y, paint);
    }

    private static void right(Canvas canvas, String value, float x, float y, float size, int color) {
        TextPaint paint = textPaint(size, color, false);
        paint.setTextAlign(Paint.Align.RIGHT);
        canvas.drawText(value, x, y, paint);
    }

    private static void centered(Canvas canvas, String value, float x, float y, float size, int color, boolean bold) {
        TextPaint paint = textPaint(size, color, bold);
        paint.setTextAlign(Paint.Align.CENTER);
        canvas.drawText(value, x, y, paint);
    }
}
