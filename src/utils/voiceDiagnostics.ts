export type VoiceTurnStage =
  | 'mic_start'
  | 'speech_end'
  | 'transcript_validated'
  | 'llm_first_token'
  | 'llm_complete'
  | 'tts_first_request'
  | 'tts_first_audio'
  | 'tts_complete'
  | 'turn_cancelled'
  | 'turn_error';

export interface VoiceTurnTimingRecord {
  turnId: string;
  mode: 'voice_view' | 'dashboard_inline';
  startedAt: number;
  stages: Partial<Record<VoiceTurnStage, number>>;
  ttsChunkCount: number;
  errorNote?: string;
}

const MAX_RECORDS = 25;
const turnHistory: VoiceTurnTimingRecord[] = [];
const activeTurns = new Map<string, VoiceTurnTimingRecord>();

export function beginVoiceTurnDiagnostics(
  mode: 'voice_view' | 'dashboard_inline'
): string {
  const turnId = `vt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const rec: VoiceTurnTimingRecord = {
    turnId,
    mode,
    startedAt: Date.now(),
    stages: { mic_start: Date.now() },
    ttsChunkCount: 0
  };
  activeTurns.set(turnId, rec);
  return turnId;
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
  if (stage === 'tts_first_audio' || stage === 'tts_first_request') {
    rec.ttsChunkCount += stage === 'tts_first_request' ? 1 : 0;
  }
  if (note) {
    rec.errorNote = note;
  }
  if (stage === 'tts_complete' || stage === 'turn_cancelled' || stage === 'turn_error') {
    activeTurns.delete(turnId);
    turnHistory.push(rec);
    if (turnHistory.length > MAX_RECORDS) {
      turnHistory.shift();
    }
  }
}

export function getRecentVoiceDiagnostics(): VoiceTurnTimingRecord[] {
  return [...turnHistory];
}

export function summarizeVoiceLatencyMs(record: VoiceTurnTimingRecord): {
  sttToFirstTokenMs?: number;
  firstTokenToAudioMs?: number;
  speechEndToAudioMs?: number;
} {
  const sEnd = record.stages.speech_end;
  const firstTok = record.stages.llm_first_token;
  const firstAudio = record.stages.tts_first_audio;
  return {
    sttToFirstTokenMs: sEnd && firstTok ? Math.max(0, firstTok - sEnd) : undefined,
    firstTokenToAudioMs: firstTok && firstAudio ? Math.max(0, firstAudio - firstTok) : undefined,
    speechEndToAudioMs: sEnd && firstAudio ? Math.max(0, firstAudio - sEnd) : undefined
  };
}
