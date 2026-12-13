package com.zuzu.ai.assistant;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

/**
 * Android-compliant Foreground Service (FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
 * for Zuzu AI Live Screen Share.
 * Captures scaled JPEG screen frames on demand only while the user explicitly keeps
 * screen sharing active, and displays a persistent notification with an instant Stop action.
 */
public class ZuzuScreenShareService extends Service {

    public static final String ACTION_START = "com.zuzu.ai.assistant.action.START_SCREEN_SHARE";
    public static final String ACTION_STOP = "com.zuzu.ai.assistant.action.STOP_SCREEN_SHARE";

    private static final String CHANNEL_ID = "zuzu_screen_share_channel";
    private static final int NOTIFICATION_ID = 3842;
    private static final long MIN_FRAME_INTERVAL_MS = 850L;
    private static final int MAX_CAPTURE_DIMENSION_PX = 720;

    public static volatile boolean isSharingActive = false;
    private static volatile String latestFrameBase64 = "";
    private static volatile long latestFrameTimestampMs = 0L;
    private static volatile int captureWidth = 0;
    private static volatile int captureHeight = 0;
    private static volatile ZuzuScreenShareService activeInstance = null;

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private volatile long lastEncodedMs = 0L;

    public static String getLatestFrameBase64() {
        return latestFrameBase64 != null ? latestFrameBase64 : "";
    }

    public static long getLatestFrameTimestampMs() {
        return latestFrameTimestampMs;
    }

    public static int getCaptureWidth() {
        return captureWidth;
    }

    public static int getCaptureHeight() {
        return captureHeight;
    }

    public static void stopFromPlugin(Context ctx) {
        isSharingActive = false;
        latestFrameBase64 = "";
        latestFrameTimestampMs = 0L;
        captureWidth = 0;
        captureHeight = 0;

        ZuzuScreenShareService inst = activeInstance;
        if (inst != null) {
            inst.mainHandler.post(() -> {
                inst.cleanupProjection();
                inst.stopForegroundCompat();
                inst.stopSelf();
            });
            return;
        }
        if (ctx != null) {
            try {
                ctx.stopService(new Intent(ctx, ZuzuScreenShareService.class));
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;

        if (ACTION_STOP.equals(action)) {
            isSharingActive = false;
            latestFrameBase64 = "";
            latestFrameTimestampMs = 0L;
            captureWidth = 0;
            captureHeight = 0;
            cleanupProjection();
            ZuzuNativeBridgePlugin.notifyScreenShareState(false, "stopped_by_notification");
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        // Android 14+ requires startForeground(FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        // BEFORE calling MediaProjectionManager.getMediaProjection().
        if (!startForegroundCompat()) {
            cleanupProjection();
            isSharingActive = false;
            ZuzuNativeBridgePlugin.notifyScreenShareState(false, "foreground_service_failed");
            stopSelf();
            return START_NOT_STICKY;
        }

        if (intent == null) {
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        int resultCode = intent.getIntExtra("resultCode", Activity.RESULT_CANCELED);
        Intent resultData;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            resultData = intent.getParcelableExtra("resultData", Intent.class);
        } else {
            @SuppressWarnings("deprecation")
            Intent legacyExtra = intent.getParcelableExtra("resultData");
            resultData = legacyExtra;
        }

        if (resultCode != Activity.RESULT_OK || resultData == null) {
            cleanupProjection();
            isSharingActive = false;
            ZuzuNativeBridgePlugin.notifyScreenShareState(false, "invalid_projection_result");
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        cleanupProjection();
        MediaProjectionManager projectionManager =
                (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (projectionManager == null) {
            isSharingActive = false;
            ZuzuNativeBridgePlugin.notifyScreenShareState(false, "projection_service_unavailable");
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        try {
            mediaProjection = projectionManager.getMediaProjection(resultCode, resultData);
        } catch (Exception e) {
            mediaProjection = null;
        }

        if (mediaProjection == null) {
            isSharingActive = false;
            ZuzuNativeBridgePlugin.notifyScreenShareState(false, "projection_null");
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        mediaProjection.registerCallback(new MediaProjection.Callback() {
            @Override
            public void onStop() {
                mainHandler.post(() -> {
                    boolean wasActive = isSharingActive;
                    isSharingActive = false;
                    latestFrameBase64 = "";
                    latestFrameTimestampMs = 0L;
                    captureWidth = 0;
                    captureHeight = 0;
                    cleanupProjection();
                    if (wasActive) {
                        ZuzuNativeBridgePlugin.notifyScreenShareState(false, "stopped_by_system");
                    }
                    stopForegroundCompat();
                    stopSelf();
                });
            }
        }, mainHandler);

        startVirtualDisplayCapture();
        return START_NOT_STICKY;
    }

    private void startVirtualDisplayCapture() {
        DisplayMetrics metrics = new DisplayMetrics();
        WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        if (wm != null) {
            @SuppressWarnings("deprecation")
            android.view.Display display = wm.getDefaultDisplay();
            if (display != null) {
                @SuppressWarnings("deprecation")
                DisplayMetrics tmp = metrics;
                display.getRealMetrics(tmp);
            }
        }

        int rawW = metrics.widthPixels > 0 ? metrics.widthPixels : 1080;
        int rawH = metrics.heightPixels > 0 ? metrics.heightPixels : 1920;
        int densityDpi = metrics.densityDpi > 0 ? metrics.densityDpi : 320;

        float scale = 1.0f;
        int maxSide = Math.max(rawW, rawH);
        if (maxSide > MAX_CAPTURE_DIMENSION_PX) {
            scale = (float) MAX_CAPTURE_DIMENSION_PX / (float) maxSide;
        }
        int targetW = Math.max(2, (Math.round(rawW * scale) / 2) * 2);
        int targetH = Math.max(2, (Math.round(rawH * scale) / 2) * 2);

        captureWidth = targetW;
        captureHeight = targetH;
        lastEncodedMs = 0L;

        captureThread = new HandlerThread("ZuzuScreenCapture");
        captureThread.start();
        captureHandler = new Handler(captureThread.getLooper());

        imageReader = ImageReader.newInstance(targetW, targetH, PixelFormat.RGBA_8888, 2);
        imageReader.setOnImageAvailableListener(reader -> {
            Image image = null;
            try {
                image = reader.acquireLatestImage();
                if (image == null || !isSharingActive) return;

                long now = System.currentTimeMillis();
                if (lastEncodedMs > 0L && (now - lastEncodedMs) < MIN_FRAME_INTERVAL_MS) {
                    return;
                }

                Image.Plane[] planes = image.getPlanes();
                if (planes == null || planes.length == 0) return;
                ByteBuffer buffer = planes[0].getBuffer();
                if (buffer == null) return;

                int pixelStride = planes[0].getPixelStride();
                int rowStride = planes[0].getRowStride();
                int rowPadding = rowStride - pixelStride * targetW;
                int paddedWidth = targetW + (pixelStride > 0 ? rowPadding / pixelStride : 0);

                Bitmap rawBitmap = Bitmap.createBitmap(paddedWidth, targetH, Bitmap.Config.ARGB_8888);
                rawBitmap.copyPixelsFromBuffer(buffer);

                Bitmap finalBitmap = rawBitmap;
                if (paddedWidth != targetW) {
                    finalBitmap = Bitmap.createBitmap(rawBitmap, 0, 0, targetW, targetH);
                    rawBitmap.recycle();
                }

                ByteArrayOutputStream jpegOut = new ByteArrayOutputStream();
                finalBitmap.compress(Bitmap.CompressFormat.JPEG, 72, jpegOut);
                finalBitmap.recycle();

                latestFrameBase64 = Base64.encodeToString(jpegOut.toByteArray(), Base64.NO_WRAP);
                latestFrameTimestampMs = now;
                lastEncodedMs = now;
            } catch (Exception ignored) {
            } finally {
                if (image != null) {
                    try {
                        image.close();
                    } catch (Exception ignored) {}
                }
            }
        }, captureHandler);

        virtualDisplay = mediaProjection.createVirtualDisplay(
                "ZuzuScreenShareDisplay",
                targetW,
                targetH,
                densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(),
                null,
                captureHandler
        );

        isSharingActive = true;
        ZuzuNativeBridgePlugin.notifyScreenShareState(true, "started");
    }

    private void cleanupProjection() {
        if (virtualDisplay != null) {
            try {
                virtualDisplay.release();
            } catch (Exception ignored) {}
            virtualDisplay = null;
        }
        if (imageReader != null) {
            try {
                imageReader.setOnImageAvailableListener(null, null);
                imageReader.close();
            } catch (Exception ignored) {}
            imageReader = null;
        }
        if (mediaProjection != null) {
            try {
                mediaProjection.stop();
            } catch (Exception ignored) {}
            mediaProjection = null;
        }
        if (captureThread != null) {
            try {
                captureThread.quitSafely();
            } catch (Exception ignored) {}
            captureThread = null;
            captureHandler = null;
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Zuzu Live Screen Share",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Shown while Zuzu AI is actively viewing your shared screen.");
            channel.setShowBadge(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private boolean startForegroundCompat() {
        try {
            Intent openAppIntent = new Intent(this, MainActivity.class);
            openAppIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent contentPending = PendingIntent.getActivity(this, 0, openAppIntent, pendingFlags);

            Intent stopIntent = new Intent(this, ZuzuScreenShareService.class);
            stopIntent.setAction(ACTION_STOP);
            PendingIntent stopPending = PendingIntent.getService(this, 1, stopIntent, pendingFlags);

            int iconRes = getApplicationInfo().icon != 0
                    ? getApplicationInfo().icon
                    : android.R.drawable.ic_menu_view;

            Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                    .setSmallIcon(iconRes)
                    .setContentTitle("Zuzu Screen Share Active")
                    .setContentText("Zuzu can see your screen while sharing is on. Tap Stop to end.")
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .setPriority(NotificationCompat.PRIORITY_LOW)
                    .setContentIntent(contentPending)
                    .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop Sharing", stopPending)
                    .build();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                @SuppressWarnings("deprecation")
                boolean remove = true;
                stopForeground(remove);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        isSharingActive = false;
        latestFrameBase64 = "";
        latestFrameTimestampMs = 0L;
        captureWidth = 0;
        captureHeight = 0;
        cleanupProjection();
        stopForegroundCompat();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
