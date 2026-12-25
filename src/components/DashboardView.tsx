import React, { useState, useEffect, useRef } from 'react';
import { detectVoiceActionIntentSmart } from '../utils/smartIntent';
import {
  Sparkles,
  Monitor,
  Globe2,
  Mic,
  X,
  ChevronRight,
  ExternalLink,
  StickyNote,
  Bell,
  Volume2,
  VolumeX,
  Check
} from 'lucide-react';
import { ActiveTab, AppSettings, EmotionStyleId, PersonalityId, SearchSourceItem, VoiceIdentity, VoiceMessage, VoiceSession } from '../types';
import {
  PERSONALITIES,
  VOICE_IDENTITIES,
  getDefaultGeminiVoiceForIdentity,
  resolveGeminiVoiceForSettings
} from '../constants/personalities';
import { ParticleOrb, OrbState } from './ParticleOrb';
import {
  createStreamingTtsSession,
  playHapticSound,
  resumeAudioContextOnGesture,
  setSpeakingMuted,
  setVoiceModeQuiet,
  speakText,
  stopSpeaking,
  StreamingTtsSession
} from '../utils/audio';
import { checkMicrophonePermission, requestMicrophonePermission, getNativeZuzuPlugin, MicrophonePermissionState } from '../utils/permission';
import { MicrophonePermissionModal } from './MicrophonePermissionModal';
import {
  detectPersonalitySwitchIntent,
  detectSleepStopIntent,
  detectVoiceSwitchIntent,
  executeAppLaunchIntent,
  PendingReminderClarification,
  resolvePendingReminderClarification
} from '../utils/intentDetector';
import { saveVoiceSession, getMemories, saveMemory } from '../utils/storage';
import { getPersonalizedGreeting, nextDashboardGreetingNonce } from '../utils/greetingHelper';
import { ScreenShareModal } from './ScreenShareModal';
import {
  captureFreshScreenFrame,
  startScreenShare,
  subscribeScreenShare,
  syncNativeScreenShareStatus
} from '../utils/screenShare';
import { NotesRemindersModal, getNotes, getReminders } from './NotesRemindersModal';
import { getReminderCategory } from '../utils/assistantStore';
import { streamUnifiedAiChat } from '../utils/apiConfig';
import { forceCancelAllVoiceCapture, startVoiceCapture, VoiceCaptureController } from '../utils/speech';
import { formatSourcePublicationTime } from '../utils/sourceFormat';
import {
  DASHBOARD_LANGUAGE_OPTIONS,
  parseEmotionTaggedResponse,
  resolveSupportedLanguageInfo,
  setSessionLanguageOverride,
  validateVoiceTranscript
} from '../utils/conversationEngine';
import { buildPendingActionFromIntent, PendingPhoneAction } from '../utils/actionSystem';
import { SmartActionBanner } from './SmartActionBanner';
import {
  beginVoiceTurnDiagnostics,
  markVoiceTurnStage,
  updateVoiceConnectionDiagnostics,
  updateVoiceTurnMeta
} from '../utils/voiceDiagnostics';
import {
  buildLiveSessionConfigFromSettings,
  canAttemptLiveWebSocket,
  getSharedVoiceLiveSession
} from '../utils/voiceLiveSession';

interface DashboardViewProps {
  settings: AppSettings;
  onUpdateSettings: (settings: Partial<AppSettings>) => void;
  onNavigateTab: (tab: ActiveTab) => void;
  textMessageCount: number;
  voiceSessionCount: number;
  isBackendConnected: boolean;
  onRequestApiKeyModal?: (actionName: string, onResume?: () => void) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  settings,
  onUpdateSettings,
  onNavigateTab,
  onRequestApiKeyModal
}) => {
  // 1. Clock and Greeting State (stable non-repeating per visit/context)
  const greetingNonceRef = useRef<number>(nextDashboardGreetingNonce());
  const [greeting, setGreeting] = useState<string>(() =>
    getPersonalizedGreeting(settings, new Date(), {
      weatherCity: settings.lastWeatherCity,
      visitNonce: greetingNonceRef.current
    })
  );
  const [timeString, setTimeString] = useState<string>('09:41');
  const [amPmString, setAmPmString] = useState<string>('AM');
  const [dayString, setDayString] = useState<string>('Wednesday');
  const [dateString, setDateString] = useState<string>('November 5');

  // 2. Voice Assistant & Particle Orb State
  const [orbState, setOrbState] = useState<OrbState>('idle');
  const [statusText, setStatusText] = useState<string>('ZUZU AI OFF • TAP TO START');
  const [debugError, setDebugError] = useState<string | null>(null);
  const [transcriptText, setTranscriptText] = useState<string>('');
  const [lastAiResponse, setLastAiResponse] = useState<string | null>(null);
  const [lastSources, setLastSources] = useState<SearchSourceItem[]>([]);
  const [isVoiceActive, setIsVoiceActive] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [showPermissionModal, setShowPermissionModal] = useState<boolean>(false);
  const [micModalState, setMicModalState] = useState<MicrophonePermissionState>('prompt');

  // 3. Quick Action Modals
  const [showScreenModal, setShowScreenModal] = useState<boolean>(false);
  const [screenStreamActive, setScreenStreamActive] = useState<boolean>(false);
  const [showLanguageModal, setShowLanguageModal] = useState<boolean>(false);
  const [showNotesModal, setShowNotesModal] = useState<boolean>(false);
  const [notesModalTab, setNotesModalTab] = useState<'notes' | 'reminders'>('notes');
  const [notesCount, setNotesCount] = useState<number>(() => getNotes().length);
  const [remindersCount, setRemindersCount] = useState<number>(() =>
    getReminders().filter((r) => getReminderCategory(r) === 'upcoming').length
  );
  const [overdueCount, setOverdueCount] = useState<number>(() =>
    getReminders().filter((r) => getReminderCategory(r) === 'overdue').length
  );
  const [pendingAction, setPendingAction] = useState<PendingPhoneAction | null>(null);

  // Audio & Speech Recognition Refs
  const captureControllerRef = useRef<VoiceCaptureController | null>(null);
  const aiAbortControllerRef = useRef<AbortController | null>(null);
  const streamingTtsRef = useRef<StreamingTtsSession | null>(null);
  const currentTurnDiagRef = useRef<string | null>(null);
  const pendingClarificationRef = useRef<PendingReminderClarification | null>(null);
  const suppressContinuousOnceRef = useRef<boolean>(false);
  const currentSessionRef = useRef<VoiceSession | null>(null);
  const isCancelledRef = useRef<boolean>(false);
  const isStartingVoiceRef = useRef<boolean>(false);
  const isProcessingSpeechRef = useRef<boolean>(false);
  const isMutedRef = useRef<boolean>(false);
  const continuousRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsRef = useRef<AppSettings>(settings);
  const stopVoiceRef = useRef<() => void>(() => {});
  const usingLiveWsRef = useRef<boolean>(false);
  const liveIsSpeakingRef = useRef<boolean>(false);
  const liveInputBufRef = useRef<string>('');
  const liveOutputBufRef = useRef<string>('');
  const liveCommittedInputRef = useRef<boolean>(false);
  const liveCommandHandledRef = useRef<boolean>(false);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // Suppress all UI/tap/notification sounds while Dashboard voice mode is active, restore user preference when idle/unmounted
  useEffect(() => {
    setVoiceModeQuiet('dashboard_voice', isVoiceActive);
  }, [isVoiceActive]);

  // Mutual exclusion: stop Dashboard inline voice immediately when dedicated VoiceView or another flow starts
  useEffect(() => {
    const onStopDashboardVoice = () => {
      stopVoiceRef.current();
    };
    window.addEventListener('zuzu-dashboard-voice-stop', onStopDashboardVoice);
    return () => window.removeEventListener('zuzu-dashboard-voice-stop', onStopDashboardVoice);
  }, []);

  // Respect Android background microphone restrictions when app enters background
  useEffect(() => {
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        const hadCapture = Boolean(captureControllerRef.current || continuousRestartTimerRef.current);
        if (continuousRestartTimerRef.current) {
          clearTimeout(continuousRestartTimerRef.current);
          continuousRestartTimerRef.current = null;
        }
        if (captureControllerRef.current) {
          captureControllerRef.current.cancel();
          captureControllerRef.current = null;
        }
        forceCancelAllVoiceCapture();
        setOrbState((prev) => (prev === 'listening' ? 'idle' : prev));
        if (hadCapture) {
          setIsVoiceActive(false);
          setStatusText('PAUSED IN BACKGROUND • TAP TO RESUME');
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    const syncCounts = () => {
      const now = Date.now();
      const all = getReminders();
      setNotesCount(getNotes().length);
      setRemindersCount(all.filter((r) => getReminderCategory(r, now) === 'upcoming').length);
      setOverdueCount(all.filter((r) => getReminderCategory(r, now) === 'overdue').length);
    };
    window.addEventListener('zuzu-notes-reminders-changed', syncCounts);
    window.addEventListener('zuzu-workspace-switched', syncCounts);
    const tick = setInterval(syncCounts, 20000);
    return () => {
      clearInterval(tick);
      if (continuousRestartTimerRef.current) {
        clearTimeout(continuousRestartTimerRef.current);
        continuousRestartTimerRef.current = null;
      }
      window.removeEventListener('zuzu-notes-reminders-changed', syncCounts);
      window.removeEventListener('zuzu-workspace-switched', syncCounts);
      aiAbortControllerRef.current?.abort();
      aiAbortControllerRef.current = null;
      streamingTtsRef.current?.cancel();
      streamingTtsRef.current = null;
      captureControllerRef.current?.cancel();
      captureControllerRef.current = null;
      if (usingLiveWsRef.current) {
        usingLiveWsRef.current = false;
        getSharedVoiceLiveSession().stopMicStream(false);
      }
      forceCancelAllVoiceCapture();
      stopSpeaking();
      setSpeakingMuted(false);
      setVoiceModeQuiet('dashboard_voice', false);
    };
  }, []);

  useEffect(() => {
    const unsub = subscribeScreenShare((snap) => {
      setScreenStreamActive(snap.isSharing);
    });
    void syncNativeScreenShareStatus();
    return () => unsub();
  }, []);

  // Refresh welcome message ONLY when personality/language/hour-slot changes (never flickering every second)
  const lastGreetingHourRef = useRef<number>(new Date().getHours());
  useEffect(() => {
    setGreeting(
      getPersonalizedGreeting(settings, new Date(), {
        weatherCity: settings.lastWeatherCity,
        visitNonce: greetingNonceRef.current
      })
    );
  }, [
    settings.activePersonality,
    settings.gfGreetingEnabled,
    settings.gfIntensity,
    settings.userNickname,
    settings.assistantNickname,
    settings.greetingStyle,
    settings.timeBasedGreetings,
    settings.recognitionLanguage,
    settings.lastWeatherCity
  ]);

  // Real-time Clock Effect
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const hour = now.getHours();

      if (hour !== lastGreetingHourRef.current) {
        lastGreetingHourRef.current = hour;
        setGreeting(
          getPersonalizedGreeting(settingsRef.current, now, {
            weatherCity: settingsRef.current.lastWeatherCity,
            visitNonce: greetingNonceRef.current
          })
        );
      }

      const rawHour = hour % 12 || 12;
      const formattedHour = String(rawHour).padStart(2, '0');
      const formattedMin = String(now.getMinutes()).padStart(2, '0');
      setTimeString(`${formattedHour}:${formattedMin}`);
      setAmPmString(hour >= 12 ? 'PM' : 'AM');

      const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      setDayString(days[now.getDay()]);
      setDateString(`${months[now.getMonth()]} ${now.getDate()}`);
    };

    updateClock();
    const interval = setInterval(updateClock, 1000);
    return () => clearInterval(interval);
  }, []);

  // Begin live microphone speech capture cleanly
  const beginMicCapture = async () => {
    if (isCancelledRef.current) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    suppressContinuousOnceRef.current = false;
    if (continuousRestartTimerRef.current) {
      clearTimeout(continuousRestartTimerRef.current);
      continuousRestartTimerRef.current = null;
    }

    try {
      window.dispatchEvent(new Event('zuzu-voice-stop'));
    } catch {}

    streamingTtsRef.current?.cancel();
    streamingTtsRef.current = null;

    const latestSettings = settingsRef.current;
    if (!currentSessionRef.current) {
      currentSessionRef.current = {
        id: `vox-session-${Date.now()}`,
        conversation_type: 'voice',
        title: `Voice Session: ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
        startTime: Date.now(),
        voiceIdentity: latestSettings.activeIdentity,
        personality: latestSettings.activePersonality,
        messages: []
      };
    }

    // 1. Reuse the same fast persistent Gemini Live WebSocket pipeline as VoiceView push-to-talk
    if (canAttemptLiveWebSocket()) {
      const liveSession = getSharedVoiceLiveSession();
      const sessionObj = currentSessionRef.current;
      const samePersonality = !sessionObj || sessionObj.personality === latestSettings.activePersonality;
      const recentTurns = samePersonality
        ? (sessionObj?.messages || []).slice(-8).map((m) => ({
            sender: m.sender,
            text: m.text
          }))
        : [];
      const liveConfig = buildLiveSessionConfigFromSettings(
        latestSettings,
        latestSettings.memoryEnabled ? getMemories() : [],
        { isScreenSharing: screenStreamActive, recentTurns }
      );

      setDebugError(null);
      setOrbState('listening');
      setIsVoiceActive(true);
      setVoiceModeQuiet('dashboard_voice', true);
      setStatusText(liveSession.isConnected() ? 'LISTENING...' : 'CONNECTING LIVE VOICE...');

      liveSession.setCallbacks({
        onStatusChange: (status, detail) => {
          if (isCancelledRef.current) return;
          if (status === 'reconnecting') {
            setDebugError(null);
            setStatusText(detail || 'RECONNECTING...');
          } else if (status === 'connected') {
            setDebugError(null);
            if (!liveIsSpeakingRef.current) {
              setOrbState('listening');
              setStatusText('LISTENING...');
            }
          } else if (status === 'quota_limited' || status === 'error') {
            liveIsSpeakingRef.current = false;
            setOrbState('error');
            setDebugError(detail || 'Voice API connection interrupted.');
            setStatusText(status === 'quota_limited' ? 'QUOTA LIMIT REACHED' : 'CONNECTION ERROR • TAP TO RETRY');
          }
        },
        onInputTranscript: (deltaText) => {
          if (isCancelledRef.current) return;
          liveCommittedInputRef.current = false;
          liveCommandHandledRef.current = false;
          liveInputBufRef.current = `${liveInputBufRef.current}${deltaText}`.trimStart();
          setTranscriptText(liveInputBufRef.current);
          if (screenStreamActive) {
            void captureFreshScreenFrame().then((frame) => {
              if (frame && liveSession.isConnected()) {
                liveSession.sendScreenFrame(frame);
              }
            });
          }
        },
        onOutputTranscript: (deltaText) => {
          if (isCancelledRef.current) return;
          const userUtterance = liveInputBufRef.current.trim();
          if (!liveCommittedInputRef.current && userUtterance) {
            liveCommittedInputRef.current = true;
            liveSession.recordTurn('user', userUtterance);
            if (currentSessionRef.current) {
              currentSessionRef.current.messages.push({
                id: `vox-${Date.now()}`,
                conversation_type: 'voice',
                sessionId: currentSessionRef.current.id,
                sender: 'user',
                text: userUtterance,
                timestamp: Date.now(),
                voiceIdentity: settingsRef.current.activeIdentity
              });
              saveVoiceSession(currentSessionRef.current);
            }

            if (!liveCommandHandledRef.current) {
              liveCommandHandledRef.current = true;
              const sleepIntent = detectSleepStopIntent(userUtterance, settingsRef.current.assistantNickname || 'Zuzu');
              const personalitySwitch = detectPersonalitySwitchIntent(
                userUtterance,
                settingsRef.current.activePersonality,
                settingsRef.current.userNickname
              );
              const voiceSwitch = detectVoiceSwitchIntent(
                userUtterance,
                settingsRef.current.activeIdentity,
                settingsRef.current.geminiVoiceName
              );

              if (sleepIntent.isSleepCommand) {
                suppressContinuousOnceRef.current = true;
                setTimeout(() => {
                  if (!isCancelledRef.current) stopVoiceRef.current();
                }, 1400);
              } else if (personalitySwitch.isSwitchCommand && personalitySwitch.targetPersonality) {
                const nextMode = personalitySwitch.targetPersonality;
                const prevMode = settingsRef.current.activePersonality;
                const nextSettings: AppSettings = {
                  ...settingsRef.current,
                  activePersonality: nextMode,
                  ...(nextMode === 'GF Mode' && prevMode !== 'GF Mode' ? { previousPersonality: prevMode } : {})
                };
                settingsRef.current = nextSettings;
                onUpdateSettings({
                  activePersonality: nextMode,
                  ...(nextMode === 'GF Mode' && prevMode !== 'GF Mode' ? { previousPersonality: prevMode } : {})
                });
                if (currentSessionRef.current) {
                  currentSessionRef.current.personality = nextMode;
                  saveVoiceSession(currentSessionRef.current);
                }
                liveSession.interruptAudio();
                liveOutputBufRef.current = '';
                setLastAiResponse(personalitySwitch.confirmationSpoken);
                const nextCfg = buildLiveSessionConfigFromSettings(
                  nextSettings,
                  nextSettings.memoryEnabled ? getMemories() : [],
                  { isScreenSharing: screenStreamActive, recentTurns: [] }
                );
                liveSession.updateContext(nextCfg);
                speakSpokenReply(personalitySwitch.confirmationSpoken, nextSettings.activeIdentity, undefined, {
                  voiceName: nextSettings.geminiVoiceName,
                  personality: nextMode
                });
              } else if (voiceSwitch.isSwitchCommand && voiceSwitch.targetIdentity) {
                const nextId = voiceSwitch.targetIdentity;
                const nextVoice = voiceSwitch.targetVoiceName || getDefaultGeminiVoiceForIdentity(nextId).id;
                const nextSettings: AppSettings = {
                  ...settingsRef.current,
                  activeIdentity: nextId,
                  geminiVoiceName: nextVoice
                };
                settingsRef.current = nextSettings;
                onUpdateSettings({ activeIdentity: nextId, geminiVoiceName: nextVoice });
                liveSession.interruptAudio();
                liveOutputBufRef.current = '';
                setLastAiResponse(voiceSwitch.confirmationSpoken);
                const nextCfg = buildLiveSessionConfigFromSettings(
                  nextSettings,
                  nextSettings.memoryEnabled ? getMemories() : [],
                  { isScreenSharing: screenStreamActive }
                );
                liveSession.updateContext(nextCfg);
                speakSpokenReply(voiceSwitch.confirmationSpoken, nextId, undefined, {
                  voiceName: nextVoice,
                  personality: nextSettings.activePersonality
                });
              } else {
                void detectVoiceActionIntentSmart(userUtterance, settingsRef.current.customGeminiApiKey).then((act) => {
                  if (act.hasActionIntent && act.intentType === 'open_app') {
                    void executeAppLaunchIntent(act, /[\u0980-\u09FF]/.test(userUtterance));
                  }
                });
              }
            }
          }
          liveOutputBufRef.current = `${liveOutputBufRef.current}${deltaText}`;
          setLastAiResponse(parseEmotionTaggedResponse(liveOutputBufRef.current, true).cleanText);
        },
        onAudioStart: () => {
          if (isCancelledRef.current) return;
          liveIsSpeakingRef.current = true;
          setDebugError(null);
          setOrbState('speaking');
          setStatusText(isMutedRef.current ? 'MUTED...' : 'SPEAKING... • TAP TO STOP');
        },
        onAudioIdle: () => {
          if (isCancelledRef.current) return;
          liveIsSpeakingRef.current = false;
          if (usingLiveWsRef.current) {
            setOrbState('listening');
            setStatusText('LISTENING...');
          }
        },
        onTurnComplete: () => {
          if (isCancelledRef.current) return;
          const replyClean = parseEmotionTaggedResponse(liveOutputBufRef.current, false).cleanText.trim();
          if (replyClean) {
            liveSession.recordTurn('assistant', replyClean);
            if (currentSessionRef.current) {
              currentSessionRef.current.messages.push({
                id: `vox-ai-${Date.now()}`,
                conversation_type: 'voice',
                sessionId: currentSessionRef.current.id,
                sender: 'assistant',
                text: replyClean,
                timestamp: Date.now(),
                voiceIdentity: settingsRef.current.activeIdentity,
                audioDuration: 3
              });
              saveVoiceSession(currentSessionRef.current);
            }
          }
          liveInputBufRef.current = '';
          liveOutputBufRef.current = '';
          liveCommittedInputRef.current = false;
          liveCommandHandledRef.current = false;
        },
        onInterrupted: () => {
          if (isCancelledRef.current) return;
          liveIsSpeakingRef.current = false;
          liveOutputBufRef.current = '';
          setOrbState('listening');
          setStatusText('LISTENING...');
        },
        onError: ({ message, fatal }) => {
          if (isCancelledRef.current) return;
          if (fatal) {
            usingLiveWsRef.current = false;
            liveSession.stopMicStream(false);
            setIsVoiceActive(false);
            setOrbState('error');
            setDebugError(message);
            setStatusText('VOICE ERROR • TAP TO RETRY');
          }
        }
      });

      const liveConn = await liveSession.ensureConnected(liveConfig);
      if (isCancelledRef.current) {
        liveSession.stopMicStream(false);
        return;
      }

      if (liveConn.connected) {
        const micOk = await liveSession.startMicStream();
        if (isCancelledRef.current) {
          liveSession.stopMicStream(false);
          return;
        }
        if (micOk) {
          usingLiveWsRef.current = true;
          liveInputBufRef.current = '';
          liveOutputBufRef.current = '';
          liveCommittedInputRef.current = false;
          liveCommandHandledRef.current = false;
          setDebugError(null);
          setOrbState('listening');
          setIsVoiceActive(true);
          setStatusText('LISTENING...');
          return;
        }
        liveSession.stopMicStream(false);
      } else if (
        liveConn.status === 401 ||
        liveConn.status === 403 ||
        liveConn.status === 429 ||
        liveConn.quotaScope === 'auth' ||
        liveConn.quotaScope === 'daily_rpd' ||
        liveConn.quotaScope === 'zero_limit_or_billing'
      ) {
        setOrbState('error');
        setDebugError(liveConn.error || 'Gemini API connection rejected.');
        setStatusText('API ERROR • TAP TO RETRY');
        setIsVoiceActive(false);
        if (liveConn.status === 401 && onRequestApiKeyModal) {
          onRequestApiKeyModal('Voice Assistant');
        }
        return;
      } else {
        usingLiveWsRef.current = false;
        updateVoiceConnectionDiagnostics({
          status: 'disconnected',
          mode: 'streaming_pipeline',
          disconnectReason: liveConn.error || 'Live WS unavailable; using streaming PCM pipeline'
        });
      }
    }

    updateVoiceConnectionDiagnostics({
      status: 'disconnected',
      mode: 'streaming_pipeline'
    });

    const diagId = beginVoiceTurnDiagnostics('dashboard_inline');
    currentTurnDiagRef.current = diagId;
    let sessionEnded = false;
    try {
      setDebugError(null);
      setStatusText('OPENING MIC...');
      setOrbState('listening');
      setIsVoiceActive(true);
      setVoiceModeQuiet('dashboard_voice', true);

      const controller = await startVoiceCapture({
        language: latestSettings.recognitionLanguage || 'auto',
        onStart: () => {
          if (sessionEnded || isCancelledRef.current) return;
          setDebugError(null);
          setOrbState('listening');
          setStatusText('LISTENING...');
          setIsVoiceActive(true);
        },
        onPartial: (partial) => {
          if (sessionEnded || isCancelledRef.current) return;
          setTranscriptText(partial);
        },
        onSttMetadata: (meta) => {
          updateVoiceTurnMeta(diagId, { sttSource: meta.source });
          if (meta.firstPartialAt) {
            markVoiceTurnStage(diagId, 'speech_first_partial');
          }
        },
        onResult: (finalText) => {
          sessionEnded = true;
          captureControllerRef.current = null;
          setTranscriptText(finalText);
          markVoiceTurnStage(diagId, 'speech_end');
          if (!isCancelledRef.current && finalText.trim().length > 0) {
            void handleProcessSpeech(finalText.trim());
          } else {
            markVoiceTurnStage(diagId, 'turn_cancelled', 'empty_result');
            setOrbState('idle');
            setIsVoiceActive(false);
            setStatusText("I didn't hear anything, tap to try again");
          }
        },
        onEmptyEnd: () => {
          sessionEnded = true;
          captureControllerRef.current = null;
          markVoiceTurnStage(diagId, 'turn_cancelled', 'empty_speech');
          setIsVoiceActive(false);
          setOrbState('idle');
          setDebugError(null);
          setStatusText("I didn't hear anything, tap to try again");
        },
        onPermissionDenied: async () => {
          sessionEnded = true;
          captureControllerRef.current = null;
          markVoiceTurnStage(diagId, 'turn_error', 'permission_denied');
          setIsVoiceActive(false);
          try {
            const latestPerm = await checkMicrophonePermission();
            setMicModalState(latestPerm === 'granted' ? 'denied' : latestPerm);
          } catch {
            setMicModalState('denied');
          }
          setShowPermissionModal(true);
          setOrbState('error');
          setDebugError('Microphone permission is required for Voice Assistant.');
          setStatusText('MICROPHONE NEEDED • TAP TO ENABLE');
        },
        onError: (msg) => {
          sessionEnded = true;
          captureControllerRef.current = null;
          markVoiceTurnStage(diagId, 'turn_error', msg || 'recognition_error');
          setIsVoiceActive(false);
          const exactMsg = msg || 'Speech recognition failed. Tap the orb to try again.';
          setOrbState('error');
          setDebugError(exactMsg);
          setStatusText('ERROR • TAP TO RETRY');
          setLastAiResponse(exactMsg);
        }
      });
      if (!sessionEnded && !isCancelledRef.current) {
        captureControllerRef.current = controller;
      } else {
        controller.cancel();
      }
    } catch (err: any) {
      sessionEnded = true;
      captureControllerRef.current = null;
      markVoiceTurnStage(diagId, 'turn_error', err?.message || 'start_error');
      setIsVoiceActive(false);
      const exactMsg = err?.message || 'Could not start voice capture. Tap the Orb to retry.';
      setOrbState('error');
      setDebugError(exactMsg);
      setStatusText('ERROR • TAP TO RETRY');
      setLastAiResponse(exactMsg);
      console.warn('Recognition start error:', err);
    }
  };

  // Check RECORD_AUDIO first; start immediately if granted, request directly if prompt
  const startVoiceInteraction = async () => {
    if (isStartingVoiceRef.current) return;
    isStartingVoiceRef.current = true;

    try {
      window.dispatchEvent(new Event('zuzu-voice-stop'));
    } catch {}

    try {
      isCancelledRef.current = false;
      suppressContinuousOnceRef.current = false;
      if (continuousRestartTimerRef.current) {
        clearTimeout(continuousRestartTimerRef.current);
        continuousRestartTimerRef.current = null;
      }
      setDebugError(null);
      setTranscriptText('');
      setLastAiResponse(null);
      setLastSources([]);
      setPendingAction(null);
      streamingTtsRef.current?.cancel();
      streamingTtsRef.current = null;
      stopSpeaking();

      if (aiAbortControllerRef.current) {
        aiAbortControllerRef.current.abort();
        aiAbortControllerRef.current = null;
      }

      if (captureControllerRef.current) {
        captureControllerRef.current.cancel();
        captureControllerRef.current = null;
      }

      const permState = await checkMicrophonePermission();
      if (isCancelledRef.current) return;

      if (permState === 'granted') {
        await beginMicCapture();
        return;
      }
      if (permState === 'prompt') {
        const reqResult = await requestMicrophonePermission();
        if (isCancelledRef.current) return;
        if (reqResult.success && reqResult.state === 'granted') {
          await beginMicCapture();
          return;
        }
        setMicModalState(reqResult.state);
        setShowPermissionModal(true);
        setOrbState('error');
        setDebugError(reqResult.error || 'Microphone permission was declined.');
        setStatusText('MICROPHONE NEEDED • TAP TO ENABLE');
        setIsVoiceActive(false);
        return;
      }
      if (permState === 'unsupported') {
        setOrbState('error');
        setDebugError('Speech recognition and microphone are unavailable in this environment.');
        setStatusText('ERROR • MIC UNSUPPORTED');
        setIsVoiceActive(false);
        return;
      }

      setMicModalState(permState);
      setShowPermissionModal(true);
      setOrbState('error');
      setDebugError(
        permState === 'permanently_denied'
          ? 'Microphone permission is blocked in Android Settings. Allow Microphone and retry.'
          : 'Microphone permission is required for voice chat.'
      );
      setStatusText('MICROPHONE NEEDED • TAP TO ENABLE');
      setIsVoiceActive(false);
    } catch (err: any) {
      setOrbState('error');
      setDebugError(err?.message || 'Could not initialize microphone permission.');
      setStatusText('ERROR • TAP TO RETRY');
      setIsVoiceActive(false);
    } finally {
      isStartingVoiceRef.current = false;
    }
  };

  // Stop / Cancel voice interaction
  const stopVoiceInteraction = () => {
    isCancelledRef.current = true;
    isStartingVoiceRef.current = false;
    isProcessingSpeechRef.current = false;
    suppressContinuousOnceRef.current = true;
    markVoiceTurnStage(currentTurnDiagRef.current, 'turn_cancelled', 'user_stopped');
    currentTurnDiagRef.current = null;
    if (continuousRestartTimerRef.current) {
      clearTimeout(continuousRestartTimerRef.current);
      continuousRestartTimerRef.current = null;
    }
    if (aiAbortControllerRef.current) {
      aiAbortControllerRef.current.abort();
      aiAbortControllerRef.current = null;
    }
    streamingTtsRef.current?.cancel();
    streamingTtsRef.current = null;
    if (usingLiveWsRef.current) {
      usingLiveWsRef.current = false;
      liveIsSpeakingRef.current = false;
      getSharedVoiceLiveSession().close();
    }
    if (captureControllerRef.current) {
      captureControllerRef.current.cancel();
      captureControllerRef.current = null;
    }
    forceCancelAllVoiceCapture();
    stopSpeaking();
    setSpeakingMuted(false);
    isMutedRef.current = false;
    setIsMuted(false);
    setPendingAction(null);
    setOrbState('idle');
    setDebugError(null);
    setStatusText('ZUZU AI OFF • TAP TO START');
    setIsVoiceActive(false);
    setVoiceModeQuiet('dashboard_voice', false);
  };
  stopVoiceRef.current = stopVoiceInteraction;

  const handleToggleMute = () => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    setSpeakingMuted(nextMuted);
    if (usingLiveWsRef.current) {
      getSharedVoiceLiveSession().setOutputMuted(nextMuted);
    }
    if (nextMuted) {
      setStatusText('MUTED • TAP TO UNMUTE');
    } else if (orbState === 'speaking') {
      setStatusText('SPEAKING...');
    } else if (orbState === 'thinking') {
      setStatusText('THINKING...');
    } else if (orbState === 'listening') {
      setStatusText('LISTENING...');
    } else {
      setStatusText(isVoiceActive ? 'LISTENING...' : 'ZUZU AI OFF • TAP TO START');
    }
  };

  // Tapping the Orb stops an active loop or starts a new voice loop
  const handleOrbTap = () => {
    resumeAudioContextOnGesture();
    if (
      isVoiceActive ||
      isStartingVoiceRef.current ||
      captureControllerRef.current !== null ||
      orbState === 'listening' ||
      orbState === 'speaking' ||
      orbState === 'thinking'
    ) {
      stopVoiceInteraction();
      return;
    }
    void startVoiceInteraction();
  };

  const scheduleNextDashboardTurn = () => {
    setOrbState('idle');
    if (
      settingsRef.current.continuousListening &&
      !isCancelledRef.current &&
      !suppressContinuousOnceRef.current &&
      !(typeof document !== 'undefined' && document.hidden)
    ) {
      setIsVoiceActive(true);
      setStatusText('LISTENING AGAIN...');
      if (continuousRestartTimerRef.current) {
        clearTimeout(continuousRestartTimerRef.current);
      }
      continuousRestartTimerRef.current = setTimeout(() => {
        continuousRestartTimerRef.current = null;
        if (
          !isCancelledRef.current &&
          !suppressContinuousOnceRef.current &&
          !(typeof document !== 'undefined' && document.hidden)
        ) {
          void beginMicCapture();
        }
      }, 450);
    } else {
      setIsVoiceActive(false);
      setStatusText('ZUZU AI OFF • TAP TO START');
    }
  };

  // Process User Speech
  const handleProcessSpeech = async (spoken: string) => {
    if (!spoken.trim() || isCancelledRef.current || isProcessingSpeechRef.current) return;
    isProcessingSpeechRef.current = true;
    const latestSettings = settingsRef.current;
    const diagId = currentTurnDiagRef.current;
    setDebugError(null);
    setOrbState('thinking');
    setStatusText('THINKING...');
    setLastSources([]);

    try {
      const currentId = latestSettings.activeIdentity;
      const nickname = (latestSettings.assistantNickname || 'Zuzu').trim();

      // Reject empty / noise-only / garbage transcripts politely before hitting AI or commands
      const validation = validateVoiceTranscript(spoken, latestSettings.recognitionLanguage);
      if (!validation.valid) {
        const clarify = validation.clarifyPrompt || "I didn't catch that clearly — could you say it again?";
        markVoiceTurnStage(diagId, 'turn_cancelled', `invalid_transcript:${validation.reason}`);
        setLastAiResponse(clarify);
        speakSpokenReply(clarify, currentId);
        return;
      }
      markVoiceTurnStage(diagId, 'transcript_validated');

      // 0. Check "Bye Zuzu" / "Sleep Zuzu" standby command
      const sleepIntent = detectSleepStopIntent(validation.cleanedText, nickname);
      if (sleepIntent.isSleepCommand) {
        suppressContinuousOnceRef.current = true;
        setLastAiResponse(sleepIntent.confirmationSpoken);
        speakSpokenReply(sleepIntent.confirmationSpoken, currentId);
        return;
      }

      // 0.1 Resolve pending reminder clarification if open
      if (
        pendingClarificationRef.current &&
        Date.now() - pendingClarificationRef.current.createdAt < 3 * 60 * 1000
      ) {
        const resolved = resolvePendingReminderClarification(
          validation.cleanedText,
          pendingClarificationRef.current
        );
        pendingClarificationRef.current = resolved.pendingClarification || null;
        setLastAiResponse(resolved.spokenConfirmation);
        speakSpokenReply(resolved.spokenConfirmation, currentId);
        return;
      }
      pendingClarificationRef.current = null;

      // 0.2 Handle Custom Assistant Nickname wake-words
      let cleanedSpoken = validation.cleanedText.trim();
      const escapedNick = nickname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wakeRegex = new RegExp(`^(hey|hi|hello)?\\s*(${escapedNick}|zuzu|stonic)\\b[,:\\s]*`, 'i');
      if (wakeRegex.test(cleanedSpoken)) {
        const stripped = cleanedSpoken.replace(wakeRegex, '').trim();
        if (stripped.length > 0) {
          cleanedSpoken = stripped;
        }
      }

      const lowerSpoken = cleanedSpoken.toLowerCase();

      // 0.3 Check Image Creator Intent
      if (
        /create\s+(?:an?\s+)?image|generate\s+(?:an?\s+)?image|image\s+creator|draw\s+|ছবি\s*(?:বানাও|তৈরি)/i.test(lowerSpoken)
      ) {
        onNavigateTab('image_creator');
        const imgReply = 'Opening Zuzu AI Image Creator!';
        setLastAiResponse(imgReply);
        speakSpokenReply(imgReply, currentId);
        return;
      }

      // 1. Check Personality Mode Switch Intent (pure internal app settings action; no Accessibility needed)
      const personalityIntent = detectPersonalitySwitchIntent(
        cleanedSpoken,
        latestSettings.activePersonality,
        latestSettings.userNickname
      );
      if (personalityIntent.isSwitchCommand && personalityIntent.targetPersonality) {
        const nextMode = personalityIntent.targetPersonality;
        const prevMode = latestSettings.activePersonality;
        const nextSettings: AppSettings = {
          ...latestSettings,
          activePersonality: nextMode,
          ...(nextMode === 'GF Mode' && prevMode !== 'GF Mode' ? { previousPersonality: prevMode } : {})
        };
        settingsRef.current = nextSettings;
        onUpdateSettings({
          activePersonality: nextMode,
          ...(nextMode === 'GF Mode' && prevMode !== 'GF Mode' ? { previousPersonality: prevMode } : {})
        });
        if (currentSessionRef.current) {
          currentSessionRef.current.personality = nextMode;
          saveVoiceSession(currentSessionRef.current);
        }
        const confirmation = personalityIntent.confirmationSpoken;
        setLastAiResponse(confirmation);
        speakSpokenReply(confirmation, currentId, undefined, {
          voiceName: nextSettings.geminiVoiceName,
          personality: nextMode
        });
        return;
      }

      // 1.05 Check Voice Switch Intent (gender or specific verified Gemini voice ID)
      const switchIntent = detectVoiceSwitchIntent(
        cleanedSpoken,
        currentId,
        latestSettings.geminiVoiceName
      );
      if (switchIntent.isSwitchCommand && switchIntent.targetIdentity) {
        const newIdentity = switchIntent.targetIdentity;
        const newVoice = switchIntent.targetVoiceName || getDefaultGeminiVoiceForIdentity(newIdentity).id;
        const nextSettings: AppSettings = {
          ...latestSettings,
          activeIdentity: newIdentity,
          geminiVoiceName: newVoice
        };
        settingsRef.current = nextSettings;
        onUpdateSettings({
          activeIdentity: newIdentity,
          geminiVoiceName: newVoice
        });

        const confirmation = switchIntent.confirmationSpoken;
        setLastAiResponse(confirmation);
        speakSpokenReply(confirmation, newIdentity, undefined, {
          voiceName: newVoice,
          personality: nextSettings.activePersonality
        });
        return;
      }

      // 1.1 Check Natural Language Voice Action Intents (Apps, Notes, Reminders, Calls, YouTube, Messages)
      markVoiceTurnStage(diagId, 'intent_check_start');
      const actionIntent = await detectVoiceActionIntentSmart(cleanedSpoken, settingsRef.current.customGeminiApiKey);
      markVoiceTurnStage(diagId, 'intent_check_end');
      if (isCancelledRef.current) return;
      if (actionIntent.hasActionIntent) {
        let finalSpoken = actionIntent.spokenConfirmation;
        if (actionIntent.intentType === 'open_app') {
          const launchOutcome = await executeAppLaunchIntent(
            actionIntent,
            /[\u0980-\u09FF]/.test(cleanedSpoken)
          );
          if (isCancelledRef.current) return;
          finalSpoken = launchOutcome.message;
        }
        if (actionIntent.intentType === 'clarify_reminder' && actionIntent.pendingClarification) {
          pendingClarificationRef.current = actionIntent.pendingClarification;
        }
        if (actionIntent.requiresConfirmation) {
          const built = buildPendingActionFromIntent(actionIntent, /[\u0980-\u09FF]/.test(cleanedSpoken));
          setPendingAction(built);
          if (built) {
            suppressContinuousOnceRef.current = true;
          }
        } else {
          setPendingAction(null);
        }
        setLastAiResponse(finalSpoken);
        speakSpokenReply(finalSpoken, currentId);
        setStatusText(actionIntent.requiresConfirmation ? 'CONFIRM ACTION' : 'COMMAND EXECUTED');
        return;
      }

      // 2. Auto-extract memory intent if enabled
      const activeMemories = latestSettings.memoryEnabled ? getMemories() : [];
      if (latestSettings.memoryEnabled) {
        const lower = cleanedSpoken.toLowerCase().trim();
        if (
          lower.startsWith('remember that') ||
          lower.startsWith('remember this') ||
          lower.startsWith('remember:') ||
          lower.startsWith('please remember') ||
          /মনে রেখো/i.test(cleanedSpoken)
        ) {
          const fact = cleanedSpoken.replace(/^(remember that|remember this|remember:|please remember|মনে রেখো)\s*:?/i, '').trim();
          if (fact) {
            saveMemory({
              key: fact.length > 35 ? fact.slice(0, 32) + '...' : fact,
              value: fact,
              category: 'personal',
              source: 'learned'
            });
          }
        }
      }

      // Collect prior history BEFORE recording the current turn so user message is NEVER duplicated
      // Exclude prior assistant turns if personality changed (prevents e.g. Zen G tui-tukari leaking into GF/Friendly mode)
      const sameModeSession =
        !currentSessionRef.current || currentSessionRef.current.personality === latestSettings.activePersonality;
      const priorHistoryContext = (currentSessionRef.current?.messages || [])
        .filter((m) => sameModeSession || m.sender === 'user')
        .map(m => ({
          sender: m.sender,
          text: m.text,
          usedRealtimeSearch: m.usedRealtimeSearch
        }));

      // Record user message in Voice Session
      const userVoiceMsg: VoiceMessage = {
        id: `vox-${Date.now()}`,
        conversation_type: 'voice',
        sessionId: currentSessionRef.current?.id || 'vox',
        sender: 'user',
        text: cleanedSpoken,
        timestamp: Date.now(),
        voiceIdentity: currentId
      };
      if (currentSessionRef.current) {
        currentSessionRef.current.messages.push(userVoiceMsg);
        saveVoiceSession(currentSessionRef.current);
      }

      // 3. Request AI Response via fast unified Gemini streaming pipeline + pipelined TTS
      if (aiAbortControllerRef.current) {
        aiAbortControllerRef.current.abort();
      }
      const controller = new AbortController();
      aiAbortControllerRef.current = controller;

      const resolvedVoice = resolveGeminiVoiceForSettings(latestSettings.geminiVoiceName, currentId);
      const voiceName =
        resolvedVoice.gender === currentId
          ? resolvedVoice.id
          : getDefaultGeminiVoiceForIdentity(currentId).id;

      const screenFrameBase64 = screenStreamActive ? (await captureFreshScreenFrame()) || undefined : undefined;
      if (controller.signal.aborted || isCancelledRef.current) {
        setOrbState('idle');
        setIsVoiceActive(false);
        return;
      }

      let ttsStartedPlaying = false;
      const streamingTts = createStreamingTtsSession({
        voiceIdentity: currentId,
        voiceName,
        customGeminiKey: latestSettings.customGeminiApiKey,
        personality: latestSettings.activePersonality,
        gfIntensity: latestSettings.gfIntensity,
        languageHint: latestSettings.recognitionLanguage,
        speechRate: latestSettings.speechRate,
        volume: latestSettings.volume ?? 1.0,
        onFirstRequest: () => {
          markVoiceTurnStage(diagId, 'tts_first_request');
        },
        onFirstAudio: () => {
          markVoiceTurnStage(diagId, 'tts_first_audio');
        },
        onStart: () => {
          if (isCancelledRef.current) return;
          ttsStartedPlaying = true;
          setDebugError(null);
          setOrbState('speaking');
          setStatusText(isMutedRef.current ? 'MUTED...' : 'SPEAKING... • TAP TO STOP');
          setIsVoiceActive(true);
        },
        onEnd: () => {
          markVoiceTurnStage(diagId, 'tts_complete');
          streamingTtsRef.current = null;
          scheduleNextDashboardTurn();
        },
        onError: (err) => {
          if (isCancelledRef.current) return;
          suppressContinuousOnceRef.current = true;
          const msg = err?.message || 'Selected Gemini voice playback failed.';
          markVoiceTurnStage(diagId, 'turn_error', msg);
          streamingTtsRef.current = null;
          setOrbState('error');
          setDebugError(msg);
          setStatusText('VOICE ERROR • TAP TO RETRY');
          setIsVoiceActive(false);
        }
      });
      streamingTtsRef.current = streamingTts;

      let recordedFirstToken = false;
      markVoiceTurnStage(diagId, 'llm_request_start');
      const aiResult = await streamUnifiedAiChat({
        messages: [...priorHistoryContext, { sender: 'user', text: cleanedSpoken }],
        settings: latestSettings,
        memories: activeMemories,
        isVoiceMode: true,
        contextMode: 'dashboard',
        screenFrameBase64,
        signal: controller.signal,
        onResponse: () => {
          markVoiceTurnStage(diagId, 'api_response_received');
        },
        onDelta: (accumulated, _delta, emotionStyle) => {
          if (!controller.signal.aborted && !isCancelledRef.current) {
            if (!recordedFirstToken) {
              recordedFirstToken = true;
              markVoiceTurnStage(diagId, 'llm_first_token');
            }
            const cleanStreamPreview = parseEmotionTaggedResponse(accumulated, true).cleanText;
            setLastAiResponse(cleanStreamPreview);
            streamingTts.pushText(accumulated, emotionStyle);
          }
        }
      });

      if (aiResult.diag) {
        updateVoiceTurnMeta(diagId, {
          modelUsed: aiResult.diag.model,
          retriesDelta: aiResult.diag.retries || 0,
          backoffMsDelta: aiResult.diag.backoffMs || 0,
          quotaScope: aiResult.diag.quotaScope,
          errorCode: aiResult.diag.httpStatus
        });
      }

      markVoiceTurnStage(diagId, 'llm_complete');

      if (controller.signal.aborted || isCancelledRef.current) {
        streamingTts.cancel();
        streamingTtsRef.current = null;
        setOrbState('idle');
        setIsVoiceActive(false);
        return;
      }

      if (aiResult.isError) {
        suppressContinuousOnceRef.current = true;
        streamingTts.cancel();
        streamingTtsRef.current = null;
        markVoiceTurnStage(diagId, 'turn_error', aiResult.reply);
        updateVoiceConnectionDiagnostics({
          status: aiResult.diag?.httpStatus === 429 ? 'quota_limited' : 'error',
          mode: 'streaming_pipeline',
          lastErrorCode: aiResult.diag?.httpStatus,
          quotaScope: aiResult.diag?.quotaScope,
          disconnectReason: aiResult.reply
        });
        setLastAiResponse(aiResult.reply);
        setOrbState('error');
        setDebugError(aiResult.reply);
        setStatusText('ERROR • TAP TO RETRY');
        setIsVoiceActive(false);
        if (/API Key/i.test(aiResult.reply) && onRequestApiKeyModal) {
          onRequestApiKeyModal('Voice Assistant');
        }
        return;
      }

      const parsedReply = parseEmotionTaggedResponse(aiResult.reply, false);
      const cleanReply = parsedReply.cleanText;
      const resolvedEmotion =
        aiResult.emotionStyle && aiResult.emotionStyle !== 'neutral'
          ? aiResult.emotionStyle
          : parsedReply.emotionStyle;
      const sources = Array.isArray(aiResult.sources) ? aiResult.sources : [];
      setLastAiResponse(cleanReply);
      setLastSources(sources);

      const aiVoiceMsg: VoiceMessage = {
        id: `vox-ai-${Date.now()}`,
        conversation_type: 'voice',
        sessionId: currentSessionRef.current?.id || 'vox',
        sender: 'assistant',
        text: cleanReply,
        timestamp: Date.now() + 100,
        voiceIdentity: currentId,
        audioDuration: 3,
        usedRealtimeSearch: Boolean(aiResult.usedRealtimeSearch),
        sources: sources.length > 0 ? sources : undefined
      };
      if (currentSessionRef.current) {
        currentSessionRef.current.messages.push(aiVoiceMsg);
        saveVoiceSession(currentSessionRef.current);
      }

      if (!ttsStartedPlaying && !isMutedRef.current) {
        setOrbState('speaking');
        setStatusText('SPEAKING... • TAP TO STOP');
      }
      await streamingTts.finish(cleanReply, resolvedEmotion);
    } catch (err: any) {
      if (err?.name === 'AbortError' || isCancelledRef.current) {
        setOrbState('idle');
        setIsVoiceActive(false);
        return;
      }
      streamingTtsRef.current?.cancel();
      streamingTtsRef.current = null;
      markVoiceTurnStage(diagId, 'turn_error', err?.message || 'voice_error');
      const exactMsg = err?.message || 'Could not process voice request.';
      setOrbState('error');
      setDebugError(exactMsg);
      setStatusText('ERROR • TAP TO RETRY');
      setLastAiResponse(exactMsg);
      setIsVoiceActive(false);
    } finally {
      isProcessingSpeechRef.current = false;
      aiAbortControllerRef.current = null;
    }
  };

  // Speak response using expressive Gemini TTS or emotion-calibrated fallback speech
  const speakSpokenReply = (
    textToSpeak: string,
    identity: VoiceIdentity,
    emotionStyle?: EmotionStyleId,
    overrides?: { voiceName?: string; personality?: PersonalityId }
  ) => {
    const latestSettings = settingsRef.current;
    const activePersonality = overrides?.personality || latestSettings.activePersonality;
    const requestedVoice = overrides?.voiceName || latestSettings.geminiVoiceName;
    const resolved = resolveGeminiVoiceForSettings(requestedVoice, identity);
    const voiceName =
      resolved.gender === identity ? resolved.id : getDefaultGeminiVoiceForIdentity(identity).id;

    setDebugError(null);
    setOrbState('speaking');
    setStatusText(isMutedRef.current ? 'MUTED...' : 'SPEAKING... • TAP TO STOP');
    setIsVoiceActive(true);

    speakText({
      text: textToSpeak,
      voiceIdentity: identity,
      voiceName,
      customGeminiKey: latestSettings.customGeminiApiKey,
      emotionStyle,
      personality: activePersonality,
      gfIntensity: latestSettings.gfIntensity,
      languageHint: latestSettings.recognitionLanguage,
      speechRate: latestSettings.speechRate,
      volume: latestSettings.volume ?? 1.0,
      onFirstRequest: () => {
        markVoiceTurnStage(currentTurnDiagRef.current, 'tts_first_request');
      },
      onStart: () => {
        if (isCancelledRef.current) return;
        markVoiceTurnStage(currentTurnDiagRef.current, 'tts_first_audio');
        setOrbState('speaking');
        setStatusText(isMutedRef.current ? 'MUTED...' : 'SPEAKING... • TAP TO STOP');
      },
      onEnd: () => {
        markVoiceTurnStage(currentTurnDiagRef.current, 'tts_complete');
        scheduleNextDashboardTurn();
      },
      onError: (err) => {
        suppressContinuousOnceRef.current = true;
        const msg = err?.message || err?.error || 'Audio playback error.';
        markVoiceTurnStage(currentTurnDiagRef.current, 'turn_error', String(msg));
        setOrbState('error');
        setDebugError(String(msg));
        setStatusText('AUDIO ERROR • TAP TO RETRY');
        setIsVoiceActive(false);
      }
    }).catch((err: any) => {
      if (isCancelledRef.current) return;
      suppressContinuousOnceRef.current = true;
      const msg = err?.message || 'Audio playback failed.';
      markVoiceTurnStage(currentTurnDiagRef.current, 'turn_error', String(msg));
      setOrbState('error');
      setDebugError(String(msg));
      setStatusText('AUDIO ERROR • TAP TO RETRY');
      setIsVoiceActive(false);
    });
  };

  // Live Screen Share handler (opens modal and requests MediaProjection / display capture)
  const handleToggleScreenShare = async () => {
    setShowScreenModal(true);
    if (!screenStreamActive) {
      await startScreenShare();
    }
  };

  // Open Language Selection panel showing 12 curated languages together
  const handleOpenLanguagePanel = () => {
    playHapticSound('switch');
    setShowLanguageModal(true);
  };

  const handleSelectDashboardLanguage = (langCode: string) => {
    playHapticSound('switch');
    setSessionLanguageOverride(langCode === 'auto' ? null : langCode);
    onUpdateSettings({ recognitionLanguage: langCode });
    setShowLanguageModal(false);
  };

  const handleOpenSourceLink = (e: React.MouseEvent, url: string) => {
    const nativePlugin = getNativeZuzuPlugin();
    if (nativePlugin?.openExternalUrl) {
      e.preventDefault();
      nativePlugin.openExternalUrl({ url }).catch(() => {
        window.open(url, '_blank', 'noopener,noreferrer');
      });
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 py-2 space-y-2.5 pb-4 select-none custom-scrollbar">
      {/* 1. Greeting & Large Digital Clock */}
      <div className="text-center pt-0.5 pb-0.5">
        <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-purple-100/90 text-purple-800 text-xs font-bold tracking-wide mb-1.5 shadow-xs">
          <Sparkles className="w-3.5 h-3.5 text-purple-600" />
          <span>{greeting}</span>
        </div>

        <div className="flex items-baseline justify-center gap-1.5">
          <span className="text-4xl sm:text-5xl font-black text-slate-800 tracking-tight font-sans">
            {timeString}
          </span>
          <span className="text-xs sm:text-sm font-extrabold text-purple-700 font-mono">
            {amPmString}
          </span>
        </div>

        <div className="text-[11px] font-semibold text-slate-500 mt-0.5">
          <span>{dayString}</span>
          <span className="mx-1.5 opacity-40">•</span>
          <span>{dateString}</span>
        </div>
      </div>

      {/* 2. 3D Particle Orb Centerpiece */}
      <div className="flex flex-col items-center justify-center relative my-1">
        <ParticleOrb
          state={orbState}
          style={settings.orbStyle}
          colorScheme={settings.orbColor}
          rotationSpeed={settings.orbRotationSpeed}
          glowIntensity={settings.orbGlowIntensity}
          particleDensity={settings.orbParticleDensity}
          onClick={handleOrbTap}
          size={304}
          responsiveWidthRatio={0.78}
        />

        <div className="mt-1 flex flex-col items-center justify-center gap-1.5">
          <button
            type="button"
            onClick={handleOrbTap}
            className={`px-4 py-1.5 rounded-full text-[11px] font-bold font-mono tracking-wider transition-all duration-300 flex items-center gap-2 shadow-sm border touch-manipulation ${
              orbState === 'listening'
                ? 'bg-cyan-50 border-cyan-300 text-cyan-800 shadow-cyan-200/50 scale-105'
                : orbState === 'speaking'
                ? 'bg-pink-50 border-pink-300 text-pink-800 shadow-pink-200/50 scale-105'
                : orbState === 'thinking'
                ? 'bg-purple-100 border-purple-300 text-purple-800 shadow-purple-200/50 scale-105'
                : orbState === 'error'
                ? 'bg-rose-50 border-rose-300 text-rose-800 shadow-rose-200/50'
                : 'bg-white/80 hover:bg-white border-purple-200/80 text-purple-900 shadow-purple-900/5'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                orbState === 'listening'
                  ? 'bg-cyan-500 animate-ping'
                  : orbState === 'speaking'
                  ? 'bg-pink-500 animate-pulse'
                  : orbState === 'thinking'
                  ? 'bg-purple-600 animate-spin'
                  : orbState === 'error'
                  ? 'bg-rose-500 animate-pulse'
                  : 'bg-purple-400'
              }`}
            />
            <span>{statusText}</span>
          </button>

          {/* Always-visible real state & error debug readout */}
          <div
            data-testid="orb-debug-status"
            className={`px-3 py-1 rounded-lg text-[11px] font-mono text-center max-w-xs break-words ${
              orbState === 'error'
                ? 'bg-rose-50/95 border border-rose-200 text-rose-700'
                : 'text-slate-600'
            }`}
          >
            <span className="font-bold">
              State:{' '}
              {orbState === 'idle'
                ? 'Idle'
                : orbState === 'listening'
                ? 'Listening'
                : orbState === 'thinking'
                ? 'Thinking'
                : orbState === 'speaking'
                ? 'Speaking'
                : 'Error'}
            </span>
            {orbState === 'error' && debugError ? (
              <span className="block text-[10px] text-rose-600 mt-0.5">{debugError}</span>
            ) : null}
          </div>

          {/* Inline Mute / End Conversation Controls when Dashboard Voice is Active */}
          {(isVoiceActive || orbState !== 'idle' || isMuted) && (
            <div className="flex items-center justify-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleToggleMute}
                className={`px-3 py-1 rounded-full text-[11px] font-bold border shadow-xs flex items-center gap-1.5 transition-all active:scale-95 ${
                  isMuted
                    ? 'bg-rose-500 text-white border-rose-400'
                    : 'bg-white/90 text-slate-700 border-purple-200 hover:bg-white'
                }`}
                title={isMuted ? 'Unmute voice reply' : 'Mute voice reply'}
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>{isMuted ? 'Unmute' : 'Mute'}</span>
              </button>

              <button
                type="button"
                onClick={stopVoiceInteraction}
                className="px-3 py-1 rounded-full text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 shadow-xs flex items-center gap-1 transition-all active:scale-95"
                title="End inline voice conversation"
              >
                <X className="w-3.5 h-3.5" />
                <span>End Voice</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Standalone Smart Action Banner if triggered before transcript/reply renders */}
      {pendingAction && !transcriptText && !lastAiResponse && (
        <SmartActionBanner
          action={pendingAction}
          onDismiss={() => setPendingAction(null)}
          onExecuted={(msg) => setLastAiResponse(msg)}
        />
      )}

      {/* Spoken Transcript & AI Reply Card */}
      {(transcriptText || lastAiResponse) && (
        <div className="rounded-2xl bg-white/80 backdrop-blur-xl border border-white/90 p-3.5 shadow-md shadow-purple-900/5 space-y-2 animate-fade-in relative">
          <div className="flex items-center justify-between border-b border-purple-100/60 pb-1.5">
            <span className="text-[10px] font-bold text-purple-800 uppercase tracking-wider flex items-center gap-1">
              <Mic className="w-3 h-3 text-purple-600" />
              <span>Voice Interaction</span>
            </span>

            <div className="flex items-center gap-1">
              <button
                onClick={() => onNavigateTab('voice')}
                className="text-[10px] text-purple-700 hover:text-purple-900 font-bold px-1.5 py-0.5 rounded hover:bg-purple-50"
                title="Expand Voice Studio"
              >
                Expand
              </button>
              <button
                onClick={() => {
                  setTranscriptText('');
                  setLastAiResponse(null);
                  setLastSources([]);
                  setPendingAction(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {transcriptText && (
            <div className="text-xs text-slate-600 font-medium italic">
              "{transcriptText}"
            </div>
          )}

          {lastAiResponse && (
            <div className="text-xs text-slate-800 font-semibold leading-relaxed pt-1 whitespace-pre-wrap">
              {parseEmotionTaggedResponse(lastAiResponse, false).cleanText}
            </div>
          )}

          {lastSources.length > 0 && (
            <div className="pt-2 border-t border-purple-100 space-y-1.5">
              <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-purple-700">
                <Globe2 className="w-3 h-3" />
                <span>Google Search Sources</span>
              </div>
              <div className="space-y-1.5">
                {lastSources.slice(0, 6).map((src, idx) => (
                  <a
                    key={`${src.url}-${idx}`}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleOpenSourceLink(e, src.url)}
                    className="block p-2 rounded-xl bg-purple-50/80 hover:bg-purple-100/80 border border-purple-200/80 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-800 line-clamp-1">
                        {src.title || src.sourceName}
                      </span>
                      <ExternalLink className="w-3 h-3 text-purple-600 flex-shrink-0 mt-0.5" />
                    </div>
                    <div className="mt-0.5 flex items-center flex-wrap gap-1.5 text-[10px]">
                      <span className="font-bold text-purple-800">{src.sourceName}</span>
                      <span className="text-slate-400">•</span>
                      <span className={src.isWithin20Min ? 'font-bold text-emerald-700' : 'text-slate-500'}>
                        {formatSourcePublicationTime(src)}
                      </span>
                    </div>
                  </a>
                ))}
              </div>
            </div>
          )}

          <SmartActionBanner
            action={pendingAction}
            onDismiss={() => setPendingAction(null)}
            onExecuted={(msg) => setLastAiResponse(msg)}
          />
        </div>
      )}

      {/* 4. Three Compact Quick Action Cards */}
      <div className="grid grid-cols-3 gap-2.5">
        <button
          onClick={handleToggleScreenShare}
          className={`p-2.5 rounded-2xl bg-white/70 hover:bg-white/90 backdrop-blur-xl border border-white/80 shadow-xs transition-all active:scale-95 text-left flex flex-col justify-between h-20 group ${
            screenStreamActive ? 'ring-2 ring-purple-500 bg-purple-50/80' : ''
          }`}
        >
          <div className="w-7 h-7 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center shadow-inner group-hover:scale-105 transition-transform">
            <Monitor className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="text-xs font-bold text-slate-800">Screen Share</div>
            <div className="text-[10px] text-slate-500 font-medium truncate">
              {screenStreamActive ? 'Live • Tap to Manage' : 'Share Screen'}
            </div>
          </div>
        </button>

        <button
          onClick={() => {
            playHapticSound('switch');
            onNavigateTab('image_creator');
          }}
          className="p-2.5 rounded-2xl bg-white/70 hover:bg-white/90 backdrop-blur-xl border border-white/80 shadow-xs transition-all active:scale-95 text-left flex flex-col justify-between h-20 group"
          title="Open AI Image Creator"
        >
          <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-pink-500 to-purple-600 text-white flex items-center justify-center shadow-inner group-hover:scale-105 transition-transform">
            <Sparkles className="w-3.5 h-3.5 text-amber-200" />
          </div>
          <div>
            <div className="text-xs font-bold text-slate-800">Image Creator</div>
            <div className="text-[10px] text-pink-600 font-semibold truncate">
              Gemini Vision
            </div>
          </div>
        </button>

        <button
          onClick={handleOpenLanguagePanel}
          className="p-2.5 rounded-2xl bg-white/70 hover:bg-white/90 backdrop-blur-xl border border-white/80 shadow-xs transition-all active:scale-95 text-left flex flex-col justify-between h-20 group"
          title="Select language for Chat & Voice"
        >
          <div className="w-7 h-7 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shadow-inner group-hover:scale-105 transition-transform">
            <Globe2 className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="text-xs font-bold text-slate-800">Language</div>
            <div className="text-[10px] text-sky-700 font-semibold truncate">
              {resolveSupportedLanguageInfo(settings.recognitionLanguage).shortLabel}
            </div>
          </div>
        </button>
      </div>

      {/* 6. Notes & Reminders Access Strip */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          onClick={() => {
            setNotesModalTab('notes');
            setShowNotesModal(true);
          }}
          className="px-3.5 py-2.5 rounded-2xl bg-white/75 hover:bg-white/95 backdrop-blur-xl border border-white/85 shadow-xs transition-all active:scale-[0.98] flex items-center justify-between"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center">
              <StickyNote className="w-3.5 h-3.5" />
            </div>
            <div className="text-left">
              <div className="text-xs font-bold text-slate-800">Notebook</div>
              <div className="text-[10px] text-slate-500">{notesCount} saved notes</div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-slate-400" />
        </button>

        <button
          onClick={() => {
            setNotesModalTab('reminders');
            setShowNotesModal(true);
          }}
          className="px-3.5 py-2.5 rounded-2xl bg-white/75 hover:bg-white/95 backdrop-blur-xl border border-white/85 shadow-xs transition-all active:scale-[0.98] flex items-center justify-between"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center">
              <Bell className="w-3.5 h-3.5" />
            </div>
            <div className="text-left min-w-0">
              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <span>Reminders</span>
                {overdueCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-700 text-[9px] font-extrabold uppercase">
                    {overdueCount} Overdue
                  </span>
                )}
              </div>
              <div className="text-[10px] text-slate-500 truncate">
                {remindersCount} upcoming{overdueCount > 0 ? ` • ${overdueCount} overdue` : ''}
              </div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-slate-400" />
        </button>
      </div>

      {showLanguageModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in select-none"
          onClick={() => setShowLanguageModal(false)}
        >
          <div
            className="bg-white/95 backdrop-blur-2xl border border-purple-200 rounded-3xl p-5 max-w-sm w-full shadow-2xl space-y-3.5 text-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center flex-shrink-0">
                  <Globe2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 leading-tight">
                    Select Language
                  </h3>
                  <p className="text-[10px] text-slate-500">
                    Applies to both Chat &amp; Voice conversations
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLanguageModal(false)}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                aria-label="Close language selector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 max-h-[60vh] overflow-y-auto pr-0.5">
              {DASHBOARD_LANGUAGE_OPTIONS.map((lang) => {
                const isSelected = settings.recognitionLanguage === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => handleSelectDashboardLanguage(lang.code)}
                    className={`min-h-[46px] p-2.5 rounded-xl border text-left transition-all flex items-center justify-between gap-1.5 ${
                      isSelected
                        ? 'bg-sky-50 border-sky-400 text-sky-900 shadow-xs ring-1 ring-sky-300/50'
                        : 'bg-slate-50/90 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{lang.nativeLabel}</div>
                      <div className="text-[10px] text-slate-500 truncate">{lang.label}</div>
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 text-sky-600 stroke-[3] flex-shrink-0" />}
                  </button>
                );
              })}
            </div>

            <p className="text-[10px] text-slate-500 leading-relaxed pt-1 border-t border-slate-100">
              Automatic detection remains active—you can still write, speak, or ask Zuzu to switch to any language anytime.
            </p>
          </div>
        </div>
      )}

      <NotesRemindersModal
        isOpen={showNotesModal}
        onClose={() => setShowNotesModal(false)}
        initialTab={notesModalTab}
      />

      <ScreenShareModal
        isOpen={showScreenModal}
        onClose={() => {
          setShowScreenModal(false);
        }}
        settings={settings}
      />

      <MicrophonePermissionModal
        isOpen={showPermissionModal}
        initialState={micModalState}
        onClose={() => {
          setShowPermissionModal(false);
          isStartingVoiceRef.current = false;
          setIsVoiceActive(false);
          if (orbState !== 'error') {
            setOrbState('idle');
            setStatusText('ZUZU AI OFF • TAP TO START');
          }
        }}
        onPermissionGranted={() => {
          resumeAudioContextOnGesture();
          setShowPermissionModal(false);
          isCancelledRef.current = false;
          void beginMicCapture();
        }}
      />
    </div>
  );
};
