package com.mernondna.rpg25d;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.os.Build;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** Exports recent Android exit records for the game's own process on request. */
public final class StartupReport {
    private static final int TRACE_LIMIT = 512 * 1024;
    private static final String STAGE_PREFIX = "Leighneron: ";

    private StartupReport() {}

    public static void mark(Context context, String stage) {
        if (Build.VERSION.SDK_INT < 30) return;
        byte[] summary = (STAGE_PREFIX + stage).getBytes(StandardCharsets.UTF_8);
        if (summary.length <= 128) context.getSystemService(ActivityManager.class).setProcessStateSummary(summary);
    }

    public static String collect(Context context) throws JSONException {
        String packageName = context.getPackageName();
        JSONArray exits = new JSONArray();
        JSONObject report = new JSONObject().put("package", packageName)
                .put("androidSdk", Build.VERSION.SDK_INT).put("deviceModel", Build.MODEL)
                .put("exits", exits);
        if (Build.VERSION.SDK_INT < 30) return report.toString(2);

        ActivityManager manager = context.getSystemService(ActivityManager.class);
        boolean traceIncluded = false;
        for (ApplicationExitInfo info : manager.getHistoricalProcessExitReasons(packageName, 0, 8)) {
            if (!packageName.equals(info.getProcessName())) continue;
            int reason = info.getReason();
            if (reason == ApplicationExitInfo.REASON_PACKAGE_UPDATED ||
                    reason == ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE) continue;
            JSONObject exit = new JSONObject().put("timeMillis", info.getTimestamp())
                    .put("reason", reason).put("status", info.getStatus())
                    .put("description", info.getDescription()).put("pssKiB", info.getPss());
            byte[] summary = info.getProcessStateSummary();
            if (summary != null) {
                String stage = new String(summary, StandardCharsets.UTF_8);
                if (stage.startsWith(STAGE_PREFIX)) exit.put("startupStage", stage.substring(STAGE_PREFIX.length()));
            }
            if (!traceIncluded && reason == ApplicationExitInfo.REASON_CRASH_NATIVE) {
                traceIncluded = addTrace(info, exit);
            }
            exits.put(exit);
        }
        return report.toString(2);
    }

    private static boolean addTrace(ApplicationExitInfo info, JSONObject exit) throws JSONException {
        try (InputStream trace = info.getTraceInputStream()) {
            if (trace == null) return false;
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int count;
            while (bytes.size() < TRACE_LIMIT &&
                    (count = trace.read(buffer, 0, Math.min(buffer.length, TRACE_LIMIT - bytes.size()))) > 0) {
                bytes.write(buffer, 0, count);
            }
            if (bytes.size() == 0) return false;
            exit.put("nativeTrace", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP));
            exit.put("traceTruncated", bytes.size() == TRACE_LIMIT && trace.read() != -1);
            return true;
        } catch (IOException | RuntimeException unavailable) {
            return false;
        }
    }
}
