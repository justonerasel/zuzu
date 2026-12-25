import React, { useState, useEffect, useRef } from 'react';
import { detectVoiceActionIntentSmart } from '../utils/smartIntent';
import {
  Volume2,
  VolumeX,
  Minimize2,
  AlertCircle,
  X,
  History,
  Monitor,
  Square
} from 'lucide-react';
import { AppSettings, EmotionStyleId, PersonalityId, SearchSourceItem, VoiceIdentity, VoiceMessage, VoiceSession } from '../types';
import {
  PERSONALITIES,
  VOICE_IDENTITIES,
  getDefaultGeminiVoiceForIdentity,
  resolveGeminiVoiceForSettings
} from '../constants/personalities';
import { parseEmotionTaggedResponse, validateVoiceTranscript } from '../utils/conversationEngine';
import {
  detectPersonalitySwitchIntent,
  detectSleepStopIntent,
  detectVoiceSwitchIntent,
  executeAppLaunchIntent,
  PendingReminderClarification,
  resolvePendingReminderClarification
} from '../utils/intentDetector';
import {
  createStreamingTtsSession,
  resumeAudioContextOnGesture,
  setSpeakingMuted,
  setVoiceModeQuiet,
  speakText,
  stopSpeaking,
  StreamingTtsSession
} from '../utils/audio';
import { saveVoiceSession, getMemories, saveMemory } from '../utils/storage';
import {
  checkMicrophonePermission,
  requestMicrophonePermission,
  MicrophonePermissionState,
  openAndroidAppSettingsGuide
} from '../utils/permission';
import { MicrophonePermissionModal } from './MicrophonePermissionModal';
import { buildPendingActionFromIntent, PendingPhoneAction } from '../utils/actionSystem';
import { SmartActionBanner } from './SmartActionBanner';
import {
  beginVoiceTurnDiagnostics,
  markVoiceTurnStage,
  subscribeVoiceConnectionDiagnostics,
  updateVoiceConnectionDiagnostics,
  updateVoiceTurnMeta,
  type VoiceSessionConnectionDiagnostics
} from '../utils/voiceDiagnostics';
import { streamUnifiedAiChat } from '../utils/apiConfig';
import { forceCancelAllVoiceCapture, startVoiceCapture, VoiceCaptureController } from '../utils/speech';
import {
  buildLiveSessionConfigFromSettings,
  canAttemptLiveWebSocket,
  getSharedVoiceLiveSession
} from '../utils/voiceLiveSession';
import { captureFreshScreenFrame, stopScreenShare, subscribeScreenShare } from '../utils/screenShare';
import { ParticleOrb, OrbState } from './ParticleOrb';

interface VoiceViewProps {
  settings: AppSettings;
  onUpdateSettings: (settings: Partial<AppSettings>) => void;
  onMinimize: () => void;
  onCancelSession?: () => void;
  onVoiceStatusChange?: (status: 'idle' | 'listening' | 'thinking' | 'speaking' | 'muted') => void;
  onOpenHistory?: () => void;
  currentSession: VoiceSession | null;
  setCurrentSession: React.Dispatch<React.SetStateAction<VoiceSession | null>>;
  onRequestApiKeyModal?: (actionName: string, onResume?: () => void) => void;
}

export const VoiceView: React.FC<VoiceViewProps> = ({
  settings,
  onUpdateSettings,
  onMinimize,
  onCancelSession,
  onVoiceStatusChange,
  onOpenHistory,
  currentSession,
  setCurrentSession,
  onRequestApiKeyModal
}) => {
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [aiReplyText, setAiReplyText] = useState('');
  const [statusMessage, setStatusMessage] = useState('Tap orb to start voice chat');
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [lastSources, setLastSources] = useState<SearchSourceItem[]>([]);
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [micModalState, setMicModalState] = useState<MicrophonePermissionState>('prompt');
  const [pendingAction, setPendingAction] = useState<PendingPhoneAction | null>(null);
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);

  const captureControllerRef = useRef<VoiceCaptureController | null>(null);
  const aiAbortControllerRef = useRef<AbortController | null>(null);
  const streamingTtsRef = useRef<StreamingTtsSession | null>(null);
  const currentTurnDiagRef = useRef<string | null>(null);
  const pendingClarificationRef = useRef<PendingReminderClarification | null>(null);
  const suppressContinuousOnceRef = useRef(false);
  const isContinuousRef = useRef(true); // the conversation always continues until the person stops it
  const isMutedRef = useRef(false);
  const [isMuted, setIsMuted] = useState(false);
  const activeIdentityRef = useRef(settings.activeIdentity);
  const settingsRef = useRef(settings);
  const sessionRef = useRef(currentSession);
  const isCancelledRef = useRef(false);
  const isStartingRef = useRef(false);
  const isProcessingRef = useRef(false);
  const continuousRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const usingLiveWsRef = useRef(false);
  const liveIsSpeakingRef = useRef(false);
  const liveInputBufRef = useRef('');
  const liveOutputBufRef = useRef('');
  const liveCommittedInputRef = useRef(false);
  const liveCommandHandledRef = useRef(false);
  const [liveConnDiag, setLiveConnDiag] = useState<VoiceSessionConnectionDiagnostics | null>(null);
  const handleUserVoiceInputRef = useRef<(spokenText: string) => void>(() => {});
  const ensurePermissionAndStartRef = useRef<() => void>(() => {});
  const toggleOrbStateRef = useRef<() => void>(() => {});

  // Subscribe to real connection state diagnostics (never fakes "Connected" when disconnected)
  useEffect(() => {
    return subscribeVoiceConnectionDiagnostics(setLiveConnDiag);
  }, []);

  // Sync refs with latest props and push live context updates without reconnecting
  useEffect(() => {
    settingsRef.current = settings;
    isContinuousRef.current = true;
    activeIdentityRef.current = settings.activeIdentity;
    if (usingLiveWsRef.current) {
      const liveSession = getSharedVoiceLiveSession();
      if (liveSession.isConnected()) {
        liveSession.updateContext(
          buildLiveSessionConfigFromSettings(settings, settings.memoryEnabled ? getMemories() : [], {
            isScreenSharing
          })
        );
      }
    }
  }, [settings, isScreenSharing]);

  useEffect(() => {
    sessionRef.current = currentSession;
  }, [currentSession]);

  useEffect(() => {
    const unsub = subscribeScreenShare((snap) => setIsScreenSharing(snap.isSharing));
    return () => unsub();
  }, []);

  // Respect Android background microphone restrictions when app enters background
  useEffect(() => {
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        const hadCapture = Boolean(
          captureControllerRef.current || continuousRestartTimerRef.current || usingLiveWsRef.current
        );
        if (continuousRestartTimerRef.current) {
          clearTimeout(continuousRestartTimerRef.current);
          continuousRestartTimerRef.current = null;
        }
        if (usingLiveWsRef.current) {
          usingLiveWsRef.current = false;
          getSharedVoiceLiveSession().close();
        }
        if (captureControllerRef.current) {
          captureControllerRef.current.cancel();
          captureControllerRef.current = null;
        }
        forceCancelAllVoiceCapture();
        setIsListening(false);
        if (hadCapture) {
          setIsSessionActive(false);
          setStatusMessage('Paused in background • Tap orb to resume');
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Cleanup active voice capture and in-flight requests on unmount
  useEffect(() => {
    return () => {
      isCancelledRef.current = true;
      if (continuousRestartTimerRef.current) {
        clearTimeout(continuousRestartTimerRef.current);
        continuousRestartTimerRef.current = null;
      }
      if (currentTurnDiagRef.current) {
        markVoiceTurnStage(currentTurnDiagRef.current, 'turn_cancelled');
        currentTurnDiagRef.current = null;
      }
      if (usingLiveWsRef.current) {
        usingLiveWsRef.current = false;
        getSharedVoiceLiveSession().close();
      }
      streamingTtsRef.current?.cancel();
      streamingTtsRef.current = null;
      aiAbortControllerRef.current?.abort();
      aiAbortControllerRef.current = null;
      captureControllerRef.current?.cancel();
      captureControllerRef.current = null;
      forceCancelAllVoiceCapture();
      stopSpeaking();
      setSpeakingMuted(false);
      setVoiceModeQuiet('voiceview', false);
    };
  }, []);

  const currentPersonality = PERSONALITIES[settings.activePersonality] || PERSONALITIES.Normal;

  // Initialize or retrieve voice session
  const getOrCreateVoiceSession = (): VoiceSession => {
    if (sessionRef.current) return sessionRef.current;

    const newSession: VoiceSession = {
      id: `voice-session-${Date.now()}`,
      conversation_type: 'voice',
      title: `Voice Session: ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      startTime: Date.now(),
      voiceIdentity: settings.activeIdentity,
      personality: settings.activePersonality,
      messages: []
    };

    sessionRef.current = newSession;
    setCurrentSession(newSession);
    saveVoiceSession(newSession);
    return newSession;
  };

  // Add voice message strictly to voice session
  const appendVoiceMessage = (msg: Omit<VoiceMessage, 'id' | 'conversation_type' | 'sessionId'>) => {
    const session = getOrCreateVoiceSession();
    const fullMsg: VoiceMessage = {
      ...msg,
      id: `vox-msg-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      conversation_type: 'voice',
      sessionId: session.id
    };

    const updatedSession: VoiceSession = {
      ...session,
      messages: [...session.messages, fullMsg],
      endTime: Date.now()
    };

    sessionRef.current = updatedSession;
    setCurrentSession(updatedSession);
    saveVoiceSession(updatedSession);
  };

  // Start Speech Recognition via native Android SpeechRecognizer + Web Speech fallback
  const startListening = async () => {
    if (typeof document !== 'undefined' && document.hidden) {
      setIsListening(false);
      return;
    }
    // Enforce single active mic session across Dashboard Inline Voice & Dedicated VoiceView
    try {
      window.dispatchEvent(new Event('zuzu-dashboard-voice-stop'));
    } catch {}

    setHasError(false);
    setErrorNotice(null);
    isCancelledRef.current = false;
    suppressContinuousOnceRef.current = false;
    setIsSessionActive(true);
    setVoiceModeQuiet('voiceview', true);
    if (continuousRestartTimerRef.current) {
      clearTimeout(continuousRestartTimerRef.current);
      continuousRestartTimerRef.current = null;
    }
    streamingTtsRef.current?.cancel();
    streamingTtsRef.current = null;
    stopSpeaking();
    setIsSpeaking(false);
    setIsProcessing(false);
    isProcessingRef.current = false;

    if (aiAbortControllerRef.current) {
      aiAbortControllerRef.current.abort();
      aiAbortControllerRef.current = null;
    }

    if (captureControllerRef.current) {
      captureControllerRef.current.cancel();
      captureControllerRef.current = null;
    }

    const latestSettings = settingsRef.current;

    // 1. Prefer persistent Gemini Live WebSocket session across multiple turns when available
    if (canAttemptLiveWebSocket()) {
      const liveSession = getSharedVoiceLiveSession();
      const sameModeSession =
        !sessionRef.current || sessionRef.current.personality === latestSettings.activePersonality;
      const recentTurns = sameModeSession
        ? (sessionRef.current?.messages || []).slice(-8).map((m) => ({
            sender: m.sender,
            text: m.text
          }))
        : [];
      const liveConfig = buildLiveSessionConfigFromSettings(
        latestSettings,
        latestSettings.memoryEnabled ? getMemories() : [],
        { isScreenSharing, recentTurns }
      );

      liveSession.setCallbacks({
        onStatusChange: (status, detail) => {
          if (isCancelledRef.current) return;
          if (status === 'reconnecting') {
            setHasError(false);
            setErrorNotice(null);
            setStatusMessage(detail || 'Reconnecting voice...');
          } else if (status === 'connected') {
            setHasError(false);
            setErrorNotice(null);
            if (!liveIsSpeakingRef.current) {
              setIsListening(true);
              setStatusMessage('Listening to your voice...');
            }
          } else if (status === 'quota_limited' || status === 'error') {
            liveIsSpeakingRef.current = false;
            setIsListening(false);
            setIsSpeaking(false);
            setIsProcessing(false);
            setHasError(true);
            setErrorNotice(detail || 'Voice API connection interrupted.');
            setStatusMessage(status === 'quota_limited' ? 'Quota limit reached' : 'Connection error • Tap orb to retry');
          }
        },
        onInputTranscript: (deltaText) => {
          if (isCancelledRef.current) return;
          liveCommittedInputRef.current = false;
          liveCommandHandledRef.current = false;
          liveInputBufRef.current = `${liveInputBufRef.current}${deltaText}`.trimStart();
          setTranscript(liveInputBufRef.current);
          if (isScreenSharing) {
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
            appendVoiceMessage({
              sender: 'user',
              text: userUtterance,
              timestamp: Date.now(),
              voiceIdentity: activeIdentityRef.current
            });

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
                activeIdentityRef.current,
                settingsRef.current.geminiVoiceName
              );

              if (sleepIntent.isSleepCommand) {
                suppressContinuousOnceRef.current = true;
                setTimeout(() => {
                  if (!isCancelledRef.current) handleCancel();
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
                if (sessionRef.current) {
                  sessionRef.current.personality = nextMode;
                  saveVoiceSession(sessionRef.current);
                }
                liveSession.interruptAudio();
                liveOutputBufRef.current = '';
                setAiReplyText(personalitySwitch.confirmationSpoken);
                const nextCfg = buildLiveSessionConfigFromSettings(
                  nextSettings,
                  nextSettings.memoryEnabled ? getMemories() : [],
                  { isScreenSharing, recentTurns: [] }
                );
                liveSession.updateContext(nextCfg);
                appendVoiceMessage({
                  sender: 'assistant',
                  text: personalitySwitch.confirmationSpoken,
                  timestamp: Date.now() + 80,
                  voiceIdentity: nextSettings.activeIdentity
                });
                speakZuzuResponse(personalitySwitch.confirmationSpoken, nextSettings.activeIdentity, undefined, undefined, {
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
                activeIdentityRef.current = nextId;
                onUpdateSettings({ activeIdentity: nextId, geminiVoiceName: nextVoice });
                liveSession.interruptAudio();
                liveOutputBufRef.current = '';
                setAiReplyText(voiceSwitch.confirmationSpoken);
                const nextCfg = buildLiveSessionConfigFromSettings(
                  nextSettings,
                  nextSettings.memoryEnabled ? getMemories() : [],
                  { isScreenSharing }
                );
                liveSession.updateContext(nextCfg);
                appendVoiceMessage({
                  sender: 'assistant',
                  text: voiceSwitch.confirmationSpoken,
                  timestamp: Date.now() + 80,
                  voiceIdentity: nextId
                });
                speakZuzuResponse(voiceSwitch.confirmationSpoken, nextId, undefined, undefined, {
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
          setAiReplyText(parseEmotionTaggedResponse(liveOutputBufRef.current, true).cleanText);
        },
        onAudioStart: () => {
          if (isCancelledRef.current) return;
          liveIsSpeakingRef.current = true;
          setIsProcessing(false);
          setIsSpeaking(true);
          setStatusMessage(`Speaking as ${VOICE_IDENTITIES[activeIdentityRef.current].name}...`);
        },
        onAudioIdle: () => {
          if (isCancelledRef.current) return;
          liveIsSpeakingRef.current = false;
          setIsSpeaking(false);
          if (usingLiveWsRef.current) {
            setIsListening(true);
            setStatusMessage('Listening to your voice...');
          }
        },
        onTurnComplete: () => {
          if (isCancelledRef.current) return;
          const replyClean = parseEmotionTaggedResponse(liveOutputBufRef.current, false).cleanText.trim();
          if (replyClean) {
            liveSession.recordTurn('assistant', replyClean);
            appendVoiceMessage({
              sender: 'assistant',
              text: replyClean,
              timestamp: Date.now(),
              voiceIdentity: activeIdentityRef.current
            });
          }
          liveInputBufRef.current = '';
          liveOutputBufRef.current = '';
          liveCommittedInputRef.current = false;
          liveCommandHandledRef.current = false;
          setIsProcessing(false);
        },
        onInterrupted: () => {
          if (isCancelledRef.current) return;
          liveIsSpeakingRef.current = false;
          liveOutputBufRef.current = '';
          setIsSpeaking(false);
          setIsListening(true);
          setStatusMessage('Listening to your voice...');
        },
        onError: ({ message, fatal }) => {
          if (isCancelledRef.current) return;
          if (fatal) {
            usingLiveWsRef.current = false;
            liveSession.stopMicStream(false);
            setIsListening(false);
            setIsSpeaking(false);
            setIsProcessing(false);
            setIsSessionActive(false);
            setHasError(true);
            setErrorNotice(message);
            setStatusMessage('Voice error • Tap orb to retry');
          }
        }
      });

      setStatusMessage(liveSession.isConnected() ? 'Listening to your voice...' : 'Connecting Live voice...');
      const liveConn = await liveSession.ensureConnected(liveConfig);
      if (isCancelledRef.current) {
        liveSession.close();
        return;
      }

      if (liveConn.connected) {
        const micOk = await liveSession.startMicStream();
        if (isCancelledRef.current) {
          liveSession.close();
          return;
        }
        if (micOk) {
          usingLiveWsRef.current = true;
          liveInputBufRef.current = '';
          liveOutputBufRef.current = '';
          liveCommittedInputRef.current = false;
          setHasError(false);
          setErrorNotice(null);
          setIsListening(true);
          setIsSessionActive(true);
          setStatusMessage('Listening to your voice...');
          return;
        }
        // If 16kHz WebAudio mic could not start (e.g. restricted WebView), fall back to native STT pipeline cleanly
        liveSession.close();
      } else if (
        liveConn.status === 401 ||
        liveConn.status === 403 ||
        liveConn.status === 429 ||
        liveConn.quotaScope === 'auth' ||
        liveConn.quotaScope === 'daily_rpd' ||
        liveConn.quotaScope === 'zero_limit_or_billing'
      ) {
        // Hard auth/quota failure — surface honestly without masking or switching to robotic fallback
        setIsListening(false);
        setIsProcessing(false);
        setIsSpeaking(false);
        setIsSessionActive(false);
        setHasError(true);
        setErrorNotice(liveConn.error || 'Gemini API connection rejected.');
        setStatusMessage('API error • Tap orb to retry');
        if (liveConn.status === 401 && onRequestApiKeyModal) {
          onRequestApiKeyModal('Voice Studio');
        }
        return;
      } else {
        // Live WS unavailable on this network/endpoint -> switch diagnostics mode cleanly to streaming_pipeline
        usingLiveWsRef.current = false;
        updateVoiceConnectionDiagnostics({
          status: 'disconnected',
          mode: 'streaming_pipeline',
          disconnectReason: liveConn.error || 'Live WS unavailable; using streaming PCM pipeline'
        });
      }
    }

    const diagId = beginVoiceTurnDiagnostics('voice_view');
    currentTurnDiagRef.current = diagId;
    let sessionEnded = false;
    try {
      setStatusMessage('Preparing microphone...');
      setIsListening(true);
      updateVoiceConnectionDiagnostics({ mode: 'streaming_pipeline' });
      const controller = await startVoiceCapture({
        language: latestSettings.recognitionLanguage || 'auto',
        onStart: () => {
          if (sessionEnded || isCancelledRef.current) return;
          setHasError(false);
          setErrorNotice(null);
          setIsListening(true);
          setTranscript('');
          setAiReplyText('');
          setStatusMessage('Listening to your voice...');
        },
        onPartial: (partialText) => {
          if (sessionEnded || isCancelledRef.current) return;
          setTranscript(partialText);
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
          setIsListening(false);
          setTranscript(finalText);
          markVoiceTurnStage(diagId, 'speech_end');
          if (!isCancelledRef.current && finalText.trim().length > 0) {
            void handleUserVoiceInput(finalText.trim());
          } else {
            markVoiceTurnStage(diagId, 'turn_cancelled', 'empty_result');
            setIsSessionActive(false);
            setHasError(false);
            setErrorNotice(null);
            setStatusMessage("I didn't hear anything, tap to try again");
          }
        },
        onEmptyEnd: () => {
          // Wait calmly in standby rather than blind-restarting SpeechRecognizer twice (eliminates double chimes)
          sessionEnded = true;
          captureControllerRef.current = null;
          setIsListening(false);
          setIsProcessing(false);
          isProcessingRef.current = false;
          setIsSpeaking(false);
          setIsSessionActive(false);
          markVoiceTurnStage(diagId, 'turn_cancelled', 'empty_speech');
          if (!isCancelledRef.current) {
            setHasError(false);
            setErrorNotice(null);
            setStatusMessage("I didn't hear anything, tap to try again");
          }
        },
        onPermissionDenied: async () => {
          sessionEnded = true;
          captureControllerRef.current = null;
          setIsListening(false);
          setHasError(true);
          try {
            const latestPerm = await checkMicrophonePermission();
            setMicModalState(latestPerm === 'granted' ? 'denied' : latestPerm);
          } catch {
            setMicModalState('denied');
          }
          setShowPermissionModal(true);
          setStatusMessage('Microphone permission required');
          setErrorNotice('Microphone permission is required for voice conversation.');
        },
        onError: (msg) => {
          sessionEnded = true;
          captureControllerRef.current = null;
          setIsListening(false);
          setIsProcessing(false);
          isProcessingRef.current = false;
          setIsSpeaking(false);
          setHasError(true);
          setErrorNotice(msg || 'Speech recognition failed. Tap the orb to try again.');
          setStatusMessage('Recognition error • Tap orb to retry');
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
      setIsListening(false);
      setIsProcessing(false);
      isProcessingRef.current = false;
      setIsSpeaking(false);
      setHasError(true);
      setErrorNotice(err?.message || 'Microphone activation failed');
      setStatusMessage('Error • Tap orb to retry');
    }
  };

  // Check RECORD_AUDIO first; start immediately if granted, request directly if prompt (no intermediate Granted dialog)
  const ensurePermissionAndStart = async () => {
    resumeAudioContextOnGesture();
    if (isStartingRef.current) return;
    isStartingRef.current = true;
    try {
      isCancelledRef.current = false;
      setHasError(false);
      setErrorNotice(null);
      const permState = await checkMicrophonePermission();
      if (isCancelledRef.current) return;

      if (permState === 'granted') {
        await startListening();
        return;
      }
      if (permState === 'prompt') {
        const reqResult = await requestMicrophonePermission();
        if (isCancelledRef.current) return;
        if (reqResult.success && reqResult.state === 'granted') {
          await startListening();
          return;
        }
        setMicModalState(reqResult.state);
        setShowPermissionModal(true);
        setHasError(true);
        setErrorNotice(reqResult.error || 'Microphone permission was declined.');
        setStatusMessage('Microphone permission required');
        return;
      }
      if (permState === 'unsupported') {
        setHasError(true);
        setErrorNotice('Speech recognition and microphone are unavailable in this environment.');
        setStatusMessage('Microphone unsupported');
        return;
      }
      setMicModalState(permState);
      setShowPermissionModal(true);
      setHasError(true);
      setErrorNotice(
        permState === 'permanently_denied'
          ? 'Microphone permission is blocked in Android Settings. Allow Microphone and retry.'
          : 'Microphone permission is required for voice chat.'
      );
      setStatusMessage('Microphone permission required');
    } catch (err: any) {
      setHasError(true);
      setErrorNotice(err?.message || 'Failed to check microphone permission.');
      setStatusMessage('Error • Tap orb to retry');
    } finally {
      isStartingRef.current = false;
    }
  };

  // Listen for wake-word auto-start and orb toggle events
  useEffect(() => {
    const onAutoStartVoice = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      const cmd = typeof detail.remainingCommand === 'string' ? detail.remainingCommand.trim() : '';
      setIsSpeaking(false);
      suppressContinuousOnceRef.current = false;
      if (cmd) {
        handleUserVoiceInputRef.current(cmd);
      } else if (!isListening && !isProcessing && !isSpeaking && !isStartingRef.current && captureControllerRef.current === null) {
        ensurePermissionAndStartRef.current();
      }
    };

    const onOrbToggle = () => {
      toggleOrbStateRef.current();
    };

    window.addEventListener('zuzu-auto-start-voice', onAutoStartVoice);
    window.addEventListener('zuzu-voice-orb-toggle', onOrbToggle);
    return () => {
      window.removeEventListener('zuzu-auto-start-voice', onAutoStartVoice);
      window.removeEventListener('zuzu-voice-orb-toggle', onOrbToggle);
    };
  }, []);

  // Stop/Cancel action: stops listening, speaking, and pending AI/transcription/TTS immediately
  const handleCancel = () => {
    isCancelledRef.current = true;
    isStartingRef.current = false;
    isProcessingRef.current = false;
    suppressContinuousOnceRef.current = true;
    if (continuousRestartTimerRef.current) {
      clearTimeout(continuousRestartTimerRef.current);
      continuousRestartTimerRef.current = null;
    }
    if (currentTurnDiagRef.current) {
      markVoiceTurnStage(currentTurnDiagRef.current, 'turn_cancelled', 'user_cancel');
      currentTurnDiagRef.current = null;
    }
    if (usingLiveWsRef.current) {
      usingLiveWsRef.current = false;
      getSharedVoiceLiveSession().close();
    }
    if (streamingTtsRef.current) {
      streamingTtsRef.current.cancel();
      streamingTtsRef.current = null;
    }
    if (aiAbortControllerRef.current) {
      aiAbortControllerRef.current.abort();
      aiAbortControllerRef.current = null;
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
    setIsSessionActive(false);
    setIsListening(false);
    setIsSpeaking(false);
    setIsProcessing(false);
    setHasError(false);
    setErrorNotice(null);
    setPendingAction(null);
    setVoiceModeQuiet('voiceview', false);
    setStatusMessage('Voice interaction stopped.');
    onCancelSession?.();
  };

  // Hold on the bottom microphone button or closing minimized overlay ends the conversation
  useEffect(() => {
    const onStop = () => handleCancel();
    window.addEventListener('zuzu-voice-stop', onStop);
    return () => window.removeEventListener('zuzu-voice-stop', onStop);
  }, []);

  // Keep all app-generated UI/haptic/notification sounds muted across the ENTIRE active voice session (zero 320ms quiet gaps!)
  const isVoiceConversationActive = isSessionActive || isListening || isProcessing || isSpeaking || isMuted;
  useEffect(() => {
    setVoiceModeQuiet('voiceview', isVoiceConversationActive);
    const liveStatus = isMuted
      ? 'muted'
      : isSpeaking
      ? 'speaking'
      : isProcessing
      ? 'thinking'
      : isListening
      ? 'listening'
      : 'idle';
    onVoiceStatusChange?.(liveStatus);
  }, [isVoiceConversationActive, isListening, isProcessing, isSpeaking, isMuted]);

  const handleToggleMute = () => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    setSpeakingMuted(nextMuted);
    if (usingLiveWsRef.current) {
      getSharedVoiceLiveSession().setOutputMuted(nextMuted);
    }
  };

  // Schedule continuous next listening turn cleanly
  const scheduleNextListeningTurn = () => {
    if (
      isContinuousRef.current &&
      !isCancelledRef.current &&
      !suppressContinuousOnceRef.current &&
      !(typeof document !== 'undefined' && document.hidden)
    ) {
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
          void startListening();
        }
      }, 450);
    } else {
      setIsSessionActive(false);
    }
  };

  // Speak response using expressive Gemini TTS or calibrated native/browser fallback
  const speakZuzuResponse = (
    responseText: string,
    targetIdentity: VoiceIdentity,
    onFinishCallback?: () => void,
    emotionStyle?: EmotionStyleId,
    overrides?: { voiceName?: string; personality?: PersonalityId }
  ) => {
    if (isCancelledRef.current) return;
    const latestSettings = settingsRef.current;
    const activePersonality = overrides?.personality || latestSettings.activePersonality;
    const requestedVoice = overrides?.voiceName || latestSettings.geminiVoiceName;
    const resolved = resolveGeminiVoiceForSettings(requestedVoice, targetIdentity);
    const voiceName =
      resolved.gender === targetIdentity
        ? resolved.id
        : getDefaultGeminiVoiceForIdentity(targetIdentity).id;

    setIsSpeaking(true);
    setStatusMessage(`Speaking as ${VOICE_IDENTITIES[targetIdentity].name}...`);

    speakText({
      text: responseText,
      voiceIdentity: targetIdentity,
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
        setIsSpeaking(true);
      },
      onEnd: () => {
        markVoiceTurnStage(currentTurnDiagRef.current, 'tts_complete');
        setIsSpeaking(false);
        setStatusMessage('Listening finished.');
        onFinishCallback?.();
        scheduleNextListeningTurn();
      },
      onError: (err) => {
        console.warn('Speech playback error:', err);
        suppressContinuousOnceRef.current = true;
        markVoiceTurnStage(currentTurnDiagRef.current, 'turn_error', String(err?.message || 'playback error'));
        setIsSpeaking(false);
        setIsProcessing(false);
        setIsSessionActive(false);
        setHasError(true);
        setErrorNotice(String(err?.message || err?.error || 'Audio playback failed.'));
        setStatusMessage('Audio error • Tap orb to retry');
      }
    }).catch((err: any) => {
      if (isCancelledRef.current) return;
      suppressContinuousOnceRef.current = true;
      markVoiceTurnStage(currentTurnDiagRef.current, 'turn_error', String(err?.message || 'playback failed'));
      setIsSpeaking(false);
      setIsProcessing(false);
      setIsSessionActive(false);
      setHasError(true);
      setErrorNotice(String(err?.message || 'Audio playback failed.'));
      setStatusMessage('Audio error • Tap orb to retry');
    });
  };

  // Core Voice Input Processing
  const handleUserVoiceInput = async (spokenText: string) => {
    if (!spokenText.trim() || isCancelledRef.current || isProcessingRef.current) return;

    const latestSettings = settingsRef.current;
    const currentId = activeIdentityRef.current;

    // Validate transcript sanity before processing/calling LLM
    const validation = validateVoiceTranscript(spokenText, latestSettings.recognitionLanguage);
    if (!validation.valid) {
      const clarify = validation.clarifyPrompt || "I didn't catch that clearly — could you say it again?";
      setAiReplyText(clarify);
      speakZuzuResponse(clarify, currentId);
      return;
    }

    const cleanSpokenText = validation.cleanedText;
    const diagId = currentTurnDiagRef.current || beginVoiceTurnDiagnostics('voice_view');
    currentTurnDiagRef.current = diagId;
    markVoiceTurnStage(diagId, 'transcript_validated');

    isProcessingRef.current = true;
    setHasError(false);
    setErrorNotice(null);
    setIsProcessing(true);
    setStatusMessage('Processing speech intent...');
    setLastSources([]);

    try {
      // 0. Check "Bye Zuzu" / "Sleep Zuzu" Standby Command
      const sleepIntent = detectSleepStopIntent(cleanSpokenText, latestSettings.assistantNickname || 'Zuzu');
      if (sleepIntent.isSleepCommand) {
        suppressContinuousOnceRef.current = true;
        appendVoiceMessage({
          sender: 'user',
          text: cleanSpokenText,
          timestamp: Date.now(),
          voiceIdentity: currentId
        });
        appendVoiceMessage({
          sender: 'assistant',
          text: sleepIntent.confirmationSpoken,
          timestamp: Date.now() + 80,
          voiceIdentity: currentId
        });
        setIsProcessing(false);
        setAiReplyText(sleepIntent.confirmationSpoken);
        speakZuzuResponse(sleepIntent.confirmationSpoken, currentId, () => {
          setIsSessionActive(false);
          setStatusMessage('Standby mode • Tap orb anytime');
        });
        return;
      }

      // 0.5 Resolve pending reminder clarification if user answered a previous time/AM-PM prompt
      if (
        pendingClarificationRef.current &&
        Date.now() - pendingClarificationRef.current.createdAt < 3 * 60 * 1000
      ) {
        const resolved = resolvePendingReminderClarification(
          spokenText,
          pendingClarificationRef.current
        );
        pendingClarificationRef.current = resolved.pendingClarification || null;
        appendVoiceMessage({
          sender: 'user',
          text: spokenText,
          timestamp: Date.now(),
          voiceIdentity: currentId
        });
        appendVoiceMessage({
          sender: 'assistant',
          text: resolved.spokenConfirmation,
          timestamp: Date.now() + 80,
          voiceIdentity: currentId
        });
        setIsProcessing(false);
        setAiReplyText(resolved.spokenConfirmation);
        speakZuzuResponse(resolved.spokenConfirmation, currentId);
        return;
      }
      pendingClarificationRef.current = null;

      // 0.8 Check Personality Mode Switch Command (pure internal app settings action; no Accessibility needed)
      const personalityIntent = detectPersonalitySwitchIntent(
        spokenText,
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
        if (sessionRef.current) {
          sessionRef.current.personality = nextMode;
          saveVoiceSession(sessionRef.current);
        }

        appendVoiceMessage({
          sender: 'user',
          text: spokenText,
          timestamp: Date.now(),
          voiceIdentity: currentId,
          isSwitchCommand: true
        });
        const confirmationText = personalityIntent.confirmationSpoken;
        appendVoiceMessage({
          sender: 'assistant',
          text: confirmationText,
          timestamp: Date.now() + 100,
          voiceIdentity: currentId,
          audioDuration: 3
        });

        setIsProcessing(false);
        setAiReplyText(confirmationText);
        speakZuzuResponse(confirmationText, currentId, undefined, undefined, {
          voiceName: nextSettings.geminiVoiceName,
          personality: nextMode
        });
        return;
      }

      // 1. Check for Voice Switch Command (gender or specific verified Gemini voice ID)
      const switchIntent = detectVoiceSwitchIntent(
        spokenText,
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
        activeIdentityRef.current = newIdentity;
        onUpdateSettings({ activeIdentity: newIdentity, geminiVoiceName: newVoice });

        appendVoiceMessage({
          sender: 'user',
          text: spokenText,
          timestamp: Date.now(),
          voiceIdentity: currentId,
          isSwitchCommand: true
        });

        const confirmationText = switchIntent.confirmationSpoken;
        appendVoiceMessage({
          sender: 'assistant',
          text: confirmationText,
          timestamp: Date.now() + 100,
          voiceIdentity: newIdentity,
          audioDuration: 3
        });

        setIsProcessing(false);
        setAiReplyText(confirmationText);
        speakZuzuResponse(confirmationText, newIdentity, undefined, undefined, {
          voiceName: newVoice,
          personality: nextSettings.activePersonality
        });
        return;
      }

      if (switchIntent.isAmbiguous && switchIntent.ambiguousQuestion) {
        const clarifyText = switchIntent.ambiguousQuestion;
        appendVoiceMessage({
          sender: 'user',
          text: spokenText,
          timestamp: Date.now(),
          voiceIdentity: currentId
        });
        appendVoiceMessage({
          sender: 'assistant',
          text: clarifyText,
          timestamp: Date.now() + 100,
          voiceIdentity: currentId
        });
        setIsProcessing(false);
        speakZuzuResponse(clarifyText, currentId);
        return;
      }

      // 1.2 Natural Language Voice Command Action Intents (Apps, Notes, Reminders, Calls, YouTube, Messages)
      markVoiceTurnStage(diagId, 'intent_check_start');
      const actionIntent = await detectVoiceActionIntentSmart(cleanSpokenText, settingsRef.current.customGeminiApiKey);
      markVoiceTurnStage(diagId, 'intent_check_end');
      if (isCancelledRef.current) return;
      if (actionIntent.hasActionIntent) {
        let finalSpoken = actionIntent.spokenConfirmation;
        if (actionIntent.intentType === 'open_app') {
          const launchOutcome = await executeAppLaunchIntent(
            actionIntent,
            /[\u0980-\u09FF]/.test(cleanSpokenText)
          );
          if (isCancelledRef.current) return;
          finalSpoken = launchOutcome.message;
        }
        if (actionIntent.intentType === 'clarify_reminder' && actionIntent.pendingClarification) {
          pendingClarificationRef.current = actionIntent.pendingClarification;
        }
        if (actionIntent.requiresConfirmation) {
          const built = buildPendingActionFromIntent(actionIntent, /[\u0980-\u09FF]/.test(cleanSpokenText));
          setPendingAction(built);
          if (built) {
            // Pause continuous restart until user confirms or cancels banner action if needed, or keep listening cleanly
            suppressContinuousOnceRef.current = true;
          }
        } else {
          setPendingAction(null);
        }

        appendVoiceMessage({
          sender: 'user',
          text: cleanSpokenText,
          timestamp: Date.now(),
          voiceIdentity: currentId
        });

        appendVoiceMessage({
          sender: 'assistant',
          text: finalSpoken,
          timestamp: Date.now() + 100,
          voiceIdentity: currentId,
          audioDuration: 3
        });

        setIsProcessing(false);
        setAiReplyText(finalSpoken);
        speakZuzuResponse(finalSpoken, currentId);
        return;
      }

      // Case C: Standard Voice Query / Conversation / Live Internet Search
      // Collect prior history BEFORE appending current turn so user message is NEVER duplicated
      // Exclude previous-mode assistant turns so e.g. Zen G tui-tukari never leaks into GF/Friendly mode
      const priorSession = sessionRef.current;
      const sameModePrior = !priorSession || priorSession.personality === latestSettings.activePersonality;
      const priorHistoryContext = (priorSession?.messages || [])
        .filter((m) => sameModePrior || m.sender === 'user')
        .map(m => ({
          sender: m.sender,
          text: m.text,
          usedRealtimeSearch: m.usedRealtimeSearch
        }));

      appendVoiceMessage({
        sender: 'user',
        text: cleanSpokenText,
        timestamp: Date.now(),
        voiceIdentity: currentId
      });

      const activeMemories = latestSettings.memoryEnabled ? getMemories() : [];

      if (latestSettings.memoryEnabled) {
        const lowerVoice = cleanSpokenText.toLowerCase().trim();
        if (
          lowerVoice.startsWith('remember that') ||
          lowerVoice.startsWith('remember this') ||
          lowerVoice.startsWith('remember:') ||
          lowerVoice.startsWith('please remember') ||
          /মনে রেখো/i.test(cleanSpokenText) ||
          /মনে রাখবা/i.test(cleanSpokenText)
        ) {
          const memoryContent = cleanSpokenText
            .replace(/^(remember that|remember this|remember:|please remember|মনে রেখো|মনে রাখবা)\s*:?/i, '')
            .trim();
          if (memoryContent) {
            saveMemory({
              key: memoryContent.length > 35 ? memoryContent.slice(0, 32) + '...' : memoryContent,
              value: memoryContent,
              category: 'personal',
              source: 'learned'
            });
          }
        }
      }

      if (aiAbortControllerRef.current) {
        aiAbortControllerRef.current.abort();
      }
      const controller = new AbortController();
      aiAbortControllerRef.current = controller;

      // Start pipelined streaming TTS session so Sentence 1 synthesizes immediately while LLM streams
      const resolvedVoice = resolveGeminiVoiceForSettings(latestSettings.geminiVoiceName, currentId);
      const voiceName =
        resolvedVoice.gender === currentId
          ? resolvedVoice.id
          : getDefaultGeminiVoiceForIdentity(currentId).id;

      const screenFrameBase64 = isScreenSharing ? (await captureFreshScreenFrame()) || undefined : undefined;
      if (controller.signal.aborted || isCancelledRef.current) {
        setIsProcessing(false);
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
          setIsProcessing(false);
          setIsSpeaking(true);
          setStatusMessage(`Speaking as ${VOICE_IDENTITIES[currentId].name}...`);
        },
        onEnd: () => {
          markVoiceTurnStage(diagId, 'tts_complete');
          streamingTtsRef.current = null;
          setIsSpeaking(false);
          setStatusMessage('Listening finished.');
          scheduleNextListeningTurn();
        },
        onError: (err) => {
          if (isCancelledRef.current) return;
          suppressContinuousOnceRef.current = true;
          const msg = err?.message || 'Selected Gemini voice playback failed.';
          markVoiceTurnStage(diagId, 'turn_error', msg);
          streamingTtsRef.current = null;
          setIsSpeaking(false);
          setIsProcessing(false);
          setIsSessionActive(false);
          setHasError(true);
          setErrorNotice(msg);
          setStatusMessage('Voice error • Tap orb to retry');
        }
      });
      streamingTtsRef.current = streamingTts;

      let recordedFirstToken = false;
      markVoiceTurnStage(diagId, 'llm_request_start');
      const aiResult = await streamUnifiedAiChat({
        messages: [...priorHistoryContext, { sender: 'user', text: cleanSpokenText }],
        settings: latestSettings,
        memories: activeMemories,
        isVoiceMode: true,
        contextMode: 'voice',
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
            setAiReplyText(accumulated);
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
        setIsProcessing(false);
        return;
      }

      if (aiResult.isError) {
        suppressContinuousOnceRef.current = true;
        streamingTts.cancel();
        streamingTtsRef.current = null;
        markVoiceTurnStage(diagId, 'turn_error', aiResult.reply);
        setIsProcessing(false);
        setIsSessionActive(false);
        setHasError(true);
        setErrorNotice(aiResult.reply);
        setStatusMessage('Gemini API error • Tap orb to retry');
        if (/API Key/i.test(aiResult.reply) && onRequestApiKeyModal) {
          onRequestApiKeyModal('Voice Studio');
        }
        return;
      }

      const parsedAiReply = parseEmotionTaggedResponse(aiResult.reply, false);
      const aiReply = parsedAiReply.cleanText;
      const resolvedEmotion =
        aiResult.emotionStyle && aiResult.emotionStyle !== 'neutral'
          ? aiResult.emotionStyle
          : parsedAiReply.emotionStyle;
      const sources = Array.isArray(aiResult.sources) ? aiResult.sources : [];
      setLastSources(sources);

      appendVoiceMessage({
        sender: 'assistant',
        text: aiReply,
        timestamp: Date.now() + 100,
        voiceIdentity: currentId,
        usedRealtimeSearch: Boolean(aiResult.usedRealtimeSearch),
        sources: sources.length > 0 ? sources : undefined
      });

      setIsProcessing(false);
      setAiReplyText(aiReply);
      if (!ttsStartedPlaying) {
        setIsSpeaking(true);
        setStatusMessage(`Speaking as ${VOICE_IDENTITIES[currentId].name}...`);
      }

      await streamingTts.finish(aiReply, resolvedEmotion);
    } catch (err: any) {
      if (err?.name === 'AbortError' || isCancelledRef.current) {
        setIsProcessing(false);
        return;
      }
      streamingTtsRef.current?.cancel();
      streamingTtsRef.current = null;
      markVoiceTurnStage(diagId, 'turn_error', err?.message || 'voice failed');
      setIsProcessing(false);
      setIsSessionActive(false);
      setHasError(true);
      setErrorNotice(err?.message || 'Failed to get AI voice response.');
      setStatusMessage('Error • Tap orb to retry');
    } finally {
      isProcessingRef.current = false;
      aiAbortControllerRef.current = null;
    }
  };

  handleUserVoiceInputRef.current = handleUserVoiceInput;
  ensurePermissionAndStartRef.current = ensurePermissionAndStart;
  toggleOrbStateRef.current = () => {
    resumeAudioContextOnGesture();
    if (
      usingLiveWsRef.current ||
      isListening ||
      isSpeaking ||
      isProcessing ||
      isStartingRef.current ||
      captureControllerRef.current !== null
    ) {
      handleCancel();
    } else {
      void ensurePermissionAndStart();
    }
  };

  const currentOrbState: OrbState = isSpeaking
    ? 'speaking'
    : isProcessing
    ? 'thinking'
    : isListening
    ? 'listening'
    : hasError
    ? 'error'
    : 'idle';

  return (
    <div className="flex-1 flex flex-col h-full bg-gradient-to-b from-[#eef0fc] via-[#f5f3ff] to-[#faf8ff] text-slate-800 relative overflow-hidden select-none">
      {/* Top bar: Screen Share indicator (when active) & History button */}
      <div className="absolute top-3 left-4 right-4 z-20 flex items-center justify-between pointer-events-none">
        <div>
          {isScreenSharing && (
            <div className="pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-purple-600 text-white text-[11px] font-semibold shadow-sm">
              <Monitor className="w-3 h-3" />
              <span>Screen Shared</span>
              <button
                type="button"
                onClick={() => void stopScreenShare()}
                className="ml-1 px-1.5 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[10px] font-bold flex items-center gap-0.5"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                Stop
              </button>
            </div>
          )}
        </div>
        {onOpenHistory && (
          <button
            onClick={onOpenHistory}
            className="pointer-events-auto p-2 rounded-full bg-white/80 hover:bg-white text-slate-600 border border-slate-200/80 shadow-sm transition-colors"
            title="History"
          >
            <History className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Main Center Stage: 3D Holographic Particle Orb */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 py-2 relative z-10 overflow-y-auto">
        <div className="absolute w-80 h-80 rounded-full blur-3xl opacity-35 bg-gradient-to-tr from-purple-200 via-indigo-200 to-pink-200 pointer-events-none -z-0"></div>

        <div className="relative my-auto flex flex-col items-center">
          <ParticleOrb
            state={currentOrbState}
            style={settings.orbStyle}
            colorScheme={settings.orbColor}
            rotationSpeed={settings.orbRotationSpeed}
            glowIntensity={settings.orbGlowIntensity}
            particleDensity={settings.orbParticleDensity}
            size={320}
            onClick={() => {
              resumeAudioContextOnGesture();
              if (
                usingLiveWsRef.current ||
                isListening ||
                isSpeaking ||
                isProcessing ||
                isStartingRef.current ||
                captureControllerRef.current !== null
              ) {
                handleCancel();
              } else {
                void ensurePermissionAndStart();
              }
            }}
          />

          <p
            className={`mt-2 text-sm font-semibold tracking-wide ${
              currentOrbState === 'error' ? 'text-rose-600' : 'text-slate-500'
            }`}
          >
            {liveConnDiag?.status === 'reconnecting'
              ? 'সংযোগ পুনঃস্থাপন হচ্ছে...'
              : liveConnDiag?.status === 'connecting'
              ? 'সংযোগ হচ্ছে...'
              : liveConnDiag?.status === 'quota_limited'
              ? 'কোটা সীমা পূর্ণ হয়েছে'
              : isListening
              ? 'শুনছি...'
              : isSpeaking
              ? isMuted
                ? 'বলছি... (মিউট)'
                : 'বলছি...'
              : isProcessing
              ? 'ভাবছি...'
              : isMuted
              ? 'মিউট করা আছে'
              : hasError
              ? 'সমস্যা হয়েছে, অরবে ট্যাপ করুন'
              : 'অরবে ট্যাপ করে কথা বলুন'}
          </p>
          {liveConnDiag && liveConnDiag.mode === 'live_ws' && (liveConnDiag.status === 'connected' || liveConnDiag.status === 'reconnecting' || liveConnDiag.status === 'quota_limited') && (
            <span
              className={`mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                liveConnDiag.status === 'connected'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : liveConnDiag.status === 'reconnecting'
                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {liveConnDiag.status === 'connected'
                ? 'Live Connected'
                : liveConnDiag.status === 'reconnecting'
                ? 'Reconnecting...'
                : 'Quota Limited (429)'}
            </span>
          )}
        </div>

        {/* Pending Smart Phone Action Confirmation Banner (Calls, YouTube, Messages) */}
        <div className="w-full max-w-sm">
          <SmartActionBanner
            action={pendingAction}
            onDismiss={() => setPendingAction(null)}
            onExecuted={(statusMessage) => {
              setAiReplyText(statusMessage);
            }}
          />
        </div>

        {errorNotice && (
          <div className="mt-3 p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs space-y-2 max-w-sm w-full">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-500 mt-0.5" />
              <span className="flex-1 leading-snug">{errorNotice}</span>
            </div>
            <div className="flex items-center gap-2 justify-end">
              {(/permission|denied|blocked/i.test(errorNotice) || micModalState === 'permanently_denied') && (
                <button
                  type="button"
                  onClick={() => openAndroidAppSettingsGuide()}
                  className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 text-[11px] font-bold hover:bg-rose-100 transition-colors"
                >
                  Open App Settings
                </button>
              )}
              <button
                type="button"
                onClick={() => ensurePermissionAndStart()}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold transition-colors"
              >
                Retry Voice
              </button>
            </div>
          </div>
        )}

        {/* Bottom controls: Mute, Cancel, Minimize */}
        <div className="w-full max-w-xs mt-4 flex items-start justify-center gap-7 z-20 pb-3">
          <div className="flex flex-col items-center gap-1.5">
            <button
              onClick={handleToggleMute}
              className={`w-14 h-14 rounded-full flex items-center justify-center border shadow-md transition-all active:scale-95 ${
                isMuted
                  ? 'bg-rose-500 text-white border-rose-400 shadow-rose-300/50'
                  : 'bg-white/90 text-slate-700 border-purple-100 hover:bg-white'
              }`}
              title={isMuted ? 'Unmute assistant voice' : 'Mute assistant voice'}
            >
              {isMuted ? <VolumeX className="w-6 h-6" /> : <Volume2 className="w-6 h-6" />}
            </button>
            <span className="text-[11px] font-semibold text-slate-500">{isMuted ? 'আনমিউট' : 'মিউট'}</span>
          </div>

          <div className="flex flex-col items-center gap-1.5">
            <button
              onClick={handleCancel}
              className="w-14 h-14 rounded-full flex items-center justify-center bg-gradient-to-br from-rose-500 to-pink-600 text-white shadow-lg shadow-rose-300/50 transition-all active:scale-95"
              title="Cancel"
            >
              <X className="w-6 h-6" />
            </button>
            <span className="text-[11px] font-semibold text-slate-500">বাতিল</span>
          </div>

          <div className="flex flex-col items-center gap-1.5">
            <button
              onClick={onMinimize}
              className="w-14 h-14 rounded-full flex items-center justify-center bg-white/90 text-slate-700 border border-purple-100 shadow-md hover:bg-white transition-all active:scale-95"
              title="Minimize"
            >
              <Minimize2 className="w-6 h-6" />
            </button>
            <span className="text-[11px] font-semibold text-slate-500">ছোট করুন</span>
          </div>
        </div>
      </div>

      {/* Android Microphone Permission Modal */}
      <MicrophonePermissionModal
        isOpen={showPermissionModal}
        initialState={micModalState}
        onClose={() => {
          setShowPermissionModal(false);
          isStartingRef.current = false;
          setIsListening(false);
        }}
        onPermissionGranted={() => {
          resumeAudioContextOnGesture();
          setShowPermissionModal(false);
          isCancelledRef.current = false;
          void startListening();
        }}
      />
    </div>
  );
};
