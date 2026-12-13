import { EmotionStyleId, GfIntensity, PersonalityId, VoiceIdentity } from '../types';
import { getNativeZuzuPlugin } from './permission';
import { directGeminiSpeechGenerate } from './apiConfig';
import { EMOTION_STYLES } from '../constants/emotionStyles';
import {
  detectMessageLanguage,
  inferEmotionFromContext,
  parseEmotionTaggedResponse,
  resolveTtsStylePrompt,
  stripSpeechControlArtifacts
} from './conversationEngine';

let nativeTtsHandles: Array<{ remove: () => Promise<void> | void }> = [];
let browserSpeechFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let nativeTtsWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
let mutedSilentTimer: ReturnType<typeof setTimeout> | null = null;
let speechGenerationSeq = 0;
let currentGeminiAudio: HTMLAudioElement | null = null;
let currentGeminiAudioUrl: string | null = null;
let currentGeminiVolume = 1.0;
let ttsAbortController: AbortController | null = null;
let activeFallbackMuteHandler: (() => void) | null = null;
let speakingMuted = false;
let activeStreamTtsAbort: AbortController | null = null;

// Audio context for subtle UI sound effects
let audioCtx: AudioContext | null = null;
function getAudioContext(): AudioContext {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    audioCtx = new AudioContextClass();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

/**
 * Must be invoked synchronously inside user tap/click event handlers
 * so Android WebView / mobile browsers unlock audio output cleanly.
 */
export function resumeAudioContextOnGesture(): void {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
  } catch {
    // AudioContext may be unavailable in restricted environments
  }
}

let uiSoundsEnabled = true;
const voiceQuietSources = new Set<string>();
let postVoiceHapticCooldownUntil = 0;

function isUserSoundEffectsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = localStorage.getItem('zuzu_settings_v2');
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    return parsed?.soundEffects !== false;
  } catch {
    return true;
  }
}

/** Suppresses all app-generated UI/tap/haptic sounds during active Voice Mode and restores user preference when ended. */
export function setVoiceModeQuiet(source: string, active: boolean): void {
  if (active) {
    voiceQuietSources.add(source);
  } else {
    voiceQuietSources.delete(source);
    if (voiceQuietSources.size === 0) {
      postVoiceHapticCooldownUntil = Date.now() + 900;
    }
  }
}

export function isVoiceModeQuiet(): boolean {
  return voiceQuietSources.size > 0;
}

/** The voice screen turns the small beep sounds off so the conversation stays quiet. */
export function setUiSoundsEnabled(enabled: boolean): void {
  uiSoundsEnabled = enabled;
}

export function setSpeakingMuted(muted: boolean): void {
  speakingMuted = Boolean(muted);
  if (currentGeminiAudio) {
    try {
      currentGeminiAudio.muted = speakingMuted;
      currentGeminiAudio.volume = speakingMuted ? 0 : currentGeminiVolume;
    } catch {}
  }
  if (speakingMuted && activeFallbackMuteHandler) {
    const handler = activeFallbackMuteHandler;
    activeFallbackMuteHandler = null;
    try {
      handler();
    } catch {}
  }
}

export function isSpeakingMuted(): boolean {
  return speakingMuted;
}

export function playHapticSound(type: 'switch' | 'listen_start' | 'listen_stop' | 'message_sent'): void {
  if (
    !uiSoundsEnabled ||
    voiceQuietSources.size > 0 ||
    Date.now() < postVoiceHapticCooldownUntil ||
    speakingMuted ||
    !isUserSoundEffectsEnabled()
  ) {
    return;
  }
  try {
    const ctx = getAudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;

    if (type === 'switch') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.15);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.start(now);
      osc.stop(now + 0.3);
    } else if (type === 'listen_start') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(780, now + 0.1);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (type === 'listen_stop') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(580, now);
      osc.frequency.exponentialRampToValueAtTime(329.63, now + 0.12);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (type === 'message_sent') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(600, now);
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.07);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.12);
    }

    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      if (type === 'switch') navigator.vibrate([25, 40, 30]);
      else navigator.vibrate(20);
    }
  } catch {
    // Non-fatal if audio context not permitted
  }
}

export interface SpeakOptions {
  text: string;
  voiceIdentity: VoiceIdentity;
  voiceName?: string;
  customGeminiKey?: string;
  emotionStyle?: EmotionStyleId;
  personality?: PersonalityId;
  gfIntensity?: GfIntensity;
  languageHint?: string;
  speechRate?: number;
  volume?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (error: any) => void;
}

function clearNativeTtsListeners(): void {
  nativeTtsHandles.forEach((h) => {
    try {
      h?.remove?.();
    } catch {}
  });
  nativeTtsHandles = [];
}

export function stopSpeaking(): void {
  speechGenerationSeq += 1;
  activeFallbackMuteHandler = null;
  if (voiceQuietSources.size > 0 || currentGeminiAudio || ttsAbortController || activeStreamTtsAbort) {
    postVoiceHapticCooldownUntil = Date.now() + 900;
  }

  if (ttsAbortController) {
    try {
      ttsAbortController.abort();
    } catch {}
    ttsAbortController = null;
  }

  if (activeStreamTtsAbort) {
    try {
      activeStreamTtsAbort.abort();
    } catch {}
    activeStreamTtsAbort = null;
  }

  if (mutedSilentTimer) {
    clearTimeout(mutedSilentTimer);
    mutedSilentTimer = null;
  }

  if (currentGeminiAudio) {
    try {
      currentGeminiAudio.pause();
      currentGeminiAudio.removeAttribute('src');
      currentGeminiAudio.load();
    } catch {}
    currentGeminiAudio = null;
  }
  if (currentGeminiAudioUrl) {
    try {
      URL.revokeObjectURL(currentGeminiAudioUrl);
    } catch {}
    currentGeminiAudioUrl = null;
  }

  if (browserSpeechFallbackTimer) {
    clearTimeout(browserSpeechFallbackTimer);
    browserSpeechFallbackTimer = null;
  }

  if (nativeTtsWatchdogTimer) {
    clearTimeout(nativeTtsWatchdogTimer);
    nativeTtsWatchdogTimer = null;
  }

  clearNativeTtsListeners();
  const nativePlugin = getNativeZuzuPlugin();
  if (nativePlugin?.stopNativeSpeak) {
    try {
      nativePlugin.stopNativeSpeak().catch(() => {});
    } catch {}
  }

  if (typeof window !== 'undefined' && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}

function cleanTextForSpeech(text: string): string {
  const withoutTags = stripSpeechControlArtifacts(text);
  return withoutTags
    .replace(/```[\s\S]*?```/g, 'Code snippet omitted.')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_#~|]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function detectSpeechLocale(text: string, hint?: string): string {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn-BD';
  if (/[\u0600-\u06FF\u0750-\u077F\u0900-\u097F\u3040-\u30FF\uAC00-\uD7AF\u4E00-\u9FFF]/.test(text)) {
    return detectMessageLanguage(text).ttsLocale;
  }
  if (hint && hint !== 'auto' && hint !== 'bn-en') return hint;
  return 'en-US';
}

async function speakWithDeviceFallback(params: {
  text: string;
  voiceIdentity: VoiceIdentity;
  emotionStyle?: EmotionStyleId;
  languageHint?: string;
  speechRate: number;
  volume: number;
  seq: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: any) => void;
}): Promise<void> {
  if (params.seq !== speechGenerationSeq) return;

  const cleanText = cleanTextForSpeech(params.text);
  if (!cleanText) {
    params.onEnd?.();
    return;
  }

  if (speakingMuted) {
    params.onStart?.();
    mutedSilentTimer = setTimeout(() => {
      mutedSilentTimer = null;
      if (params.seq === speechGenerationSeq) {
        params.onEnd?.();
      }
    }, 350);
    return;
  }

  const locale = detectSpeechLocale(cleanText, params.languageHint);
  const styleDef = EMOTION_STYLES[params.emotionStyle || 'neutral'] || EMOTION_STYLES.neutral;
  const safeRate = Math.max(0.75, Math.min(1.45, params.speechRate * styleDef.fallbackRateMultiplier));
  const basePitch = params.voiceIdentity === 'male' ? 0.93 : 1.09;
  const pitch = Math.max(0.8, Math.min(1.25, basePitch * styleDef.fallbackPitch));

  const nativePlugin = getNativeZuzuPlugin();
  if (nativePlugin?.speakNative) {
    try {
      clearNativeTtsListeners();
      let doneCalled = false;
      const done = () => {
        if (doneCalled) return;
        doneCalled = true;
        activeFallbackMuteHandler = null;
        if (nativeTtsWatchdogTimer) {
          clearTimeout(nativeTtsWatchdogTimer);
          nativeTtsWatchdogTimer = null;
        }
        clearNativeTtsListeners();
        if (params.seq === speechGenerationSeq) {
          params.onEnd?.();
        }
      };

      activeFallbackMuteHandler = () => {
        try {
          nativePlugin.stopNativeSpeak?.().catch(() => {});
        } catch {}
        done();
      };

      if (nativePlugin.addListener) {
        nativeTtsHandles.push(
          await nativePlugin.addListener('nativeTtsStart', () => {
            if (params.seq === speechGenerationSeq) params.onStart?.();
          })
        );
        nativeTtsHandles.push(
          await nativePlugin.addListener('nativeTtsEnd', () => done())
        );
        nativeTtsHandles.push(
          await nativePlugin.addListener('nativeTtsError', () => done())
        );
      }

      if (params.seq !== speechGenerationSeq) {
        activeFallbackMuteHandler = null;
        clearNativeTtsListeners();
        return;
      }
      if (speakingMuted) {
        activeFallbackMuteHandler = null;
        clearNativeTtsListeners();
        done();
        return;
      }
      params.onStart?.();
      const watchdogMs = Math.max(5000, Math.min(35000, cleanText.length * 140));
      nativeTtsWatchdogTimer = setTimeout(() => done(), watchdogMs);

      await nativePlugin.speakNative({
        text: cleanText,
        language: locale,
        rate: safeRate,
        pitch
      });
      return;
    } catch (nativeErr) {
      activeFallbackMuteHandler = null;
      if (nativeTtsWatchdogTimer) {
        clearTimeout(nativeTtsWatchdogTimer);
        nativeTtsWatchdogTimer = null;
      }
      clearNativeTtsListeners();
      console.warn('[Zuzu Audio] Native Android TTS unavailable, using browser speech:', nativeErr);
    }
  }

  speakWithBrowserSpeech({
    text: cleanText,
    voiceIdentity: params.voiceIdentity,
    emotionStyle: params.emotionStyle,
    languageHint: locale,
    speechRate: safeRate,
    volume: params.volume,
    seq: params.seq,
    onStart: params.onStart,
    onEnd: params.onEnd,
    onError: params.onError
  });
}

function splitIntoSpeechChunks(text: string): string[] {
  const sentences = text.split(/(?<=[.!?\u0964\u2026\n])\s+/).map((x) => x.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  let total = 0;
  for (const sentence of sentences) {
    // keep the first chunk short so the voice starts quickly
    const limit = chunks.length === 0 ? 180 : 420;
    if (current && (current + ' ' + sentence).length > limit) {
      chunks.push(current);
      total += current.length;
      current = sentence;
    } else {
      current = current ? current + ' ' + sentence : sentence;
    }
    if (total > 1800) break;
  }
  if (current) chunks.push(current);
  return chunks.slice(0, 6);
}

/** Plays a Gemini voice clip. Resolves 'played', 'stopped' (interrupted) or 'failed' (could not start). */
function playGeminiClip(
  blob: Blob,
  seq: number,
  rate: number,
  volume: number,
  onStartOnce: () => void
): Promise<'played' | 'stopped' | 'failed'> {
  return new Promise((resolve) => {
    if (seq !== speechGenerationSeq) {
      resolve('stopped');
      return;
    }
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    currentGeminiVolume = volume;
    audio.muted = speakingMuted;
    audio.volume = speakingMuted ? 0 : volume;
    audio.playbackRate = rate;
    currentGeminiAudio = audio;
    currentGeminiAudioUrl = url;

    let settled = false;
    const finish = (result: 'played' | 'stopped' | 'failed') => {
      if (settled) return;
      settled = true;
      try {
        URL.revokeObjectURL(url);
      } catch {}
      if (currentGeminiAudio === audio) currentGeminiAudio = null;
      if (currentGeminiAudioUrl === url) currentGeminiAudioUrl = null;
      resolve(result);
    };

    audio.onplaying = () => {
      if (seq === speechGenerationSeq) onStartOnce();
    };
    audio.onended = () => finish(seq === speechGenerationSeq ? 'played' : 'stopped');
    audio.onpause = () => {
      if (seq !== speechGenerationSeq) finish('stopped');
    };
    audio.onerror = () => finish('failed');

    audio.play().catch(() => finish('failed'));
  });
}

/**
 * Human-sounding voice through Gemini TTS (needs the user's Gemini key).
 * Returns true if it handled the speech (finished or was interrupted),
 * false if it could not start, so the caller can use the phone's built-in voice.
 */
async function speakWithGeminiVoice(params: {
  text: string;
  voiceIdentity: VoiceIdentity;
  voiceName?: string;
  apiKey: string;
  stylePrompt?: string;
  speechRate: number;
  volume: number;
  seq: number;
  onStart?: () => void;
  onEnd?: () => void;
}): Promise<boolean> {
  const chunks = splitIntoSpeechChunks(params.text);
  if (chunks.length === 0) return false;

  const voiceName = (params.voiceName || '').split(/[\s(]/)[0] || (params.voiceIdentity === 'male' ? 'Orus' : 'Kore');
  const controller = new AbortController();
  ttsAbortController = controller;

  const generate = (chunk: string): Promise<Blob | null> =>
    directGeminiSpeechGenerate({
      apiKey: params.apiKey,
      text: chunk,
      voiceName,
      stylePrompt: params.stylePrompt,
      signal: controller.signal
    }).catch(() => null);

  let started = false;
  const onStartOnce = () => {
    if (started) return;
    started = true;
    params.onStart?.();
  };

  try {
    let nextBlob: Promise<Blob | null> = generate(chunks[0]);
    for (let i = 0; i < chunks.length; i++) {
      if (params.seq !== speechGenerationSeq || controller.signal.aborted) return true;
      const blob = await nextBlob;
      if (params.seq !== speechGenerationSeq || controller.signal.aborted) return true;
      if (!blob) {
        if (!started) return false;
        break;
      }
      nextBlob = i + 1 < chunks.length ? generate(chunks[i + 1]) : Promise.resolve(null);
      const result = await playGeminiClip(blob, params.seq, params.speechRate, params.volume, onStartOnce);
      if (result === 'stopped') return true;
      if (result === 'failed') {
        if (!started) return false;
        break;
      }
    }

    if (params.seq === speechGenerationSeq) params.onEnd?.();
    return true;
  } finally {
    if (ttsAbortController === controller) {
      ttsAbortController = null;
    }
  }
}

export interface StreamingTtsSession {
  pushText: (accumulatedText: string, emotionHint?: EmotionStyleId) => void;
  finish: (finalText: string, emotionHint?: EmotionStyleId) => Promise<void>;
  cancel: () => void;
}

/**
 * Pipelined Streaming TTS Session:
 * Starts synthesizing Sentence 1 via Gemini TTS as soon as the first natural clause/sentence
 * arrives from the streaming LLM, cutting first-audio wait time without sacrificing voice quality.
 */
export function createStreamingTtsSession(options: {
  voiceIdentity: VoiceIdentity;
  voiceName?: string;
  customGeminiKey?: string;
  personality?: PersonalityId;
  gfIntensity?: GfIntensity;
  languageHint?: string;
  speechRate?: number;
  volume?: number;
  onStart?: () => void;
  onFirstAudio?: () => void;
  onEnd?: () => void;
}): StreamingTtsSession {
  stopSpeaking();
  const seq = speechGenerationSeq;
  const geminiKey = (options.customGeminiKey || '').trim();
  const safeRate = Math.max(0.75, Math.min(1.5, options.speechRate ?? 1.0));
  const safeVolume = Math.max(0, Math.min(1, options.volume ?? 1.0));
  const personality = options.personality || 'Normal';
  const gfIntensity = options.gfIntensity || 'sweet';

  const controller = new AbortController();
  activeStreamTtsAbort = controller;

  let cancelled = false;
  let finishedPushing = false;
  let committedLength = 0;
  let startedOnce = false;
  let endedOnce = false;
  let detectedEmotion: EmotionStyleId = 'neutral';
  let latestCleanBuffer = '';

  const chunkTasks: Array<{ text: string; promise: Promise<Blob | null> }> = [];
  let playbackRunning = false;
  let playbackResolve: (() => void) | null = null;
  let playbackPromise: Promise<void> | null = null;

  const fireStartOnce = () => {
    if (startedOnce || cancelled || seq !== speechGenerationSeq) return;
    startedOnce = true;
    options.onFirstAudio?.();
    options.onStart?.();
  };

  const fireEndOnce = () => {
    if (endedOnce) return;
    endedOnce = true;
    if (activeStreamTtsAbort === controller) {
      activeStreamTtsAbort = null;
    }
    if (!cancelled && seq === speechGenerationSeq) {
      options.onEnd?.();
    }
  };

  const buildStyleForChunk = (sampleText: string): string => {
    const resolvedEmotion =
      detectedEmotion !== 'neutral'
        ? detectedEmotion
        : inferEmotionFromContext(sampleText, personality, gfIntensity);
    const lang = detectSpeechLocale(sampleText, options.languageHint);
    return resolveTtsStylePrompt({
      emotionStyle: resolvedEmotion,
      text: sampleText,
      personality,
      voiceIdentity: options.voiceIdentity,
      gfIntensity,
      languageHint: lang
    });
  };

  const voiceName =
    (options.voiceName || '').split(/[\s(]/)[0] ||
    (options.voiceIdentity === 'male' ? 'Orus' : 'Kore');

  const enqueueChunk = (chunkText: string) => {
    const cleanedChunk = cleanTextForSpeech(chunkText);
    if (!cleanedChunk || !geminiKey || cancelled || seq !== speechGenerationSeq) return;
    const stylePrompt = buildStyleForChunk(cleanedChunk);
    const promise = directGeminiSpeechGenerate({
      apiKey: geminiKey,
      text: cleanedChunk,
      voiceName,
      stylePrompt,
      signal: controller.signal
    }).catch(() => null);
    chunkTasks.push({ text: cleanedChunk, promise });
    if (!playbackRunning) {
      startPlaybackLoop();
    }
  };

  const startPlaybackLoop = () => {
    if (playbackRunning) return;
    playbackRunning = true;
    playbackPromise = (async () => {
      let idx = 0;
      let fallbackNeededFromIdx = -1;

      while (true) {
        if (cancelled || seq !== speechGenerationSeq || controller.signal.aborted) break;
        if (idx >= chunkTasks.length) {
          if (finishedPushing) break;
          await new Promise((r) => setTimeout(r, 35));
          continue;
        }

        const task = chunkTasks[idx];
        const blob = await task.promise;
        if (cancelled || seq !== speechGenerationSeq || controller.signal.aborted) break;

        if (!blob) {
          if (!startedOnce) {
            fallbackNeededFromIdx = idx;
            break;
          }
          // Continue remaining Gemini chunks smoothly by synthesizing only this failed chunk locally
          await speakWithDeviceFallback({
            text: task.text,
            voiceIdentity: options.voiceIdentity,
            emotionStyle: detectedEmotion,
            languageHint: detectSpeechLocale(task.text, options.languageHint),
            speechRate: safeRate,
            volume: safeVolume,
            seq,
            onStart: fireStartOnce
          });
          idx += 1;
          continue;
        }

        const res = await playGeminiClip(blob, seq, safeRate, safeVolume, fireStartOnce);
        if (res === 'stopped') break;
        if (res === 'failed') {
          if (!startedOnce) {
            fallbackNeededFromIdx = idx;
            break;
          }
          await speakWithDeviceFallback({
            text: task.text,
            voiceIdentity: options.voiceIdentity,
            emotionStyle: detectedEmotion,
            languageHint: detectSpeechLocale(task.text, options.languageHint),
            speechRate: safeRate,
            volume: safeVolume,
            seq,
            onStart: fireStartOnce
          });
          idx += 1;
          continue;
        }
        idx += 1;
      }

      if (fallbackNeededFromIdx >= 0 && !cancelled && seq === speechGenerationSeq) {
        const remaining = [
          chunkTasks.slice(fallbackNeededFromIdx).map((t) => t.text).join(' '),
          latestCleanBuffer.slice(committedLength).trim()
        ]
          .filter(Boolean)
          .join(' ')
          .trim();
        if (remaining) {
          await speakWithDeviceFallback({
            text: remaining,
            voiceIdentity: options.voiceIdentity,
            emotionStyle: detectedEmotion,
            languageHint: detectSpeechLocale(remaining, options.languageHint),
            speechRate: safeRate,
            volume: safeVolume,
            seq,
            onStart: fireStartOnce,
            onEnd: fireEndOnce,
            onError: fireEndOnce
          });
          playbackRunning = false;
          playbackResolve?.();
          return;
        }
      }

      playbackRunning = false;
      fireEndOnce();
      playbackResolve?.();
    })();
  };

  return {
    pushText(accumulatedText: string, emotionHint?: EmotionStyleId) {
      if (cancelled || finishedPushing || seq !== speechGenerationSeq) return;
      const parsed = parseEmotionTaggedResponse(accumulatedText, true);
      if (emotionHint && emotionHint !== 'neutral') {
        detectedEmotion = emotionHint;
      } else if (parsed.emotionStyle !== 'neutral') {
        detectedEmotion = parsed.emotionStyle;
      }

      latestCleanBuffer = parsed.cleanText;
      if (!geminiKey) return;

      const uncommitted = latestCleanBuffer.slice(committedLength);
      if (uncommitted.length < 28) return;

      // Look for first complete sentence boundary while avoiding choppy micro-chunks
      const boundaryMatch = uncommitted.match(/[.!?\u0964\u2026\n](?:\s+|$)/);
      if (boundaryMatch && boundaryMatch.index !== undefined) {
        const endIdx = boundaryMatch.index + boundaryMatch[0].length;
        const candidate = uncommitted.slice(0, endIdx).trim();
        if (candidate.length >= 24) {
          committedLength += endIdx;
          enqueueChunk(candidate);
          return;
        }
      }

      // If first chunk is long without sentence punctuation, flush at clause comma/dash after 95 chars
      if (chunkTasks.length === 0 && uncommitted.length >= 95) {
        const clauseMatch = uncommitted.slice(0, 140).match(/^(.{45,135}[,;:\u2014-])\s+/);
        if (clauseMatch) {
          const endIdx = clauseMatch[0].length;
          const candidate = uncommitted.slice(0, endIdx).trim();
          committedLength += endIdx;
          enqueueChunk(candidate);
        }
      }
    },

    async finish(finalText: string, emotionHint?: EmotionStyleId): Promise<void> {
      if (cancelled || seq !== speechGenerationSeq) return;
      finishedPushing = true;

      const parsed = parseEmotionTaggedResponse(finalText, false);
      if (emotionHint && emotionHint !== 'neutral') {
        detectedEmotion = emotionHint;
      } else if (parsed.emotionStyle !== 'neutral') {
        detectedEmotion = parsed.emotionStyle;
      }

      const fullClean = cleanTextForSpeech(parsed.cleanText);
      latestCleanBuffer = fullClean;

      if (!fullClean) {
        fireEndOnce();
        return;
      }

      // No Gemini key or no pipelined chunks yet: run standard speakText flow cleanly
      if (!geminiKey || chunkTasks.length === 0) {
        await speakText({
          text: fullClean,
          voiceIdentity: options.voiceIdentity,
          voiceName: options.voiceName,
          customGeminiKey: geminiKey,
          emotionStyle: detectedEmotion,
          personality,
          gfIntensity,
          languageHint: options.languageHint,
          speechRate: safeRate,
          volume: safeVolume,
          onStart: fireStartOnce,
          onEnd: fireEndOnce,
          onError: fireEndOnce
        });
        return;
      }

      const tail = fullClean.slice(committedLength).trim();
      if (tail) {
        committedLength = fullClean.length;
        for (const extraChunk of splitIntoSpeechChunks(tail)) {
          enqueueChunk(extraChunk);
        }
      }

      if (playbackPromise) {
        await playbackPromise;
      } else {
        fireEndOnce();
      }
    },

    cancel() {
      cancelled = true;
      finishedPushing = true;
      try {
        controller.abort();
      } catch {}
      if (activeStreamTtsAbort === controller) {
        activeStreamTtsAbort = null;
      }
      stopSpeaking();
      playbackResolve?.();
    }
  };
}

/**
 * Voice output: human-sounding Gemini voice first (when the user has a Gemini key),
 * then Android's built-in TextToSpeech (ZuzuNative.speakNative) / browser SpeechSynthesis as fallback.
 */
export async function speakText(options: SpeakOptions): Promise<void> {
  const {
    text,
    voiceIdentity,
    emotionStyle,
    personality = 'Normal',
    gfIntensity = 'sweet',
    languageHint,
    speechRate = 1.0,
    volume = 1.0,
    onStart,
    onEnd,
    onError
  } = options;

  stopSpeaking();
  const seq = speechGenerationSeq;

  const parsed = parseEmotionTaggedResponse(text, false);
  const cleanText = cleanTextForSpeech(parsed.cleanText);
  if (!cleanText) {
    onEnd?.();
    return;
  }

  const resolvedEmotion: EmotionStyleId =
    emotionStyle && emotionStyle !== 'neutral'
      ? emotionStyle
      : parsed.emotionStyle !== 'neutral'
      ? parsed.emotionStyle
      : inferEmotionFromContext(cleanText, personality, gfIntensity);

  const detectedLang = detectSpeechLocale(cleanText, languageHint);
  const stylePrompt = resolveTtsStylePrompt({
    emotionStyle: resolvedEmotion,
    text: cleanText,
    personality,
    voiceIdentity,
    gfIntensity,
    languageHint: detectedLang
  });

  const safeRate = Math.max(0.75, Math.min(1.5, speechRate));
  const safeVolume = Math.max(0, Math.min(1, volume));

  const geminiKey = (options.customGeminiKey || '').trim();
  if (geminiKey) {
    const handled = await speakWithGeminiVoice({
      text: cleanText,
      voiceIdentity,
      voiceName: options.voiceName,
      apiKey: geminiKey,
      stylePrompt,
      speechRate: safeRate,
      volume: safeVolume,
      seq,
      onStart,
      onEnd
    });
    if (handled) return;
    if (seq !== speechGenerationSeq) return;
  }

  // Fallback: the phone's built-in voice calibrated with emotion & multilingual locale
  await speakWithDeviceFallback({
    text: cleanText,
    voiceIdentity,
    emotionStyle: resolvedEmotion,
    languageHint: detectedLang,
    speechRate: safeRate,
    volume: safeVolume,
    seq,
    onStart,
    onEnd,
    onError
  });
}

function speakWithBrowserSpeech({
  text,
  voiceIdentity,
  emotionStyle,
  languageHint,
  speechRate = 1.0,
  volume = 1.0,
  seq,
  onStart,
  onEnd,
  onError
}: {
  text: string;
  voiceIdentity: VoiceIdentity;
  emotionStyle?: EmotionStyleId;
  languageHint?: string;
  speechRate?: number;
  volume?: number;
  seq: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: any) => void;
}): void {
  if (typeof window === 'undefined' || !window.speechSynthesis || seq !== speechGenerationSeq) {
    if (seq === speechGenerationSeq) onEnd?.();
    return;
  }

  if (speakingMuted) {
    onStart?.();
    mutedSilentTimer = setTimeout(() => {
      mutedSilentTimer = null;
      if (seq === speechGenerationSeq) onEnd?.();
    }, 350);
    return;
  }

  window.speechSynthesis.cancel();

  const cleanText = cleanTextForSpeech(text);
  const utterance = new SpeechSynthesisUtterance(cleanText);

  const locale = detectSpeechLocale(cleanText, languageHint);
  const langPrefix = locale.split('-')[0].toLowerCase();
  const voices = window.speechSynthesis.getVoices();

  const styleDef = EMOTION_STYLES[emotionStyle || 'neutral'] || EMOTION_STYLES.neutral;
  const safeRate = Math.max(0.75, Math.min(1.45, speechRate));
  const safeVolume = Math.max(0, Math.min(1, volume));
  const basePitch = voiceIdentity === 'male' ? 0.93 : 1.09;

  utterance.rate = safeRate;
  utterance.volume = safeVolume;
  utterance.pitch = Math.max(0.8, Math.min(1.25, basePitch * styleDef.fallbackPitch));
  utterance.lang = locale;

  const preferMalePattern = /Male|David|Guy|George|Daniel|Natural/i;
  const preferFemalePattern = /Female|Zira|Samantha|Jenny|Victoria|Google US English|Natural/i;
  const genderMatch = voiceIdentity === 'male' ? preferMalePattern : preferFemalePattern;

  const matchedVoice =
    voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix) && genderMatch.test(v.name)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
  if (matchedVoice) {
    utterance.voice = matchedVoice;
  }

  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    activeFallbackMuteHandler = null;
    if (browserSpeechFallbackTimer) {
      clearTimeout(browserSpeechFallbackTimer);
      browserSpeechFallbackTimer = null;
    }
    if (seq === speechGenerationSeq) onEnd?.();
  };

  activeFallbackMuteHandler = () => {
    try {
      window.speechSynthesis.cancel();
    } catch {}
    finish();
  };

  utterance.onstart = () => {
    if (seq === speechGenerationSeq) onStart?.();
  };
  utterance.onend = () => finish();
  utterance.onerror = (e) => {
    if (ended) return;
    if (speakingMuted) {
      finish();
      return;
    }
    ended = true;
    activeFallbackMuteHandler = null;
    if (browserSpeechFallbackTimer) {
      clearTimeout(browserSpeechFallbackTimer);
      browserSpeechFallbackTimer = null;
    }
    if (seq === speechGenerationSeq) onError?.(e);
  };

  const estMs = Math.max(4000, Math.min(25000, cleanText.length * 85));
  browserSpeechFallbackTimer = setTimeout(() => finish(), estMs);

  window.speechSynthesis.speak(utterance);
}
