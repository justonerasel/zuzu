import React, { useState, useEffect } from 'react';
import {
  X,
  Monitor,
  Play,
  Square,
  Sparkles,
  Loader2,
  Volume2,
  AlertCircle,
  Hand,
  ArrowDown,
  ArrowUp,
  Undo2,
  FileText,
  Settings2,
  Camera
} from 'lucide-react';
import { AppSettings } from '../types';
import {
  getDefaultGeminiVoiceForIdentity,
  resolveGeminiVoiceForSettings
} from '../constants/personalities';
import {
  apiFetch,
  APP_VERSION,
  directGeminiVisionAnalyze,
  shouldSkipBackend
} from '../utils/apiConfig';
import { speakText, stopSpeaking } from '../utils/audio';
import {
  captureFreshScreenFrame,
  getScreenShareSnapshot,
  ScreenShareSnapshot,
  startScreenShare,
  stopScreenShare,
  subscribeScreenShare,
  syncNativeScreenShareStatus
} from '../utils/screenShare';
import {
  AutomationStatus,
  getAutomationStatus,
  isAutomationAvailable,
  openAccessibilitySettings,
  performGlobalAction,
  readScreen,
  scrollScreen
} from '../utils/automation';
import { recordUploadedFileMeta } from '../utils/storage';

interface ScreenShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
}

export const ScreenShareModal: React.FC<ScreenShareModalProps> = ({
  isOpen,
  onClose,
  settings
}) => {
  const [shareState, setShareState] = useState<ScreenShareSnapshot>(() => getScreenShareSnapshot());
  const [isToggling, setIsToggling] = useState(false);
  const [question, setQuestion] = useState('');
  const [analysisText, setAnalysisText] = useState('');
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSpeakingReply, setIsSpeakingReply] = useState(false);

  const [autoStatus, setAutoStatus] = useState<AutomationStatus | null>(null);
  const [autoResultText, setAutoResultText] = useState<string | null>(null);
  const nativeAutomationAvailable = isAutomationAvailable();

  useEffect(() => {
    const unsub = subscribeScreenShare(setShareState);
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void syncNativeScreenShareStatus();
    if (nativeAutomationAvailable) {
      void getAutomationStatus().then(setAutoStatus).catch(() => {});
    }
  }, [isOpen, nativeAutomationAvailable]);

  if (!isOpen) return null;

  const handleStart = async () => {
    setIsToggling(true);
    setAnalysisError(null);
    try {
      const res = await startScreenShare();
      if (!res.started && res.message) {
        setAnalysisError(res.message);
      }
    } finally {
      setIsToggling(false);
    }
  };

  const handleStop = async () => {
    setIsToggling(true);
    try {
      await stopScreenShare();
    } finally {
      setIsToggling(false);
    }
  };

  const handleAskAboutScreen = async (customPrompt?: string) => {
    const promptText =
      (customPrompt ?? question).trim() ||
      'Describe what is visible on my screen and help me with the main content.';
    setIsAnalyzing(true);
    setAnalysisError(null);

    try {
      const freshFrame = await captureFreshScreenFrame();
      if (!freshFrame) {
        setAnalysisError('Start Screen Share first so Zuzu can see a live frame from your screen.');
        setIsAnalyzing(false);
        return;
      }

      recordUploadedFileMeta({
        name: `screen-share-${Date.now()}.jpg`,
        mimeType: 'image/jpeg',
        source: 'screen_share'
      });

      const resolved = resolveGeminiVoiceForSettings(settings.geminiVoiceName, settings.activeIdentity);
      const voiceName =
        resolved.gender === settings.activeIdentity
          ? resolved.id
          : getDefaultGeminiVoiceForIdentity(settings.activeIdentity).id;

      let resultText = '';
      let usedDirect = false;

      if (!shouldSkipBackend(Boolean(settings.customGeminiApiKey))) {
        try {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (settings.customGeminiApiKey) {
            headers['x-custom-gemini-key'] = settings.customGeminiApiKey;
          }
          const res = await apiFetch('/api/analyze-screen', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              imageBase64: freshFrame,
              mimeType: 'image/jpeg',
              prompt: promptText,
              query: promptText,
              language: settings.recognitionLanguage || 'en-US',
              personality: settings.activePersonality,
              customGeminiKey: settings.customGeminiApiKey,
              appVersion: APP_VERSION
            })
          });
          if (res.ok) {
            const data = await res.json();
            const serverReply = data?.text || data?.analysis;
            if (serverReply) {
              resultText = String(serverReply);
            }
          }
        } catch {}
      }

      if (!resultText) {
        if (!settings.customGeminiApiKey) {
          throw new Error(
            'Gemini Vision could not reach the server and no Custom Gemini API key is configured.'
          );
        }
        const direct = await directGeminiVisionAnalyze(
          settings.customGeminiApiKey,
          freshFrame,
          promptText,
          'image/jpeg'
        );
        resultText = direct.text;
        usedDirect = true;
      }

      void usedDirect;
      setAnalysisText(resultText);

      // Speak with selected Gemini voice cleanly (no silent robotic fallback)
      stopSpeaking();
      setIsSpeakingReply(true);
      await speakText({
        text: resultText,
        voiceIdentity: settings.activeIdentity,
        voiceName,
        customGeminiKey: settings.customGeminiApiKey,
        personality: settings.activePersonality,
        gfIntensity: settings.gfIntensity,
        languageHint: settings.recognitionLanguage,
        speechRate: settings.speechRate,
        volume: settings.volume ?? 1.0,
        onStart: () => setIsSpeakingReply(true),
        onEnd: () => setIsSpeakingReply(false),
        onError: (err) => {
          setIsSpeakingReply(false);
          setAnalysisError(String(err?.message || 'Selected Gemini voice could not play audio.'));
        }
      });
    } catch (err: any) {
      setAnalysisError(err?.message || 'Failed to analyze the shared screen.');
      setIsSpeakingReply(false);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRefreshFrame = async () => {
    setAnalysisError(null);
    await captureFreshScreenFrame();
  };

  const handleRunAccessibilityAction = async (
    label: string,
    fn: () => Promise<{ success: boolean; reason?: string; texts?: string[] }>
  ) => {
    setAutoResultText(null);
    const res = await fn();
    if (!res.success) {
      setAutoResultText(`${label}: ${res.reason || 'Accessibility permission required.'}`);
      return;
    }
    if (Array.isArray(res.texts) && res.texts.length > 0) {
      setAutoResultText(res.texts.slice(0, 12).join(' • '));
    } else {
      setAutoResultText(`${label} executed.`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-purple-100 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-purple-600 to-indigo-600 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center">
              <Monitor className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold leading-tight">Screen Share</h2>
              <p className="text-[11px] text-purple-100">
                {shareState.isSharing
                  ? shareState.source === 'native'
                    ? 'Live Android Projection Active'
                    : 'Live Browser Screen Share Active'
                  : 'Let Zuzu see your screen while you talk'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/20 transition-colors"
            title="Close panel (sharing keeps running if active)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-3.5 custom-scrollbar">
          {/* Primary Start / Stop Bar */}
          <div className="flex items-center gap-2">
            {!shareState.isSharing ? (
              <button
                onClick={handleStart}
                disabled={isToggling}
                className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-60"
              >
                {isToggling ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                Start Screen Share
              </button>
            ) : (
              <>
                <button
                  onClick={handleStop}
                  disabled={isToggling}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-60"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop Sharing
                </button>
                <button
                  onClick={handleRefreshFrame}
                  className="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
                  title="Capture fresh frame"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </>
            )}
          </div>

          {/* Live Captured Frame Preview */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
            {shareState.isSharing && shareState.latestFrameBase64 ? (
              <div className="relative">
                <img
                  src={`data:image/jpeg;base64,${shareState.latestFrameBase64}`}
                  alt="Live shared screen frame"
                  className="w-full max-h-52 object-contain bg-slate-950"
                />
                <div className="px-3 py-1.5 bg-slate-900/85 text-white text-[10px] flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-emerald-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Sharing Live Frame
                  </span>
                  {shareState.width > 0 && shareState.height > 0 && (
                    <span className="text-slate-300">
                      {shareState.width}×{shareState.height}
                    </span>
                  )}
                </div>
              </div>
            ) : shareState.isSharing ? (
              <div className="py-10 px-4 text-center space-y-2">
                <Loader2 className="w-6 h-6 text-purple-600 animate-spin mx-auto" />
                <p className="text-xs font-semibold text-slate-700">
                  Waiting for your first screen frame...
                </p>
                <p className="text-[11px] text-slate-500">
                  Switch to any app or close this dialog and talk to Zuzu normally.
                </p>
              </div>
            ) : (
              <div className="py-8 px-4 text-center space-y-1.5">
                <Monitor className="w-7 h-7 text-purple-400 mx-auto" />
                <p className="text-xs font-semibold text-slate-700">Screen Share is off</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Tap <strong>Start Screen Share</strong> to grant official Android or browser screen capture permission. Once active, Zuzu sees your live screen in both Voice and Chat modes until you tap <strong>Stop Sharing</strong>.
                </p>
              </div>
            )}
          </div>

          {/* Ask Zuzu about the shared screen */}
          <div className="space-y-2">
            <div className="flex gap-1.5">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && shareState.isSharing && !isAnalyzing) {
                    void handleAskAboutScreen();
                  }
                }}
                placeholder="Ask Zuzu about your screen..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500/30"
              />
              <button
                onClick={() => void handleAskAboutScreen()}
                disabled={!shareState.isSharing || isAnalyzing}
                className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-45"
              >
                {isAnalyzing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                Ask
              </button>
            </div>
            <div className="flex gap-1.5 flex-wrap">
              <button
                onClick={() => void handleAskAboutScreen("What's currently on my screen?")}
                disabled={!shareState.isSharing || isAnalyzing}
                className="px-2.5 py-1 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-700 text-[11px] font-semibold disabled:opacity-45"
              >
                Describe screen
              </button>
              <button
                onClick={() => void handleAskAboutScreen('Read and summarize the main text shown.')}
                disabled={!shareState.isSharing || isAnalyzing}
                className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold disabled:opacity-45"
              >
                Summarize text
              </button>
            </div>
          </div>

          {/* Errors */}
          {(analysisError || shareState.error) && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{analysisError || shareState.error}</span>
            </div>
          )}

          {/* Analysis Response */}
          {analysisText && (
            <div className="p-3 rounded-2xl bg-purple-50/70 border border-purple-100 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-purple-800 uppercase tracking-wider">
                  Zuzu Screen Insight
                </span>
                {isSpeakingReply && (
                  <button
                    onClick={() => {
                      stopSpeaking();
                      setIsSpeakingReply(false);
                    }}
                    className="text-[10px] font-bold text-rose-600 flex items-center gap-1"
                  >
                    <Volume2 className="w-3 h-3 animate-pulse" />
                    Stop Voice
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                {analysisText}
              </p>
            </div>
          )}

          {/* Optional Safe Screen Controls (Android Accessibility only when user opts in) */}
          {nativeAutomationAvailable && (
            <div className="p-3 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <Hand className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Screen Assistance Controls</span>
                </div>
                <button
                  onClick={() => void openAccessibilitySettings()}
                  className="text-[10px] font-semibold text-indigo-600 hover:underline flex items-center gap-1"
                >
                  <Settings2 className="w-3 h-3" />
                  {autoStatus?.accessibilityEnabled ? 'Enabled' : 'Enable Accessibility'}
                </button>
              </div>

              {autoStatus?.accessibilityEnabled ? (
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    onClick={() => void handleRunAccessibilityAction('Read Screen', () => readScreen())}
                    className="py-1.5 px-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 flex flex-col items-center gap-1"
                  >
                    <FileText className="w-3 h-3 text-indigo-600" />
                    Read
                  </button>
                  <button
                    onClick={() => void handleRunAccessibilityAction('Scroll Up', () => scrollScreen('up'))}
                    className="py-1.5 px-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 flex flex-col items-center gap-1"
                  >
                    <ArrowUp className="w-3 h-3 text-indigo-600" />
                    Up
                  </button>
                  <button
                    onClick={() => void handleRunAccessibilityAction('Scroll Down', () => scrollScreen('down'))}
                    className="py-1.5 px-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 flex flex-col items-center gap-1"
                  >
                    <ArrowDown className="w-3 h-3 text-indigo-600" />
                    Down
                  </button>
                  <button
                    onClick={() => void handleRunAccessibilityAction('Back', () => performGlobalAction('back'))}
                    className="py-1.5 px-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 flex flex-col items-center gap-1"
                  >
                    <Undo2 className="w-3 h-3 text-indigo-600" />
                    Back
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Screen reading/scrolling requires Android Accessibility permission (optional). Sharing your screen works without it.
                </p>
              )}

              {autoResultText && (
                <p className="text-[11px] text-slate-600 bg-white rounded-lg p-2 border border-slate-200 max-h-20 overflow-y-auto">
                  {autoResultText}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
