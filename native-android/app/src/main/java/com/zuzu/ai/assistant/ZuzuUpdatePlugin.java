package com.zuzu.ai.assistant;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * In-app update: downloads the new APK straight from the GitHub release and opens the Android installer.
 */
@CapacitorPlugin(name = "ZuzuUpdate")
public class ZuzuUpdatePlugin extends Plugin {

    private volatile boolean cancelled = false;
    private volatile boolean running = false;

    private File apkFile() {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, "zuzu-update.apk");
    }

    private boolean canInstall() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return getContext().getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    @PluginMethod
    public void getInstallInfo(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            Context ctx = getContext();
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            ret.put("versionName", pi.versionName == null ? "" : pi.versionName);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
            ret.put("versionCode", code);
        } catch (Exception e) {
            ret.put("versionName", "");
            ret.put("versionCode", 0);
        }
        ret.put("canInstall", canInstall());
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName()));
            } else {
                intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open settings: " + e.getMessage());
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    @PluginMethod
    public void installDownloaded(PluginCall call) {
        File f = apkFile();
        if (!f.exists() || f.length() == 0) {
            call.reject("No downloaded update found");
            return;
        }
        if (!canInstall()) {
            JSObject r = new JSObject();
            r.put("started", false);
            r.put("needsPermission", true);
            call.resolve(r);
            return;
        }
        launchInstaller(f);
        JSObject r = new JSObject();
        r.put("started", true);
        call.resolve(r);
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String url = call.getString("url", "");
        final String sha256 = call.getString("sha256", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Invalid download address");
            return;
        }
        if (running) {
            call.reject("A download is already running");
            return;
        }
        cancelled = false;
        running = true;
        JSObject started = new JSObject();
        started.put("started", true);
        call.resolve(started);

        new Thread(() -> runDownload(url, sha256 == null ? "" : sha256.trim().toLowerCase()), "zuzu-update-download").start();
    }

    private void emitProgress(long done, long total) {
        JSObject o = new JSObject();
        o.put("downloaded", done);
        o.put("total", total);
        o.put("percent", total > 0 ? (int) Math.min(100, (done * 100L) / total) : 0);
        notifyListeners("updateProgress", o);
    }

    private void emitDone(boolean ok, String error, boolean needsPermission) {
        JSObject o = new JSObject();
        o.put("ok", ok);
        o.put("error", error == null ? "" : error);
        o.put("needsPermission", needsPermission);
        notifyListeners("updateDone", o);
    }

    private void runDownload(String urlStr, String expectedSha) {
        File out = apkFile();
        File tmp = new File(out.getParentFile(), "zuzu-update.part");
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "ZuzuAI-Updater");
            int code = conn.getResponseCode();
            if (code / 100 != 2) {
                emitDone(false, "Download failed (HTTP " + code + ")", false);
                return;
            }
            long total = conn.getContentLengthLong();
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            long done = 0;
            long lastEmit = 0;
            try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(tmp)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (cancelled) {
                        fos.close();
                        tmp.delete();
                        emitDone(false, "cancelled", false);
                        return;
                    }
                    fos.write(buf, 0, n);
                    md.update(buf, 0, n);
                    done += n;
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 150) {
                        lastEmit = now;
                        emitProgress(done, total);
                    }
                }
                fos.flush();
            }
            emitProgress(done, total > 0 ? total : done);

            if (!expectedSha.isEmpty()) {
                StringBuilder sb = new StringBuilder();
                for (byte b : md.digest()) sb.append(String.format("%02x", b));
                if (!sb.toString().equalsIgnoreCase(expectedSha)) {
                    tmp.delete();
                    emitDone(false, "The downloaded file is damaged (checksum mismatch). Please try again.", false);
                    return;
                }
            }
            if (out.exists()) out.delete();
            if (!tmp.renameTo(out)) {
                emitDone(false, "Could not save the update file", false);
                return;
            }

            if (!canInstall()) {
                emitDone(true, "", true);
                return;
            }
            launchInstaller(out);
            emitDone(true, "", false);
        } catch (Exception e) {
            tmp.delete();
            emitDone(false, e.getMessage() == null ? "Download failed" : e.getMessage(), false);
        } finally {
            running = false;
            if (conn != null) conn.disconnect();
        }
    }

    private void launchInstaller(File apk) {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                Context ctx = getContext();
                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".zuzuupdate", apk);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception e) {
                emitDone(false, "Could not open the installer: " + e.getMessage(), false);
            }
        });
    }
}
