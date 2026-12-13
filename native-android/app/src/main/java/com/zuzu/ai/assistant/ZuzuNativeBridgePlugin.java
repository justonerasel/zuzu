package com.zuzu.ai.assistant;

import android.app.SearchManager;
import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;

import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Queue;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Capacitor Native Bridge for Zuzu AI.
 * Provides:
 * - Minimal, strictly justified runtime & system permissions
 * - Native Android SpeechRecognizer (Bangla bn-BD & English en-US) with session-ID isolation and PCM fallback capture
 * - Native Android TextToSpeech with queued cold-start & main-thread event safety
 * - Native app launcher, external URL opener, system settings, camera, media save/share, and reminder notifications
 */
@CapacitorPlugin(
        name = "ZuzuNative",
        permissions = {
                @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
                @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications"),
                @Permission(strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, alias = "location"),
                @Permission(strings = { Manifest.permission.READ_MEDIA_IMAGES }, alias = "media_images"),
                @Permission(strings = { Manifest.permission.READ_EXTERNAL_STORAGE }, alias = "storage"),
                @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera")
        }
)
public class ZuzuNativeBridgePlugin extends Plugin {

    private SpeechRecognizer speechRecognizer;
    private final Queue<String> pendingSpeechLocales = new ArrayDeque<>();
    private final AtomicBoolean isSpeechSessionActive = new AtomicBoolean(false);
    private final AtomicLong speechSessionCounter = new AtomicLong(0L);

    private final AtomicBoolean isNativeAudioCaptureActive = new AtomicBoolean(false);
    private Thread nativeAudioCaptureThread;
    private ByteArrayOutputStream nativePcmBuffer;
    private final Object pcmBufferLock = new Object();

    private TextToSpeech textToSpeech;
    private boolean ttsInitialized = false;
    private boolean ttsInitInProgress = false;
    private String pendingTtsText = null;
    private String pendingTtsLang = "en-US";
    private float pendingTtsRate = 1.0f;
    private float pendingTtsPitch = 1.0f;
    private PluginCall pendingTtsCall = null;
    private volatile String activeTtsUtteranceId = null;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    public void load() {
        super.load();
        mainHandler.post(this::ensureTtsInitializedAsync);
    }

    private void ensureTtsInitializedAsync() {
        if (textToSpeech != null || ttsInitInProgress) return;
        Context ctx = getContext();
        if (ctx == null) return;

        ttsInitInProgress = true;
        try {
            textToSpeech = new TextToSpeech(ctx, status -> mainHandler.post(() -> {
                ttsInitInProgress = false;
                if (status == TextToSpeech.SUCCESS && textToSpeech != null) {
                    ttsInitialized = true;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        textToSpeech.setAudioAttributes(
                                new AudioAttributes.Builder()
                                        .setUsage(AudioAttributes.USAGE_ASSISTANT)
                                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                        .build()
                        );
                    }
                    if (pendingTtsCall != null && pendingTtsText != null) {
                        PluginCall callToRun = pendingTtsCall;
                        String textToRun = pendingTtsText;
                        String langToRun = pendingTtsLang;
                        float rateToRun = pendingTtsRate;
                        float pitchToRun = pendingTtsPitch;
                        clearPendingTts();
                        performNativeSpeak(textToRun, langToRun, rateToRun, pitchToRun, callToRun);
                    }
                } else {
                    ttsInitialized = false;
                    textToSpeech = null;
                    if (pendingTtsCall != null) {
                        PluginCall callToFail = pendingTtsCall;
                        clearPendingTts();
                        callToFail.reject("Android TextToSpeech initialization failed.");
                    }
                }
            }));
        } catch (Exception e) {
            ttsInitInProgress = false;
            ttsInitialized = false;
            textToSpeech = null;
            if (pendingTtsCall != null) {
                PluginCall callToFail = pendingTtsCall;
                clearPendingTts();
                callToFail.reject("TextToSpeech initialization error: " + e.getMessage());
            }
        }
    }

    private void clearPendingTts() {
        pendingTtsCall = null;
        pendingTtsText = null;
    }

    @PluginMethod
    public void checkRecordAudioPermission(PluginCall call) {
        Context ctx = getContext();
        boolean granted = hasPerm(ctx, Manifest.permission.RECORD_AUDIO);
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("state", granted ? "granted" : resolveRuntimeState(ctx, Manifest.permission.RECORD_AUDIO));
        call.resolve(ret);
    }

    @PluginMethod
    public void checkAllNativePermissions(PluginCall call) {
        call.resolve(buildPermissionSnapshot());
    }

    private static final String PREFS_ASKED_PERMS = "zuzu_asked_perms_v1";

    private void markPermRequested(Context ctx, String permission) {
        if (ctx == null || permission == null) return;
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_ASKED_PERMS, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(permission, true).apply();
    }

    private String resolveRuntimeState(Context ctx, String permission) {
        if (hasPerm(ctx, permission)) {
            return "granted";
        }
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_ASKED_PERMS, Context.MODE_PRIVATE);
        boolean askedBefore = prefs.getBoolean(permission, false);
        if (askedBefore && getActivity() != null && !ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), permission)) {
            return "permanently_denied";
        }
        return "prompt";
    }

    private JSObject buildPermissionSnapshot() {
        Context ctx = getContext();
        JSObject res = new JSObject();

        // Microphone & Audio Routing
        res.put("microphone", resolveRuntimeState(ctx, Manifest.permission.RECORD_AUDIO));
        res.put("modify_audio", hasPerm(ctx, Manifest.permission.MODIFY_AUDIO_SETTINGS) ? "granted" : "prompt");

        // Network & Reminders (Manifest-level capabilities)
        res.put("internet", hasPerm(ctx, Manifest.permission.INTERNET) ? "granted" : "denied");
        res.put("access_network", hasPerm(ctx, Manifest.permission.ACCESS_NETWORK_STATE) ? "granted" : "denied");
        res.put("boot_completed", hasPerm(ctx, Manifest.permission.RECEIVE_BOOT_COMPLETED) ? "granted" : "denied");

        // Battery Optimization Exemption (Real OS PowerManager check)
        boolean ignoringBattery = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            ignoringBattery = pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        }
        res.put("battery_opt", ignoringBattery ? "granted" : "system_required");

        // Notifications (Android 13+ runtime permission; pre-13 system notification channel status)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            res.put("notifications", resolveRuntimeState(ctx, Manifest.permission.POST_NOTIFICATIONS));
        } else {
            res.put("notifications", NotificationManagerCompat.from(ctx).areNotificationsEnabled() ? "granted" : "permanently_denied");
        }
        res.put("vibrate", hasPerm(ctx, Manifest.permission.VIBRATE) ? "granted" : "denied");

        // Alarms & Reminders
        res.put("exact_alarm", ZuzuReminderReceiver.canScheduleExact(ctx) ? "granted" : "system_required");

        // Location (Real live GPS weather)
        res.put("fine_location", resolveRuntimeState(ctx, Manifest.permission.ACCESS_FINE_LOCATION));
        res.put("coarse_location", resolveRuntimeState(ctx, Manifest.permission.ACCESS_COARSE_LOCATION));

        // Camera (Assistant & WebView video capture)
        res.put("camera", resolveRuntimeState(ctx, Manifest.permission.CAMERA));

        // Files & Media (Android 13+ READ_MEDIA_IMAGES vs Android <=12 READ_EXTERNAL_STORAGE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            res.put("media_images", resolveRuntimeState(ctx, Manifest.permission.READ_MEDIA_IMAGES));
        } else {
            res.put("media_images", resolveRuntimeState(ctx, Manifest.permission.READ_EXTERNAL_STORAGE));
        }
        return res;
    }

    @PluginMethod
    public void requestCorePermissions(PluginCall call) {
        String alias = call.getString("alias", "");
        Context ctx = getContext();

        if ("microphone".equals(alias)) {
            if (hasPerm(ctx, Manifest.permission.RECORD_AUDIO)) {
                call.resolve(buildPermissionSnapshot());
                return;
            }
            markPermRequested(ctx, Manifest.permission.RECORD_AUDIO);
            requestPermissionForAlias("microphone", call, "permCallback");
        } else if ("notifications".equals(alias)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (hasPerm(ctx, Manifest.permission.POST_NOTIFICATIONS)) {
                    call.resolve(buildPermissionSnapshot());
                    return;
                }
                markPermRequested(ctx, Manifest.permission.POST_NOTIFICATIONS);
                requestPermissionForAlias("notifications", call, "permCallback");
            } else {
                call.resolve(buildPermissionSnapshot());
            }
        } else if ("location".equals(alias)) {
            if (hasPerm(ctx, Manifest.permission.ACCESS_FINE_LOCATION)
                    || hasPerm(ctx, Manifest.permission.ACCESS_COARSE_LOCATION)) {
                call.resolve(buildPermissionSnapshot());
                return;
            }
            markPermRequested(ctx, Manifest.permission.ACCESS_FINE_LOCATION);
            markPermRequested(ctx, Manifest.permission.ACCESS_COARSE_LOCATION);
            requestPermissionForAlias("location", call, "permCallback");
        } else if ("media_images".equals(alias) || "storage".equals(alias)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (hasPerm(ctx, Manifest.permission.READ_MEDIA_IMAGES)) {
                    call.resolve(buildPermissionSnapshot());
                    return;
                }
                markPermRequested(ctx, Manifest.permission.READ_MEDIA_IMAGES);
                requestPermissionForAlias("media_images", call, "permCallback");
            } else {
                if (hasPerm(ctx, Manifest.permission.READ_EXTERNAL_STORAGE)) {
                    call.resolve(buildPermissionSnapshot());
                    return;
                }
                markPermRequested(ctx, Manifest.permission.READ_EXTERNAL_STORAGE);
                requestPermissionForAlias("storage", call, "permCallback");
            }
        } else if ("camera".equals(alias)) {
            if (hasPerm(ctx, Manifest.permission.CAMERA)) {
                call.resolve(buildPermissionSnapshot());
                return;
            }
            markPermRequested(ctx, Manifest.permission.CAMERA);
            requestPermissionForAlias("camera", call, "permCallback");
        } else {
            // Do not bulk-request unrelated permissions at once; return current real status.
            call.resolve(buildPermissionSnapshot());
        }
    }

    @PermissionCallback
    private void permCallback(PluginCall call) {
        call.resolve(buildPermissionSnapshot());
    }

    private List<String> buildLocaleCandidates(String langTag) {
        Set<String> ordered = new LinkedHashSet<>();
        String clean = langTag != null ? langTag.trim() : "en-US";
        String sysTag = Locale.getDefault() != null ? Locale.getDefault().toLanguageTag() : "en-US";

        if ("bn-BD".equalsIgnoreCase(clean) || "bn".equalsIgnoreCase(clean)) {
            ordered.add("bn-BD");
            ordered.add("bn_BD");
            ordered.add("bn-IN");
            ordered.add("bn");
        } else if ("hi-IN".equalsIgnoreCase(clean) || "hi".equalsIgnoreCase(clean)) {
            ordered.add("hi-IN");
            ordered.add("hi");
        } else if ("ur-PK".equalsIgnoreCase(clean) || "ur".equalsIgnoreCase(clean)) {
            ordered.add("ur-PK");
            ordered.add("ur-IN");
            ordered.add("ur");
        } else if ("ne-NP".equalsIgnoreCase(clean) || "ne".equalsIgnoreCase(clean)) {
            ordered.add("ne-NP");
            ordered.add("ne");
        } else if ("auto".equalsIgnoreCase(clean) || clean.isEmpty()) {
            // Prioritize Bengali/Banglish primary recognition so mixed Bangla-English isn't forced into en-US,
            // while EXTRA_ADDITIONAL_LANGUAGES keeps en-US active simultaneously.
            ordered.add("bn-BD");
            ordered.add("en-US");
            if (sysTag != null && !sysTag.trim().isEmpty()) {
                ordered.add(sysTag);
            }
        } else {
            ordered.add(clean);
            if (sysTag != null && !sysTag.trim().isEmpty()) {
                ordered.add(sysTag);
            }
            ordered.add("en-US");
            ordered.add("en-GB");
        }
        return new ArrayList<>(ordered);
    }

    private void destroySpeechRecognizerInternal() {
        destroySpeechRecognizerInternal(true);
    }

    private void destroySpeechRecognizerInternal(boolean cancelFirst) {
        if (speechRecognizer != null) {
            if (cancelFirst) {
                try {
                    speechRecognizer.cancel();
                } catch (Exception ignored) {}
            }
            try {
                speechRecognizer.destroy();
            } catch (Exception ignored) {}
            speechRecognizer = null;
        }
    }

    @PluginMethod
    public void startNativeSpeech(PluginCall call) {
        Context ctx = getContext();
        if (!hasPerm(ctx, Manifest.permission.RECORD_AUDIO)) {
            call.reject("Microphone permission (RECORD_AUDIO) not granted.", "PERMISSION_DENIED");
            return;
        }

        // Release any active AudioRecord capture thread before claiming the mic
        stopNativeAudioCaptureThreadInternal();

        final String langTag = call.getString("language", "en-US");
        final long sessionId = speechSessionCounter.incrementAndGet();

        mainHandler.post(() -> {
            if (sessionId != speechSessionCounter.get()) {
                call.reject("Speech session superseded.");
                return;
            }
            if (!SpeechRecognizer.isRecognitionAvailable(ctx)) {
                call.reject("Speech recognition service unavailable on this device.", "UNAVAILABLE");
                return;
            }

            pendingSpeechLocales.clear();
            pendingSpeechLocales.addAll(buildLocaleCandidates(langTag));
            isSpeechSessionActive.set(true);

            String firstLocale = pendingSpeechLocales.poll();
            if (firstLocale == null || firstLocale.trim().isEmpty()) {
                firstLocale = "en-US";
            }
            startSpeechWithLocale(ctx, firstLocale, sessionId, call, false);
        });
    }

    private void startSpeechWithLocale(Context ctx, String resolvedLang, long sessionId, PluginCall initialCall, boolean retriedBusy) {
        try {
            destroySpeechRecognizerInternal();
            if (!isSpeechSessionActive.get() || sessionId != speechSessionCounter.get()) {
                if (initialCall != null) {
                    initialCall.reject("Speech session cancelled.");
                }
                return;
            }

            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(ctx);
            final long[] lastRmsEmitAt = new long[]{0L};
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    if (sessionId != speechSessionCounter.get()) return;
                    mainHandler.post(() -> {
                        if (sessionId == speechSessionCounter.get()) {
                            notifyListeners("nativeSpeechReady", new JSObject());
                        }
                    });
                }

                @Override
                public void onBeginningOfSpeech() {
                    if (sessionId != speechSessionCounter.get()) return;
                    mainHandler.post(() -> {
                        if (sessionId == speechSessionCounter.get()) {
                            notifyListeners("nativeSpeechReady", new JSObject());
                        }
                    });
                }

                @Override
                public void onRmsChanged(float rmsdB) {
                    if (sessionId != speechSessionCounter.get()) return;
                    long now = System.currentTimeMillis();
                    if (now - lastRmsEmitAt[0] < 45L) return;
                    lastRmsEmitAt[0] = now;
                    float normalized = Math.max(0.0f, Math.min(1.0f, (rmsdB + 2.0f) / 12.0f));
                    JSObject payload = new JSObject();
                    payload.put("level", normalized);
                    mainHandler.post(() -> {
                        if (sessionId == speechSessionCounter.get()) {
                            notifyListeners("nativeSpeechRms", payload);
                        }
                    });
                }

                @Override
                public void onBufferReceived(byte[] buffer) {}

                @Override
                public void onEndOfSpeech() {
                    if (sessionId != speechSessionCounter.get()) return;
                    mainHandler.post(() -> {
                        if (sessionId == speechSessionCounter.get()) {
                            notifyListeners("nativeSpeechEnd", new JSObject());
                        }
                    });
                }

                @Override
                public void onError(int error) {
                    if (sessionId != speechSessionCounter.get()) return;
                    // Recognizer already terminated on error; destroy without redundant cancel() chime
                    destroySpeechRecognizerInternal(false);

                    if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY && !retriedBusy && isSpeechSessionActive.get()) {
                        mainHandler.postDelayed(() -> startSpeechWithLocale(ctx, resolvedLang, sessionId, null, true), 280);
                        return;
                    }

                    boolean isLangErr = (error == 12 || error == 13);
                    if (isLangErr && isSpeechSessionActive.get() && !pendingSpeechLocales.isEmpty()) {
                        String nextLocale = pendingSpeechLocales.poll();
                        if (nextLocale != null && !nextLocale.trim().isEmpty()) {
                            mainHandler.postDelayed(() -> startSpeechWithLocale(ctx, nextLocale, sessionId, null, false), 60);
                            return;
                        }
                    }

                    isSpeechSessionActive.set(false);
                    pendingSpeechLocales.clear();

                    boolean fallbackSuggested = isLangErr
                            || error == SpeechRecognizer.ERROR_NETWORK
                            || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT;

                    JSObject err = new JSObject();
                    err.put("code", error);
                    err.put("message", mapSpeechError(error));
                    err.put("fallbackSuggested", fallbackSuggested);
                    mainHandler.post(() -> {
                        if (sessionId == speechSessionCounter.get()) {
                            notifyListeners("nativeSpeechError", err);
                        }
                    });
                }

                @Override
                public void onResults(Bundle results) {
                    if (sessionId != speechSessionCounter.get()) return;
                    isSpeechSessionActive.set(false);
                    pendingSpeechLocales.clear();
                    // Session completed normally; destroy without calling cancel() to prevent duplicate OEM end-chime
                    destroySpeechRecognizerInternal(false);

                    ArrayList<String> matches = results != null
                            ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                    String text = (matches != null && !matches.isEmpty()) ? matches.get(0) : "";
                    JSObject payload = new JSObject();
                    payload.put("text", text != null ? text : "");
                    mainHandler.post(() -> {
                        if (sessionId == speechSessionCounter.get()) {
                            notifyListeners("nativeSpeechResult", payload);
                        }
                    });
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    if (sessionId != speechSessionCounter.get()) return;
                    ArrayList<String> matches = partialResults != null
                            ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                    String text = (matches != null && !matches.isEmpty()) ? matches.get(0) : "";
                    if (text != null && !text.isEmpty()) {
                        JSObject payload = new JSObject();
                        payload.put("text", text);
                        mainHandler.post(() -> {
                            if (sessionId == speechSessionCounter.get()) {
                                notifyListeners("nativeSpeechPartial", payload);
                            }
                        });
                    }
                }

                @Override
                public void onEvent(int eventType, Bundle params) {}
            });

            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, resolvedLang);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, resolvedLang);
            intent.putExtra("android.speech.extra.EXTRA_ADDITIONAL_LANGUAGES", new String[]{"bn-BD", "en-US", "hi-IN", "ur-PK", "ne-NP"});
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
            intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.getPackageName());

            speechRecognizer.startListening(intent);

            if (initialCall != null) {
                JSObject ret = new JSObject();
                ret.put("started", true);
                ret.put("language", resolvedLang);
                initialCall.resolve(ret);
            }
        } catch (Exception e) {
            isSpeechSessionActive.set(false);
            pendingSpeechLocales.clear();
            destroySpeechRecognizerInternal();
            if (initialCall != null) {
                initialCall.reject("Could not start speech recognizer: " + e.getMessage());
            } else {
                JSObject err = new JSObject();
                err.put("code", -1);
                err.put("message", "Could not start speech recognizer: " + e.getMessage());
                err.put("fallbackSuggested", true);
                mainHandler.post(() -> notifyListeners("nativeSpeechError", err));
            }
        }
    }

    @PluginMethod
    public void stopNativeSpeech(PluginCall call) {
        mainHandler.post(() -> {
            isSpeechSessionActive.set(false);
            pendingSpeechLocales.clear();
            if (speechRecognizer != null) {
                try {
                    speechRecognizer.stopListening();
                } catch (Exception ignored) {}
            }
            JSObject ret = new JSObject();
            ret.put("stopped", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void cancelNativeSpeech(PluginCall call) {
        speechSessionCounter.incrementAndGet();
        mainHandler.post(() -> {
            isSpeechSessionActive.set(false);
            pendingSpeechLocales.clear();
            destroySpeechRecognizerInternal();
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void startNativeAudioCapture(PluginCall call) {
        Context ctx = getContext();
        if (!hasPerm(ctx, Manifest.permission.RECORD_AUDIO)) {
            call.reject("Microphone permission (RECORD_AUDIO) required.", "PERMISSION_DENIED");
            return;
        }

        mainHandler.post(() -> {
            isSpeechSessionActive.set(false);
            pendingSpeechLocales.clear();
            destroySpeechRecognizerInternal();
        });

        stopNativeAudioCaptureThreadInternal();

        synchronized (pcmBufferLock) {
            nativePcmBuffer = new ByteArrayOutputStream();
        }
        isNativeAudioCaptureActive.set(true);

        nativeAudioCaptureThread = new Thread(() -> {
            final int sampleRate = 16000;
            final int maxPcmBytes = sampleRate * 2 * 25; // up to 25 seconds mono 16-bit
            int minBuf = AudioRecord.getMinBufferSize(
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
            );
            int bufSize = Math.max(minBuf, 4096);
            AudioRecord recorder = null;
            try {
                recorder = new AudioRecord(
                        MediaRecorder.AudioSource.MIC,
                        sampleRate,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufSize
                );
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    isNativeAudioCaptureActive.set(false);
                    return;
                }
                byte[] chunk = new byte[2048];
                long lastRmsEmitAt = 0L;
                boolean heardSpeech = false;
                long silentMs = 0L;
                recorder.startRecording();
                while (isNativeAudioCaptureActive.get() && !Thread.currentThread().isInterrupted()) {
                    int read = recorder.read(chunk, 0, chunk.length);
                    if (read > 0) {
                        double sumSq = 0.0;
                        int sampleCount = read / 2;
                        for (int i = 0; i + 1 < read; i += 2) {
                            short s = (short) ((chunk[i] & 0xFF) | (chunk[i + 1] << 8));
                            double norm = s / 32768.0;
                            sumSq += norm * norm;
                        }
                        double rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0.0;
                        long now = System.currentTimeMillis();
                        if (now - lastRmsEmitAt >= 50L) {
                            lastRmsEmitAt = now;
                            float normalized = (float) Math.max(0.0, Math.min(1.0, rms * 6.5));
                            JSObject rmsPayload = new JSObject();
                            rmsPayload.put("level", normalized);
                            mainHandler.post(() -> {
                                if (isNativeAudioCaptureActive.get()) {
                                    notifyListeners("nativeSpeechRms", rmsPayload);
                                }
                            });
                        }

                        long chunkMs = (sampleCount * 1000L) / sampleRate;
                        if (rms > 0.024) {
                            heardSpeech = true;
                            silentMs = 0L;
                        } else if (heardSpeech) {
                            silentMs += Math.max(1L, chunkMs);
                        }

                        synchronized (pcmBufferLock) {
                            if (nativePcmBuffer != null) {
                                nativePcmBuffer.write(chunk, 0, read);
                                if (nativePcmBuffer.size() >= maxPcmBytes) {
                                    isNativeAudioCaptureActive.set(false);
                                    break;
                                }
                            }
                        }

                        if (heardSpeech && silentMs >= 650L) {
                            isNativeAudioCaptureActive.set(false);
                            mainHandler.post(() -> notifyListeners("nativeAudioSilenceDetected", new JSObject()));
                            break;
                        }
                    }
                }
            } catch (SecurityException | IllegalStateException ignored) {
            } finally {
                isNativeAudioCaptureActive.set(false);
                if (recorder != null) {
                    try { recorder.stop(); } catch (Exception ignored) {}
                    try { recorder.release(); } catch (Exception ignored) {}
                }
            }
        }, "ZuzuNativeWavCapture");
        nativeAudioCaptureThread.start();

        JSObject ret = new JSObject();
        ret.put("started", true);
        ret.put("sampleRate", 16000);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopNativeAudioCapture(PluginCall call) {
        stopNativeAudioCaptureThreadInternal();
        byte[] pcmBytes;
        synchronized (pcmBufferLock) {
            pcmBytes = nativePcmBuffer != null ? nativePcmBuffer.toByteArray() : new byte[0];
            nativePcmBuffer = null;
        }

        if (pcmBytes.length < 3200) {
            JSObject ret = new JSObject();
            ret.put("audioBase64", "");
            ret.put("mimeType", "audio/wav");
            call.resolve(ret);
            return;
        }

        try {
            byte[] wavBytes = wrapPcmAsWav(pcmBytes, 16000, 1, 16);
            String b64 = Base64.encodeToString(wavBytes, Base64.NO_WRAP);
            JSObject ret = new JSObject();
            ret.put("audioBase64", b64);
            ret.put("mimeType", "audio/wav");
            ret.put("durationMs", (pcmBytes.length * 1000L) / (16000L * 2L));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to encode WAV audio: " + e.getMessage());
        }
    }

    private void stopNativeAudioCaptureThreadInternal() {
        isNativeAudioCaptureActive.set(false);
        if (nativeAudioCaptureThread != null) {
            try {
                nativeAudioCaptureThread.interrupt();
                nativeAudioCaptureThread.join(600);
            } catch (Exception ignored) {}
            nativeAudioCaptureThread = null;
        }
    }

    private byte[] wrapPcmAsWav(byte[] pcm, int sampleRate, int channels, int bitsPerSample) {
        int byteRate = sampleRate * channels * bitsPerSample / 8;
        int totalDataLen = pcm.length + 36;
        byte[] wav = new byte[pcm.length + 44];

        wav[0] = 'R'; wav[1] = 'I'; wav[2] = 'F'; wav[3] = 'F';
        wav[4] = (byte) (totalDataLen & 0xff);
        wav[5] = (byte) ((totalDataLen >> 8) & 0xff);
        wav[6] = (byte) ((totalDataLen >> 16) & 0xff);
        wav[7] = (byte) ((totalDataLen >> 24) & 0xff);
        wav[8] = 'W'; wav[9] = 'A'; wav[10] = 'V'; wav[11] = 'E';
        wav[12] = 'f'; wav[13] = 'm'; wav[14] = 't'; wav[15] = ' ';
        wav[16] = 16; wav[17] = 0; wav[18] = 0; wav[19] = 0;
        wav[20] = 1; wav[21] = 0;
        wav[22] = (byte) channels; wav[23] = 0;
        wav[24] = (byte) (sampleRate & 0xff);
        wav[25] = (byte) ((sampleRate >> 8) & 0xff);
        wav[26] = (byte) ((sampleRate >> 16) & 0xff);
        wav[27] = (byte) ((sampleRate >> 24) & 0xff);
        wav[28] = (byte) (byteRate & 0xff);
        wav[29] = (byte) ((byteRate >> 8) & 0xff);
        wav[30] = (byte) ((byteRate >> 16) & 0xff);
        wav[31] = (byte) ((byteRate >> 24) & 0xff);
        wav[32] = (byte) (channels * bitsPerSample / 8); wav[33] = 0;
        wav[34] = (byte) bitsPerSample; wav[35] = 0;
        wav[36] = 'd'; wav[37] = 'a'; wav[38] = 't'; wav[39] = 'a';
        wav[40] = (byte) (pcm.length & 0xff);
        wav[41] = (byte) ((pcm.length >> 8) & 0xff);
        wav[42] = (byte) ((pcm.length >> 16) & 0xff);
        wav[43] = (byte) ((pcm.length >> 24) & 0xff);
        System.arraycopy(pcm, 0, wav, 44, pcm.length);
        return wav;
    }

    @PluginMethod
    public void speakNative(PluginCall call) {
        final String text = call.getString("text", "");
        final String lang = call.getString("language", "en-US");
        final float rate = call.getFloat("rate", 1.0f);
        final float pitch = call.getFloat("pitch", 1.0f);

        if (text == null || text.trim().isEmpty()) {
            call.reject("Text is required for speech playback.");
            return;
        }

        mainHandler.post(() -> {
            if (ttsInitialized && textToSpeech != null) {
                performNativeSpeak(text, lang, rate, pitch, call);
                return;
            }

            if (pendingTtsCall != null) {
                try {
                    pendingTtsCall.reject("Replaced by newer speech request.");
                } catch (Exception ignored) {}
            }

            pendingTtsText = text;
            pendingTtsLang = lang;
            pendingTtsRate = rate;
            pendingTtsPitch = pitch;
            pendingTtsCall = call;

            if (textToSpeech == null && !ttsInitInProgress) {
                ensureTtsInitializedAsync();
            }
        });
    }

    private Locale resolveBestTtsLocale(String lang) {
        String lower = lang != null ? lang.trim().toLowerCase(Locale.US) : "en-us";
        if (lower.startsWith("bn")) {
            Locale[] bnCandidates = new Locale[]{
                    new Locale("bn", "BD"),
                    new Locale("bn", "IN"),
                    new Locale("bn")
            };
            for (Locale loc : bnCandidates) {
                if (textToSpeech.isLanguageAvailable(loc) >= TextToSpeech.LANG_AVAILABLE) {
                    return loc;
                }
            }
        } else if (lower.startsWith("hi")) {
            Locale[] hiCandidates = new Locale[]{new Locale("hi", "IN"), new Locale("hi")};
            for (Locale loc : hiCandidates) {
                if (textToSpeech.isLanguageAvailable(loc) >= TextToSpeech.LANG_AVAILABLE) {
                    return loc;
                }
            }
        } else if (lower.startsWith("ur")) {
            Locale[] urCandidates = new Locale[]{new Locale("ur", "PK"), new Locale("ur", "IN"), new Locale("ur")};
            for (Locale loc : urCandidates) {
                if (textToSpeech.isLanguageAvailable(loc) >= TextToSpeech.LANG_AVAILABLE) {
                    return loc;
                }
            }
        } else if (lower.startsWith("ne")) {
            Locale[] neCandidates = new Locale[]{new Locale("ne", "NP"), new Locale("ne")};
            for (Locale loc : neCandidates) {
                if (textToSpeech.isLanguageAvailable(loc) >= TextToSpeech.LANG_AVAILABLE) {
                    return loc;
                }
            }
        }
        if (textToSpeech.isLanguageAvailable(Locale.US) >= TextToSpeech.LANG_AVAILABLE) {
            return Locale.US;
        }
        return Locale.getDefault() != null ? Locale.getDefault() : Locale.US;
    }

    private void performNativeSpeak(String text, String lang, float rate, float pitch, PluginCall call) {
        try {
            Locale targetLocale = resolveBestTtsLocale(lang);
            textToSpeech.setLanguage(targetLocale);

            textToSpeech.setSpeechRate(Math.max(0.6f, Math.min(1.6f, rate)));
            textToSpeech.setPitch(Math.max(0.6f, Math.min(1.5f, pitch)));

            final String utteranceId = "zuzu-tts-" + System.currentTimeMillis();
            activeTtsUtteranceId = utteranceId;

            textToSpeech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String id) {
                    if (id == null || !id.equals(activeTtsUtteranceId)) return;
                    mainHandler.post(() -> {
                        if (id.equals(activeTtsUtteranceId)) {
                            notifyListeners("nativeTtsStart", new JSObject().put("id", id));
                        }
                    });
                }

                @Override
                public void onDone(String id) {
                    if (id == null || !id.equals(activeTtsUtteranceId)) return;
                    mainHandler.post(() -> {
                        if (id.equals(activeTtsUtteranceId)) {
                            activeTtsUtteranceId = null;
                            notifyListeners("nativeTtsEnd", new JSObject().put("id", id));
                        }
                    });
                }

                @Override
                public void onError(String id) {
                    if (id == null || !id.equals(activeTtsUtteranceId)) return;
                    mainHandler.post(() -> {
                        if (id.equals(activeTtsUtteranceId)) {
                            activeTtsUtteranceId = null;
                            notifyListeners("nativeTtsError", new JSObject().put("id", id));
                        }
                    });
                }

                @Override
                public void onError(String id, int errorCode) {
                    if (id == null || !id.equals(activeTtsUtteranceId)) return;
                    mainHandler.post(() -> {
                        if (id.equals(activeTtsUtteranceId)) {
                            activeTtsUtteranceId = null;
                            JSObject payload = new JSObject();
                            payload.put("id", id);
                            payload.put("code", errorCode);
                            notifyListeners("nativeTtsError", payload);
                        }
                    });
                }
            });

            int speakResult = textToSpeech.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId);
            if (speakResult == TextToSpeech.ERROR) {
                activeTtsUtteranceId = null;
                call.reject("Android TextToSpeech speak returned ERROR.");
                return;
            }

            JSObject ret = new JSObject();
            ret.put("speaking", true);
            ret.put("utteranceId", utteranceId);
            ret.put("language", targetLocale.toLanguageTag());
            call.resolve(ret);
        } catch (Exception e) {
            activeTtsUtteranceId = null;
            call.reject("TTS speak failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopNativeSpeak(PluginCall call) {
        mainHandler.post(() -> {
            activeTtsUtteranceId = null;
            if (pendingTtsCall != null) {
                try {
                    pendingTtsCall.reject("Speech stopped.");
                } catch (Exception ignored) {}
                clearPendingTts();
            }
            if (textToSpeech != null) {
                try {
                    textToSpeech.stop();
                } catch (Exception ignored) {}
            }
            JSObject ret = new JSObject();
            ret.put("stopped", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void launchApp(PluginCall call) {
        String appName = call.getString("appName", "").trim();
        String explicitPackage = call.getString("packageName", "").trim();
        String fallbackUrl = call.getString("fallbackUrl", "").trim();
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();

        try {
            String targetPkg = explicitPackage;
            if (targetPkg.isEmpty() && !appName.isEmpty()) {
                targetPkg = resolveKnownPackageName(appName.toLowerCase(Locale.US));
            }

            if (!targetPkg.isEmpty()) {
                Intent launchIntent = pm.getLaunchIntentForPackage(targetPkg);
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(launchIntent);
                    JSObject ret = new JSObject();
                    ret.put("launched", true);
                    ret.put("packageName", targetPkg);
                    ret.put("matchedLabel", appName);
                    call.resolve(ret);
                    return;
                }
            }

            if (!appName.isEmpty()) {
                String needle = appName.toLowerCase(Locale.US);
                List<ApplicationInfo> apps = pm.getInstalledApplications(PackageManager.GET_META_DATA);
                for (ApplicationInfo info : apps) {
                    CharSequence labelSeq = pm.getApplicationLabel(info);
                    if (labelSeq == null) continue;
                    String label = labelSeq.toString().toLowerCase(Locale.US);
                    if (label.equals(needle) || label.contains(needle)) {
                        Intent launchIntent = pm.getLaunchIntentForPackage(info.packageName);
                        if (launchIntent != null) {
                            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            ctx.startActivity(launchIntent);
                            JSObject ret = new JSObject();
                            ret.put("launched", true);
                            ret.put("packageName", info.packageName);
                            ret.put("matchedLabel", labelSeq.toString());
                            call.resolve(ret);
                            return;
                        }
                    }
                }
            }

            if (!fallbackUrl.isEmpty()) {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(fallbackUrl));
                viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(viewIntent);
                JSObject ret = new JSObject();
                ret.put("launched", true);
                ret.put("fallbackUrl", fallbackUrl);
                call.resolve(ret);
                return;
            }

            JSObject ret = new JSObject();
            ret.put("launched", false);
            ret.put("reason", "App not installed on device.");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not launch app: " + e.getMessage());
        }
    }

    private String resolveKnownPackageName(String lowerName) {
        Map<String, String> known = new HashMap<>();
        known.put("youtube", "com.google.android.youtube");
        known.put("whatsapp", "com.whatsapp");
        known.put("facebook", "com.facebook.katana");
        known.put("messenger", "com.facebook.orca");
        known.put("chrome", "com.android.chrome");
        known.put("browser", "com.android.chrome");
        known.put("instagram", "com.instagram.android");
        known.put("telegram", "org.telegram.messenger");
        known.put("spotify", "com.spotify.music");
        known.put("gmail", "com.google.android.gm");
        known.put("maps", "com.google.android.apps.maps");
        known.put("google maps", "com.google.android.apps.maps");
        known.put("calendar", "com.google.android.calendar");
        known.put("calculator", "com.google.android.calculator");
        known.put("clock", "com.google.android.deskclock");
        known.put("play store", "com.android.vending");
        known.put("photos", "com.google.android.apps.photos");
        known.put("gallery", "com.google.android.apps.photos");
        known.put("tiktok", "com.zhiliaoapp.musically");

        for (Map.Entry<String, String> entry : known.entrySet()) {
            if (lowerName.contains(entry.getKey())) {
                return entry.getValue();
            }
        }
        return "";
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "").trim();
        if (url.isEmpty()) {
            call.reject("URL is required.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            ret.put("url", url);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open URL: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openSystemCamera(PluginCall call) {
        Context ctx = getContext();
        try {
            Intent camIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            camIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (camIntent.resolveActivity(ctx.getPackageManager()) != null) {
                ctx.startActivity(camIntent);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                call.resolve(ret);
                return;
            }
            call.reject("No system camera activity found.");
        } catch (Exception e) {
            call.reject("Could not open camera: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openDeviceSettingsSection(PluginCall call) {
        String target = call.getString("target", "main").toLowerCase(Locale.US);
        Context ctx = getContext();
        try {
            String action = Settings.ACTION_SETTINGS;
            if ("wifi".equals(target) || "wi-fi".equals(target)) {
                action = Settings.ACTION_WIFI_SETTINGS;
            } else if ("bluetooth".equals(target)) {
                action = Settings.ACTION_BLUETOOTH_SETTINGS;
            } else if ("display".equals(target)) {
                action = Settings.ACTION_DISPLAY_SETTINGS;
            } else if ("sound".equals(target)) {
                action = Settings.ACTION_SOUND_SETTINGS;
            } else if ("location".equals(target)) {
                action = Settings.ACTION_LOCATION_SOURCE_SETTINGS;
            }
            Intent intent = new Intent(action);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            ret.put("target", target);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open Android settings section: " + e.getMessage());
        }
    }

    @PluginMethod
    public void saveBase64Image(PluginCall call) {
        String base64Data = call.getString("base64Data", "");
        String filename = call.getString("filename", "zuzu-art-" + System.currentTimeMillis() + ".png");
        if (base64Data == null || base64Data.trim().isEmpty()) {
            call.reject("Image base64 data is required.");
            return;
        }

        Context ctx = getContext();
        try {
            String cleanBase64 = base64Data.replaceFirst("^data:image/[a-zA-Z0-9+.-]+;base64,", "");
            byte[] decoded = Base64.decode(cleanBase64, Base64.DEFAULT);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = ctx.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                values.put(MediaStore.MediaColumns.MIME_TYPE, "image/png");
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/ZuzuAI");
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    call.reject("Could not create MediaStore image entry.");
                    return;
                }
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out != null) out.write(decoded);
                }
                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, values, null, null);

                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("uri", uri.toString());
                ret.put("filename", filename);
                call.resolve(ret);
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "ZuzuAI");
                if (!dir.exists()) dir.mkdirs();
                File file = new File(dir, filename);
                try (FileOutputStream fos = new FileOutputStream(file)) {
                    fos.write(decoded);
                }
                MediaScannerConnection.scanFile(ctx, new String[]{ file.getAbsolutePath() }, new String[]{ "image/png" }, null);

                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("uri", file.getAbsolutePath());
                ret.put("filename", filename);
                call.resolve(ret);
            }
        } catch (Exception e) {
            call.reject("Failed to save image: " + e.getMessage());
        }
    }

    @PluginMethod
    public void shareMediaOrText(PluginCall call) {
        String title = call.getString("title", "Share from Zuzu AI");
        String text = call.getString("text", "");
        String base64Data = call.getString("base64Data", "");
        Context ctx = getContext();

        try {
            if (base64Data != null && !base64Data.trim().isEmpty()) {
                String cleanBase64 = base64Data.replaceFirst("^data:image/[a-zA-Z0-9+.-]+;base64,", "");
                byte[] decoded = Base64.decode(cleanBase64, Base64.DEFAULT);

                ContentResolver resolver = ctx.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, "zuzu-share-" + System.currentTimeMillis() + ".png");
                values.put(MediaStore.MediaColumns.MIME_TYPE, "image/png");
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/ZuzuAI");
                }

                Uri contentUri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (contentUri != null) {
                    try (OutputStream out = resolver.openOutputStream(contentUri)) {
                        if (out != null) out.write(decoded);
                    }
                    Intent shareIntent = new Intent(Intent.ACTION_SEND);
                    shareIntent.setType("image/png");
                    shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                    if (!text.isEmpty()) shareIntent.putExtra(Intent.EXTRA_TEXT, text);
                    shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

                    Intent chooser = Intent.createChooser(shareIntent, title);
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(chooser);

                    JSObject ret = new JSObject();
                    ret.put("shared", true);
                    call.resolve(ret);
                    return;
                }
            }

            Intent shareTextIntent = new Intent(Intent.ACTION_SEND);
            shareTextIntent.setType("text/plain");
            shareTextIntent.putExtra(Intent.EXTRA_TEXT, text.isEmpty() ? title : text);
            Intent chooser = Intent.createChooser(shareTextIntent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("shared", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Share failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void signInWithGoogleCredential(PluginCall call) {
        String serverClientId = call.getString("serverClientId", "").trim();
        if (serverClientId.isEmpty()) {
            call.reject("Missing Google Web OAuth client ID.", "CONFIG_ERROR");
            return;
        }
        if (getActivity() == null) {
            call.reject("Android Activity unavailable for Google Sign-In.", "UNAVAILABLE");
            return;
        }

        mainHandler.post(() -> {
            try {
                CredentialManager credentialManager = CredentialManager.create(getContext());
                GetGoogleIdOption googleIdOption = new GetGoogleIdOption.Builder()
                        .setFilterByAuthorizedAccounts(false)
                        .setServerClientId(serverClientId)
                        .setAutoSelectEnabled(false)
                        .build();

                GetCredentialRequest request = new GetCredentialRequest.Builder()
                        .addCredentialOption(googleIdOption)
                        .build();

                credentialManager.getCredentialAsync(
                        getActivity(),
                        request,
                        null,
                        ContextCompat.getMainExecutor(getContext()),
                        new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                            @Override
                            public void onResult(GetCredentialResponse result) {
                                try {
                                    Credential credential = result.getCredential();
                                    if (credential instanceof CustomCredential
                                            && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                                        GoogleIdTokenCredential googleCred = GoogleIdTokenCredential.createFrom(credential.getData());
                                        JSObject ret = new JSObject();
                                        ret.put("idToken", googleCred.getIdToken());
                                        ret.put("email", googleCred.getId());
                                        ret.put("displayName", googleCred.getDisplayName() != null ? googleCred.getDisplayName() : "");
                                        ret.put("photoUrl", googleCred.getProfilePictureUri() != null ? googleCred.getProfilePictureUri().toString() : "");
                                        call.resolve(ret);
                                    } else {
                                        call.reject("Unexpected credential type returned from Google.", "UNEXPECTED_CREDENTIAL");
                                    }
                                } catch (Exception ex) {
                                    call.reject("Failed to parse Google ID token: " + ex.getMessage(), "GOOGLE_CREDENTIAL_ERROR");
                                }
                            }

                            @Override
                            public void onError(GetCredentialException e) {
                                if (e instanceof GetCredentialCancellationException) {
                                    call.reject("Google sign-in was cancelled.", "CANCELED");
                                } else if (e instanceof NoCredentialException) {
                                    call.reject("No Google account credentials available or Android SHA-1 is not registered in Firebase Console.", "NO_CREDENTIAL");
                                } else {
                                    call.reject("Native Google Sign-In error: " + e.getMessage(), "GOOGLE_CREDENTIAL_ERROR");
                                }
                            }
                        }
                );
            } catch (Exception e) {
                call.reject("Could not launch native Google Credential Manager: " + e.getMessage(), "GOOGLE_CREDENTIAL_ERROR");
            }
        });
    }

    @PluginMethod
    public void scheduleReminderNotification(PluginCall call) {
        String id = call.getString("id", "rem-" + System.currentTimeMillis());
        String title = call.getString("title", "Zuzu AI Reminder");
        String body = call.getString("body", "You have a scheduled reminder.");
        long triggerAtMs = call.getLong("triggerAtMs", System.currentTimeMillis());
        String recurrence = call.getString("recurrence", "none");
        int recurrenceWeekday = call.getInt("recurrenceWeekday", -1);

        Context ctx = getContext();
        ZuzuReminderReceiver.scheduleAlarm(ctx, id, title, body, triggerAtMs, recurrence, recurrenceWeekday);

        JSObject ret = new JSObject();
        ret.put("scheduled", true);
        ret.put("id", id);
        ret.put("triggerAtMs", triggerAtMs);
        ret.put("exact", ZuzuReminderReceiver.canScheduleExact(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelReminderNotification(PluginCall call) {
        String id = call.getString("id", "");
        if (id != null && !id.trim().isEmpty()) {
            ZuzuReminderReceiver.cancelAlarm(getContext(), id.trim());
        }
        JSObject ret = new JSObject();
        ret.put("cancelled", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncNativeReminders(PluginCall call) {
        JSArray list = call.getArray("reminders", new JSArray());
        Context ctx = getContext();
        ZuzuReminderReceiver.syncAllAlarms(ctx, list);
        JSObject ret = new JSObject();
        ret.put("synced", true);
        ret.put("count", list != null ? list.length() : 0);
        ret.put("exact", ZuzuReminderReceiver.canScheduleExact(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void checkExactAlarmPermission(PluginCall call) {
        boolean canExact = ZuzuReminderReceiver.canScheduleExact(getContext());
        JSObject ret = new JSObject();
        ret.put("canScheduleExactAlarms", canExact);
        call.resolve(ret);
    }

    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        Context ctx = getContext();
        String pkgUri = "package:" + ctx.getPackageName();
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse(pkgUri));
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse(pkgUri));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse(pkgUri));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("Could not open exact alarm settings: " + ex.getMessage());
            }
        }
    }

    @PluginMethod
    public void openSystemSettings(PluginCall call) {
        String action = call.getString("action", "");
        Context ctx = getContext();
        String pkgUri = "package:" + ctx.getPackageName();

        try {
            Intent intent;
            if ("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS".equals(action)
                    && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                if (pm != null && !pm.isIgnoringBatteryOptimizations(ctx.getPackageName())) {
                    intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse(pkgUri));
                } else {
                    intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                }
            } else if ("android.settings.APP_NOTIFICATION_SETTINGS".equals(action)
                    && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse(pkgUri));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse(pkgUri));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("Could not open Android settings: " + ex.getMessage());
            }
        }
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            PackageInfo pInfo = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject ret = new JSObject();
            ret.put("versionName", pInfo.versionName);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? pInfo.getLongVersionCode()
                    : pInfo.versionCode;
            ret.put("versionCode", code);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("versionName", "3.8.0");
            ret.put("versionCode", 380);
            call.resolve(ret);
        }
    }

    /**
     * Fetches text/XML from a public HTTPS/HTTP URL natively using HttpURLConnection
     * to bypass Android WebView CORS restrictions for Google News RSS inside standalone APKs.
     */
    @PluginMethod
    public void fetchUrlText(PluginCall call) {
        final String rawUrl = call.getString("url", "").trim();
        final int timeoutMs = Math.max(2000, Math.min(15000, call.getInt("timeoutMs", 7000)));
        if (rawUrl.isEmpty() || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.reject("A valid http(s) URL is required.", "INVALID_URL");
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                String currentUrl = rawUrl;
                int redirects = 0;
                int status = 0;

                while (redirects < 4) {
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(timeoutMs);
                    conn.setReadTimeout(timeoutMs);
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) ZuzuAI/3.8");
                    conn.setRequestProperty("Accept", "application/rss+xml, application/xml, text/xml, */*");

                    status = conn.getResponseCode();
                    if (status == HttpURLConnection.HTTP_MOVED_TEMP
                            || status == HttpURLConnection.HTTP_MOVED_PERM
                            || status == HttpURLConnection.HTTP_SEE_OTHER
                            || status == 307
                            || status == 308) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (location == null || location.trim().isEmpty()) {
                            break;
                        }
                        URL nextUrl = new URL(url, location.trim());
                        String protocol = nextUrl.getProtocol();
                        if (!"https".equalsIgnoreCase(protocol) && !"http".equalsIgnoreCase(protocol)) {
                            break;
                        }
                        currentUrl = nextUrl.toString();
                        redirects++;
                        continue;
                    }
                    break;
                }

                if (conn == null) {
                    call.reject("HTTP redirect failed without destination URL.", "NETWORK_ERROR");
                    return;
                }

                InputStream stream = (status >= 200 && status < 400)
                        ? conn.getInputStream()
                        : conn.getErrorStream();

                String bodyText = "";
                if (stream != null) {
                    try (BufferedInputStream bis = new BufferedInputStream(stream);
                         ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                        byte[] buf = new byte[8192];
                        int total = 0;
                        int n;
                        final int maxBytes = 1024 * 1024;
                        while ((n = bis.read(buf)) != -1) {
                            int remaining = maxBytes - total;
                            if (remaining <= 0) break;
                            int toWrite = Math.min(n, remaining);
                            baos.write(buf, 0, toWrite);
                            total += toWrite;
                        }
                        bodyText = new String(baos.toByteArray(), StandardCharsets.UTF_8);
                    }
                }

                JSObject ret = new JSObject();
                ret.put("ok", status >= 200 && status < 300);
                ret.put("status", status);
                ret.put("text", bodyText);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Native HTTP fetch failed: " + (e.getMessage() != null ? e.getMessage() : "network error"), "NETWORK_ERROR");
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
            }
        }, "ZuzuNativeHttpFetch").start();
    }

    /**
     * Opens the Android Phone Dialer pre-filled with the confirmed phone number (Intent.ACTION_DIAL).
     * Never requires CALL_PHONE permission and never silently auto-dials without user action.
     */
    @PluginMethod
    public void dialPhoneNumber(PluginCall call) {
        String rawPhone = call.getString("phoneNumber", "").trim();
        String cleanPhone = rawPhone.replaceAll("[^0-9+*#,;]", "");
        if (cleanPhone.isEmpty()) {
            call.reject("A valid phone number is required.", "INVALID_PHONE");
            return;
        }
        try {
            Intent dialIntent = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(cleanPhone)));
            dialIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(dialIntent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            ret.put("phoneNumber", cleanPhone);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to open dialer: " + e.getMessage(), "DIAL_ERROR");
        }
    }

    /**
     * Launches YouTube search for the requested query inside the YouTube app if installed,
     * falling back cleanly to browser YouTube search. Never claims ad-skipping or Premium bypasses.
     */
    @PluginMethod
    public void openYouTubeSearch(PluginCall call) {
        String query = call.getString("query", "").trim();
        if (query.isEmpty()) {
            call.reject("Search query is required.", "INVALID_QUERY");
            return;
        }
        Context ctx = getContext();
        try {
            PackageManager pm = ctx.getPackageManager();
            Intent ytSearch = new Intent(Intent.ACTION_SEARCH);
            ytSearch.setPackage("com.google.android.youtube");
            ytSearch.putExtra(SearchManager.QUERY, query);
            ytSearch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (ytSearch.resolveActivity(pm) != null) {
                ctx.startActivity(ytSearch);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                ret.put("mode", "youtube_app_search");
                ret.put("query", query);
                call.resolve(ret);
                return;
            }
        } catch (Exception ignored) {}

        try {
            String encoded = URLEncoder.encode(query, "UTF-8");
            Intent webIntent = new Intent(
                    Intent.ACTION_VIEW,
                    Uri.parse("https://www.youtube.com/results?search_query=" + encoded)
            );
            webIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(webIntent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            ret.put("mode", "youtube_web_search");
            ret.put("query", query);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to open YouTube: " + e.getMessage(), "YOUTUBE_ERROR");
        }
    }

    /**
     * Prepares a messaging draft via safe Android Intents (SMS, WhatsApp, Messenger).
     * Never silently auto-sends messages; Meta Messenger restricts silent third-party sending.
     */
    @PluginMethod
    public void openMessagingDraft(PluginCall call) {
        String app = call.getString("app", "whatsapp").trim().toLowerCase(Locale.US);
        String recipient = call.getString("recipient", "").trim();
        String text = call.getString("text", "").trim();
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();

        try {
            if ("sms".equals(app)) {
                String digits = recipient.replaceAll("[^0-9+]", "");
                Intent smsIntent = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + Uri.encode(digits)));
                if (!text.isEmpty()) smsIntent.putExtra("sms_body", text);
                smsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(smsIntent);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                ret.put("app", "sms");
                ret.put("needsManualSend", true);
                call.resolve(ret);
                return;
            }

            if ("whatsapp".equals(app)) {
                String digits = recipient.replaceAll("[^0-9]", "");
                if (!digits.isEmpty()) {
                    String waUrl = "https://wa.me/" + digits + (text.isEmpty() ? "" : "?text=" + URLEncoder.encode(text, "UTF-8"));
                    Intent waIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(waUrl));
                    waIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(waIntent);
                } else {
                    Intent sendIntent = new Intent(Intent.ACTION_SEND);
                    sendIntent.setType("text/plain");
                    sendIntent.setPackage("com.whatsapp");
                    sendIntent.putExtra(Intent.EXTRA_TEXT, text);
                    sendIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (sendIntent.resolveActivity(pm) != null) {
                        ctx.startActivity(sendIntent);
                    } else {
                        Intent webWa = new Intent(
                                Intent.ACTION_VIEW,
                                Uri.parse("https://api.whatsapp.com/send?text=" + URLEncoder.encode(text, "UTF-8"))
                        );
                        webWa.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        ctx.startActivity(webWa);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("opened", true);
                ret.put("app", "whatsapp");
                ret.put("needsManualSend", true);
                call.resolve(ret);
                return;
            }

            // Messenger: honest OS/Meta restriction handling — open share/draft chooser, never claim silent auto-send
            Intent messengerSend = new Intent(Intent.ACTION_SEND);
            messengerSend.setType("text/plain");
            messengerSend.setPackage("com.facebook.orca");
            messengerSend.putExtra(Intent.EXTRA_TEXT, text);
            messengerSend.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (messengerSend.resolveActivity(pm) != null) {
                ctx.startActivity(messengerSend);
            } else {
                Intent messengerWeb = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.messenger.com/"));
                messengerWeb.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(messengerWeb);
            }
            JSObject ret = new JSObject();
            ret.put("opened", true);
            ret.put("app", "messenger");
            ret.put("needsManualSend", true);
            ret.put("platformLimitationNote", "Meta Messenger does not allow third-party apps to silently auto-send messages. Your draft text is ready—please confirm and send it inside Messenger.");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to open messaging draft: " + e.getMessage(), "MESSAGING_ERROR");
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopNativeAudioCaptureThreadInternal();
        mainHandler.post(() -> {
            clearPendingTts();
            isSpeechSessionActive.set(false);
            pendingSpeechLocales.clear();
            destroySpeechRecognizerInternal();
            if (textToSpeech != null) {
                try {
                    textToSpeech.shutdown();
                } catch (Exception ignored) {}
                textToSpeech = null;
            }
        });
        super.handleOnDestroy();
    }

    private String mapSpeechError(int code) {
        switch (code) {
            case SpeechRecognizer.ERROR_AUDIO:
                return "Microphone audio recording error. Check if another app is using the mic.";
            case SpeechRecognizer.ERROR_CLIENT:
                return "Speech recognizer client error. Please try speaking again.";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "Microphone permission is required.";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "Network unreachable for Android speech recognition. Please check your connection.";
            case SpeechRecognizer.ERROR_NO_MATCH:
                return "no-match";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                return "no-speech";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "Speech recognizer is busy. Tap the orb to retry.";
            case SpeechRecognizer.ERROR_SERVER:
                return "Google speech server returned an error. Please try again.";
            case 12:
                return "Speech language (bn-BD / en-US) is not available on this device.";
            case 13:
                return "Offline speech language pack is unavailable on this device.";
            default:
                return "Speech recognition failed (error " + code + "). Please try again.";
        }
    }

    private boolean hasPerm(Context ctx, String permission) {
        return ContextCompat.checkSelfPermission(ctx, permission) == PackageManager.PERMISSION_GRANTED;
    }
}
