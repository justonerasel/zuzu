import { RecognitionLanguage } from '../types';
import { getNativeZuzuPlugin } from './permission';
import { transcribeAudioWithGemini } from './apiConfig';
import { stopSpeaking } from './audio';

export interface VoiceCaptureOptions {
  language: RecognitionLanguage;
  onStart?: () => void;
  onPartial?: (text: string) => void;
  onSttMetadata?: (meta: { source: 'native_speech' | 'web_speech' | 'cloud_gemini_transcribe'; firstPartialAt?: number }) => void;
  onResult: (finalText: string) => void;
  onEmptyEnd?: () => void;
  onPermissionDenied?: () => void;
  onError?: (message: string) => void;
}

export interface VoiceCaptureController {
  stop: () => void;
  cancel: () => void;
}

let activeCaptureCancelFn: (() => void) | null = null;
let activeFallbackAudioCtx: AudioContext | null = null;
let activeFallbackStream: MediaStream | null = null;
let globalSpeechSeq = 0;
let captureBusy = false;
let lastTeardownPromise: Promise<void> = Promise.resolve();

export function isVoiceCaptureActive(): boolean {
  return captureBusy || activeCaptureCancelFn !== null;
}

function releaseFallbackHardware(): void {
  if (activeFallbackAudioCtx) {
    try {
      void activeFallbackAudioCtx.close();
    } catch {}
    activeFallbackAudioCtx = null;
  }
  if (activeFallbackStream) {
    activeFallbackStream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
    activeFallbackStream = null;
  }
}

/** Guarantees any active mic capture, SpeechRecognizer, or AudioRecord session is immediately torn down. */
export function forceCancelAllVoiceCapture(): void {
  globalSpeechSeq += 1;
  const hadActive = captureBusy || activeCaptureCancelFn !== null;
  captureBusy = false;
  if (activeCaptureCancelFn) {
    const fn = activeCaptureCancelFn;
    activeCaptureCancelFn = null;
    try {
      fn();
    } catch {}
  }
  releaseFallbackHardware();
  const nativePlugin = getNativeZuzuPlugin();
  if (nativePlugin) {
    const cancels: Promise<unknown>[] = [];
    try {
      const p1 = nativePlugin.cancelNativeSpeech?.();
      if (p1 && typeof p1.then === 'function') cancels.push(p1.catch(() => {}));
    } catch {}
    try {
      const p2 = nativePlugin.stopNativeAudioCapture?.();
      if (p2 && typeof p2.then === 'function') cancels.push(p2.catch(() => {}));
    } catch {}
    if (cancels.length > 0 || hadActive) {
      lastTeardownPromise = Promise.all(cancels)
        .then(() => new Promise<void>((r) => setTimeout(r, 85)))
        .catch(() => {});
    }
  }
  emitMicLevel(0);
}

function emitMicLevel(level: number) {
  if (typeof window === 'undefined') return;
  const clamped = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
  window.dispatchEvent(new CustomEvent('zuzu-mic-level', { detail: { level: clamped } }));
}

function resolveRecognitionLanguage(lang: RecognitionLanguage): string {
  if (lang && lang !== 'auto') return lang;
  return 'auto';
}

function resolveWebSpeechLanguage(lang: RecognitionLanguage): string {
  if (lang && lang !== 'auto') return lang;
  if (typeof navigator !== 'undefined') {
    const navLang = (navigator.language || '').trim();
    if (navLang) {
      const lower = navLang.toLowerCase();
      if (lower === 'bn') return 'bn-BD';
      if (lower === 'en') return 'en-US';
      if (lower === 'hi') return 'hi-IN';
      if (lower === 'ur') return 'ur-PK';
      if (lower === 'ne') return 'ne-NP';
      return navLang;
    }
  }
  return 'en-US';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio clip.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Automatic Audio-Capture + Gemini Cloud Transcription Fallback.
 * Triggered seamlessly whenever Android SpeechRecognizer fails with Error 12 / 13
 * (ERROR_LANGUAGE_NOT_SUPPORTED / ERROR_LANGUAGE_UNAVAILABLE) or Web Speech API is missing.
 */
async function startCloudAudioRecordingFallback(params: {
  language: RecognitionLanguage;
  onListeningStarted?: () => void;
  onPartial?: (text: string) => void;
  onFinish: (text: string) => void;
  onPermissionDenied?: () => void;
  onError?: (message: string) => void;
  isCancelled: () => boolean;
}): Promise<VoiceCaptureController> {
  const {
    language,
    onListeningStarted,
    onPartial,
    onFinish,
    onPermissionDenied,
    onError,
    isCancelled
  } = params;
  const nativePlugin = getNativeZuzuPlugin();

  // Path A: Browser / WebView MediaRecorder with AudioContext silence auto-stop
  if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      if (isCancelled()) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        return { stop: () => {}, cancel: () => {} };
      }

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4'
      ];
      const mimeType = preferredTypes.find((t) => {
        try {
          return MediaRecorder.isTypeSupported(t);
        } catch {
          return false;
        }
      }) || '';

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      activeFallbackStream = stream;
      const chunks: BlobPart[] = [];
      let stopped = false;
      let maxTimer: ReturnType<typeof setTimeout> | null = null;
      let vadTimer: ReturnType<typeof setInterval> | null = null;
      let audioCtx: AudioContext | null = null;
      const transcribeAbort = new AbortController();

      const cleanupAudio = () => {
        emitMicLevel(0);
        if (maxTimer) { clearTimeout(maxTimer); maxTimer = null; }
        if (vadTimer) { clearInterval(vadTimer); vadTimer = null; }
        if (audioCtx) {
          if (activeFallbackAudioCtx === audioCtx) activeFallbackAudioCtx = null;
          try { audioCtx.close(); } catch {}
          audioCtx = null;
        }
        if (activeFallbackStream === stream) activeFallbackStream = null;
        stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      };

      const stopRecording = () => {
        if (stopped) return;
        stopped = true;
        cleanupAudio();
        try {
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
        } catch {}
      };

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = async () => {
        cleanupAudio();
        if (isCancelled()) return;
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunks, { type: finalMime });
        if (blob.size < 900) {
          onFinish('');
          return;
        }
        onPartial?.('Transcribing...');
        try {
          const b64 = await blobToBase64(blob);
          if (isCancelled()) return;
          const tx = await transcribeAudioWithGemini({
            audioBase64: b64,
            mimeType: finalMime.split(';')[0] || 'audio/webm',
            language,
            signal: transcribeAbort.signal
          });
          if (isCancelled()) return;
          if (tx.success) {
            onFinish(tx.text || '');
          } else {
            onError?.(tx.error || 'Cloud speech transcription failed.');
          }
        } catch (err: any) {
          if (err?.name === 'AbortError' || isCancelled()) return;
          onError?.(err?.message || 'Cloud speech transcription failed.');
        }
      };

      // RMS silence detection tuned for natural Bengali/English clause pauses (~1.43s silence after speech)
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          audioCtx = new AudioCtx();
          activeFallbackAudioCtx = audioCtx;
          const src = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const buf = new Uint8Array(analyser.fftSize);
          let heardSpeech = false;
          let silentTicks = 0;

          vadTimer = setInterval(() => {
            if (stopped || isCancelled()) return;
            analyser.getByteTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) {
              const v = (buf[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / buf.length);
            emitMicLevel(Math.min(1, rms * 6.5));
            if (rms > 0.022) {
              heardSpeech = true;
              silentTicks = 0;
            } else if (heardSpeech) {
              silentTicks++;
              if (silentTicks >= 13) {
                stopRecording();
              }
            }
          }, 110);
        }
      } catch {}

      recorder.start(250);
      onListeningStarted?.();
      onPartial?.('Listening...');
      maxTimer = setTimeout(() => stopRecording(), 14000);

      return {
        stop: () => stopRecording(),
        cancel: () => {
          stopped = true;
          try { transcribeAbort.abort(); } catch {}
          cleanupAudio();
          try {
            if (recorder.state !== 'inactive') recorder.stop();
          } catch {}
        }
      };
    } catch (recErr: any) {
      const name = recErr?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        onPermissionDenied?.();
        return { stop: () => {}, cancel: () => {} };
      }
      // Fall through to native PCM capture if MediaRecorder failed
    }
  }

  // Path B: Native Android AudioRecord WAV capture -> Gemini transcribe (with VAD silence auto-stop)
  if (nativePlugin?.startNativeAudioCapture && nativePlugin?.stopNativeAudioCapture) {
    let stopped = false;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;
    const nativeHandles: Array<{ remove: () => Promise<void> | void }> = [];
    const transcribeAbort = new AbortController();

    const cleanupNativeCaptureListeners = () => {
      emitMicLevel(0);
      if (maxTimer) { clearTimeout(maxTimer); maxTimer = null; }
      nativeHandles.forEach((h) => {
        try { h?.remove?.(); } catch {}
      });
      nativeHandles.length = 0;
    };

    const finishNativeCapture = async () => {
      if (stopped) return;
      stopped = true;
      cleanupNativeCaptureListeners();
      try {
        const res = await nativePlugin.stopNativeAudioCapture();
        if (isCancelled()) return;
        const b64 = String(res?.audioBase64 || '');
        if (!b64) {
          onFinish('');
          return;
        }
        onPartial?.('Transcribing...');
        const tx = await transcribeAudioWithGemini({
          audioBase64: b64,
          mimeType: String(res?.mimeType || 'audio/wav'),
          language,
          signal: transcribeAbort.signal
        });
        if (isCancelled()) return;
        if (tx.success) {
          onFinish(tx.text || '');
        } else {
          onError?.(tx.error || 'Cloud speech transcription failed.');
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || isCancelled()) return;
        onError?.(err?.message || 'Native audio capture failed.');
      }
    };

    try {
      if (nativePlugin.addListener) {
        nativeHandles.push(
          await nativePlugin.addListener('nativeSpeechRms', (data: any) => {
            if (!stopped && !isCancelled()) {
              emitMicLevel(Number(data?.level ?? 0));
            }
          })
        );
        nativeHandles.push(
          await nativePlugin.addListener('nativeAudioSilenceDetected', () => {
            if (!stopped && !isCancelled()) {
              void finishNativeCapture();
            }
          })
        );
      }

      await nativePlugin.startNativeAudioCapture();
      if (isCancelled()) {
        cleanupNativeCaptureListeners();
        nativePlugin.stopNativeAudioCapture().catch(() => {});
        return { stop: () => {}, cancel: () => {} };
      }
      onListeningStarted?.();
      onPartial?.('Listening...');
      maxTimer = setTimeout(() => {
        void finishNativeCapture();
      }, 14000);
      return {
        stop: () => {
          void finishNativeCapture();
        },
        cancel: () => {
          stopped = true;
          try { transcribeAbort.abort(); } catch {}
          cleanupNativeCaptureListeners();
          nativePlugin.stopNativeAudioCapture().catch(() => {});
        }
      };
    } catch (err: any) {
      cleanupNativeCaptureListeners();
      onError?.(err?.message || 'Could not capture audio for cloud transcription.');
      return { stop: () => {}, cancel: () => {} };
    }
  }

  onError?.('Speech recognition language unavailable on this device and cloud audio capture is unavailable.');
  return { stop: () => {}, cancel: () => {} };
}

/**
 * Starts multi-tier Speech-to-Text capture:
 * 1. On Capacitor Android APK: uses native android.speech.SpeechRecognizer with locale fallback chain
 *    and fires onStart strictly when onReadyForSpeech (nativeSpeechReady) signals mic active.
 * 2. Automatic Error 5/9/12/13 fallback: switches cleanly to audio capture + Gemini Cloud Transcription.
 * 3. On Web / Desktop Chrome/Edge: uses Web SpeechRecognition or Cloud Transcription fallback.
 */
export async function startVoiceCapture(options: VoiceCaptureOptions): Promise<VoiceCaptureController> {
  const {
    language,
    onStart,
    onPartial,
    onSttMetadata,
    onResult,
    onEmptyEnd,
    onPermissionDenied,
    onError
  } = options;

  // Stop any active TTS playback & prior mic capture so AudioRecord / MediaRecorder / SpeechRecognizer never contend
  stopSpeaking();
  if (activeCaptureCancelFn || captureBusy) {
    forceCancelAllVoiceCapture();
  }

  const seq = ++globalSpeechSeq;
  captureBusy = true;
  try {
    await lastTeardownPromise;
  } catch {}
  if (seq !== globalSpeechSeq) {
    return { stop: () => {}, cancel: () => {} };
  }
  const resolvedLang = resolveRecognitionLanguage(language);
  const nativePlugin = getNativeZuzuPlugin();

  let cancelled = false;
  let completed = false;
  let started = false;
  let firstPartialEmitted = false;
  let switchedToFallback = false;
  let latestTranscript = '';
  let fallbackController: VoiceCaptureController | null = null;

  const isStale = () => cancelled || seq !== globalSpeechSeq;

  const notifyPartialMetadata = (source: 'native_speech' | 'web_speech' | 'cloud_gemini_transcribe') => {
    if (firstPartialEmitted || isStale()) return;
    firstPartialEmitted = true;
    onSttMetadata?.({ source, firstPartialAt: Date.now() });
  };

  const notifyStartedOnce = () => {
    if (started || isStale()) return;
    started = true;
    onStart?.();
  };

  const finishOnce = (text: string) => {
    if (completed || isStale()) return;
    completed = true;
    if (seq === globalSpeechSeq) {
      activeCaptureCancelFn = null;
      captureBusy = false;
    }
    const clean = text.trim();
    if (clean.length > 0) {
      onResult(clean);
    } else {
      onEmptyEnd?.();
    }
  };

  // 1. Native Android Capacitor SpeechRecognizer path
  if (nativePlugin?.startNativeSpeech) {
    const handles: Array<{ remove: () => Promise<void> | void }> = [];
    let readyWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let endGraceTimer: ReturnType<typeof setTimeout> | null = null;

    const clearNativeTimers = () => {
      if (readyWatchdogTimer) {
        clearTimeout(readyWatchdogTimer);
        readyWatchdogTimer = null;
      }
      if (endGraceTimer) {
        clearTimeout(endGraceTimer);
        endGraceTimer = null;
      }
    };

    const cleanupNativeListeners = () => {
      emitMicLevel(0);
      clearNativeTimers();
      handles.forEach((h) => {
        try {
          h?.remove?.();
        } catch {}
      });
      handles.length = 0;
    };

    const controller: VoiceCaptureController = {
      stop: () => {
        if (fallbackController) {
          fallbackController.stop();
        } else {
          nativePlugin.stopNativeSpeech?.().catch(() => {});
        }
      },
      cancel: () => {
        cancelled = true;
        if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
        cleanupNativeListeners();
        if (fallbackController) {
          fallbackController.cancel();
        } else {
          nativePlugin.cancelNativeSpeech?.().catch(() => {});
        }
      }
    };
    activeCaptureCancelFn = controller.cancel;

    // When Android's own speech service is missing, broken or lacks microphone access
    // (common on Xiaomi/MIUI), record the audio ourselves and transcribe it with Gemini.
    const switchToCloudFallback = async () => {
      if (switchedToFallback || completed || isStale()) return;
      switchedToFallback = true;
      cleanupNativeListeners();
      try {
        await nativePlugin.cancelNativeSpeech?.();
      } catch {}
      if (isStale()) return;
      fallbackController = await startCloudAudioRecordingFallback({
        language,
        onListeningStarted: () => {
          onSttMetadata?.({ source: 'cloud_gemini_transcribe' });
          notifyStartedOnce();
        },
        onPartial: (p) => {
          if (p && p !== 'Listening...' && p !== 'Transcribing...') {
            notifyPartialMetadata('cloud_gemini_transcribe');
          }
          onPartial?.(p);
        },
        onFinish: (txText) => {
          onSttMetadata?.({ source: 'cloud_gemini_transcribe' });
          finishOnce(txText);
        },
        onPermissionDenied: () => {
          completed = true;
          if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
          onPermissionDenied?.();
        },
        onError: (fbErr) => {
          completed = true;
          if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
          onError?.(fbErr);
        },
        isCancelled: isStale
      });
      if (!isStale()) {
        activeCaptureCancelFn = () => {
          cancelled = true;
          fallbackController?.cancel();
        };
      }
    };

    try {
      if (nativePlugin.addListener) {
        handles.push(
          await nativePlugin.addListener('nativeSpeechReady', () => {
            if (isStale() || switchedToFallback) return;
            if (readyWatchdogTimer) {
              clearTimeout(readyWatchdogTimer);
              readyWatchdogTimer = null;
            }
            notifyStartedOnce();
          })
        );
        handles.push(
          await nativePlugin.addListener('nativeSpeechPartial', (data: any) => {
            if (isStale() || switchedToFallback) return;
            if (readyWatchdogTimer) {
              clearTimeout(readyWatchdogTimer);
              readyWatchdogTimer = null;
            }
            notifyStartedOnce();
            const txt = String(data?.text || '');
            if (txt) {
              latestTranscript = txt;
              notifyPartialMetadata('native_speech');
              onPartial?.(txt);
            }
          })
        );
        handles.push(
          await nativePlugin.addListener('nativeSpeechRms', (data: any) => {
            if (isStale() || switchedToFallback) return;
            emitMicLevel(Number(data?.level ?? 0));
          })
        );
        handles.push(
          await nativePlugin.addListener('nativeSpeechResult', (data: any) => {
            if (isStale() || switchedToFallback) return;
            cleanupNativeListeners();
            onSttMetadata?.({ source: 'native_speech' });
            const txt = String(data?.text || latestTranscript || '');
            finishOnce(txt);
          })
        );
        handles.push(
          await nativePlugin.addListener('nativeSpeechEnd', () => {
            if (isStale() || switchedToFallback) return;
            if (endGraceTimer) clearTimeout(endGraceTimer);
            // Allow slower OEM onResults final callback after Bangla pauses
            const waitMs = latestTranscript.trim().length > 0 ? 420 : 900;
            endGraceTimer = setTimeout(() => {
              endGraceTimer = null;
              if (!completed && !isStale() && !switchedToFallback) {
                cleanupNativeListeners();
                finishOnce(latestTranscript);
              }
            }, waitMs);
          })
        );
        handles.push(
          await nativePlugin.addListener('nativeSpeechError', (err: any) => {
            if (isStale() || completed || switchedToFallback) return;
            cleanupNativeListeners();
            const msg = String(err?.message || 'Speech recognition failed. Please try again.');
            const errCode = Number(err?.code || 0);

            // 5 = client error, 9 = speech service has no mic access, 12/13 = language/service problem
            if ([5, 9, 12, 13].includes(errCode) && latestTranscript.trim().length === 0) {
              void switchToCloudFallback();
              return;
            }

            if (/permission/i.test(msg) || errCode === 9) {
              completed = true;
              if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
              onPermissionDenied?.();
              return;
            }
            if (latestTranscript.trim().length > 0) {
              finishOnce(latestTranscript);
              return;
            }

            completed = true;
            if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
            if (msg === 'no-speech' || msg === 'no-match' || errCode === 6 || errCode === 7) {
              onEmptyEnd?.();
            } else {
              onError?.(msg);
            }
          })
        );
      }

      if (isStale()) {
        cleanupNativeListeners();
        return { stop: () => {}, cancel: () => {} };
      }

      // Guard against Android SpeechRecognizer silently hanging before onReadyForSpeech
      readyWatchdogTimer = setTimeout(() => {
        readyWatchdogTimer = null;
        if (!started && !completed && !isStale()) {
          void switchToCloudFallback();
        }
      }, 2200);

      await nativePlugin.startNativeSpeech({ language: resolvedLang });
      if (isStale()) {
        cleanupNativeListeners();
        nativePlugin.cancelNativeSpeech?.().catch(() => {});
        return { stop: () => {}, cancel: () => {} };
      }
      return controller;
    } catch (nativeErr: any) {
      cleanupNativeListeners();
      const errCode = String(nativeErr?.code || nativeErr?.message || '');
      if (/PERMISSION_DENIED/i.test(errCode)) {
        completed = true;
        if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
        onPermissionDenied?.();
        return { stop: () => {}, cancel: () => {} };
      }
      if (/UNAVAILABLE/i.test(errCode)) {
        await switchToCloudFallback();
        return controller;
      }
      completed = true;
      if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
      onError?.(nativeErr?.message || 'Failed to start Android SpeechRecognizer.');
      return { stop: () => {}, cancel: () => {} };
    }
  }

  // 2. Web / Browser SpeechRecognition path
  const SpeechRecognitionClass =
    typeof window !== 'undefined' &&
    ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  if (!SpeechRecognitionClass) {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      fallbackController = await startCloudAudioRecordingFallback({
        language,
        onListeningStarted: () => {
          onSttMetadata?.({ source: 'cloud_gemini_transcribe' });
          notifyStartedOnce();
        },
        onPartial: (p) => {
          if (p && p !== 'Listening...' && p !== 'Transcribing...') {
            notifyPartialMetadata('cloud_gemini_transcribe');
          }
          onPartial?.(p);
        },
        onFinish: (txText) => {
          onSttMetadata?.({ source: 'cloud_gemini_transcribe' });
          finishOnce(txText);
        },
        onPermissionDenied: () => {
          completed = true;
          if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
          onPermissionDenied?.();
        },
        onError: (fbErr) => {
          completed = true;
          if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
          onError?.(fbErr);
        },
        isCancelled: isStale
      });
      if (!isStale()) {
        activeCaptureCancelFn = () => {
          cancelled = true;
          fallbackController?.cancel();
        };
      }
      return fallbackController;
    }
    if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
    onError?.('Speech recognition is not supported on this device/browser.');
    return { stop: () => {}, cancel: () => {} };
  }

  const recognition = new SpeechRecognitionClass();
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.lang = resolveWebSpeechLanguage(language);

  const webController: VoiceCaptureController = {
    stop: () => {
      if (fallbackController) {
        fallbackController.stop();
        return;
      }
      try {
        recognition.stop();
      } catch {}
    },
    cancel: () => {
      cancelled = true;
      if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
      if (fallbackController) {
        fallbackController.cancel();
        return;
      }
      try {
        recognition.abort();
      } catch {}
    }
  };
  activeCaptureCancelFn = webController.cancel;

  recognition.onstart = () => {
    onSttMetadata?.({ source: 'web_speech' });
    notifyStartedOnce();
  };

  recognition.onresult = (event: any) => {
    if (isStale()) return;
    notifyStartedOnce();
    let combined = '';
    for (let i = 0; i < event.results.length; i++) {
      combined += event.results[i]?.[0]?.transcript || '';
    }
    latestTranscript = combined;
    if (combined) {
      notifyPartialMetadata('web_speech');
      onPartial?.(combined);
    }
  };

  recognition.onerror = (event: any) => {
    if (isStale() || completed || switchedToFallback) return;
    const err = event?.error || '';
    if (err === 'not-allowed' || err === 'service-not-allowed') {
      completed = true;
      if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
      onPermissionDenied?.();
      return;
    }
    if (latestTranscript.trim().length > 0) {
      onSttMetadata?.({ source: 'web_speech' });
      finishOnce(latestTranscript);
      return;
    }
    completed = true;
    if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
    if (err === 'no-speech' || err === 'no-match' || err === 'aborted') {
      onEmptyEnd?.();
    } else if (err === 'audio-capture') {
      onError?.('No active microphone device detected or audio input is busy.');
    } else if (err === 'language-not-supported') {
      onError?.(`Speech language (${resolvedLang}) is not supported in this browser.`);
    } else if (err === 'network') {
      onError?.('Speech recognition network error. Check your internet connection.');
    } else {
      onError?.(`Speech recognition error: ${err || 'recognition failed'}`);
    }
  };

  recognition.onend = () => {
    if (!switchedToFallback) {
      onSttMetadata?.({ source: 'web_speech' });
      finishOnce(latestTranscript);
    }
  };

  try {
    recognition.start();
  } catch (startErr: any) {
    if (seq === globalSpeechSeq) { activeCaptureCancelFn = null; captureBusy = false; }
    onError?.(startErr?.message || 'Failed to start microphone recognition.');
  }

  return webController;
}

