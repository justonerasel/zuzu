import { EmotionStyleId, GfIntensity, PersonalityId, VoiceIdentity } from '../types';
import { getNativeZuzuPlugin } from './permission';
import { synthesizeGeminiSpeechClip } from './apiConfig';
import {
  detectMessageLanguage,
  inferEmotionFromContext,
  parseEmotionTaggedResponse,
  resolveTtsStylePrompt,
  stripSpeechControlArtifacts
} from './conversationEngine';

let speechGenerationSeq = 0;
let currentGeminiAudio: HTMLAudioElement | null = null;
let currentGeminiAudioUrl: string | null = null;
let currentAudioSource: AudioBufferSourceNode | null = null;
let currentAudioGain: GainNode | null = null;
let currentGeminiVolume = 1.0;
let ttsAbortController: AbortController | null = null;
let speakingMuted = false;
let activeStreamTtsAbort: AbortController | null = null;

// Audio context for subtle UI sound effects & reliable WebView Gemini audio playback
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
  if (currentAudioGain) {
    try {
      currentAudioGain.gain.value = speakingMuted ? 0 : currentGeminiVolume;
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
  onFirstRequest?: () => void;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (error: any) => void;
}

export function stopSpeaking(): void {
  speechGenerationSeq += 1;
  if (
    voiceQuietSources.size > 0 ||
    currentGeminiAudio ||
    currentAudioSource ||
    ttsAbortController ||
    activeStreamTtsAbort
  ) {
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

  if (currentAudioSource) {
    try {
      currentAudioSource.onended = null;
      currentAudioSource.stop();
      currentAudioSource.disconnect();
    } catch {}
    currentAudioSource = null;
  }
  if (currentAudioGain) {
    try {
      currentAudioGain.disconnect();
    } catch {}
    currentAudioGain = null;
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

function splitIntoSpeechChunks(text: string): string[] {
  const sentences = text.split(/(?<=[.!?\u0964\u2026\n])\s+/).map((x) => x.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  let total = 0;
  for (const sentence of sentences) {
    // Keep the first chunk short so the natural Gemini voice starts quickly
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

/**
 * Fallback Web Audio playback when HTMLAudioElement.play() is blocked in WebView after async fetch.
 * Preserves the exact Gemini audio clip, selected voice, speaking rate, and mute state.
 */
async function playClipViaWebAudio(
  blob: Blob,
  seq: number,
  rate: number,
  volume: number,
  onStartOnce: () => void
): Promise<'played' | 'stopped' | 'failed'> {
  if (seq !== speechGenerationSeq) return 'stopped';
  try {
    const ctx = getAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    const rawBuffer = await blob.arrayBuffer();
    if (seq !== speechGenerationSeq) return 'stopped';
    const audioBuffer = await ctx.decodeAudioData(rawBuffer.slice(0));
    if (seq !== speechGenerationSeq) return 'stopped';

    return await new Promise<'played' | 'stopped' | 'failed'>((resolve) => {
      if (seq !== speechGenerationSeq) {
        resolve('stopped');
        return;
      }
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = audioBuffer;
      source.playbackRate.value = rate;
      currentGeminiVolume = volume;
      gain.gain.value = speakingMuted ? 0 : volume;
      source.connect(gain);
      gain.connect(ctx.destination);

      currentAudioSource = source;
      currentAudioGain = gain;

      let settled = false;
      const finish = (result: 'played' | 'stopped' | 'failed') => {
        if (settled) return;
        settled = true;
        if (currentAudioSource === source) currentAudioSource = null;
        if (currentAudioGain === gain) currentAudioGain = null;
        try {
          source.disconnect();
          gain.disconnect();
        } catch {}
        resolve(result);
      };

      source.onended = () => finish(seq === speechGenerationSeq ? 'played' : 'stopped');
      try {
        source.start(0);
        if (seq === speechGenerationSeq) onStartOnce();
      } catch {
        finish('failed');
      }
    });
  } catch {
    return 'failed';
  }
}

/** Plays a Gemini voice clip. Resolves 'played', 'stopped' (interrupted) or 'failed' (could not play). */
async function playGeminiClip(
  blob: Blob,
  seq: number,
  rate: number,
  volume: number,
  onStartOnce: () => void
): Promise<'played' | 'stopped' | 'failed'> {
  if (seq !== speechGenerationSeq) return 'stopped';

  const htmlResult = await new Promise<'played' | 'stopped' | 'failed'>((resolve) => {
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

  if (htmlResult !== 'failed' || seq !== speechGenerationSeq) {
    return htmlResult;
  }

  return playClipViaWebAudio(blob, seq, rate, volume, onStartOnce);
}

/**
 * Human-sounding natural Gemini TTS voice — strictly preserves the selected voice, emotion, and style.
 * Never switches to a robotic device voice; surfaces explicit errors on failure.
 */
async function speakWithGeminiVoice(params: {
  text: string;
  voiceIdentity: VoiceIdentity;
  voiceName?: string;
  apiKey: string;
  stylePrompt?: string;
  emotionStyle?: EmotionStyleId;
  personality?: PersonalityId;
  gfIntensity?: GfIntensity;
  languageHint?: string;
  speechRate: number;
  volume: number;
  seq: number;
  onFirstRequest?: () => void;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (error: any) => void;
}): Promise<boolean> {
  const chunks = splitIntoSpeechChunks(params.text);
  if (chunks.length === 0) {
    if (params.seq === params.seq && speechGenerationSeq === params.seq) params.onEnd?.();
    return true;
  }

  const voiceName = (params.voiceName || '').split(/[\s(]/)[0] || (params.voiceIdentity === 'male' ? 'Fenrir' : 'Kore');
  const controller = new AbortController();
  ttsAbortController = controller;

  let firstRequestFired = false;
  const generate = (chunk: string): Promise<Blob> => {
    if (!firstRequestFired) {
      firstRequestFired = true;
      params.onFirstRequest?.();
    }
    return synthesizeGeminiSpeechClip({
      text: chunk,
      voiceIdentity: params.voiceIdentity,
      voiceName,
      customGeminiKey: params.apiKey,
      stylePrompt: params.stylePrompt,
      emotionStyle: params.emotionStyle,
      personality: params.personality,
      gfIntensity: params.gfIntensity,
      languageHint: params.languageHint,
      signal: controller.signal
    });
  };

  let started = false;
  const onStartOnce = () => {
    if (started) return;
    started = true;
    params.onStart?.();
  };

  try {
    let nextBlobPromise: Promise<Blob> = generate(chunks[0]);
    for (let i = 0; i < chunks.length; i++) {
      if (params.seq !== speechGenerationSeq || controller.signal.aborted) return true;
      const blob = await nextBlobPromise;
      if (params.seq !== speechGenerationSeq || controller.signal.aborted) return true;
      if (i + 1 < chunks.length) {
        // Pre-fetch next chunk while current plays; bounded to 1 lookahead to avoid RPM spikes
        nextBlobPromise = generate(chunks[i + 1]);
        void nextBlobPromise.catch(() => {});
      }
      const result = await playGeminiClip(blob, params.seq, params.speechRate, params.volume, onStartOnce);
      if (result === 'stopped') return true;
      if (result === 'failed') {
        throw new Error('Audio playback failed on this device. Tap the orb once to unlock audio.');
      }
    }

    if (params.seq === speechGenerationSeq) params.onEnd?.();
    return true;
  } catch (err: any) {
    if (err?.name === 'AbortError' || params.seq !== speechGenerationSeq || controller.signal.aborted) {
      return true;
    }
    try {
      controller.abort();
    } catch {}
    if (params.seq === speechGenerationSeq) {
      params.onError?.(err instanceof Error ? err : new Error(String(err || 'Gemini voice playback failed.')));
    }
    return false;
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
 * Synthesizes Sentence 1+ via Gemini TTS using the selected voice & emotion profile.
 * Strictly never switches mid-turn to a robotic device voice; stops cleanly and emits onError on failure.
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
  onFirstRequest?: () => void;
  onStart?: () => void;
  onFirstAudio?: () => void;
  onEnd?: () => void;
  onError?: (error: any) => void;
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
  let firstRequestFired = false;
  let startedOnce = false;
  let terminalCalled = false;
  let detectedEmotion: EmotionStyleId = 'neutral';
  let latestCleanBuffer = '';

  const chunkTasks: Array<{ text: string; promise: Promise<Blob> | null }> = [];
  let playIdx = 0;
  let inFlightSynth = 0;
  const MAX_PREFETCH_CONCURRENCY = 1;
  let playbackRunning = false;
  let playbackResolve: (() => void) | null = null;
  let playbackPromise: Promise<void> | null = null;

  const fireFirstRequestOnce = () => {
    if (firstRequestFired || cancelled || seq !== speechGenerationSeq) return;
    firstRequestFired = true;
    options.onFirstRequest?.();
  };

  const fireStartOnce = () => {
    if (startedOnce || cancelled || seq !== speechGenerationSeq) return;
    startedOnce = true;
    options.onFirstAudio?.();
    options.onStart?.();
  };

  const fireEndOnce = () => {
    if (terminalCalled) return;
    terminalCalled = true;
    if (activeStreamTtsAbort === controller) {
      activeStreamTtsAbort = null;
    }
    if (!cancelled && seq === speechGenerationSeq) {
      options.onEnd?.();
    }
  };

  const fireErrorOnce = (err: any) => {
    if (terminalCalled) return;
    terminalCalled = true;
    try {
      controller.abort();
    } catch {}
    if (activeStreamTtsAbort === controller) {
      activeStreamTtsAbort = null;
    }
    if (!cancelled && seq === speechGenerationSeq) {
      options.onError?.(err instanceof Error ? err : new Error(String(err || 'Selected Gemini voice failed.')));
    }
  };

  const buildStyleForChunk = (sampleText: string): { stylePrompt: string; emotion: EmotionStyleId; lang: string } => {
    const resolvedEmotion =
      detectedEmotion !== 'neutral'
        ? detectedEmotion
        : inferEmotionFromContext(sampleText, personality, gfIntensity);
    const lang = detectSpeechLocale(sampleText, options.languageHint);
    const stylePrompt = resolveTtsStylePrompt({
      emotionStyle: resolvedEmotion,
      text: sampleText,
      personality,
      voiceIdentity: options.voiceIdentity,
      gfIntensity,
      languageHint: lang
    });
    return { stylePrompt, emotion: resolvedEmotion, lang };
  };

  const voiceName =
    (options.voiceName || '').split(/[\s(]/)[0] ||
    (options.voiceIdentity === 'male' ? 'Fenrir' : 'Kore');

  const pumpSynthQueue = () => {
    if (cancelled || seq !== speechGenerationSeq || controller.signal.aborted || terminalCalled) return;
    // Start synthesis for active chunk and at most 1 lookahead chunk to avoid TTS 429 spikes
    for (let i = playIdx; i < chunkTasks.length && inFlightSynth < MAX_PREFETCH_CONCURRENCY; i++) {
      const task = chunkTasks[i];
      if (!task.promise) {
        const meta = buildStyleForChunk(task.text);
        inFlightSynth += 1;
        fireFirstRequestOnce();
        const p = synthesizeGeminiSpeechClip({
          text: task.text,
          voiceIdentity: options.voiceIdentity,
          voiceName,
          customGeminiKey: geminiKey,
          stylePrompt: meta.stylePrompt,
          emotionStyle: meta.emotion,
          personality,
          gfIntensity,
          languageHint: meta.lang,
          signal: controller.signal
        }).finally(() => {
          inFlightSynth = Math.max(0, inFlightSynth - 1);
          pumpSynthQueue();
        });
        void p.catch(() => {});
        task.promise = p;
      }
    }
  };

  const enqueueChunk = (chunkText: string) => {
    const cleanedChunk = cleanTextForSpeech(chunkText);
    if (!cleanedChunk || cancelled || seq !== speechGenerationSeq || terminalCalled) return;
    chunkTasks.push({ text: cleanedChunk, promise: null });
    pumpSynthQueue();
    if (!playbackRunning) {
      startPlaybackLoop();
    }
  };

  const startPlaybackLoop = () => {
    if (playbackRunning) return;
    playbackRunning = true;
    playbackPromise = new Promise<void>((resolve) => {
      playbackResolve = resolve;
      void (async () => {
        try {
          while (true) {
            if (cancelled || seq !== speechGenerationSeq || controller.signal.aborted) break;
            if (playIdx >= chunkTasks.length) {
              if (finishedPushing) break;
              await new Promise((r) => setTimeout(r, 30));
              continue;
            }

            pumpSynthQueue();
            const task = chunkTasks[playIdx];
            if (!task.promise) {
              await new Promise((r) => setTimeout(r, 20));
              continue;
            }
            const blob = await task.promise;
            if (cancelled || seq !== speechGenerationSeq || controller.signal.aborted) break;

            const res = await playGeminiClip(blob, seq, safeRate, safeVolume, fireStartOnce);
            if (res === 'stopped') break;
            if (res === 'failed') {
              throw new Error('Audio playback was blocked or failed. Tap once to continue.');
            }
            playIdx += 1;
            pumpSynthQueue();
          }

          playbackRunning = false;
          fireEndOnce();
        } catch (err: any) {
          playbackRunning = false;
          if (err?.name === 'AbortError' || cancelled || seq !== speechGenerationSeq || controller.signal.aborted) {
            fireEndOnce();
          } else {
            fireErrorOnce(err);
          }
        } finally {
          resolve();
        }
      })();
    });
  };

  return {
    pushText(accumulatedText: string, emotionHint?: EmotionStyleId) {
      if (cancelled || finishedPushing || seq !== speechGenerationSeq || terminalCalled) return;
      const parsed = parseEmotionTaggedResponse(accumulatedText, true);
      if (emotionHint && emotionHint !== 'neutral') {
        detectedEmotion = emotionHint;
      } else if (parsed.emotionStyle !== 'neutral') {
        detectedEmotion = parsed.emotionStyle;
      }

      latestCleanBuffer = parsed.cleanText;

      const uncommitted = latestCleanBuffer.slice(committedLength);
      if (uncommitted.length < 20) return;

      // Flush first complete sentence promptly so audio generation overlaps LLM streaming
      const boundaryMatch = uncommitted.match(/[.!?\u0964\u2026\n](?:\s+|$)/);
      if (boundaryMatch && boundaryMatch.index !== undefined) {
        const endIdx = boundaryMatch.index + boundaryMatch[0].length;
        const candidate = uncommitted.slice(0, endIdx).trim();
        if (candidate.length >= 20) {
          committedLength += endIdx;
          enqueueChunk(candidate);
          return;
        }
      }

      // If first chunk runs long without sentence punctuation, split cleanly at a clause break >= 58 chars
      if (chunkTasks.length === 0 && uncommitted.length >= 58) {
        const clauseMatch = uncommitted.slice(0, 115).match(/^(.{26,95}[,;:\u2014-])\s+/);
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

      // No pipelined chunks yet: run standard speakText Gemini voice flow
      if (chunkTasks.length === 0) {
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
          onFirstRequest: fireFirstRequestOnce,
          onStart: fireStartOnce,
          onEnd: fireEndOnce,
          onError: fireErrorOnce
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
 * Primary Voice Output: Always uses the user's selected natural Gemini voice profile.
 * Never switches silently to a robotic device voice; calls onError if Gemini TTS fails.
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
    onFirstRequest,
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

  await speakWithGeminiVoice({
    text: cleanText,
    voiceIdentity,
    voiceName: options.voiceName,
    apiKey: geminiKey,
    stylePrompt,
    emotionStyle: resolvedEmotion,
    personality,
    gfIntensity,
    languageHint: detectedLang,
    speechRate: safeRate,
    volume: safeVolume,
    seq,
    onFirstRequest,
    onStart,
    onEnd,
    onError
  });
}
