import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  VoiceLiveSessionManager,
  MAX_LIVE_RECONNECT_ATTEMPTS,
  type LiveSessionConfig,
  type WebSocketLike
} from '../src/utils/voiceLiveSession';
import { getVoiceConnectionDiagnostics } from '../src/utils/voiceDiagnostics';

const ROOT = process.cwd();

function read(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

class MockLiveWebSocket implements WebSocketLike {
  readyState = 0; // CONNECTING
  onopen: ((ev?: any) => void) | null = null;
  onmessage: ((ev: { data: any }) => void) | null = null;
  onerror: ((ev?: any) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  sent: Array<Record<string, any>> = [];

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }

  close(code = 1000, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  triggerOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  triggerMessage(payload: Record<string, any>): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

const SAMPLE_CONFIG: LiveSessionConfig = {
  customGeminiKey: 'AIzaSyMockKey12345678901234567890',
  voiceIdentity: 'female',
  voiceName: 'Kore',
  personality: 'Normal',
  customPersonalityPrompt: '',
  gfIntensity: 'sweet',
  recognitionLanguage: 'bn-BD',
  assistantNickname: 'Zuzu',
  userNickname: 'Rasel',
  memories: [],
  memoryEnabled: true,
  isScreenSharing: false,
  recentTurns: [
    { sender: 'user', text: 'Amar naam Rasel' },
    { sender: 'assistant', text: 'Hi Rasel! Kemon acho?' }
  ]
};

async function runTests() {
  console.log('--- Running Voice Stability & Live Session Verification ---');

  // 1. Multi-turn session reuse, concurrent connect dedup, and mid-session context_update without reconnect
  {
    const sockets: MockLiveWebSocket[] = [];
    const manager = new VoiceLiveSessionManager({
      wsUrl: 'ws://localhost/api/live',
      useAudioPlayer: false,
      wsFactory: () => {
        const s = new MockLiveWebSocket();
        sockets.push(s);
        queueMicrotask(() => {
          s.triggerOpen();
          setTimeout(() => {
            s.triggerMessage({
              type: 'connected',
              model: 'gemini-4-live',
              voiceName: 'Kore',
              resumed: false,
              connectLatencyMs: 42
            });
          }, 5);
        });
        return s;
      }
    });

    const [c1, c2] = await Promise.all([
      manager.ensureConnected(SAMPLE_CONFIG),
      manager.ensureConnected(SAMPLE_CONFIG)
    ]);
    assert.equal(c1.connected, true);
    assert.equal(c2.connected, true);
    assert.equal(sockets.length, 1, 'Concurrent connect() calls must reuse a single WebSocket');
    assert.equal(manager.getStatus(), 'connected');

    // First fresh connect without handle replays recentTurns
    const setupMsg = sockets[0].sent.find((m) => m.type === 'setup');
    assert.ok(setupMsg, 'Setup message should be sent on open');
    assert.equal(setupMsg.recentTurns.length, 2, 'Fresh session should seed recentTurns for context retention');

    // Turn 2 should reuse same open socket with zero reconnect
    const c3 = await manager.ensureConnected(SAMPLE_CONFIG);
    assert.equal(c3.connected, true);
    assert.equal(c3.reused, true);
    assert.equal(sockets.length, 1, 'Multi-turn conversation must reuse the open Live WebSocket');

    // Mid-session language-only change sends context_update without dropping socket
    manager.updateContext({
      ...SAMPLE_CONFIG,
      recognitionLanguage: 'en-US'
    });
    assert.equal(sockets.length, 1);
    const ctxMsg = sockets[0].sent.find((m) => m.type === 'context_update');
    assert.ok(ctxMsg, 'Mid-session language change should send context_update');
    assert.equal(ctxMsg.recognitionLanguage, 'en-US');

    // Mid-session personality change intentionally clears handle & recentTurns and reconnects
    // so previous-mode instructions/turns (e.g. Zen G tui-tukari) cannot bleed into the new mode
    manager.updateContext({
      ...SAMPLE_CONFIG,
      personality: 'GF Mode',
      recognitionLanguage: 'en-US'
    });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sockets.length, 2, 'Personality change must reconnect cleanly to prevent old-mode bleed');
    const gfSetup = sockets[1].sent.find((m) => m.type === 'reconnect' || m.type === 'setup');
    assert.ok(gfSetup, 'Clean reconnect after personality change should send fresh setup/reconnect payload');
    assert.equal(gfSetup.personality, 'GF Mode');
    assert.equal(gfSetup.resumptionHandle, '', 'Fresh personality reconnect must clear resumptionHandle');
    assert.equal(gfSetup.recentTurns.length, 0, 'Fresh personality session must not replay old-mode turns');
    assert.equal(manager.getResumptionHandle(), '');

    // sessionResumptionUpdate + GoAway preemptive reconnect preserves handle
    sockets[1].triggerMessage({
      type: 'session_resumption_update',
      newHandle: 'resume-handle-xyz',
      resumable: true
    });
    assert.equal(manager.getResumptionHandle(), 'resume-handle-xyz');
    assert.equal(getVoiceConnectionDiagnostics().resumptionHandlePresent, true);

    sockets[1].triggerMessage({
      type: 'go_away',
      timeLeft: '1800ms',
      resumptionHandle: 'resume-handle-xyz',
      resumable: true
    });
    assert.equal(getVoiceConnectionDiagnostics().goAwayCount >= 1, true);

    await new Promise((r) => setTimeout(r, 420));
    assert.equal(sockets.length, 3, 'GoAway must trigger preemptive clean reconnect');
    const reconnectSetup = sockets[2].sent.find((m) => m.type === 'reconnect');
    assert.ok(reconnectSetup, 'Reconnect payload should be emitted after GoAway');
    assert.equal(reconnectSetup.resumptionHandle, 'resume-handle-xyz', 'Resumption handle must be passed on GoAway reconnect');
    assert.equal(manager.getStatus(), 'connected');

    manager.close();
    assert.equal(manager.getStatus(), 'disconnected');
  }
  console.log('PASS [1/4]: Persistent Live session reuse, dedup, context_update, sessionResumption & GoAway');

  // 2. 429 daily_rpd / auth must stop immediately (0 retries) and never show Connected
  {
    const sockets: MockLiveWebSocket[] = [];
    let fatalObserved = false;
    const manager = new VoiceLiveSessionManager({
      wsUrl: 'ws://localhost/api/live',
      useAudioPlayer: false,
      wsFactory: () => {
        const s = new MockLiveWebSocket();
        sockets.push(s);
        queueMicrotask(() => {
          s.triggerOpen();
          s.triggerMessage({
            type: 'error',
            status: 429,
            quotaScope: 'daily_rpd',
            message: 'Daily quota exhausted (RPD).'
          });
        });
        return s;
      }
    });
    manager.setCallbacks({
      onError: (err) => {
        if (err.fatal) fatalObserved = true;
      }
    });

    const res = await manager.ensureConnected(SAMPLE_CONFIG);
    assert.equal(res.connected, false);
    assert.equal(res.status, 429);
    assert.equal(res.quotaScope, 'daily_rpd');
    assert.equal(fatalObserved, true);
    assert.equal(manager.getStatus(), 'quota_limited');
    assert.equal(sockets.length, 1, 'Daily quota 429 must never retry endlessly');
  }
  console.log('PASS [2/4]: 429 quota diagnostics separated and never retried on daily_rpd');

  // 3. Unexpected 1006 WebSocket disconnect triggers bounded exponential backoff (stops at MAX_LIVE_RECONNECT_ATTEMPTS = 3)
  {
    const sockets: MockLiveWebSocket[] = [];
    let finalFatalMsg = '';
    const manager = new VoiceLiveSessionManager({
      wsUrl: 'ws://localhost/api/live',
      useAudioPlayer: false,
      wsFactory: () => {
        const s = new MockLiveWebSocket();
        sockets.push(s);
        queueMicrotask(() => {
          if (sockets.length === 1) {
            s.triggerOpen();
            s.triggerMessage({ type: 'connected', model: 'gemini-4-live', voiceName: 'Kore' });
          } else {
            // Immediate network failure on subsequent reconnect attempts
            s.close(1006, 'Network dropped');
          }
        });
        return s;
      }
    });
    manager.setCallbacks({
      onError: (err) => {
        if (err.fatal) finalFatalMsg = err.message;
      }
    });

    const first = await manager.ensureConnected(SAMPLE_CONFIG);
    assert.equal(first.connected, true);
    // Simulate unexpected drop after connected
    sockets[0].close(1006, 'Network dropped');
    assert.notEqual(manager.getStatus(), 'connected', 'Disconnected socket must never stay in Connected status');

    // Wait enough for bounded backoff attempts (0.8s + 1.6s + 3.2s max ~ 6.6s with jitter)
    await new Promise((r) => setTimeout(r, 7000));
    assert.equal(sockets.length, 1 + MAX_LIVE_RECONNECT_ATTEMPTS, 'Reconnects must be bounded by MAX_LIVE_RECONNECT_ATTEMPTS');
    assert.equal(manager.getStatus(), 'error');
    assert.match(finalFatalMsg, /stopped after 3 reconnect attempts/);
  }
  console.log('PASS [3/4]: Bounded exponential backoff on WS 1006 disconnect stops cleanly after 3 attempts');

  // 4. Static & architectural invariant checks across codebase
  {
    const serverSrc = read('server.ts');
    const apiCfgSrc = read('src/utils/apiConfig.ts');
    const audioSrc = read('src/utils/audio.ts');
    const speechSrc = read('src/utils/speech.ts');
    const appSrc = read('src/App.tsx');
    const voiceViewSrc = read('src/components/VoiceView.tsx');
    const settingsSrc = read('src/components/SettingsView.tsx');

    // Server Live API & Streaming PCM checks
    assert.match(serverSrc, /WebSocketServer/);
    assert.match(serverSrc, /\/api\/live/);
    assert.match(serverSrc, /liveCandidates:\s*\['gemini-4-live'\]/);
    assert.match(serverSrc, /createGeminiLiveClient/);
    assert.match(serverSrc, /sessionResumption/);
    assert.match(serverSrc, /goAway/);
    assert.match(serverSrc, /sendContextUpdate/);
    assert.match(serverSrc, /audio\/l16;rate=24000;channels=1/);

    // No fake Connected via /models fallback
    assert.doesNotMatch(serverSrc, /let fallbackModelOk = false/);
    const validateFnSlice = apiCfgSrc.slice(
      apiCfgSrc.indexOf('export async function validateGeminiKeyDirectly'),
      apiCfgSrc.indexOf('export async function validateGeminiApiKey')
    );
    assert.doesNotMatch(validateFnSlice, /\/v1beta\/models'/);
    assert.match(apiCfgSrc, /Never fall back to GET \/models to pretend the API is "Connected"/);
    assert.match(appSrc, /useState\(false\)/, 'App.tsx must not initialize isBackendConnected to true');

    // Streaming 24kHz PCM & mic lifecycle safety
    assert.match(audioSrc, /class PcmStreamPlayer/);
    assert.match(audioSrc, /createLivePcmPlaybackQueue/);
    assert.match(speechSrc, /export function isVoiceCaptureActive/);
    assert.match(speechSrc, /stopSpeaking\(\)/);
    assert.match(speechSrc, /lastTeardownPromise/);

    // UI integration & diagnostics checks
    assert.match(voiceViewSrc, /getSharedVoiceLiveSession/);
    assert.match(voiceViewSrc, /updateVoiceConnectionDiagnostics/);
    assert.match(settingsSrc, /Voice Session Diagnostics/);
    assert.doesNotMatch(settingsSrc, /gemini-3\.8-live/);
  }
  console.log('PASS [4/4]: Server Live bridge, streaming PCM, mic/TTS mutex, and honest Connected invariants');
  console.log('--- ALL VOICE STABILITY TESTS PASSED ---');
}

runTests().catch((err) => {
  console.error('VOICE STABILITY TEST FAILED:', err);
  process.exit(1);
});
