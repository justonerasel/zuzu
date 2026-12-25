import React, { useState, useRef, useEffect } from 'react';
import { detectVoiceActionIntentSmart } from '../utils/smartIntent';
import {
  Send,
  Trash2,
  Bot,
  User,
  Sparkles,
  Copy,
  Check,
  ShieldCheck,
  AlertCircle,
  Square,
  Newspaper,
  ListChecks,
  Monitor
} from 'lucide-react';
import { AppSettings, ChatMessage } from '../types';
import { PERSONALITIES, VOICE_IDENTITIES } from '../constants/personalities';
import { getChatMessages, saveChatMessage, clearChatHistory, getMemories, saveMemory } from '../utils/storage';
import { playHapticSound } from '../utils/audio';
import { streamUnifiedAiChat } from '../utils/apiConfig';
import { captureFreshScreenFrame, stopScreenShare, subscribeScreenShare } from '../utils/screenShare';
import {
  detectPersonalitySwitchIntent,
  detectVoiceActionIntent,
  detectVoiceSwitchIntent,
  executeAppLaunchIntent,
  PendingReminderClarification,
  resolvePendingReminderClarification
} from '../utils/intentDetector';
import { parseEmotionTaggedResponse, stripSpeechControlArtifacts } from '../utils/conversationEngine';
import { buildPendingActionFromIntent, PendingPhoneAction } from '../utils/actionSystem';
import { SmartActionBanner } from './SmartActionBanner';
import { MarkdownMessage } from './MarkdownMessage';
import { beginVoiceTurnDiagnostics, markVoiceTurnStage, updateVoiceTurnMeta } from '../utils/voiceDiagnostics';

function classifyAssistantCard(msg: ChatMessage): {
  kind: 'news' | 'plan' | 'standard';
  badge?: string;
  heading?: string;
} {
  const hasNews = Boolean(msg.usedRealtimeSearch);
  if (hasNews) {
    const isBn = /[\u0980-\u09FF]/.test(msg.text || '');
    return {
      kind: 'news',
      badge: 'Latest news',
      heading: isBn ? 'তাজা সংবাদ সারাংশ' : 'News Update'
    };
  }

  const text = msg.text || '';
  const hasMarkdownStructure = /^#{1,3}\s+|\|.+\|\n\|[-:\s|]+\||^\d+\.\s+/m.test(text);
  const looksLikePlan =
    /\b(?:plan|schedule|roadmap|routine|itinerary|budget|study guide|meal plan|action plan|step-by-step)\b/i.test(
      text
    ) || /(?:পরিকল্পনা|রুটিন|সময়সূচি|সময়সূচি|বাজেট|ধাপ)/i.test(text);

  if (hasMarkdownStructure && looksLikePlan) {
    const isBn = /[\u0980-\u09FF]/.test(text);
    return {
      kind: 'plan',
      badge: 'Plan',
      heading: isBn ? 'পরিকল্পনা ও ধাপসমূহ' : 'Structured Plan'
    };
  }

  return { kind: 'standard' };
}

interface ChatViewProps {
  settings: AppSettings;
  onUpdateSettings?: (settings: Partial<AppSettings>) => void;
  onRequestApiKeyModal?: (actionName: string, onResume?: () => void) => void;
}

// A reply that is still being written keeps going even when the person leaves the chat screen.
let chatRequestInFlight = false;
const CHAT_UPDATED_EVENT = 'zuzu-chat-updated';
function notifyChatUpdated(): void {
  try {
    window.dispatchEvent(new Event(CHAT_UPDATED_EVENT));
  } catch {}
}

export const ChatView: React.FC<ChatViewProps> = ({ settings, onUpdateSettings, onRequestApiKeyModal }) => {
  const [messages, setMessages] = useState<ChatMessage[]>(() => getChatMessages());
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState<boolean>(() => chatRequestInFlight);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [apiErrorBanner, setApiErrorBanner] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingPhoneAction | null>(null);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const pendingClarificationRef = useRef<PendingReminderClarification | null>(null);
  const lastSubmittedRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const isSubmittingRef = useRef<boolean>(false);

  const activeIdentity = VOICE_IDENTITIES[settings.activeIdentity];
  const activePersonality = PERSONALITIES[settings.activePersonality] || PERSONALITIES.Normal;

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    const unsub = subscribeScreenShare((snap) => setIsScreenSharing(snap.isSharing));
    return () => unsub();
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, isLoading, streamingText]);

  // Auto-grow chat textarea smoothly up to 8 lines, then scroll internally
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const computed = window.getComputedStyle(el);
    const lineHeight = parseFloat(computed.lineHeight) || 18;
    const paddingTop = parseFloat(computed.paddingTop) || 10;
    const paddingBottom = parseFloat(computed.paddingBottom) || 10;
    const maxHeight = Math.round(lineHeight * 8 + paddingTop + paddingBottom);
    const nextHeight = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${Math.max(40, nextHeight)}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [inputText]);

  useEffect(() => {
    const onWorkspaceSwitch = () => {
      setMessages(getChatMessages());
    };
    const onChatUpdated = () => {
      setMessages(getChatMessages());
      setIsLoading(chatRequestInFlight);
      if (!chatRequestInFlight) setStreamingText(null);
    };
    window.addEventListener('zuzu-workspace-switched', onWorkspaceSwitch);
    window.addEventListener(CHAT_UPDATED_EVENT, onChatUpdated);
    // coming back to the chat: show answers that finished while we were away
    onChatUpdated();
    return () => {
      window.removeEventListener('zuzu-workspace-switched', onWorkspaceSwitch);
      window.removeEventListener(CHAT_UPDATED_EVENT, onChatUpdated);
      // do not abort: the request keeps running so the reply is saved even if the person leaves this screen
    };
  }, []);

  const handleStopStreaming = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setStreamingText(null);
    setIsLoading(false);
    playHapticSound('listen_stop');
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = inputText.trim();
    if (!text) return;

    // Prevent accidental double-tap / double-Enter duplicate submissions or overlapping quota waste
    const now = Date.now();
    if (
      isSubmittingRef.current ||
      chatRequestInFlight ||
      (lastSubmittedRef.current.text === text && now - lastSubmittedRef.current.at < 1500)
    ) {
      return;
    }
    isSubmittingRef.current = true;
    lastSubmittedRef.current = { text, at: now };

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    playHapticSound('message_sent');
    setApiErrorBanner(null);

    // 1. Strictly create text-only user message
    const userMsg: ChatMessage = {
      id: `chat-usr-${Date.now()}`,
      conversation_type: 'text',
      sender: 'user',
      text,
      timestamp: Date.now(),
      voiceIdentity: settings.activeIdentity,
      personality: settings.activePersonality
    };

    saveChatMessage(userMsg);
    const updatedMessages = [...messages, userMsg];
    setMessages(updatedMessages);
    setInputText('');

    try {
      // 2. Check pending reminder clarification (e.g., user replying "8 PM" or "tomorrow morning")
      if (
        pendingClarificationRef.current &&
        Date.now() - pendingClarificationRef.current.createdAt < 3 * 60 * 1000
      ) {
        const resolved = resolvePendingReminderClarification(text, pendingClarificationRef.current);
        pendingClarificationRef.current = resolved.pendingClarification || null;
        const assistantMsg: ChatMessage = {
          id: `chat-ai-${Date.now() + 1}`,
          conversation_type: 'text',
          sender: 'assistant',
          text: resolved.spokenConfirmation,
          timestamp: Date.now() + 1,
          voiceIdentity: settings.activeIdentity,
          personality: settings.activePersonality
        };
        saveChatMessage(assistantMsg);
        setMessages(prev => [...prev, assistantMsg]);
        return;
      }
      pendingClarificationRef.current = null;

      // 2.1 Check internal app settings commands: personality mode & voice gender switching (no Accessibility needed)
      const personalityIntent = detectPersonalitySwitchIntent(
        text,
        settings.activePersonality,
        settings.userNickname
      );
      if (personalityIntent.isSwitchCommand && personalityIntent.targetPersonality) {
        const nextMode = personalityIntent.targetPersonality;
        onUpdateSettings?.({
          activePersonality: nextMode,
          ...(nextMode === 'GF Mode' && settings.activePersonality !== 'GF Mode'
            ? { previousPersonality: settings.activePersonality }
            : {})
        });
        const assistantMsg: ChatMessage = {
          id: `chat-ai-${Date.now() + 1}`,
          conversation_type: 'text',
          sender: 'assistant',
          text: personalityIntent.confirmationSpoken,
          timestamp: Date.now() + 1,
          voiceIdentity: settings.activeIdentity,
          personality: nextMode
        };
        saveChatMessage(assistantMsg);
        setMessages(prev => [...prev, assistantMsg]);
        return;
      }

      const voiceSwitchIntent = detectVoiceSwitchIntent(
        text,
        settings.activeIdentity,
        settings.geminiVoiceName
      );
      if (voiceSwitchIntent.isSwitchCommand && voiceSwitchIntent.targetIdentity) {
        const nextIdentity = voiceSwitchIntent.targetIdentity;
        const nextVoice = voiceSwitchIntent.targetVoiceName;
        onUpdateSettings?.({
          activeIdentity: nextIdentity,
          ...(nextVoice ? { geminiVoiceName: nextVoice } : {})
        });
        const assistantMsg: ChatMessage = {
          id: `chat-ai-${Date.now() + 1}`,
          conversation_type: 'text',
          sender: 'assistant',
          text: voiceSwitchIntent.confirmationSpoken,
          timestamp: Date.now() + 1,
          voiceIdentity: nextIdentity,
          personality: settings.activePersonality
        };
        saveChatMessage(assistantMsg);
        setMessages(prev => [...prev, assistantMsg]);
        return;
      }

      // 3. Check Smart Notebook, Smart Reminder, App Launch & Safe Phone Action commands in text chat
      const diagId = beginVoiceTurnDiagnostics('text_chat');
      markVoiceTurnStage(diagId, 'intent_check_start');
      const actionIntent = await detectVoiceActionIntentSmart(text, settings.customGeminiApiKey);
      markVoiceTurnStage(diagId, 'intent_check_end');
      if (
        actionIntent.hasActionIntent &&
        (actionIntent.intentType === 'open_app' ||
          actionIntent.intentType === 'save_note' ||
          actionIntent.intentType === 'manage_note' ||
          actionIntent.intentType === 'manage_reminder' ||
          actionIntent.intentType === 'clarify_reminder' ||
          actionIntent.intentType === 'call_phone' ||
          actionIntent.intentType === 'youtube_play' ||
          actionIntent.intentType === 'send_message')
      ) {
        let finalConfirmation = actionIntent.spokenConfirmation;
        if (actionIntent.intentType === 'open_app') {
          const launchOutcome = await executeAppLaunchIntent(actionIntent, /[\u0980-\u09FF]/.test(text));
          finalConfirmation = launchOutcome.message;
        }
        if (actionIntent.intentType === 'clarify_reminder' && actionIntent.pendingClarification) {
          pendingClarificationRef.current = actionIntent.pendingClarification;
        }
        if (actionIntent.requiresConfirmation) {
          const builtAction = buildPendingActionFromIntent(actionIntent, /[\u0980-\u09FF]/.test(text));
          if (builtAction) setPendingAction(builtAction);
        }
        const assistantMsg: ChatMessage = {
          id: `chat-ai-${Date.now() + 1}`,
          conversation_type: 'text',
          sender: 'assistant',
          text: finalConfirmation,
          timestamp: Date.now() + 1,
          voiceIdentity: settings.activeIdentity,
          personality: settings.activePersonality
        };
        saveChatMessage(assistantMsg);
        setMessages(prev => [...prev, assistantMsg]);
        markVoiceTurnStage(diagId, 'llm_complete', `local_intent:${actionIntent.intentType}`);
        return;
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;

      setStreamingText('');
      setIsLoading(true);
      chatRequestInFlight = true;
      isSubmittingRef.current = false;

      try {
      const activeMemories = settings.memoryEnabled ? getMemories() : [];
      if (settings.memoryEnabled) {
        const lowerText = text.toLowerCase().trim();
        if (
          lowerText.startsWith('remember that') ||
          lowerText.startsWith('remember this') ||
          lowerText.startsWith('remember:') ||
          lowerText.startsWith('please remember') ||
          /মনে রেখো/i.test(text) ||
          /মনে রাখবা/i.test(text)
        ) {
          const memoryContent = text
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

      // Exclude previous-mode assistant turns (e.g., Zen G tui-tukari) so they never override the newly selected personality
      const conversationContext = updatedMessages
        .filter((m) => m.sender === 'user' || m.personality === settings.activePersonality)
        .map(m => ({
          sender: m.sender,
          text: m.text,
          usedRealtimeSearch: m.usedRealtimeSearch
        }));

        const screenFrameBase64 = isScreenSharing ? (await captureFreshScreenFrame()) || undefined : undefined;
        if (controller.signal.aborted) {
          markVoiceTurnStage(diagId, 'turn_cancelled', 'aborted_before_fetch');
          return;
        }

        let recordedFirstToken = false;
        markVoiceTurnStage(diagId, 'llm_request_start');
        const aiResult = await streamUnifiedAiChat({
          messages: conversationContext,
          settings,
          memories: activeMemories,
          isVoiceMode: false,
          contextMode: 'text',
          screenFrameBase64,
          signal: controller.signal,
          onResponse: () => {
            markVoiceTurnStage(diagId, 'api_response_received');
          },
          onDelta: (accumulated) => {
            if (!controller.signal.aborted) {
              if (!recordedFirstToken) {
                recordedFirstToken = true;
                markVoiceTurnStage(diagId, 'llm_first_token');
              }
              setStreamingText(parseEmotionTaggedResponse(accumulated, true).cleanText);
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

        if (controller.signal.aborted) {
          markVoiceTurnStage(diagId, 'turn_cancelled', 'user_abort');
          return;
        }

        if (aiResult.isError) {
          markVoiceTurnStage(diagId, 'turn_error', aiResult.reply);
          setApiErrorBanner(aiResult.reply);
          playHapticSound('listen_stop');
          if (/API Key/i.test(aiResult.reply) && onRequestApiKeyModal) {
            onRequestApiKeyModal('Text Chat');
          }
          return;
        }

        markVoiceTurnStage(diagId, 'llm_complete');
        const cleanReplyText = parseEmotionTaggedResponse(aiResult.reply, false).cleanText;
        const assistantMsg: ChatMessage = {
          id: `chat-ai-${Date.now()}`,
          conversation_type: 'text',
          sender: 'assistant',
          text: cleanReplyText,
          timestamp: Date.now(),
          voiceIdentity: settings.activeIdentity,
          personality: settings.activePersonality,
          usedRealtimeSearch: Boolean(aiResult.usedRealtimeSearch)
        };

        saveChatMessage(assistantMsg);
        setMessages(prev => [...prev, assistantMsg]);
      } catch (err: any) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          markVoiceTurnStage(diagId, 'turn_cancelled', 'abort_exception');
          return;
        }
        markVoiceTurnStage(diagId, 'turn_error', err?.message || 'chat_failed');
        setApiErrorBanner(err?.message || 'Could not complete request. Please check your connection and Gemini API key.');
        playHapticSound('listen_stop');
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        chatRequestInFlight = false;
        setStreamingText(null);
        setIsLoading(false);
        notifyChatUpdated();
      }
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleClearHistory = () => {
    clearChatHistory();
    setMessages([]);
    setShowClearConfirm(false);
    playHapticSound('listen_stop');
  };

  const handleCopyText = (id: string, text: string) => {
    navigator.clipboard.writeText(stripSpeechControlArtifacts(text));
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[#07090e] overflow-hidden relative">
      {/* Subheader: Mode & Isolation notice */}
      <div className="px-4 py-2 bg-[#0d111c] border-b border-white/5 flex items-center justify-between z-20">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400 bg-cyan-950/60 border border-cyan-800/50 px-2 py-0.5 rounded-md">
            Text Chat Mode
          </span>
          <span className="text-[11px] text-slate-400">
            Responding as <strong className="text-slate-200">{activeIdentity.name}</strong> ({activePersonality.name})
          </span>
        </div>

        {messages.length > 0 && (
          <button
            onClick={() => setShowClearConfirm(true)}
            title="Clear Chat History"
            className="p-1 rounded text-slate-400 hover:text-red-400 hover:bg-white/5 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Strict Isolation Banner */}
      <div className="bg-[#0b0f19] px-4 py-1.5 border-b border-white/5 flex items-center justify-between text-[10px] text-slate-400 select-none">
        <span className="flex items-center gap-1 text-emerald-400 font-medium">
          <ShieldCheck className="w-3 h-3" />
          Strict text isolation: Voice recordings are excluded from this section.
        </span>
        <span className="text-slate-400 font-mono">{messages.length} msgs</span>
      </div>

      {isScreenSharing && (
        <div className="bg-purple-950/50 px-4 py-1.5 border-b border-purple-500/30 flex items-center justify-between text-[11px] text-purple-200">
          <span className="flex items-center gap-1.5 font-semibold">
            <Monitor className="w-3.5 h-3.5 text-purple-400" />
            Screen Share active — Zuzu can see your screen
          </span>
          <button
            type="button"
            onClick={() => void stopScreenShare()}
            className="px-2 py-0.5 rounded bg-rose-600/80 hover:bg-rose-600 text-white text-[10px] font-bold flex items-center gap-1"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            Stop
          </button>
        </div>
      )}

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3.5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-400 select-none">
            <div className="w-12 h-12 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-cyan-400 mb-3">
              <Bot className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-slate-200 text-sm">No Typed Conversations Yet</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-[240px]">
              Type a message below to begin chatting with {activeIdentity.name}. Only manually typed conversations are stored here.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.sender === 'user';
            const msgIdentity = VOICE_IDENTITIES[msg.voiceIdentity || 'male'];
            const cardInfo = isUser ? { kind: 'standard' as const } : classifyAssistantCard(msg);
            const isCard = !isUser && cardInfo.kind !== 'standard';

            return (
              <div
                key={msg.id}
                className={`flex gap-2.5 ${isUser ? 'justify-end' : 'justify-start animate-reply-in'} group`}
              >
                {!isUser && (
                  <div
                    className={`w-7 h-7 rounded-lg bg-gradient-to-tr ${msgIdentity.avatarGradient} p-0.5 flex-shrink-0 mt-0.5`}
                  >
                    <div className="w-full h-full bg-[#0a0d16] rounded-[6px] flex items-center justify-center">
                      <Sparkles
                        className={`w-3.5 h-3.5 ${
                          msg.voiceIdentity === 'female' ? 'text-rose-400' : 'text-purple-400'
                        }`}
                      />
                    </div>
                  </div>
                )}

                <div
                  className={`rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed relative ${
                    isUser
                      ? 'max-w-[82%] bg-gradient-to-r from-purple-600 to-indigo-600 text-white rounded-br-xs shadow-md shadow-purple-950/30'
                      : isCard
                      ? 'max-w-[88%] w-full bg-gradient-to-br from-[#14192d] to-[#0f1322] text-slate-200 border border-purple-500/35 rounded-bl-xs shadow-lg shadow-purple-950/20'
                      : 'max-w-[86%] bg-[#111625] text-slate-200 border border-purple-500/15 rounded-bl-xs shadow-md'
                  }`}
                >
                  {!isUser && (
                    <div className="text-[10px] font-semibold text-slate-400 mb-1.5 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-slate-300">
                        <span>{msgIdentity.name}</span>
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/5 text-slate-300 font-mono">
                          {msg.personality || 'Normal'}
                        </span>
                      </span>
                      <button
                        onClick={() => handleCopyText(msg.id, msg.text)}
                        className="opacity-70 sm:opacity-0 group-hover:opacity-100 p-0.5 hover:text-purple-300 transition-opacity ml-2"
                        title="Copy text"
                      >
                        {copiedId === msg.id ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                  )}

                  {isCard && cardInfo.heading && (
                    <div className="mb-2 pb-1.5 border-b border-purple-500/20 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold text-xs text-purple-300">
                        {cardInfo.kind === 'news' ? (
                          <Newspaper className="w-3.5 h-3.5 text-purple-400 flex-shrink-0" />
                        ) : (
                          <ListChecks className="w-3.5 h-3.5 text-purple-400 flex-shrink-0" />
                        )}
                        <span>{cardInfo.heading}</span>
                      </div>
                      {cardInfo.badge && (
                        <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-200 border border-purple-400/30 whitespace-nowrap">
                          {cardInfo.badge}
                        </span>
                      )}
                    </div>
                  )}

                  {isUser ? (
                    <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                  ) : (
                    <MarkdownMessage text={msg.text} />
                  )}

                  <div
                    className={`text-[9px] mt-1.5 font-mono flex items-center justify-end gap-1 ${
                      isUser ? 'text-purple-100/75' : 'text-slate-400'
                    }`}
                  >
                    <span>
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </span>
                  </div>
                </div>

                {isUser && (
                  <div className="w-7 h-7 rounded-lg bg-slate-800 border border-white/10 flex items-center justify-center text-slate-300 flex-shrink-0 mt-0.5">
                    <User className="w-3.5 h-3.5" />
                  </div>
                )}
              </div>
            );
          })
        )}

        {isLoading && streamingText && streamingText.length > 0 ? (
          <div className="flex gap-2.5 justify-start animate-reply-in group">
            <div
              className={`w-7 h-7 rounded-lg bg-gradient-to-tr ${activeIdentity.avatarGradient} p-0.5 flex-shrink-0 mt-0.5`}
            >
              <div className="w-full h-full bg-[#0a0d16] rounded-[6px] flex items-center justify-center">
                <Sparkles
                  className={`w-3.5 h-3.5 animate-pulse ${
                    settings.activeIdentity === 'female' ? 'text-rose-400' : 'text-purple-400'
                  }`}
                />
              </div>
            </div>
            <div className="max-w-[86%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed bg-[#111625] text-slate-200 border border-purple-500/30 rounded-bl-xs shadow-md">
              <div className="text-[10px] font-semibold text-slate-400 mb-1.5 flex items-center gap-1.5">
                <span className="text-purple-300">{activeIdentity.name}</span>
                <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-ping" />
              </div>
              <MarkdownMessage text={streamingText} isStreaming />
            </div>
          </div>
        ) : isLoading ? (
          <div className="flex gap-2.5 items-center">
            <div
              className={`w-7 h-7 rounded-lg bg-gradient-to-tr ${activeIdentity.avatarGradient} p-0.5 flex-shrink-0 animate-pulse`}
            >
              <div className="w-full h-full bg-[#0a0d16] rounded-[6px] flex items-center justify-center">
                <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              </div>
            </div>
            <div className="bg-[#111625] border border-white/5 rounded-2xl rounded-bl-xs px-4 py-2.5 text-xs text-slate-400 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce"></span>
              <span
                className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce"
                style={{ animationDelay: '0.15s' }}
              ></span>
              <span
                className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-bounce"
                style={{ animationDelay: '0.3s' }}
              ></span>
              <span className="text-[11px] ml-1">{activeIdentity.name} is thinking...</span>
            </div>
          </div>
        ) : null}

        <div ref={messagesEndRef} />
      </div>

      {apiErrorBanner && (
        <div className="mx-3 mb-2 p-2.5 rounded-xl bg-rose-950/90 border border-rose-500/40 text-rose-200 text-[11px] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
            <span>{apiErrorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setApiErrorBanner(null)}
            className="text-rose-300 hover:text-white text-xs font-bold px-1"
          >
            ✕
          </button>
        </div>
      )}

      <SmartActionBanner
        action={pendingAction}
        onDismiss={() => setPendingAction(null)}
        onExecuted={(statusMessage) => {
          const noteMsg: ChatMessage = {
            id: `chat-ai-${Date.now() + 2}`,
            conversation_type: 'text',
            sender: 'assistant',
            text: statusMessage,
            timestamp: Date.now(),
            voiceIdentity: settings.activeIdentity,
            personality: settings.activePersonality
          };
          saveChatMessage(noteMsg);
          setMessages(prev => [...prev, noteMsg]);
        }}
      />

      {/* Multi-Line Auto-Growing Input Field Area */}
      <form
        onSubmit={handleSendMessage}
        className="p-3 bg-[#0a0d16] border-t border-white/10 flex items-end gap-2 select-none"
      >
        <textarea
          ref={textareaRef}
          rows={1}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              handleSendMessage();
            }
          }}
          placeholder={`Type message to ${activeIdentity.name}...`}
          className="flex-1 min-w-0 bg-[#121624] text-slate-100 placeholder-slate-400 text-xs leading-[18px] px-4 py-2.5 rounded-2xl border border-white/10 focus:outline-none focus:border-cyan-500 transition-colors resize-none"
        />

        {isLoading && (
          <button
            type="button"
            onClick={handleStopStreaming}
            className="flex-shrink-0 p-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold transition-all shadow-md"
            title="Stop Response"
          >
            <Square className="w-4 h-4 fill-current" />
          </button>
        )}

        <button
          type="submit"
          disabled={!inputText.trim()}
          className={`flex-shrink-0 p-2.5 rounded-2xl text-white font-bold transition-all shadow-md ${
            inputText.trim()
              ? 'bg-gradient-to-r from-cyan-500 to-blue-600 hover:opacity-95 shadow-cyan-600/30'
              : 'bg-white/10 text-slate-400 cursor-not-allowed'
          }`}
          title="Send Text Message"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>

      {/* Confirmation Dialog to Clear Text History */}
      {showClearConfirm && (
        <div className="absolute inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-[#0f1422] border border-white/10 rounded-3xl p-5 max-w-xs w-full text-center shadow-2xl">
            <div className="w-10 h-10 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center mx-auto mb-3">
              <AlertCircle className="w-5 h-5" />
            </div>
            <h4 className="font-bold text-white text-sm">Clear Text Chat History?</h4>
            <p className="text-xs text-slate-400 mt-1.5">
              This will permanently delete typed conversations. Your Voice History remains untouched.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => setShowClearConfirm(false)}
                className="flex-1 py-2 rounded-xl bg-white/10 text-xs text-slate-300 font-semibold hover:bg-white/15"
              >
                Cancel
              </button>
              <button
                onClick={handleClearHistory}
                className="flex-1 py-2 rounded-xl bg-red-600 text-xs text-white font-bold hover:bg-red-700 shadow-lg shadow-red-700/30"
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
