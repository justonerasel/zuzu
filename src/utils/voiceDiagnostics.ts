import type { GeminiQuotaScope } from './geminiQuota';

export type VoiceTurnStage =
  | 'mic_start'
  | 'speech_first_partial'
  | 'speech_end'
  | 'transcript_validated'
  | 'intent_check_start'
  | 'intent_check_end'
  | 'llm_request_start'
  | 'api_response_received'
  | 'llm_first_token'
  | 'llm_complete'
  | 'tts_first_request'
  | 'tts_first_audio'
  | 'tts_complete'
  | 'turn_cancelled'
  | 'turn_error';

export type DiagnosticsMode = 'voice_view' | 'dashboard_inline' | 'text_chat';

export interface VoiceTurnTimingRecord {
  turnId: string;
  mode: DiagnosticsMode;
  startedAt: number;
  stages: Partial<Record<VoiceTurnStage, number>>;
  ttsChunkCount: number;
  retries: number;
  backoffMs: number;
  modelUsed?: string;
  sttSource?: 'native_speech' | 'web_speech' | 'cloud_gemini_transcribe';
  errorCode?: number;
  quotaScope?: GeminiQuotaScope;
  errorNote?: string;
}

export interface RequestPerfDiagnosticsEntry {
  id: string;
  mode: DiagnosticsMode;
  source: 'chat' | 'voice_llm' | 'tts' | 'stt' | 'intent';
  requestStartAt: number;
  apiResponseAt?: number;
  firstTokenAt?: number;
  completedAt?: number;
  totalGenerationMs?: number;
  ttsStartAt?: number;
  ttsFirstAudioAt?: number;
  retries: number;
  backoffMs: number;
  modelUsed?: string;
  httpStatus?: number;
  quotaScope?: GeminiQuotaScope;
  error?: string;
}

const MAX_RECORDS = 30;
const PERF_STORAGE_KEY = 'zuzu_perf_diagnostics_v1';
const turnHistory: VoiceTurnTimingRecord[] = [];
const activeTurns = new Map<string, VoiceTurnTimingRecord>();
const requestHistory: RequestPerfDiagnosticsEntry[] = [];

function persistDiagnosticsSnapshot(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload = {
      updatedAt: Date.now(),
      turns: turnHistory.slice(-15),
      requests: requestHistory.slice(-20)
    };
    localStorage.setItem(PERF_STORAGE_KEY, JSON.stringify(payload));
  } catch {}
}

export function beginVoiceTurnDiagnostics(
  mode: DiagnosticsMode
): string {
  const turnId = `vt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();
  const rec: VoiceTurnTimingRecord = {
    turnId,
    mode,
    startedAt: now,
    stages: mode === 'text_chat' ? { llm_request_start: now } : { mic_start: now },
    ttsChunkCount: 0,
    retries: 0,
    backoffMs: 0
  };
  activeTurns.set(turnId, rec);
  return turnId;
}

export function updateVoiceTurnMeta(
  turnId: string | null | undefined,
  meta: {
    retriesDelta?: number;
    backoffMsDelta?: number;
    modelUsed?: string;
    sttSource?: 'native_speech' | 'web_speech' | 'cloud_gemini_transcribe';
    errorCode?: number;
    quotaScope?: GeminiQuotaScope;
    errorNote?: string;
  }
): void {
  if (!turnId) return;
  const rec = activeTurns.get(turnId) || turnHistory.find((r) => r.turnId === turnId);
  if (!rec) return;
  if (typeof meta.retriesDelta === 'number') rec.retries += meta.retriesDelta;
  if (typeof meta.backoffMsDelta === 'number') rec.backoffMs += meta.backoffMsDelta;
  if (meta.modelUsed) rec.modelUsed = meta.modelUsed;
  if (meta.sttSource) rec.sttSource = meta.sttSource;
  if (typeof meta.errorCode === 'number') rec.errorCode = meta.errorCode;
  if (meta.quotaScope) rec.quotaScope = meta.quotaScope;
  if (meta.errorNote) rec.errorNote = meta.errorNote;
}

export function markVoiceTurnStage(
  turnId: string | null | undefined,
  stage: VoiceTurnStage,
  note?: string
): void {
  if (!turnId) return;
  const rec = activeTurns.get(turnId);
  if (!rec) return;
  if (rec.stages[stage] === undefined) {
    rec.stages[stage] = Date.now();
  }
  if (stage === 'tts_first_request') {
    rec.ttsChunkCount += 1;
  }
  if (note) {
    rec.errorNote = note;
  }
  if (
    stage === 'tts_complete' ||
    (stage === 'llm_complete' && rec.mode === 'text_chat') ||
    stage === 'turn_cancelled' ||
    stage === 'turn_error'
  ) {
    activeTurns.delete(turnId);
    turnHistory.push(rec);
    if (turnHistory.length > MAX_RECORDS) {
      turnHistory.shift();
    }
    persistDiagnosticsSnapshot();
  }
}

export function recordRequestDiagnostics(entry: RequestPerfDiagnosticsEntry): void {
  requestHistory.push(entry);
  if (requestHistory.length > MAX_RECORDS) {
    requestHistory.shift();
  }
  persistDiagnosticsSnapshot();
}

export function getRecentVoiceDiagnostics(): VoiceTurnTimingRecord[] {
  return [...turnHistory];
}

export function getRecentRequestDiagnostics(): RequestPerfDiagnosticsEntry[] {
  return [...requestHistory];
}

export function summarizeVoiceLatencyMs(record: VoiceTurnTimingRecord): {
  sttDurationMs?: number;
  intentCheckMs?: number;
  apiResponseMs?: number;
  sttToFirstTokenMs?: number;
  firstTokenToAudioMs?: number;
  speechEndToAudioMs?: number;
  totalGenerationMs?: number;
  ttsStartMs?: number;
} {
  const micStart = record.stages.mic_start;
  const sEnd = record.stages.speech_end;
  const iStart = record.stages.intent_check_start;
  const iEnd = record.stages.intent_check_end;
  const reqStart = record.stages.llm_request_start ?? sEnd ?? record.startedAt;
  const apiResp = record.stages.api_response_received;
  const firstTok = record.stages.llm_first_token;
  const llmDone = record.stages.llm_complete;
  const ttsReq = record.stages.tts_first_request;
  const firstAudio = record.stages.tts_first_audio;
  return {
    sttDurationMs: micStart && sEnd ? Math.max(0, sEnd - micStart) : undefined,
    intentCheckMs: iStart && iEnd ? Math.max(0, iEnd - iStart) : undefined,
    apiResponseMs: reqStart && apiResp ? Math.max(0, apiResp - reqStart) : undefined,
    sttToFirstTokenMs: sEnd && firstTok ? Math.max(0, firstTok - sEnd) : reqStart && firstTok ? Math.max(0, firstTok - reqStart) : undefined,
    firstTokenToAudioMs: firstTok && firstAudio ? Math.max(0, firstAudio - firstTok) : undefined,
    speechEndToAudioMs: sEnd && firstAudio ? Math.max(0, firstAudio - sEnd) : undefined,
    totalGenerationMs: reqStart && llmDone ? Math.max(0, llmDone - reqStart) : undefined,
    ttsStartMs: firstTok && ttsReq ? Math.max(0, ttsReq - firstTok) : undefined
  };
}

export function getPerformanceDiagnosticsReport(): {
  turns: Array<VoiceTurnTimingRecord & { summary: ReturnType<typeof summarizeVoiceLatencyMs> }>;
  requests: RequestPerfDiagnosticsEntry[];
  connection: VoiceSessionConnectionDiagnostics;
} {
  return {
    turns: turnHistory.map((r) => ({ ...r, summary: summarizeVoiceLatencyMs(r) })),
    requests: [...requestHistory],
    connection: { ...connectionDiagnostics, recentEvents: [...connectionDiagnostics.recentEvents] }
  };
}

export type VoiceConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'quota_limited'
  | 'error';

export type VoiceConnectionMode = 'idle' | 'live_ws' | 'streaming_pipeline';

export interface VoiceSessionConnectionDiagnostics {
  status: VoiceConnectionStatus;
  mode: VoiceConnectionMode;
  model?: string;
  voiceName?: string;
  disconnectReason?: string;
  wsCloseCode?: number;
  lastErrorCode?: number;
  quotaScope?: GeminiQuotaScope;
  retryAfterMs?: number;
  resumptionHandlePresent: boolean;
  resumable: boolean;
  reconnectCount: number;
  goAwayCount: number;
  apiResponseMs?: number;
  ttsTimeMs?: number;
  updatedAt: number;
  recentEvents: Array<{ at: number; event: string; detail?: string }>;
}

const connectionDiagnostics: VoiceSessionConnectionDiagnostics = {
  status: 'disconnected',
  mode: 'idle',
  resumptionHandlePresent: false,
  resumable: false,
  reconnectCount: 0,
  goAwayCount: 0,
  updatedAt: Date.now(),
  recentEvents: []
};

const connectionListeners = new Set<(snapshot: VoiceSessionConnectionDiagnostics) => void>();

function notifyConnectionListeners(): void {
  const snapshot: VoiceSessionConnectionDiagnostics = {
    ...connectionDiagnostics,
    recentEvents: [...connectionDiagnostics.recentEvents]
  };
  connectionListeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {}
  });
}

export function getVoiceConnectionDiagnostics(): VoiceSessionConnectionDiagnostics {
  return {
    ...connectionDiagnostics,
    recentEvents: [...connectionDiagnostics.recentEvents]
  };
}

export function updateVoiceConnectionDiagnostics(
  patch: Partial<Omit<VoiceSessionConnectionDiagnostics, 'recentEvents'>>
): VoiceSessionConnectionDiagnostics {
  Object.assign(connectionDiagnostics, patch, { updatedAt: Date.now() });
  persistDiagnosticsSnapshot();
  notifyConnectionListeners();
  return getVoiceConnectionDiagnostics();
}

export function logVoiceConnectionEvent(event: string, detail?: string): void {
  connectionDiagnostics.recentEvents.push({
    at: Date.now(),
    event,
    ...(detail ? { detail } : {})
  });
  if (connectionDiagnostics.recentEvents.length > 25) {
    connectionDiagnostics.recentEvents.shift();
  }
  connectionDiagnostics.updatedAt = Date.now();
  persistDiagnosticsSnapshot();
  notifyConnectionListeners();
}

export function subscribeVoiceConnectionDiagnostics(
  listener: (snapshot: VoiceSessionConnectionDiagnostics) => void
): () => void {
  connectionListeners.add(listener);
  listener(getVoiceConnectionDiagnostics());
  return () => {
    connectionListeners.delete(listener);
  };
}

