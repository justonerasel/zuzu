import { AppSettings, UserMemory, VoiceIdentity } from '../types';
import { getDefaultGeminiVoiceForIdentity, resolveGeminiVoiceForSettings } from '../constants/personalities';
import { getLiveWebSocketUrl } from './apiConfig';
import {
  createLivePcmPlaybackQueue,
  PcmStreamPlayer,
  resumeAudioContextOnGesture,
  setSpeakingMuted,
  stopSpeaking
} from './audio';
import {
  computeExponentialBackoffMs,
  type GeminiQuotaScope
} from './geminiQuota';
import {
  logVoiceConnectionEvent,
  updateVoiceConnectionDiagnostics,
  type VoiceConnectionStatus
} from './voiceDiagnostics';
import { forceCancelAllVoiceCapture } from './speech';

export interface WebSocketLike {
  readyState: number;
  onopen: ((ev?: any) => void) | null;
  onmessage: ((ev: { data: any }) => void) | null;
  onerror: ((ev?: any) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
}

export interface LiveSessionTurn {
  sender: 'user' | 'assistant';
  text: string;
}

export interface LiveSessionConfig {
  customGeminiKey: string;
  voiceIdentity: VoiceIdentity;
  voiceName: string;
  personality: AppSettings['activePersonality'];
  customPersonalityPrompt: string;
  gfIntensity: AppSettings['gfIntensity'];
  recognitionLanguage: AppSettings['recognitionLanguage'];
  assistantNickname: string;
  userNickname: string;
  memories: UserMemory[];
  memoryEnabled: boolean;
  isScreenSharing?: boolean;
  speechRate?: number;
  volume?: number;
  recentTurns?: LiveSessionTurn[];
}

export interface LiveSessionCallbacks {
  onStatusChange?: (status: VoiceConnectionStatus, detail?: string) => void;
  onInputTranscript?: (text: string) => void;
  onOutputTranscript?: (text: string) => void;
  onAudioStart?: () => void;
  onAudioIdle?: () => void;
  onTurnComplete?: () => void;
  onInterrupted?: () => void;
  onError?: (err: {
    message: string;
    status?: number;
    quotaScope?: GeminiQuotaScope;
    retryAfterMs?: number | null;
    fatal?: boolean;
  }) => void;
}

export const MAX_LIVE_RECONNECT_ATTEMPTS = 3;
const WS_CONNECTING = 0;
const WS_OPEN = 1;
const HANDSHAKE_TIMEOUT_MS = 9000;
const KEEPALIVE_INTERVAL_MS = 25000;

function parseGoAwayTimeLeftMs(timeLeft: unknown): number {
  if (typeof timeLeft === 'number' && Number.isFinite(timeLeft)) {
    return Math.max(0, timeLeft);
  }
  const raw = String(timeLeft || '').trim();
  if (!raw) return 5000;
  const msMatch = raw.match(/^([\d.]+)\s*ms$/i);
  if (msMatch) return Math.round(parseFloat(msMatch[1]) || 0);
  const sMatch = raw.match(/^([\d.]+)\s*s$/i);
  if (sMatch) return Math.round((parseFloat(sMatch[1]) || 0) * 1000);
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 1000) : 5000;
}

function downsampleAndEncodePcm16(input: Float32Array, inputSampleRate: number, targetSampleRate = 16000): { base64: string; rms: number } {
  let samples = input;
  if (inputSampleRate > targetSampleRate + 100) {
    const ratio = inputSampleRate / targetSampleRate;
    const outLen = Math.max(1, Math.floor(input.length / ratio));
    const downsampled = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let acc = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        acc += input[j];
        count += 1;
      }
      downsampled[i] = count > 0 ? acc / count : input[start] || 0;
    }
    samples = downsampled;
  }

  let sumSq = 0;
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    sumSq += s * s;
    const int16 = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }

  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }

  const base64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
  return { base64, rms };
}

export function buildLiveSessionConfigFromSettings(
  settings: AppSettings,
  memories: UserMemory[],
  extras?: { isScreenSharing?: boolean; recentTurns?: LiveSessionTurn[] }
): LiveSessionConfig {
  const resolved = resolveGeminiVoiceForSettings(settings.geminiVoiceName, settings.activeIdentity);
  const voiceName =
    resolved.gender === settings.activeIdentity
      ? resolved.id
      : getDefaultGeminiVoiceForIdentity(settings.activeIdentity).id;

  return {
    customGeminiKey: (settings.customGeminiApiKey || '').trim(),
    voiceIdentity: settings.activeIdentity,
    voiceName,
    personality: settings.activePersonality,
    customPersonalityPrompt: settings.customPersonalityPrompt || '',
    gfIntensity: settings.gfIntensity || 'sweet',
    recognitionLanguage: settings.recognitionLanguage || 'auto',
    assistantNickname: settings.assistantNickname || 'Zuzu',
    userNickname: settings.userNickname || 'Rasel',
    memories: settings.memoryEnabled ? memories : [],
    memoryEnabled: settings.memoryEnabled !== false,
    isScreenSharing: Boolean(extras?.isScreenSharing),
    speechRate: settings.speechRate ?? 1.0,
    volume: settings.volume ?? 1.0,
    recentTurns: extras?.recentTurns
  };
}

export function canAttemptLiveWebSocket(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return Boolean(getLiveWebSocketUrl());
}

export class VoiceLiveSessionManager {
  private ws: WebSocketLike | null = null;
  private status: VoiceConnectionStatus = 'disconnected';
  private config: LiveSessionConfig | null = null;
  private callbacks: LiveSessionCallbacks = {};
  private connectPromise: Promise<{ connected: boolean; reused: boolean; error?: string; quotaScope?: GeminiQuotaScope }> | null = null;
  private intentionalClose = false;
  private resumptionHandle = '';
  private resumable = false;
  private recentTurns: LiveSessionTurn[] = [];
  private reconnectAttempts = 0;
  private rateLimitRetriesUsed = 0;
  private totalReconnectCount = 0;
  private goAwayCount = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private goAwayTimer: ReturnType<typeof setTimeout> | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTurnInputAt = 0;
  private lastTurnFirstAudioAt = 0;

  // Live audio playback & 16kHz mic streaming state
  private pcmPlayer: PcmStreamPlayer | null = null;
  private micStream: MediaStream | null = null;
  private micAudioCtx: AudioContext | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micActive = false;
  private micMuted = false;
  private micSpeakingDetected = false;
  private micSilentTicks = 0;

  private wsFactory: (url: string) => WebSocketLike;
  private useAudioPlayer: boolean;
  private customWsUrl?: string;

  constructor(opts?: {
    wsFactory?: (url: string) => WebSocketLike;
    useAudioPlayer?: boolean;
    wsUrl?: string;
  }) {
    this.wsFactory =
      opts?.wsFactory ||
      ((url: string) => {
        return new WebSocket(url) as unknown as WebSocketLike;
      });
    this.useAudioPlayer = opts?.useAudioPlayer !== false && typeof window !== 'undefined';
    this.customWsUrl = opts?.wsUrl;
  }

  getStatus(): VoiceConnectionStatus {
    return this.status;
  }

  isConnected(): boolean {
    return this.status === 'connected' && Boolean(this.ws && this.ws.readyState === WS_OPEN);
  }

  getResumptionHandle(): string {
    return this.resumptionHandle;
  }

  isMicActive(): boolean {
    return this.micActive;
  }

  setCallbacks(callbacks: LiveSessionCallbacks): void {
    this.callbacks = callbacks;
  }

  recordTurn(sender: 'user' | 'assistant', text: string): void {
    const clean = String(text || '').trim();
    if (!clean) return;
    this.recentTurns.push({ sender, text: clean });
    if (this.recentTurns.length > 8) {
      this.recentTurns = this.recentTurns.slice(-8);
    }
  }

  private setStatus(next: VoiceConnectionStatus, detail?: string): void {
    this.status = next;
    updateVoiceConnectionDiagnostics({
      status: next,
      mode: next === 'disconnected' ? 'idle' : 'live_ws',
      voiceName: this.config?.voiceName,
      resumptionHandlePresent: Boolean(this.resumptionHandle),
      resumable: this.resumable,
      reconnectCount: this.totalReconnectCount,
      goAwayCount: this.goAwayCount,
      ...(detail ? { disconnectReason: detail } : {})
    });
    this.callbacks.onStatusChange?.(next, detail);
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.goAwayTimer) {
      clearTimeout(this.goAwayTimer);
      this.goAwayTimer = null;
    }
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private startKeepalive(): void {
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WS_OPEN) {
        try {
          this.ws.send(JSON.stringify({ type: 'ping' }));
        } catch {}
      }
    }, KEEPALIVE_INTERVAL_MS);
  }

  private ensurePcmPlayer(): PcmStreamPlayer | null {
    if (!this.useAudioPlayer) return null;
    if (!this.pcmPlayer) {
      this.pcmPlayer = createLivePcmPlaybackQueue({
        rate: this.config?.speechRate ?? 1.0,
        volume: this.config?.volume ?? 1.0,
        onFirstAudio: () => {
          this.lastTurnFirstAudioAt = Date.now();
          if (this.lastTurnInputAt > 0) {
            const ttsTimeMs = Math.max(0, this.lastTurnFirstAudioAt - this.lastTurnInputAt);
            updateVoiceConnectionDiagnostics({ ttsTimeMs });
          }
          this.callbacks.onAudioStart?.();
        },
        onIdle: () => {
          this.callbacks.onAudioIdle?.();
        }
      });
    }
    return this.pcmPlayer;
  }

  interruptAudio(): void {
    if (this.pcmPlayer) {
      this.pcmPlayer.interrupt();
    }
  }

  setOutputMuted(muted: boolean): void {
    this.micMuted = muted;
    setSpeakingMuted(muted);
    if (this.pcmPlayer && this.config) {
      this.pcmPlayer.setVolume(muted ? 0 : this.config.volume ?? 1.0);
    }
  }

  private needsHardReconnect(prev: LiveSessionConfig | null, next: LiveSessionConfig): boolean {
    if (!prev) return true;
    return (
      prev.voiceName !== next.voiceName ||
      prev.voiceIdentity !== next.voiceIdentity ||
      prev.customGeminiKey !== next.customGeminiKey
    );
  }

  private needsPersonalityReset(prev: LiveSessionConfig | null, next: LiveSessionConfig): boolean {
    if (!prev) return false;
    return (
      prev.personality !== next.personality ||
      prev.customPersonalityPrompt !== next.customPersonalityPrompt ||
      prev.gfIntensity !== next.gfIntensity
    );
  }

  private hasContextChanged(prev: LiveSessionConfig | null, next: LiveSessionConfig): boolean {
    if (!prev) return true;
    return (
      prev.personality !== next.personality ||
      prev.customPersonalityPrompt !== next.customPersonalityPrompt ||
      prev.gfIntensity !== next.gfIntensity ||
      prev.recognitionLanguage !== next.recognitionLanguage ||
      prev.assistantNickname !== next.assistantNickname ||
      prev.userNickname !== next.userNickname ||
      prev.memoryEnabled !== next.memoryEnabled ||
      Boolean(prev.isScreenSharing) !== Boolean(next.isScreenSharing) ||
      (prev.memories?.length || 0) !== (next.memories?.length || 0)
    );
  }

  updateContext(nextConfig: LiveSessionConfig): void {
    const prev = this.config;
    const hardChange = Boolean(prev && this.needsHardReconnect(prev, nextConfig));
    const personalityChanged = Boolean(prev && this.needsPersonalityReset(prev, nextConfig));
    const contextChanged = this.hasContextChanged(prev, nextConfig);
    this.config = { ...nextConfig };
    if (personalityChanged) {
      // Clear stale resumption handle & previous-mode turns so e.g. Zen G tui-tukari never bleeds into GF/Friendly mode
      this.resumptionHandle = '';
      this.resumable = false;
      this.recentTurns = [];
    } else if (hardChange) {
      // Clear stale resumption handle so Gemini Live actually starts with the new male/female voice ID
      this.resumptionHandle = '';
      this.resumable = false;
    } else if (nextConfig.recentTurns && nextConfig.recentTurns.length > 0 && this.recentTurns.length === 0) {
      this.recentTurns = nextConfig.recentTurns.slice(-8);
    }
    if (this.pcmPlayer) {
      this.pcmPlayer.setRate(nextConfig.speechRate ?? 1.0);
      this.pcmPlayer.setVolume(this.micMuted ? 0 : nextConfig.volume ?? 1.0);
    }
    if (!this.isConnected() || !this.ws) return;

    if (hardChange) {
      logVoiceConnectionEvent('voice_identity_changed', `Switching to ${nextConfig.voiceName}`);
      void this.reconnectNow('voice_changed');
      return;
    }

    if (personalityChanged) {
      logVoiceConnectionEvent('personality_changed', `Switching to ${nextConfig.personality}`);
      void this.reconnectNow('personality_changed');
      return;
    }

    if (!contextChanged) {
      return;
    }

    // Lightweight mid-session context update without dropping the WebSocket session
    try {
      this.ws.send(
        JSON.stringify({
          type: 'context_update',
          personality: nextConfig.personality,
          voiceIdentity: nextConfig.voiceIdentity,
          customPersonalityPrompt: nextConfig.customPersonalityPrompt,
          memories: nextConfig.memories,
          memoryEnabled: nextConfig.memoryEnabled,
          assistantNickname: nextConfig.assistantNickname,
          userNickname: nextConfig.userNickname,
          gfIntensity: nextConfig.gfIntensity,
          recognitionLanguage: nextConfig.recognitionLanguage,
          isScreenSharing: Boolean(nextConfig.isScreenSharing)
        })
      );
      logVoiceConnectionEvent('context_update', `${nextConfig.personality} / ${nextConfig.recognitionLanguage}`);
    } catch {}
  }

  async ensureConnected(
    config: LiveSessionConfig
  ): Promise<{ connected: boolean; reused: boolean; error?: string; status?: number; quotaScope?: GeminiQuotaScope }> {
    const hardVoiceChange = Boolean(this.config && this.needsHardReconnect(this.config, config));
    const personalityChanged = Boolean(this.config && this.needsPersonalityReset(this.config, config));

    if (personalityChanged) {
      this.resumptionHandle = '';
      this.resumable = false;
      this.recentTurns = [];
    } else if (hardVoiceChange) {
      this.resumptionHandle = '';
      this.resumable = false;
    } else if (config.recentTurns && config.recentTurns.length > 0 && this.recentTurns.length === 0) {
      this.recentTurns = config.recentTurns.slice(-8);
    }

    // Reuse already-open session across turns unless voice, API key, or personality changed
    if (this.isConnected() && this.config && !hardVoiceChange && !personalityChanged) {
      this.updateContext(config);
      return { connected: true, reused: true };
    }

    // Deduplicate concurrent connect attempts
    if (this.connectPromise) {
      return this.connectPromise;
    }

    const mustResetSocket = Boolean(this.isConnected() && (hardVoiceChange || personalityChanged));
    this.config = { ...config };
    if (mustResetSocket) {
      this.closeWebSocketOnly();
    }

    return this.openConnection(false);
  }

  private openConnection(
    isReconnect: boolean
  ): Promise<{ connected: boolean; reused: boolean; error?: string; status?: number; quotaScope?: GeminiQuotaScope }> {
    if (this.connectPromise) return this.connectPromise;
    const cfg = this.config;
    if (!cfg) {
      return Promise.resolve({ connected: false, reused: false, error: 'Missing voice configuration.' });
    }

    const wsUrl = this.customWsUrl || getLiveWebSocketUrl();
    if (!wsUrl) {
      return Promise.resolve({ connected: false, reused: false, error: 'Live WebSocket endpoint unavailable.' });
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.goAwayTimer) {
      clearTimeout(this.goAwayTimer);
      this.goAwayTimer = null;
    }

    this.intentionalClose = false;
    this.setStatus(isReconnect ? 'reconnecting' : 'connecting', isReconnect ? 'Reconnecting session...' : 'Opening Live session...');
    logVoiceConnectionEvent(isReconnect ? 'ws_reconnecting' : 'ws_connecting', wsUrl);

    this.connectPromise = new Promise((resolve) => {
      let settled = false;
      const finishResolve = (result: {
        connected: boolean;
        reused: boolean;
        error?: string;
        status?: number;
        quotaScope?: GeminiQuotaScope;
      }) => {
        if (settled) return;
        settled = true;
        if (this.handshakeTimer) {
          clearTimeout(this.handshakeTimer);
          this.handshakeTimer = null;
        }
        this.connectPromise = null;
        resolve(result);
      };

      this.closeWebSocketOnly();

      let socket: WebSocketLike;
      try {
        socket = this.wsFactory(wsUrl);
      } catch (err: any) {
        const msg = err?.message || 'Failed to create Live WebSocket.';
        this.setStatus('error', msg);
        logVoiceConnectionEvent('ws_create_failed', msg);
        finishResolve({ connected: false, reused: false, error: msg });
        return;
      }

      const handleHandshakeFailure = (
        reason: string,
        status?: number,
        quotaScope?: GeminiQuotaScope,
        retryAfterMs?: number | null
      ) => {
        this.closeWebSocketOnly();
        finishResolve({ connected: false, reused: false, error: reason, status, quotaScope });
        if (isReconnect && !this.intentionalClose) {
          this.scheduleReconnectAfterFailure(reason, status, quotaScope, retryAfterMs);
        } else {
          this.setStatus(status === 429 || quotaScope === 'rpm_or_tpm' || quotaScope === 'daily_rpd' || quotaScope === 'zero_limit_or_billing' ? 'quota_limited' : 'error', reason);
        }
      };

      this.ws = socket;

      this.handshakeTimer = setTimeout(() => {
        if (!settled) {
          const msg = 'Live Voice connection timed out.';
          logVoiceConnectionEvent('ws_handshake_timeout', msg);
          handleHandshakeFailure(msg, 504, 'network', null);
        }
      }, HANDSHAKE_TIMEOUT_MS);

      socket.onopen = () => {
        if (this.ws !== socket || this.intentionalClose) return;
        const handleToUse = this.resumptionHandle || '';
        const setupMessage = {
          type: isReconnect ? 'reconnect' : 'setup',
          customGeminiKey: cfg.customGeminiKey,
          voiceIdentity: cfg.voiceIdentity,
          voiceName: cfg.voiceName,
          personality: cfg.personality,
          customPersonalityPrompt: cfg.customPersonalityPrompt,
          gfIntensity: cfg.gfIntensity,
          recognitionLanguage: cfg.recognitionLanguage,
          assistantNickname: cfg.assistantNickname,
          userNickname: cfg.userNickname,
          memories: cfg.memories,
          memoryEnabled: cfg.memoryEnabled,
          isScreenSharing: Boolean(cfg.isScreenSharing),
          resumptionHandle: handleToUse,
          recentTurns: handleToUse ? [] : this.recentTurns
        };
        try {
          socket.send(JSON.stringify(setupMessage));
        } catch (sendErr: any) {
          finishResolve({ connected: false, reused: false, error: sendErr?.message || 'Setup send failed.' });
        }
      };

      socket.onmessage = (ev: { data: any }) => {
        if (this.ws !== socket || this.intentionalClose) return;
        let msg: Record<string, any>;
        try {
          msg = JSON.parse(String(ev.data || '{}'));
        } catch {
          return;
        }

        if (msg.type === 'connected') {
          this.reconnectAttempts = 0;
          this.rateLimitRetriesUsed = 0;
          this.startKeepalive();
          updateVoiceConnectionDiagnostics({
            status: 'connected',
            mode: 'live_ws',
            model: msg.model || 'gemini-4-live',
            voiceName: msg.voiceName || cfg.voiceName,
            disconnectReason: undefined,
            wsCloseCode: undefined,
            lastErrorCode: undefined,
            quotaScope: undefined,
            retryAfterMs: undefined,
            apiResponseMs: typeof msg.connectLatencyMs === 'number' ? msg.connectLatencyMs : undefined
          });
          this.setStatus('connected');
          logVoiceConnectionEvent('live_connected', `${msg.model || 'gemini-4-live'}${msg.resumed ? ' (resumed)' : ''}`);
          finishResolve({ connected: true, reused: false });
          return;
        }

        if (msg.type === 'pong') {
          return;
        }

        if (msg.type === 'session_resumption_update') {
          if (typeof msg.newHandle === 'string' && msg.newHandle.trim()) {
            this.resumptionHandle = msg.newHandle.trim();
          }
          if (typeof msg.resumable === 'boolean') {
            this.resumable = msg.resumable;
          }
          updateVoiceConnectionDiagnostics({
            resumptionHandlePresent: Boolean(this.resumptionHandle),
            resumable: this.resumable
          });
          return;
        }

        if (msg.type === 'go_away') {
          if (typeof msg.resumptionHandle === 'string' && msg.resumptionHandle.trim()) {
            this.resumptionHandle = msg.resumptionHandle.trim();
          }
          if (typeof msg.resumable === 'boolean') {
            this.resumable = msg.resumable;
          }
          this.goAwayCount += 1;
          const timeLeftMs = parseGoAwayTimeLeftMs(msg.timeLeft);
          const scheduleInMs = Math.min(2000, Math.max(250, timeLeftMs - 1500));
          updateVoiceConnectionDiagnostics({
            goAwayCount: this.goAwayCount,
            resumptionHandlePresent: Boolean(this.resumptionHandle),
            resumable: this.resumable
          });
          logVoiceConnectionEvent('go_away_received', `timeLeft=${msg.timeLeft || 'unknown'}, reconnect in ${scheduleInMs}ms`);
          if (!this.goAwayTimer && !this.intentionalClose) {
            this.goAwayTimer = setTimeout(() => {
              this.goAwayTimer = null;
              void this.reconnectNow('go_away_rotation');
            }, scheduleInMs);
          }
          return;
        }

        if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
          this.lastTurnInputAt = Date.now();
          this.callbacks.onInputTranscript?.(msg.text);
          return;
        }

        if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
          if (this.lastTurnInputAt > 0) {
            updateVoiceConnectionDiagnostics({
              apiResponseMs: Math.max(0, Date.now() - this.lastTurnInputAt)
            });
          }
          this.callbacks.onOutputTranscript?.(msg.text);
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string') {
          if (this.lastTurnInputAt > 0 && this.lastTurnFirstAudioAt === 0) {
            const now = Date.now();
            this.lastTurnFirstAudioAt = now;
            updateVoiceConnectionDiagnostics({
              apiResponseMs: Math.max(0, now - this.lastTurnInputAt),
              ttsTimeMs: Math.max(0, now - this.lastTurnInputAt)
            });
          }
          const player = this.ensurePcmPlayer();
          if (player) {
            player.enqueueBase64(msg.data);
          } else {
            this.callbacks.onAudioStart?.();
          }
          return;
        }

        if (msg.type === 'interrupted') {
          this.interruptAudio();
          this.callbacks.onInterrupted?.();
          return;
        }

        if (msg.type === 'turn_complete') {
          this.lastTurnInputAt = 0;
          this.lastTurnFirstAudioAt = 0;
          this.callbacks.onTurnComplete?.();
          return;
        }

        if (msg.type === 'error') {
          const status = typeof msg.status === 'number' ? msg.status : undefined;
          const quotaScope = msg.quotaScope as GeminiQuotaScope | undefined;
          const retryAfterMs = typeof msg.retryAfterMs === 'number' ? msg.retryAfterMs : null;
          const errMessage = String(msg.message || 'Live voice connection error.');

          logVoiceConnectionEvent('live_error', `${status || ''} ${quotaScope || ''} ${errMessage}`.trim());
          updateVoiceConnectionDiagnostics({
            lastErrorCode: status,
            quotaScope,
            retryAfterMs: retryAfterMs ?? undefined,
            disconnectReason: errMessage
          });

          const isFatalQuotaOrAuth =
            quotaScope === 'auth' ||
            quotaScope === 'daily_rpd' ||
            quotaScope === 'zero_limit_or_billing' ||
            status === 401 ||
            status === 403;

          if (isFatalQuotaOrAuth) {
            this.setStatus(status === 429 ? 'quota_limited' : 'error', errMessage);
            this.closeWebSocketOnly();
            this.callbacks.onError?.({ message: errMessage, status, quotaScope, retryAfterMs, fatal: true });
            finishResolve({ connected: false, reused: false, error: errMessage, status, quotaScope });
            return;
          }

          if (status === 429 || quotaScope === 'rpm_or_tpm') {
            if (settled) {
              this.scheduleReconnectAfterFailure(errMessage, status, quotaScope, retryAfterMs);
            } else {
              handleHandshakeFailure(errMessage, status, quotaScope, retryAfterMs);
            }
            return;
          }

          if (!settled) {
            handleHandshakeFailure(errMessage, status, quotaScope, retryAfterMs);
          } else {
            this.setStatus('error', errMessage);
            this.callbacks.onError?.({ message: errMessage, status, quotaScope, retryAfterMs, fatal: false });
          }
          return;
        }

        if (msg.type === 'closed') {
          const code = typeof msg.code === 'number' ? msg.code : 1006;
          const reason = String(msg.reason || msg.message || `Live session closed (${code})`);
          const quotaScope = msg.quotaScope as GeminiQuotaScope | undefined;
          const status = typeof msg.status === 'number' ? msg.status : undefined;
          if (typeof msg.resumptionHandle === 'string' && msg.resumptionHandle.trim()) {
            this.resumptionHandle = msg.resumptionHandle.trim();
          }
          if (typeof msg.resumable === 'boolean') {
            this.resumable = msg.resumable;
          }

          updateVoiceConnectionDiagnostics({
            wsCloseCode: code,
            lastErrorCode: status,
            quotaScope,
            disconnectReason: reason,
            resumptionHandlePresent: Boolean(this.resumptionHandle),
            resumable: this.resumable
          });
          logVoiceConnectionEvent('upstream_closed', `code=${code} ${reason}`);

          if (!settled) {
            handleHandshakeFailure(reason, status, quotaScope, null);
            return;
          }

          if (!this.intentionalClose) {
            this.scheduleReconnectAfterFailure(reason, status, quotaScope, null);
          }
        }
      };

      socket.onerror = () => {
        if (this.ws !== socket || this.intentionalClose) return;
        logVoiceConnectionEvent('ws_transport_error', 'WebSocket transport error');
        if (!settled) {
          handleHandshakeFailure('Live WebSocket transport error.', undefined, 'network', null);
        }
      };

      socket.onclose = (ev: { code?: number; reason?: string }) => {
        if (this.ws !== socket) return;
        this.ws = null;
        if (this.keepaliveTimer) {
          clearInterval(this.keepaliveTimer);
          this.keepaliveTimer = null;
        }

        const code = typeof ev?.code === 'number' ? ev.code : 1006;
        const reason = String(ev?.reason || (code === 1006 ? 'WebSocket network disconnect (1006)' : `WebSocket closed (${code})`));
        updateVoiceConnectionDiagnostics({ wsCloseCode: code, disconnectReason: reason });

        if (this.intentionalClose) {
          this.setStatus('disconnected');
          finishResolve({ connected: false, reused: false, error: 'Session closed' });
          return;
        }

        logVoiceConnectionEvent('ws_closed', `code=${code} ${reason}`);
        if (!settled) {
          handleHandshakeFailure(reason, undefined, 'network', null);
          return;
        }

        this.scheduleReconnectAfterFailure(reason, undefined, undefined, null);
      };
    });

    return this.connectPromise;
  }

  private scheduleReconnectAfterFailure(
    reason: string,
    status?: number,
    quotaScope?: GeminiQuotaScope,
    retryAfterMs?: number | null
  ): void {
    if (this.intentionalClose || this.reconnectTimer || this.connectPromise) return;

    // Never retry permanently rejected auth/daily/zero-limit keys
    if (
      quotaScope === 'auth' ||
      quotaScope === 'daily_rpd' ||
      quotaScope === 'zero_limit_or_billing' ||
      status === 401 ||
      status === 403
    ) {
      this.setStatus(quotaScope === 'auth' || status === 401 || status === 403 ? 'error' : 'quota_limited', reason);
      this.callbacks.onError?.({ message: reason, status, quotaScope, retryAfterMs, fatal: true });
      return;
    }

    // Separate 429 RPM/TPM quota handling: at most 1 bounded retry if wait <= 8.5s; never endless retries
    if (status === 429 || quotaScope === 'rpm_or_tpm') {
      if (this.rateLimitRetriesUsed >= 1) {
        this.setStatus('quota_limited', reason);
        logVoiceConnectionEvent('quota_retry_stopped', reason);
        this.callbacks.onError?.({ message: reason, status: 429, quotaScope: quotaScope || 'rpm_or_tpm', retryAfterMs, fatal: true });
        return;
      }
      const backoff = computeExponentialBackoffMs({
        attempt: this.rateLimitRetriesUsed,
        retryAfterMs,
        baseDelayMs: 1800,
        maxWaitMs: 8500
      });
      if (!backoff.shouldWait) {
        this.setStatus('quota_limited', reason);
        this.callbacks.onError?.({ message: reason, status: 429, quotaScope: quotaScope || 'rpm_or_tpm', retryAfterMs, fatal: true });
        return;
      }
      this.rateLimitRetriesUsed += 1;
      this.setStatus('quota_limited', `Quota pause • retrying in ${Math.ceil(backoff.waitMs / 1000)}s`);
      logVoiceConnectionEvent('quota_backoff_scheduled', `${backoff.waitMs}ms`);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        if (!this.intentionalClose) {
          this.totalReconnectCount += 1;
          void this.openConnection(true);
        }
      }, backoff.waitMs);
      return;
    }

    // Standard WebSocket disconnect / network error: bounded exponential backoff (max 3 attempts)
    if (this.reconnectAttempts >= MAX_LIVE_RECONNECT_ATTEMPTS) {
      const stopMsg = `${reason} (stopped after ${MAX_LIVE_RECONNECT_ATTEMPTS} reconnect attempts)`;
      this.setStatus('error', stopMsg);
      logVoiceConnectionEvent('reconnect_exhausted', stopMsg);
      this.callbacks.onError?.({ message: stopMsg, status, quotaScope: 'network', fatal: true });
      return;
    }

    const backoff = computeExponentialBackoffMs({
      attempt: this.reconnectAttempts,
      retryAfterMs,
      baseDelayMs: 800,
      maxWaitMs: 6500
    });
    this.reconnectAttempts += 1;
    this.totalReconnectCount += 1;
    this.setStatus('reconnecting', `Reconnecting (${this.reconnectAttempts}/${MAX_LIVE_RECONNECT_ATTEMPTS})...`);
    logVoiceConnectionEvent('reconnect_scheduled', `attempt=${this.reconnectAttempts}, wait=${backoff.waitMs}ms`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionalClose) {
        void this.openConnection(true);
      }
    }, backoff.waitMs);
  }

  async reconnectNow(reason: string): Promise<boolean> {
    if (this.intentionalClose || !this.config) return false;
    this.totalReconnectCount += 1;
    logVoiceConnectionEvent('preemptive_reconnect', reason);
    this.closeWebSocketOnly();
    const res = await this.openConnection(true);
    return res.connected;
  }

  sendTextTurn(text: string): boolean {
    const clean = String(text || '').trim();
    if (!clean || !this.isConnected() || !this.ws) return false;
    this.lastTurnInputAt = Date.now();
    this.lastTurnFirstAudioAt = 0;
    this.recordTurn('user', clean);
    try {
      this.ws.send(JSON.stringify({ type: 'text_turn', text: clean }));
      return true;
    } catch {
      return false;
    }
  }

  sendScreenFrame(base64Jpeg: string): boolean {
    if (!base64Jpeg || !this.isConnected() || !this.ws) return false;
    const raw = base64Jpeg.replace(/^data:image\/[a-zA-Z0-9.+_-]+;base64,/, '').trim();
    if (!raw) return false;
    try {
      this.ws.send(JSON.stringify({ type: 'video', data: raw, mimeType: 'image/jpeg' }));
      return true;
    } catch {
      return false;
    }
  }

  async startMicStream(): Promise<boolean> {
    if (this.micActive) return true;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return false;

    // Ensure SpeechRecognizer / MediaRecorder / AudioRecord is completely released first
    forceCancelAllVoiceCapture();
    resumeAudioContextOnGesture();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1
        }
      });

      if (this.intentionalClose || !this.isConnected()) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        return false;
      }

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        return false;
      }

      const ctx = new AudioCtx({ sampleRate: 16000 });
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const src = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);

      this.micStream = stream;
      this.micAudioCtx = ctx;
      this.micSource = src;
      this.micProcessor = processor;
      this.micActive = true;
      this.micSpeakingDetected = false;
      this.micSilentTicks = 0;

      processor.onaudioprocess = (ev) => {
        if (!this.micActive || this.micMuted || !this.isConnected() || !this.ws) return;
        const input = ev.inputBuffer.getChannelData(0);
        const { base64, rms } = downsampleAndEncodePcm16(input, ctx.sampleRate, 16000);

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('zuzu-mic-level', { detail: { level: Math.min(1, rms * 6) } }));
        }

        if (rms > 0.018) {
          this.micSpeakingDetected = true;
          this.micSilentTicks = 0;
          if (this.lastTurnInputAt === 0) {
            this.lastTurnInputAt = Date.now();
            this.lastTurnFirstAudioAt = 0;
          }
        } else if (this.micSpeakingDetected) {
          this.micSilentTicks += 1;
          if (this.micSilentTicks === 10) {
            // Notify Gemini Live end of user speech burst (~1.28s silence) for crisp turn response
            try {
              this.ws.send(JSON.stringify({ type: 'audio_stream_end' }));
            } catch {}
            this.micSpeakingDetected = false;
          }
        }

        try {
          this.ws.send(JSON.stringify({ type: 'audio', data: base64 }));
        } catch {}
      };

      src.connect(processor);
      // Connect to destination via silent node only where needed so ScriptProcessor ticks reliably without feedback
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
      return true;
    } catch {
      this.stopMicStream(false);
      return false;
    }
  }

  stopMicStream(notifyAudioEnd = true): void {
    const wasActive = this.micActive;
    this.micActive = false;
    this.micSpeakingDetected = false;
    this.micSilentTicks = 0;

    if (notifyAudioEnd && wasActive && this.ws && this.ws.readyState === WS_OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'audio_stream_end' }));
      } catch {}
    }

    if (this.micProcessor) {
      try {
        this.micProcessor.onaudioprocess = null;
        this.micProcessor.disconnect();
      } catch {}
      this.micProcessor = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {}
      this.micSource = null;
    }
    if (this.micAudioCtx) {
      try {
        void this.micAudioCtx.close();
      } catch {}
      this.micAudioCtx = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      this.micStream = null;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('zuzu-mic-level', { detail: { level: 0 } }));
    }
  }

  private closeWebSocketOnly(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        if (sock.readyState === WS_OPEN || sock.readyState === WS_CONNECTING) {
          sock.close(1000, 'Client closing');
        }
      } catch {}
    }
  }

  close(): void {
    this.intentionalClose = true;
    this.clearTimers();
    this.stopMicStream(false);
    this.closeWebSocketOnly();
    if (this.pcmPlayer) {
      this.pcmPlayer.dispose();
      this.pcmPlayer = null;
    }
    stopSpeaking();
    this.reconnectAttempts = 0;
    this.rateLimitRetriesUsed = 0;
    this.connectPromise = null;
    this.setStatus('disconnected');
    logVoiceConnectionEvent('live_closed_by_user');
  }
}

let sharedLiveManager: VoiceLiveSessionManager | null = null;

export function getSharedVoiceLiveSession(): VoiceLiveSessionManager {
  if (!sharedLiveManager) {
    sharedLiveManager = new VoiceLiveSessionManager();
  }
  return sharedLiveManager;
}
