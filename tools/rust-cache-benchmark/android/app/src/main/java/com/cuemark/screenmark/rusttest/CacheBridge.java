package com.cuemark.screenmark.rusttest;

import android.os.Debug;
import android.os.Process;
import org.json.JSONObject;

public final class CacheBridge {
    private CacheBridge() {}
    public static native long cacheCreate(long imageBudget, long detailBudget);
    public static native void cacheDestroy(long handle);
    public static native String runWorkload(long handle, int imageCount, int imageBytes, int details, int detailBytes, int rounds, boolean touchOldest);
}
