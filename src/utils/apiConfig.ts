import { AppSettings, EmotionStyleId, GfIntensity, PersonalityId, RecognitionLanguage, SearchSourceItem, UserMemory, VoiceIdentity } from '../types';
import { generateIntelligentAnswer } from './aiEngine';
import { classifyRealtimeSearchIntent } from './searchIntent';
import { getAppSettings } from './storage';
import {
  MAX_NEWS_RSS_RESULTS,
  buildNewsFeedErrorMessage,
  buildNoMatchingNewsMessage,
  buildStrictNewsRssSystemInstruction
} from './newsRss';
import { fetchGoogleNewsRssClient } from './newsRssClient';
import { getNativeZuzuPlugin } from './permission';
import {
  buildCrossModeContextHint,
  buildUnifiedSystemInstruction,
  detectExplicitLanguageSwitch,
  detectMessageLanguage,
  parseEmotionTaggedResponse,
  resolveSupportedLanguageInfo,
  setSessionLanguageOverride
} from './conversationEngine';

import {
  INTERACTIVE_MAX_BACKOFF_RETRIES,
  classifyGeminiError,
  computeExponentialBackoffMs,
  formatLocalizedGeminiError,
  trimConversationHistoryForTokenBudget,
  type GeminiPipelineSource,
  type GeminiQuotaScope
} from './geminiQuota';
import { recordRequestDiagnostics } from './voiceDiagnostics';

/**
 * Centralized Google Gemini API client, streaming SSE pipeline, real-time search grounding,
 * timeout safety, and Android APK routing for Zuzu AI.
 */

// Current Application Build Version (Keep synchronized across Gradle, Server, UI & CI)
export const APP_VERSION = '3.8.0';
export const APP_VERSION_CODE = 380;

// Centralized free Gemini Model Configuration (never hardcoded in UI components; zero paid or deprecated models)
const GEMINI_CHAT_CANDIDATES = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite'
] as const;
const GEMINI_TEXT_CANDIDATES = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite'
] as const;
export const GEMINI_TTS_CANDIDATES = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'] as const;
export const GEMINI_LIVE_CANDIDATES = ['gemini-4-live'] as const;
const GEMINI_TRANSCRIBE_CANDIDATES = ['gemini-3.5-transcribe', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
const GEMINI_IMAGE_CANDIDATES = ['gemini-3.1-flash-lite-image', 'gemini-nano-banana-2.1'] as const;

function isModelMissingError(rawMsg: string, status?: number): boolean {
  if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(rawMsg)) return false;
  if (status === 404) return true;
  return /404|NOT_FOUND|not found|not supported|unknown model|invalid model|model.*not available|thinking/i.test(rawMsg);
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new DOMException('Request cancelled', 'AbortError'));
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Request cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// Deployed Cloud Run Production Backend URL for Android APK
export const DEFAULT_REMOTE_BACKEND_URL = 'https://ais-pre-requvmmuycwborvooarj55-817905745905.asia-east1.run.app';

export function getApiBaseUrl(): string {
  if (typeof window === 'undefined') {
    return '';
  }

  const customUrl = localStorage.getItem('zuzu_custom_server_url')?.trim();
  if (customUrl && customUrl.startsWith('http')) {
    return customUrl.replace(/\/+$/, '');
  }

  const cap = (window as any).Capacitor;
  const isCapacitor =
    Boolean(cap?.isNativePlatform?.()) ||
    window.location.protocol === 'capacitor:' ||
    window.location.protocol === 'ionic:' ||
    (window.location.hostname === 'localhost' && window.location.port !== '3000' && window.location.port !== '5173');

  if (isCapacitor) {
    return DEFAULT_REMOTE_BACKEND_URL;
  }

  return '';
}

/**
 * On the standalone APK with the user's own Gemini key and no custom server set, the default
 * cloud backend is slow or unreachable, and waiting for it adds a long delay to every reply.
 * In that case go straight to Gemini.
 */
export function shouldSkipBackend(hasOwnKey: boolean): boolean {
  if (!hasOwnKey) return false;
  try {
    return getApiBaseUrl() === DEFAULT_REMOTE_BACKEND_URL;
  } catch {
    return false;
  }
}

export function getLiveWebSocketUrl(): string {
  if (typeof window === 'undefined') return '';
  const baseUrl = getApiBaseUrl();
  if (baseUrl) {
    const wsBase = baseUrl.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    return `${wsBase}/api/live`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/live`;
}

function sanitizeErrorText(raw: string): string {
  return String(raw || '')
    .replace(/AIza[0-9A-Za-z-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]');
}

/**
 * Fetch wrapper enforcing strict AbortController timeouts and optional caller cancellation.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 15000,
  externalSignal?: AbortSignal
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw new DOMException('Request cancelled', 'AbortError');
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      if (timedOut) {
        throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s. Please check your internet connection.`);
      }
      throw err;
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function apiFetch(
  endpoint: string,
  options: RequestInit = {},
  timeoutMs = 15000,
  externalSignal?: AbortSignal
): Promise<Response> {
  const baseUrl = getApiBaseUrl();
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const fullUrl = baseUrl ? `${baseUrl}${cleanEndpoint}` : cleanEndpoint;

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  return fetchWithTimeout(
    fullUrl,
    {
      ...options,
      headers
    },
    timeoutMs,
    externalSignal
  );
}

export function formatGeminiFriendlyError(
  rawMessage: string,
  status?: number,
  opts?: { isBengali?: boolean; source?: GeminiPipelineSource; retryAfterHeader?: string | null }
): string {
  const classified = classifyGeminiError({
    errorOrMessage: rawMessage,
    httpStatus: status,
    retryAfterHeader: opts?.retryAfterHeader,
    source: opts?.source
  });
  return formatLocalizedGeminiError(classified, Boolean(opts?.isBengali));
}

export async function validateGeminiKeyDirectly(apiKey: string): Promise<{
  success: boolean;
  message: string;
  latencyMs?: number;
}> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return { success: false, message: 'Please enter a Gemini API key.' };
  }

  const startTime = Date.now();
  try {
    // Perform real lightweight generation check first using header auth (never ?key= in URL)
    const testModel = GEMINI_TEXT_CANDIDATES[0];
    const genUrl = `https://generativelanguage.googleapis.com/v1beta/models/${testModel}:generateContent`;
    const genBody: any = {
      contents: [{ role: 'user', parts: [{ text: 'OK' }] }]
    };
    const genRes = await fetchWithTimeout(
      genUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': trimmed
        },
        body: JSON.stringify(genBody)
      },
      10000
    );

    const latencyMs = Date.now() - startTime;
    if (genRes.ok) {
      return {
        success: true,
        latencyMs,
        message: `Connected (${latencyMs}ms)`
      };
    }

    const genErr = await genRes.json().catch(() => ({}));
    const rawMsg = genErr?.error?.message || `HTTP ${genRes.status}`;

    // Never fall back to GET /models to pretend the API is "Connected" when text/voice generation failed
    return {
      success: false,
      latencyMs,
      message: formatGeminiFriendlyError(rawMsg, genRes.status)
    };
  } catch (netErr: any) {
    return {
      success: false,
      message: formatGeminiFriendlyError(netErr?.message || 'Network unreachable')
    };
  }
}

export async function validateGeminiApiKey(apiKey: string): Promise<{
  success: boolean;
  latencyMs?: number;
  message: string;
  error?: string;
}> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return { success: false, message: 'Gemini API key is required.' };
  }

  // Try backend test endpoint first (keeps proxy parity on Cloud Run) unless standalone direct mode
  if (!shouldSkipBackend(Boolean(trimmed))) {
    try {
      const res = await apiFetch(
        '/api/test-provider',
        {
          method: 'POST',
          body: JSON.stringify({ apiKey: trimmed, customGeminiKey: trimmed })
        },
        10000
      );

      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const data = await res.json();
        if (res.ok && data.success) {
          return {
            success: true,
            latencyMs: data.latencyMs,
            message: data.message || `Connected (${data.latencyMs || 120}ms)`
          };
        }
        if (data?.error && res.status >= 400 && res.status < 500) {
          return {
            success: false,
            message: formatGeminiFriendlyError(String(data.error), res.status)
          };
        }
      }
    } catch {
      // Backend unreachable; fall through to direct Google Gemini validation
    }
  }

  return validateGeminiKeyDirectly(trimmed);
}

export interface GeminiLatencyAndConnectionReport {
  success: boolean;
  testedAt: number;
  authLatencyMs: number | null;
  textFirstTokenMs: number | null;
  textTotalMs: number | null;
  textModel?: string;
  ttsLatencyMs: number | null;
  ttsModel?: string;
  voiceName: string;
  liveApiOk: boolean;
  liveLatencyMs: number | null;
  liveModel?: string;
  summary: string;
  error?: string;
}

export async function runGeminiLatencyAndConnectionTest(params: {
  apiKey: string;
  voiceName?: string;
  voiceIdentity?: VoiceIdentity;
}): Promise<GeminiLatencyAndConnectionReport> {
  const cleanKey = (params.apiKey || '').trim();
  const activeVoice =
    (params.voiceName || '').split(/[\s(]/)[0] ||
    (params.voiceIdentity === 'female' ? 'Kore' : 'Fenrir');

  if (!cleanKey) {
    return {
      success: false,
      testedAt: Date.now(),
      authLatencyMs: null,
      textFirstTokenMs: null,
      textTotalMs: null,
      ttsLatencyMs: null,
      voiceName: activeVoice,
      liveApiOk: false,
      liveLatencyMs: null,
      summary: 'Please enter a Gemini API key before running the latency test.',
      error: 'Gemini API key is required.'
    };
  }

  if (!shouldSkipBackend(true)) {
    try {
      const res = await apiFetch(
        '/api/latency-test',
        {
          method: 'POST',
          body: JSON.stringify({
            apiKey: cleanKey,
            voiceName: activeVoice,
            voiceIdentity: params.voiceIdentity || 'male'
          })
        },
        25000
      );
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const data = await res.json();
        return {
          success: Boolean(data.success),
          testedAt: Date.now(),
          authLatencyMs: typeof data.authLatencyMs === 'number' ? data.authLatencyMs : null,
          textFirstTokenMs: typeof data.textFirstTokenMs === 'number' ? data.textFirstTokenMs : null,
          textTotalMs: typeof data.textTotalMs === 'number' ? data.textTotalMs : null,
          textModel: data.textModel,
          ttsLatencyMs: typeof data.ttsLatencyMs === 'number' ? data.ttsLatencyMs : null,
          ttsModel: data.ttsModel,
          voiceName: data.voiceName || activeVoice,
          liveApiOk: Boolean(data.liveApiOk),
          liveLatencyMs: typeof data.liveLatencyMs === 'number' ? data.liveLatencyMs : null,
          liveModel: data.liveModel,
          summary: String(data.summary || data.message || data.error || 'Latency test complete.'),
          error: data.error
        };
      }
    } catch {
      // Fall through to direct Google Gemini benchmark for standalone APK
    }
  }

  // Direct standalone benchmark using x-goog-api-key headers
  const authStart = Date.now();
  let authLatencyMs: number | null = null;
  let textFirstTokenMs: number | null = null;
  let textTotalMs: number | null = null;
  let ttsLatencyMs: number | null = null;
  let liveLatencyMs: number | null = null;
  let liveApiOk = false;
  let liveModelFound: string | undefined;

  try {
    const modelsRes = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/models',
      { method: 'GET', headers: { 'x-goog-api-key': cleanKey } },
      8000
    );
    authLatencyMs = Date.now() - authStart;
    if (!modelsRes.ok) {
      const errJson = await modelsRes.json().catch(() => ({}));
      const msg = formatGeminiFriendlyError(errJson?.error?.message || `HTTP ${modelsRes.status}`, modelsRes.status);
      return {
        success: false,
        testedAt: Date.now(),
        authLatencyMs,
        textFirstTokenMs: null,
        textTotalMs: null,
        ttsLatencyMs: null,
        voiceName: activeVoice,
        liveApiOk: false,
        liveLatencyMs: null,
        summary: msg,
        error: msg
      };
    }

    const modelsJson = await modelsRes.json().catch(() => ({}));
    const catalogNames: string[] = Array.isArray(modelsJson?.models)
      ? modelsJson.models.map((m: any) => String(m?.name || '').replace(/^models\//, ''))
      : [];

    // 2. Real text streaming test
    const textModel = GEMINI_TEXT_CANDIDATES[0];
    const textStart = Date.now();
    const streamRes = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(textModel)}:streamGenerateContent?alt=sse`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Reply with a single word: Ready.' }] }]
        })
      },
      10000
    );

    if (!streamRes.ok) {
      const errJson = await streamRes.json().catch(() => ({}));
      const msg = formatGeminiFriendlyError(errJson?.error?.message || `HTTP ${streamRes.status}`, streamRes.status);
      return {
        success: false,
        testedAt: Date.now(),
        authLatencyMs,
        textFirstTokenMs: null,
        textTotalMs: null,
        textModel,
        ttsLatencyMs: null,
        voiceName: activeVoice,
        liveApiOk: false,
        liveLatencyMs: null,
        summary: msg,
        error: msg
      };
    }

    if (streamRes.body) {
      const reader = streamRes.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const decoded = decoder.decode(value, { stream: true });
          if (textFirstTokenMs === null && /"text"\s*:/.test(decoded)) {
            textFirstTokenMs = Date.now() - textStart;
          }
        }
      }
    }
    textTotalMs = Date.now() - textStart;
    if (textFirstTokenMs === null) textFirstTokenMs = textTotalMs;

    // 3. Real TTS synthesis check using active selected voice
    const ttsStart = Date.now();
    const ttsRes = await directGeminiSpeechGenerateDetailed({
      apiKey: cleanKey,
      text: 'Voice connection ready.',
      voiceName: activeVoice
    });
    if (ttsRes.blob && ttsRes.blob.size > 0) {
      ttsLatencyMs = Date.now() - ttsStart;
    }

    // 4. Live API availability check against verified Live models
    const liveStart = Date.now();
    liveModelFound = GEMINI_LIVE_CANDIDATES.find((candidate) => catalogNames.includes(candidate));
    if (liveModelFound) {
      const liveMetaRes = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(liveModelFound)}`,
        { method: 'GET', headers: { 'x-goog-api-key': cleanKey } },
        6000
      );
      if (liveMetaRes.ok) {
        liveApiOk = true;
        liveLatencyMs = Date.now() - liveStart;
      }
    }

    const ttsPart = ttsLatencyMs !== null ? `Voice (${activeVoice}): ${ttsLatencyMs}ms` : `Voice (${activeVoice}): unavailable`;
    const livePart = liveApiOk ? `Live API (${liveModelFound}): ready (${liveLatencyMs}ms)` : 'Live API: unavailable';
    return {
      success: Boolean(ttsLatencyMs !== null),
      testedAt: Date.now(),
      authLatencyMs,
      textFirstTokenMs,
      textTotalMs,
      textModel,
      ttsLatencyMs,
      ttsModel: GEMINI_TTS_CANDIDATES[0],
      voiceName: activeVoice,
      liveApiOk,
      liveLatencyMs,
      liveModel: liveModelFound,
      summary: `Auth ${authLatencyMs}ms • First token ${textFirstTokenMs}ms • Text ${textTotalMs}ms • ${ttsPart} • ${livePart}`,
      error: ttsLatencyMs === null ? ttsRes.error : undefined
    };
  } catch (err: any) {
    const msg = formatGeminiFriendlyError(err?.message || 'Latency test failed');
    return {
      success: false,
      testedAt: Date.now(),
      authLatencyMs,
      textFirstTokenMs,
      textTotalMs,
      ttsLatencyMs,
      voiceName: activeVoice,
      liveApiOk,
      liveLatencyMs,
      liveModel: liveModelFound,
      summary: msg,
      error: msg
    };
  }
}

function buildSystemInstruction(
  settings: AppSettings,
  memories: UserMemory[],
  isVoiceMode: boolean,
  latestUserMsg = '',
  contextMode?: 'text' | 'voice' | 'dashboard',
  isScreenSharing = false
): string {
  const detectedLang = detectMessageLanguage(latestUserMsg, settings.recognitionLanguage);
  const base = buildUnifiedSystemInstruction({
    personality: settings.activePersonality,
    gfIntensity: settings.gfIntensity || 'sweet',
    voiceIdentity: settings.activeIdentity,
    customPersonalityPrompt: settings.customPersonalityPrompt || '',
    isVoiceMode,
    memories: settings.memoryEnabled ? memories : [],
    userNickname: settings.userNickname || 'Rasel',
    assistantNickname: settings.assistantNickname || 'Zuzu',
    recognitionLanguage: settings.recognitionLanguage,
    detectedLanguage: detectedLang,
    isScreenSharing
  });
  const modeForBridge = contextMode || (isVoiceMode ? 'voice' : 'text');
  return `${base}${buildCrossModeContextHint(modeForBridge, 3, latestUserMsg ? [latestUserMsg] : [], settings.activePersonality)}`;
}

type GeminiRestPart = { text?: string; inlineData?: { mimeType: string; data: string } };

function formatMessagesForGeminiRest(
  messages: Array<{ sender: 'user' | 'assistant' | 'model'; text: string }>,
  screenFrameBase64?: string
): Array<{ role: 'user' | 'model'; parts: GeminiRestPart[] }> {
  // Trim conversation history strictly within token/character budget while keeping latest turn intact
  const recentMessages = trimConversationHistoryForTokenBudget(
    messages.filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0),
    { maxMessages: 8, maxTotalChars: 4800, maxOlderMessageChars: 460 }
  );
  const contents: Array<{ role: 'user' | 'model'; parts: GeminiRestPart[] }> = [];
  for (const msg of recentMessages) {
    const text = (msg?.text || '').trim();
    if (!text) continue;
    const role: 'user' | 'model' = msg.sender === 'assistant' || msg.sender === 'model' ? 'model' : 'user';
    if (contents.length > 0 && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts[0].text = `${contents[contents.length - 1].parts[0].text || ''}\n${text}`;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  while (contents.length > 1 && contents[0].role !== 'user') {
    contents.shift();
  }
  if (contents.length > 0 && contents[0].role !== 'user') {
    contents.unshift({ role: 'user', parts: [{ text: 'Hello' }] });
  }
  const finalContents = contents.length > 0 ? contents : [{ role: 'user' as const, parts: [{ text: 'Hello' }] }];
  const cleanFrame = typeof screenFrameBase64 === 'string'
    ? screenFrameBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim()
    : '';
  if (cleanFrame) {
    for (let i = finalContents.length - 1; i >= 0; i--) {
      if (finalContents[i].role === 'user') {
        finalContents[i].parts = [
          { inlineData: { mimeType: 'image/jpeg', data: cleanFrame } },
          ...finalContents[i].parts
        ];
        break;
      }
    }
  }
  return finalContents;
}

function extractSourcesFromRestCandidate(parsed: any): SearchSourceItem[] {
  const chunks = parsed?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const out: SearchSourceItem[] = [];
  for (const ch of chunks) {
    const uri = ch?.web?.uri;
    const rawTitle = ch?.web?.title;
    if (typeof uri === 'string' && /^https?:\/\//i.test(uri)) {
      let host = 'Web Source';
      try {
        host = new URL(uri).hostname.replace(/^www\./, '');
      } catch {}
      const cleanTitle = typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : host;
      let sourceName = host;
      if (
        host.includes('vertexaisearch.cloud.google.com') ||
        host === 'google.com' ||
        host === 'news.google.com'
      ) {
        const dashParts = cleanTitle.split(/\s+[-|—]\s+/);
        sourceName =
          dashParts.length > 1
            ? dashParts[dashParts.length - 1].trim().slice(0, 48)
            : cleanTitle.replace(/^www\./, '').slice(0, 48);
      }
      out.push({
        title: cleanTitle,
        url: uri,
        sourceName
      });
    }
  }
  return out;
}

function dedupeSources(sources: SearchSourceItem[]): SearchSourceItem[] {
  const seen = new Set<string>();
  const out: SearchSourceItem[] = [];
  for (const s of sources) {
    if (!s?.url || seen.has(s.url)) continue;
    seen.add(s.url);
    out.push(s);
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * Direct Multi-Turn Gemini REST SSE Streaming call (critical for standalone Android APK & fast progressive UI)
 */
let lastDirectModel = '';

function recordChatTiming(info: { model: string; firstMs: number; totalMs: number; search: boolean; skippedBackend: boolean }): void {
  try {
    localStorage.setItem('zuzu_last_chat_timing', JSON.stringify({ ...info, at: Date.now() }));
  } catch {}
}

async function directGeminiStreamContent(params: {
  apiKey: string;
  messages: Array<{ sender: 'user' | 'assistant' | 'model'; text: string }>;
  systemInstruction: string;
  screenFrameBase64?: string;
  enableGoogleSearch?: boolean;
  strictNewsItems?: SearchSourceItem[];
  isBengali?: boolean;
  isVoiceMode?: boolean;
  asksAboutSports?: boolean;
  contextMode?: 'text' | 'voice' | 'dashboard';
  signal?: AbortSignal;
  onResponse?: (apiResponseAt: number) => void;
  onDelta?: (accumulatedText: string, delta: string) => void;
}): Promise<{
  text: string;
  isCloudAI: boolean;
  sources?: SearchSourceItem[];
  diag?: {
    model: string;
    requestStartAt: number;
    apiResponseAt: number;
    firstTokenAt?: number;
    totalGenerationMs: number;
    retries: number;
    backoffMs: number;
  };
}> {
  const cleanKey = params.apiKey.trim();
  const contents = formatMessagesForGeminiRest(params.messages, params.screenFrameBase64);
  const isBn = Boolean(params.isBengali);
  const reqSource: GeminiPipelineSource = params.isVoiceMode ? 'voice_llm' : 'chat';
  const diagMode =
    params.contextMode === 'dashboard'
      ? 'dashboard_inline'
      : params.isVoiceMode
      ? 'voice_view'
      : 'text_chat';
  let lastErrorMsg = isBn
    ? 'Google Gemini অনুরোধটি সম্পন্ন করা যায়নি।'
    : 'Google Gemini request failed.';
  let lastQuotaScope: GeminiQuotaScope | undefined;
  let lastStatus: number | undefined;

  const hasStrictNews = Array.isArray(params.strictNewsItems) && params.strictNewsItems.length > 0;
  const strictTop8 = hasStrictNews ? params.strictNewsItems!.slice(0, MAX_NEWS_RSS_RESULTS) : [];
  const enableSearchTool = Boolean(params.enableGoogleSearch && !hasStrictNews);

  let sysInst = params.systemInstruction;
  if (hasStrictNews) {
    sysInst += buildStrictNewsRssSystemInstruction(
      strictTop8,
      isBn,
      Boolean(params.asksAboutSports)
    );
  } else if (enableSearchTool) {
    sysInst += `\n\nREAL-TIME GOOGLE SEARCH GROUNDING ENABLED:\n- Use verified live Google Search results (supporting both English and Bengali queries) to answer the user's exact question accurately.\n- Mention source names naturally in the text when relevant, without outputting URLs or link lists.\n- Never fabricate publication timestamps, headlines, or URLs.`;
  }

  const modelCandidates = params.isVoiceMode ? GEMINI_TEXT_CANDIDATES : GEMINI_CHAT_CANDIDATES;
  const requestStartAt = Date.now();
  let apiResponseAt = 0;
  let firstTokenAt = 0;
  let totalRetries = 0;
  let totalBackoffMs = 0;
  let fallbackSwitches = 0;

  for (let i = 0; i < modelCandidates.length; i++) {
    const modelId = modelCandidates[i];
    const hasMore = i < modelCandidates.length - 1 && fallbackSwitches < 2;
    const maxRetriesForModel = i === 0 ? INTERACTIVE_MAX_BACKOFF_RETRIES : 0;

    for (let attempt = 0; attempt <= maxRetriesForModel; attempt++) {
      if (params.signal?.aborted) {
        throw new DOMException('Request cancelled', 'AbortError');
      }

      lastDirectModel = modelId;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;
      const body: any = {
        contents,
        systemInstruction: { parts: [{ text: sysInst }] }
      };
      if (enableSearchTool) {
        body.tools = [{ googleSearch: {} }];
      }
      if (modelId.startsWith('gemini-4')) {
        body.generationConfig = {
          thinkingConfig: { thinkingLevel: 'LOW' }
        };
      }

      let res: Response;
      try {
        res = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': cleanKey
            },
            body: JSON.stringify(body)
          },
          params.enableGoogleSearch ? 15000 : 10000,
          params.signal
        );
        apiResponseAt = Date.now();
        params.onResponse?.(apiResponseAt);
      } catch (netErr: any) {
        if (netErr?.name === 'AbortError' && params.signal?.aborted) {
          throw netErr;
        }
        const classifiedNet = classifyGeminiError({
          errorOrMessage: netErr?.message || 'Network timeout reaching Google Gemini',
          source: reqSource
        });
        lastErrorMsg = formatLocalizedGeminiError(classifiedNet, isBn);
        lastQuotaScope = classifiedNet.quotaScope;
        lastStatus = classifiedNet.status;
        if (hasMore) {
          fallbackSwitches += 1;
          break;
        }
        recordRequestDiagnostics({
          id: `req-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
          mode: diagMode,
          source: reqSource,
          requestStartAt,
          apiResponseAt: apiResponseAt || undefined,
          completedAt: Date.now(),
          totalGenerationMs: Date.now() - requestStartAt,
          retries: totalRetries,
          backoffMs: totalBackoffMs,
          modelUsed: modelId,
          httpStatus: lastStatus,
          quotaScope: lastQuotaScope,
          error: lastErrorMsg
        });
        throw new Error(lastErrorMsg);
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        const classified = classifyGeminiError({
          errorOrMessage: errJson?.error ? { ...errJson.error, status: res.status } : `HTTP ${res.status}`,
          httpStatus: res.status,
          retryAfterHeader: res.headers.get('retry-after'),
          source: reqSource
        });
        lastErrorMsg = formatLocalizedGeminiError(classified, isBn);
        lastQuotaScope = classified.quotaScope;
        lastStatus = classified.status;

        if (
          classified.quotaScope === 'auth' ||
          classified.quotaScope === 'daily_rpd' ||
          classified.quotaScope === 'zero_limit_or_billing'
        ) {
          recordRequestDiagnostics({
            id: `req-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
            mode: diagMode,
            source: reqSource,
            requestStartAt,
            apiResponseAt,
            completedAt: Date.now(),
            totalGenerationMs: Date.now() - requestStartAt,
            retries: totalRetries,
            backoffMs: totalBackoffMs,
            modelUsed: modelId,
            httpStatus: lastStatus,
            quotaScope: lastQuotaScope,
            error: lastErrorMsg
          });
          throw new Error(lastErrorMsg);
        }

        if (isModelMissingError(classified.rawSanitized, res.status)) {
          fallbackSwitches += 1;
          break;
        }
        if (attempt < maxRetriesForModel && classified.retryable) {
          const backoff = computeExponentialBackoffMs({
            attempt,
            retryAfterMs: classified.retryAfterMs,
            baseDelayMs: 900,
            maxWaitMs: 6500
          });
          if (!backoff.shouldWait) {
            recordRequestDiagnostics({
              id: `req-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
              mode: diagMode,
              source: reqSource,
              requestStartAt,
              apiResponseAt,
              completedAt: Date.now(),
              totalGenerationMs: Date.now() - requestStartAt,
              retries: totalRetries,
              backoffMs: totalBackoffMs,
              modelUsed: modelId,
              httpStatus: lastStatus,
              quotaScope: lastQuotaScope,
              error: lastErrorMsg
            });
            throw new Error(lastErrorMsg);
          }
          totalRetries += 1;
          totalBackoffMs += backoff.waitMs;
          await sleepWithAbort(backoff.waitMs, params.signal);
          continue;
        }
        if (hasMore && classified.canSwitchModel) {
          fallbackSwitches += 1;
          break;
        }
        recordRequestDiagnostics({
          id: `req-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
          mode: diagMode,
          source: reqSource,
          requestStartAt,
          apiResponseAt,
          completedAt: Date.now(),
          totalGenerationMs: Date.now() - requestStartAt,
          retries: totalRetries,
          backoffMs: totalBackoffMs,
          modelUsed: modelId,
          httpStatus: lastStatus,
          quotaScope: lastQuotaScope,
          error: lastErrorMsg
        });
        throw new Error(lastErrorMsg);
      }

      const collectedSources: SearchSourceItem[] = [];
      const reader = res.body?.getReader();
      if (!reader) {
        const jsonText = await res.text();
        let assembled = '';
        for (const line of jsonText.split('\n')) {
          const trimmedLine = line.trim();
          if (!trimmedLine.startsWith('data:')) continue;
          const jsonPart = trimmedLine.slice(5).trim();
          if (!jsonPart || jsonPart === '[DONE]') continue;
          try {
            const parsed = JSON.parse(jsonPart);
            const chunkText = (parsed?.candidates?.[0]?.content?.parts || []).map((p: any) => p?.text || '').join('');
            if (chunkText) {
              if (!firstTokenAt) firstTokenAt = Date.now();
              assembled += chunkText;
              params.onDelta?.(assembled, chunkText);
            }
            collectedSources.push(...extractSourcesFromRestCandidate(parsed));
          } catch {}
        }
        if (assembled.trim()) {
          const doneAt = Date.now();
          recordRequestDiagnostics({
            id: `req-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
            mode: diagMode,
            source: reqSource,
            requestStartAt,
            apiResponseAt,
            firstTokenAt: firstTokenAt || doneAt,
            completedAt: doneAt,
            totalGenerationMs: doneAt - requestStartAt,
            retries: totalRetries,
            backoffMs: totalBackoffMs,
            modelUsed: modelId,
            httpStatus: 200
          });
          return {
            text: assembled.trim(),
            isCloudAI: true,
            sources: hasStrictNews ? strictTop8 : dedupeSources(collectedSources),
            diag: {
              model: modelId,
              requestStartAt,
              apiResponseAt,
              firstTokenAt: firstTokenAt || doneAt,
              totalGenerationMs: doneAt - requestStartAt,
              retries: totalRetries,
              backoffMs: totalBackoffMs
            }
          };
        }
        lastErrorMsg = 'Gemini returned an empty response. Please try again.';
        break;
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmedLine = line.trim();
          if (!trimmedLine.startsWith('data:')) continue;
          const payload = trimmedLine.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload);
            const chunkText = (parsed?.candidates?.[0]?.content?.parts || []).map((p: any) => p?.text || '').join('');
            if (chunkText) {
              if (!firstTokenAt) firstTokenAt = Date.now();
              accumulated += chunkText;
              params.onDelta?.(accumulated, chunkText);
            }
            if (enableSearchTool) {
              collectedSources.push(...extractSourcesFromRestCandidate(parsed));
            }
          } catch {}
        }
      }

      if (accumulated.trim()) {
        const doneAt = Date.now();
        recordRequestDiagnostics({
          id: `req-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
          mode: diagMode,
          source: reqSource,
          requestStartAt,
          apiResponseAt,
          firstTokenAt: firstTokenAt || doneAt,
          completedAt: doneAt,
          totalGenerationMs: doneAt - requestStartAt,
          retries: totalRetries,
          backoffMs: totalBackoffMs,
          modelUsed: modelId,
          httpStatus: 200
        });
        return {
          text: accumulated.trim(),
          isCloudAI: true,
          sources: hasStrictNews ? strictTop8 : dedupeSources(collectedSources),
          diag: {
            model: modelId,
            requestStartAt,
            apiResponseAt,
            firstTokenAt: firstTokenAt || doneAt,
            totalGenerationMs: doneAt - requestStartAt,
            retries: totalRetries,
            backoffMs: totalBackoffMs
          }
        };
      }
      lastErrorMsg = 'Gemini returned an empty response. Please try again.';
      break;
    }
  }

  recordRequestDiagnostics({
    id: `req-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
    mode: diagMode,
    source: reqSource,
    requestStartAt,
    apiResponseAt: apiResponseAt || undefined,
    completedAt: Date.now(),
    totalGenerationMs: Date.now() - requestStartAt,
    retries: totalRetries,
    backoffMs: totalBackoffMs,
    modelUsed: lastDirectModel || undefined,
    httpStatus: lastStatus,
    quotaScope: lastQuotaScope,
    error: lastErrorMsg
  });
  throw new Error(lastErrorMsg);
}

/**
 * Direct Gemini Vision REST call for Screen Assistant & Photo Captioning in standalone APK
 */
export async function directGeminiVisionAnalyze(
  apiKey: string,
  imageBase64: string,
  prompt: string,
  mimeType = 'image/jpeg'
): Promise<{ text: string }> {
  const cleanKey = apiKey.trim();
  const base64Data = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');

  let lastErr = 'Gemini vision analysis failed.';
  for (const modelId of GEMINI_TEXT_CANDIDATES) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
    const body: any = {
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType, data: base64Data } },
            { text: prompt }
          ]
        }
      ]
    };
    if (modelId.startsWith('gemini-4')) {
      body.generationConfig = { thinkingConfig: { thinkingLevel: 'LOW' } };
    }

    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey
        },
        body: JSON.stringify(body)
      },
      15000
    );

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const rawMsg = errJson?.error?.message || `Google Gemini API error (${res.status})`;
      lastErr = formatGeminiFriendlyError(rawMsg, res.status);
      if (
        res.status === 404 ||
        res.status === 503 ||
        /NOT_FOUND|not found|thinking|UNAVAILABLE|high demand|overloaded/i.test(rawMsg)
      ) {
        continue;
      }
      throw new Error(lastErr);
    }

    const data = await res.json();
    const text = (data?.candidates?.[0]?.content?.parts || []).map((p: any) => p?.text || '').join('').trim();
    if (text) {
      return { text };
    }
  }
  throw new Error(lastErr);
}

/**
 * Direct Gemini Image Generation REST call (for standalone Android APK)
 */
export async function directGeminiGenerateImage(
  apiKey: string,
  prompt: string,
  aspectRatio = '1:1'
): Promise<{ imageUrl: string }> {
  const cleanKey = apiKey.trim();
  const validRatios = ['1:1', '3:4', '4:3', '9:16', '16:9'];
  const selectedRatio = validRatios.includes(aspectRatio) ? aspectRatio : '1:1';
  let lastError = 'Image generation failed.';

  for (const modelId of GEMINI_IMAGE_CANDIDATES) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt.trim() }] }],
          generationConfig: {
            imageConfig: { aspectRatio: selectedRatio }
          }
        })
      },
      25000
    );

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const rawMsg = errJson?.error?.message || `Google Gemini Image API error (${res.status})`;
      lastError = formatGeminiFriendlyError(rawMsg, res.status);
      if (res.status === 404 || /NOT_FOUND|not found/i.test(rawMsg)) {
        continue;
      }
      throw new Error(lastError);
    }

    const data = await res.json();
    for (const part of data?.candidates?.[0]?.content?.parts || []) {
      if (part?.inlineData?.data) {
        const mime = part.inlineData.mimeType || 'image/png';
        return { imageUrl: `data:${mime};base64,${part.inlineData.data}` };
      }
    }
    lastError = 'Model completed request without image data. Try refining your prompt.';
  }

  throw new Error(lastError);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function wrapPcm16MonoAsWavBytes(pcmBytes: Uint8Array, sampleRate = 24000): Uint8Array {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmBytes.length, true);

  const out = new Uint8Array(44 + pcmBytes.length);
  out.set(new Uint8Array(header), 0);
  out.set(pcmBytes, 44);
  return out;
}

/**
 * Direct Gemini TTS REST call (used in standalone Android APK when backend proxy isn't available)
 */
let speechMetadataUnsupported = false;

async function directGeminiSpeechGenerateDetailed(params: {
  apiKey: string;
  text: string;
  voiceName: string;
  stylePrompt?: string;
  isBengali?: boolean;
  signal?: AbortSignal;
}): Promise<{ blob: Blob | null; error?: string; fatalAuth?: boolean; stopFallback?: boolean }> {
  const cleanKey = params.apiKey.trim();
  const isBn = Boolean(params.isBengali) || /[\u0980-\u09FF]/.test(params.text || '');
  if (!cleanKey || !params.text.trim()) {
    return {
      blob: null,
      error: isBn
        ? 'Gemini API Key অথবা বলার টেক্সট পাওয়া যায়নি।'
        : 'Gemini API key or spoken text is missing.'
    };
  }

  const trimmedText = params.text.trim().slice(0, 1200);
  const styleText = (params.stylePrompt || '').trim();
  const requestStartAt = Date.now();
  let apiResponseAt = 0;
  let totalRetries = 0;
  let totalBackoffMs = 0;
  let lastError = isBn
    ? 'নির্বাচিত Gemini ভয়েসটি এখন পাওয়া যাচ্ছে না। অনুগ্রহ করে আবার চেষ্টা করুন।'
    : 'Selected Gemini voice is temporarily unavailable. Please try again.';
  let stopTtsChain = false;

  for (let mi = 0; mi < GEMINI_TTS_CANDIDATES.length && !stopTtsChain; mi++) {
    const ttsModel = GEMINI_TTS_CANDIDATES[mi];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ttsModel)}:generateContent`;
    const attemptPayloads: Array<Record<string, any>> = [];
    if (styleText && ttsModel === 'gemini-3.8-flash-tts' && !speechMetadataUnsupported) {
      attemptPayloads.push({
        contents: [{ parts: [{ text: trimmedText, speechMetadata: { style: styleText } }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: params.voiceName
              }
            }
          }
        }
      });
    }
    attemptPayloads.push({
      contents: [{ parts: [{ text: trimmedText }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.voiceName
            }
          }
        }
      }
    });

    for (const payload of attemptPayloads) {
      if (stopTtsChain) break;
      const isPlainPayload = !payload.contents?.[0]?.parts?.[0]?.speechMetadata;
      const maxRetries = mi === 0 && isPlainPayload ? INTERACTIVE_MAX_BACKOFF_RETRIES : 1;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (params.signal?.aborted) {
          throw new DOMException('Request cancelled', 'AbortError');
        }
        let res: Response;
        try {
          res = await fetchWithTimeout(
            url,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': cleanKey
              },
              body: JSON.stringify(payload)
            },
            11000,
            params.signal
          );
          apiResponseAt = Date.now();
        } catch (netErr: any) {
          if (netErr?.name === 'AbortError' && params.signal?.aborted) throw netErr;
          const classifiedNet = classifyGeminiError({
            errorOrMessage: netErr?.message || 'Network timeout reaching Gemini Voice',
            source: 'tts'
          });
          lastError = formatLocalizedGeminiError(classifiedNet, isBn);
          if (attempt === 0) {
            totalRetries += 1;
            totalBackoffMs += 450;
            await sleepWithAbort(450, params.signal);
            continue;
          }
          break;
        }

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          const rawMsg = String(errJson?.error?.message || `HTTP ${res.status}`);
          if (res.status === 400 && payload.contents?.[0]?.parts?.[0]?.speechMetadata) {
            speechMetadataUnsupported = true;
            break;
          }

          const classified = classifyGeminiError({
            errorOrMessage: errJson?.error ? { ...errJson.error, status: res.status } : rawMsg,
            httpStatus: res.status,
            retryAfterHeader: res.headers.get('retry-after'),
            source: 'tts'
          });
          lastError = formatLocalizedGeminiError(classified, isBn);

          if (
            classified.quotaScope === 'auth' ||
            classified.quotaScope === 'daily_rpd' ||
            classified.quotaScope === 'zero_limit_or_billing'
          ) {
            recordRequestDiagnostics({
              id: `tts-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
              mode: 'voice_view',
              source: 'tts',
              requestStartAt,
              apiResponseAt,
              completedAt: Date.now(),
              totalGenerationMs: Date.now() - requestStartAt,
              retries: totalRetries,
              backoffMs: totalBackoffMs,
              modelUsed: ttsModel,
              httpStatus: classified.status,
              quotaScope: classified.quotaScope,
              error: lastError
            });
            return {
              blob: null,
              error: lastError,
              fatalAuth: classified.quotaScope === 'auth',
              stopFallback: true
            };
          }

          if (attempt < maxRetries && classified.retryable) {
            const backoff = computeExponentialBackoffMs({
              attempt,
              retryAfterMs: classified.retryAfterMs,
              baseDelayMs: 900,
              maxWaitMs: 6000
            });
            if (!backoff.shouldWait) {
              stopTtsChain = true;
              break;
            }
            totalRetries += 1;
            totalBackoffMs += backoff.waitMs;
            await sleepWithAbort(backoff.waitMs, params.signal);
            continue;
          }

          if (classified.quotaScope === 'rpm_or_tpm') {
            stopTtsChain = true;
          }
          break;
        }

        const data = await res.json();
        const parts = data?.candidates?.[0]?.content?.parts || [];
        const audioPart = parts.find((p: any) => p?.inlineData?.data);
        if (!audioPart?.inlineData?.data) {
          lastError = isBn
            ? 'Gemini ভয়েস থেকে কোনো অডিও পাওয়া যায়নি।'
            : 'Gemini voice returned empty audio. Please try again.';
          break;
        }

        const bytes = base64ToUint8Array(audioPart.inlineData.data);
        const mimeType = String(audioPart.inlineData.mimeType || 'audio/wav').toLowerCase();
        const isRiffWav =
          bytes.length >= 4 &&
          bytes[0] === 0x52 &&
          bytes[1] === 0x49 &&
          bytes[2] === 0x46 &&
          bytes[3] === 0x46;

        recordRequestDiagnostics({
          id: `tts-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
          mode: 'voice_view',
          source: 'tts',
          requestStartAt,
          apiResponseAt,
          completedAt: Date.now(),
          totalGenerationMs: Date.now() - requestStartAt,
          retries: totalRetries,
          backoffMs: totalBackoffMs,
          modelUsed: ttsModel,
          httpStatus: 200
        });

        if (mimeType.includes('wav') || isRiffWav) {
          return { blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' }) };
        }
        if (mimeType.includes('pcm') || mimeType.includes('l16')) {
          const wavBytes = wrapPcm16MonoAsWavBytes(bytes, 24000);
          return { blob: new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' }) };
        }
        return {
          blob: new Blob([bytes.buffer as ArrayBuffer], {
            type: mimeType.startsWith('audio/') ? mimeType : 'audio/wav'
          })
        };
      }
    }
  }

  recordRequestDiagnostics({
    id: `tts-${requestStartAt}-${Math.random().toString(36).slice(2, 6)}`,
    mode: 'voice_view',
    source: 'tts',
    requestStartAt,
    apiResponseAt: apiResponseAt || undefined,
    completedAt: Date.now(),
    totalGenerationMs: Date.now() - requestStartAt,
    retries: totalRetries,
    backoffMs: totalBackoffMs,
    error: lastError
  });
  return { blob: null, error: lastError, stopFallback: stopTtsChain };
}

export async function directGeminiSpeechGenerate(params: {
  apiKey: string;
  text: string;
  voiceName: string;
  stylePrompt?: string;
  signal?: AbortSignal;
}): Promise<Blob | null> {
  const res = await directGeminiSpeechGenerateDetailed(params);
  return res.blob;
}

/**
 * Synthesizes Gemini speech strictly preserving the selected natural voice profile.
 * Never returns a device robot voice fallback; throws a clear Error if synthesis fails.
 */
export async function synthesizeGeminiSpeechClip(params: {
  text: string;
  voiceIdentity: VoiceIdentity;
  voiceName?: string;
  customGeminiKey?: string;
  stylePrompt?: string;
  emotionStyle?: EmotionStyleId;
  personality?: PersonalityId;
  gfIntensity?: GfIntensity;
  languageHint?: string;
  signal?: AbortSignal;
}): Promise<Blob> {
  const cleanKey = (params.customGeminiKey || '').trim();
  const isBn =
    /[\u0980-\u09FF]/.test(params.text || '') ||
    String(params.languageHint || '').toLowerCase().startsWith('bn');
  const resolvedVoice =
    (params.voiceName || '').split(/[\s(]/)[0] ||
    (params.voiceIdentity === 'male' ? 'Fenrir' : 'Kore');

  let lastError = isBn
    ? 'Gemini ভয়েস তৈরি করা যায়নি। আপনার API Key এবং ইন্টারনেট যাচাই করুন।'
    : 'Gemini voice synthesis failed. Check your Gemini API key and connection.';

  if (cleanKey) {
    const directRes = await directGeminiSpeechGenerateDetailed({
      apiKey: cleanKey,
      text: params.text,
      voiceName: resolvedVoice,
      stylePrompt: params.stylePrompt,
      isBengali: isBn,
      signal: params.signal
    });
    if (directRes.blob) return directRes.blob;
    if (directRes.error) lastError = directRes.error;
    if (directRes.fatalAuth || directRes.stopFallback || shouldSkipBackend(true)) {
      throw new Error(lastError);
    }
  }

  // Server-backed TTS proxy (useful when server env key exists or browser proxies Gemini TTS)
  const reqStart = Date.now();
  try {
    const res = await apiFetch(
      '/api/tts',
      {
        method: 'POST',
        body: JSON.stringify({
          text: params.text,
          voiceIdentity: params.voiceIdentity,
          voiceName: resolvedVoice,
          emotionStyle: params.emotionStyle,
          personality: params.personality || 'Normal',
          gfIntensity: params.gfIntensity || 'sweet',
          languageHint: params.languageHint,
          ...(cleanKey ? { customGeminiKey: cleanKey } : {})
        })
      },
      14000,
      params.signal
    );

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && contentType.startsWith('audio/')) {
      recordRequestDiagnostics({
        id: `tts-srv-${reqStart}`,
        mode: 'voice_view',
        source: 'tts',
        requestStartAt: reqStart,
        apiResponseAt: Date.now(),
        completedAt: Date.now(),
        totalGenerationMs: Date.now() - reqStart,
        retries: 0,
        backoffMs: 0,
        httpStatus: 200
      });
      return await res.blob();
    }
    const errJson = await res.json().catch(() => null);
    if (errJson?.reason === 'no_api_key' && !cleanKey) {
      throw new Error(
        isBn
          ? 'Gemini ভয়েস চালানোর জন্য Settings → Gemini API & Connection-এ Gemini API Key যুক্ত করুন।'
          : 'Gemini voice requires a Gemini API key in Settings > Gemini API & Connection.'
      );
    }
    if (errJson?.error || errJson?.message) {
      lastError = String(errJson.error || errJson.message);
    } else if (!res.ok) {
      lastError = formatGeminiFriendlyError(`HTTP ${res.status}`, res.status, {
        isBengali: isBn,
        source: 'tts',
        retryAfterHeader: res.headers.get('retry-after')
      });
    }
    recordRequestDiagnostics({
      id: `tts-srv-${reqStart}`,
      mode: 'voice_view',
      source: 'tts',
      requestStartAt: reqStart,
      apiResponseAt: Date.now(),
      completedAt: Date.now(),
      totalGenerationMs: Date.now() - reqStart,
      retries: Number(errJson?.retries || 0),
      backoffMs: 0,
      httpStatus: res.status,
      quotaScope: errJson?.quotaScope,
      error: lastError
    });
  } catch (err: any) {
    if (err?.name === 'AbortError' && params.signal?.aborted) throw err;
    if (err?.message && !cleanKey) {
      lastError = err.message;
    }
  }

  throw new Error(lastError);
}

/**
 * Progressive streaming 24kHz PCM synthesis via /api/tts?stream=pcm.
 * Calls onPcmChunk immediately as raw audio frames arrive from Gemini TTS.
 * Throws structured error on 429/auth/error so callers never silently switch to robotic fallback.
 */
export async function synthesizeGeminiSpeechStream(params: {
  text: string;
  voiceIdentity: VoiceIdentity;
  voiceName?: string;
  customGeminiKey?: string;
  stylePrompt?: string;
  emotionStyle?: EmotionStyleId;
  personality?: PersonalityId;
  gfIntensity?: GfIntensity;
  languageHint?: string;
  signal?: AbortSignal;
  onFirstByte?: (ms: number) => void;
  onPcmChunk: (pcmBytes: Uint8Array) => void;
}): Promise<{ streamedPcm: boolean; blob?: Blob }> {
  const cleanKey = (params.customGeminiKey || '').trim();
  const isBn =
    /[\u0980-\u09FF]/.test(params.text || '') ||
    String(params.languageHint || '').toLowerCase().startsWith('bn');
  const resolvedVoice =
    (params.voiceName || '').split(/[\s(]/)[0] ||
    (params.voiceIdentity === 'male' ? 'Fenrir' : 'Kore');

  // If standalone APK has user key and skips default Cloud Run backend, use direct WAV clip synthesis
  if (cleanKey && shouldSkipBackend(true)) {
    const blob = await synthesizeGeminiSpeechClip({
      text: params.text,
      voiceIdentity: params.voiceIdentity,
      voiceName: resolvedVoice,
      customGeminiKey: cleanKey,
      stylePrompt: params.stylePrompt,
      emotionStyle: params.emotionStyle,
      personality: params.personality,
      gfIntensity: params.gfIntensity,
      languageHint: params.languageHint,
      signal: params.signal
    });
    return { streamedPcm: false, blob };
  }

  const reqStart = Date.now();
  const res = await apiFetch(
    '/api/tts?stream=pcm',
    {
      method: 'POST',
      body: JSON.stringify({
        text: params.text,
        voiceIdentity: params.voiceIdentity,
        voiceName: resolvedVoice,
        emotionStyle: params.emotionStyle,
        personality: params.personality || 'Normal',
        gfIntensity: params.gfIntensity || 'sweet',
        languageHint: params.languageHint,
        stream: true,
        ...(cleanKey ? { customGeminiKey: cleanKey } : {})
      })
    },
    16000,
    params.signal
  );

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok) {
    const errJson = await res.json().catch(() => null);
    const errMsg =
      errJson?.error ||
      errJson?.message ||
      formatGeminiFriendlyError(`HTTP ${res.status}`, res.status, {
        isBengali: isBn,
        source: 'tts',
        retryAfterHeader: res.headers.get('retry-after')
      });
    const errObj: any = new Error(String(errMsg));
    errObj.status = res.status;
    errObj.quotaScope = errJson?.quotaScope;
    errObj.retryAfterMs = errJson?.retryAfterMs;
    recordRequestDiagnostics({
      id: `tts-stream-${reqStart}`,
      mode: 'voice_view',
      source: 'tts',
      requestStartAt: reqStart,
      apiResponseAt: Date.now(),
      completedAt: Date.now(),
      totalGenerationMs: Date.now() - reqStart,
      retries: Number(errJson?.retries || 0),
      backoffMs: 0,
      httpStatus: res.status,
      quotaScope: errJson?.quotaScope,
      error: errObj.message
    });
    throw errObj;
  }

  if (contentType.includes('audio/l16') && res.body) {
    const reader = res.body.getReader();
    let pendingByte: number | null = null;
    let firstAudioAt = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (!firstAudioAt) {
        firstAudioAt = Date.now();
        params.onFirstByte?.(firstAudioAt - reqStart);
      }

      let combined: Uint8Array;
      if (pendingByte !== null) {
        combined = new Uint8Array(value.byteLength + 1);
        combined[0] = pendingByte;
        combined.set(value, 1);
        pendingByte = null;
      } else {
        combined = value;
      }

      if (combined.byteLength % 2 === 1) {
        pendingByte = combined[combined.byteLength - 1];
        combined = combined.subarray(0, combined.byteLength - 1);
      }
      if (combined.byteLength >= 2) {
        params.onPcmChunk(combined);
      }
    }
    const doneAt = Date.now();
    recordRequestDiagnostics({
      id: `tts-stream-${reqStart}`,
      mode: 'voice_view',
      source: 'tts',
      requestStartAt: reqStart,
      apiResponseAt: firstAudioAt || doneAt,
      ttsStartAt: reqStart,
      ttsFirstAudioAt: firstAudioAt || doneAt,
      completedAt: doneAt,
      totalGenerationMs: doneAt - reqStart,
      retries: 0,
      backoffMs: 0,
      modelUsed: res.headers.get('x-zuzu-tts-model') || GEMINI_TTS_CANDIDATES[0],
      httpStatus: 200
    });
    return { streamedPcm: true };
  }

  if (contentType.startsWith('audio/')) {
    const blob = await res.blob();
    return { streamedPcm: false, blob };
  }

  throw new Error(
    isBn
      ? 'Gemini ভয়েস অডিও স্ট্রিম পাওয়া যায়নি।'
      : 'Gemini voice audio stream returned an unexpected response.'
  );
}

export interface UnifiedChatResult {
  reply: string;
  emotionStyle?: EmotionStyleId;
  detectedLanguageCode?: string;
  isCloudAI: boolean;
  isError?: boolean;
  requiresKey?: boolean;
  usedRealtimeSearch?: boolean;
  sources?: SearchSourceItem[];
  diag?: {
    model?: string;
    requestStartAt?: number;
    apiResponseAt?: number;
    firstTokenAt?: number;
    totalGenerationMs?: number;
    retries?: number;
    backoffMs?: number;
    quotaScope?: GeminiQuotaScope;
    httpStatus?: number;
  };
}

/**
 * Low-latency Streaming Unified Gemini AI Pipeline for Text Chat & Voice Conversations.
 * Uses a single Google Gemini credential (`customGeminiApiKey`) and cancels cleanly via AbortSignal.
 */
export async function streamUnifiedAiChat(params: {
  messages: Array<{ sender: 'user' | 'assistant'; text: string; usedRealtimeSearch?: boolean }>;
  settings: AppSettings;
  memories: UserMemory[];
  isVoiceMode: boolean;
  contextMode?: 'text' | 'voice' | 'dashboard';
  screenFrameBase64?: string;
  signal?: AbortSignal;
  onResponse?: (apiResponseAt: number) => void;
  onDelta?: (accumulatedText: string, delta: string, emotionStyle?: EmotionStyleId) => void;
}): Promise<UnifiedChatResult> {
  const latestStored = getAppSettings();
  const settings: AppSettings = {
    ...latestStored,
    ...params.settings,
    customGeminiApiKey: (params.settings.customGeminiApiKey || latestStored.customGeminiApiKey || '').trim()
  };

  const recentMessages = trimConversationHistoryForTokenBudget(
    params.messages.filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0),
    { maxMessages: 8, maxTotalChars: 4800, maxOlderMessageChars: 460 }
  );
  const latestUserMsg = [...recentMessages].reverse().find(m => m.sender === 'user')?.text || '';
  const cleanScreenFrame = typeof params.screenFrameBase64 === 'string'
    ? params.screenFrameBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim()
    : '';
  const isScreenSharing = cleanScreenFrame.length > 100;

  const explicitLangSwitch = detectExplicitLanguageSwitch(latestUserMsg);
  if (explicitLangSwitch) {
    setSessionLanguageOverride(explicitLangSwitch.languageCode === 'auto' ? null : explicitLangSwitch.languageCode);
  }
  const detectedLang = detectMessageLanguage(latestUserMsg, settings.recognitionLanguage);
  const isBn = /[\u0980-\u09FF]/.test(latestUserMsg) || detectedLang.code.toLowerCase().startsWith('bn');
  const diagMode =
    params.contextMode === 'dashboard'
      ? 'dashboard_inline'
      : params.isVoiceMode
      ? 'voice_view'
      : 'text_chat';

  let lastEmittedClean = '';
  const emitSanitizedDelta = (rawAccumulated: string) => {
    const parsed = parseEmotionTaggedResponse(rawAccumulated, true);
    const delta = parsed.cleanText.slice(lastEmittedClean.length);
    lastEmittedClean = parsed.cleanText;
    if (parsed.cleanText.length > 0 || delta.length > 0) {
      params.onDelta?.(parsed.cleanText, delta, parsed.emotionStyle);
    }
  };

  const finalizeReply = (rawText: string) => parseEmotionTaggedResponse(rawText, false);

  const hasUserGeminiKey = settings.customGeminiApiKey.length > 0 && settings.geminiEnabled !== false;
  const searchClassification = classifyRealtimeSearchIntent(latestUserMsg, recentMessages);

  const nativePlugin = getNativeZuzuPlugin();
  const hasNativeHttpPlugin = Boolean(nativePlugin?.fetchUrlText);

  let prefetchedRssItems: SearchSourceItem[] | undefined;
  let prefetchedRssError: string | undefined;

  // Inside Android APK: fetch Google News RSS directly via Capacitor native HttpURLConnection (CORS-free, zero server)
  if (searchClassification.isNewsQuery && hasNativeHttpPlugin) {
    const rssRes = await fetchGoogleNewsRssClient(searchClassification);
    if (!rssRes.ok) {
      const failText = buildNewsFeedErrorMessage(
        searchClassification.isBengali,
        rssRes.error || 'Could not load feed'
      );
      params.onDelta?.(failText, failText);
      return {
        reply: failText,
        isCloudAI: false,
        usedRealtimeSearch: false,
        sources: []
      };
    }
    if (rssRes.noMatchingNews || rssRes.items.length === 0) {
      const noMatchText = buildNoMatchingNewsMessage(
        searchClassification.isBengali,
        rssRes.topicQuery || searchClassification.searchQuery
      );
      params.onDelta?.(noMatchText, noMatchText);
      return {
        reply: noMatchText,
        isCloudAI: false,
        usedRealtimeSearch: false,
        sources: []
      };
    }
    prefetchedRssItems = rssRes.items.slice(0, MAX_NEWS_RSS_RESULTS);

    // Standalone APK with local Gemini key: stream directly to Gemini with matching native RSS results (zero server needed!)
    if (hasUserGeminiKey) {
      const sysPrompt = buildSystemInstruction(settings, params.memories, params.isVoiceMode, latestUserMsg, params.contextMode, isScreenSharing);
      try {
        const directRes = await directGeminiStreamContent({
          apiKey: settings.customGeminiApiKey,
          messages: recentMessages,
          systemInstruction: sysPrompt,
          screenFrameBase64: isScreenSharing ? cleanScreenFrame : undefined,
          strictNewsItems: prefetchedRssItems,
          isBengali: searchClassification.isBengali,
          isVoiceMode: params.isVoiceMode,
          asksAboutSports: searchClassification.asksAboutSports,
          contextMode: params.contextMode,
          signal: params.signal,
          onResponse: params.onResponse,
          onDelta: (acc) => emitSanitizedDelta(acc)
        });
        const finalParsed = finalizeReply(directRes.text);
        return {
          reply: finalParsed.cleanText,
          emotionStyle: finalParsed.emotionStyle,
          detectedLanguageCode: detectedLang.code,
          isCloudAI: true,
          usedRealtimeSearch: true,
          sources: [],
          diag: directRes.diag
        };
      } catch (directErr: any) {
        if (directErr?.name === 'AbortError' && params.signal?.aborted) {
          throw directErr;
        }
        return {
          reply: directErr?.message || 'Google Gemini request failed.',
          isCloudAI: false,
          isError: true
        };
      }
    }
  }

  // 1. Try Backend SSE Stream first (/api/chat/stream) — bounded timeout avoids 60s double-cascade waits
  let backendExplicitError: string | null = null;
  let backendExhaustedFullChain = false;
  let backendQuotaScope: GeminiQuotaScope | undefined;
  let backendHttpStatus: number | undefined;
  let backendRetries = 0;
  let backendBackoffMs = 0;
  const backendStartAt = Date.now();
  let backendApiResponseAt = 0;
  let backendFirstTokenAt = 0;

  try {
    if (shouldSkipBackend(hasUserGeminiKey)) throw new Error('backend-skipped');
    const res = await apiFetch(
      '/api/chat/stream',
      {
        method: 'POST',
        body: JSON.stringify({
          messages: recentMessages,
          personality: settings.activePersonality,
          voiceIdentity: settings.activeIdentity,
          customPersonalityPrompt: settings.customPersonalityPrompt,
          customGeminiKey: hasUserGeminiKey ? settings.customGeminiApiKey : '',
          isVoiceMode: params.isVoiceMode,
          memories: params.memories,
          memoryEnabled: settings.memoryEnabled,
          assistantNickname: settings.assistantNickname || 'Zuzu',
          userNickname: settings.userNickname || 'Rasel',
          gfIntensity: settings.gfIntensity || 'sweet',
          recognitionLanguage: settings.recognitionLanguage,
          ...(isScreenSharing ? { screenFrameBase64: cleanScreenFrame } : {}),
          ...(prefetchedRssItems ? { prefetchedRssItems } : {}),
          ...(prefetchedRssError ? { prefetchedRssError } : {})
        })
      },
      searchClassification.needsSearch ? 32000 : 28000,
      params.signal
    );

    backendApiResponseAt = Date.now();
    params.onResponse?.(backendApiResponseAt);

    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let doneMeta: {
        isCloudAI?: boolean;
        requiresKey?: boolean;
        usedRealtimeSearch?: boolean;
        sources?: SearchSourceItem[];
        diag?: { model?: string; retries?: number; backoffMs?: number };
      } = {};

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          try {
            const payload = JSON.parse(trimmed.slice(5).trim());
            if (payload.error) {
              backendExplicitError = String(payload.error);
              backendExhaustedFullChain = true;
              backendHttpStatus = typeof payload.status === 'number' ? payload.status : undefined;
              backendQuotaScope = payload.quotaScope;
              backendRetries = Number(payload.retries || 0);
              backendBackoffMs = Number(payload.backoffMs || 0);
              break;
            }
            if (typeof payload.delta === 'string' && payload.delta.length > 0) {
              if (!backendFirstTokenAt) backendFirstTokenAt = Date.now();
              accumulated += payload.delta;
              emitSanitizedDelta(accumulated);
            }
            if (payload.done) {
              doneMeta = payload;
            }
          } catch {}
        }

        if (backendExplicitError) break;
      }

      if (!backendExplicitError && accumulated.trim().length > 0) {
        if (!hasUserGeminiKey || doneMeta.isCloudAI || !doneMeta.requiresKey) {
          const doneAt = Date.now();
          const diagInfo = {
            model: doneMeta.diag?.model,
            requestStartAt: backendStartAt,
            apiResponseAt: backendApiResponseAt,
            firstTokenAt: backendFirstTokenAt || doneAt,
            totalGenerationMs: doneAt - backendStartAt,
            retries: Number(doneMeta.diag?.retries || 0),
            backoffMs: Number(doneMeta.diag?.backoffMs || 0)
          };
          recordRequestDiagnostics({
            id: `srv-${backendStartAt}-${Math.random().toString(36).slice(2, 6)}`,
            mode: diagMode,
            source: params.isVoiceMode ? 'voice_llm' : 'chat',
            ...diagInfo,
            completedAt: doneAt,
            httpStatus: 200
          });
          const finalParsed = finalizeReply(accumulated);
          return {
            reply: finalParsed.cleanText,
            emotionStyle: finalParsed.emotionStyle,
            detectedLanguageCode: detectedLang.code,
            isCloudAI: Boolean(doneMeta.isCloudAI),
            requiresKey: Boolean(doneMeta.requiresKey),
            usedRealtimeSearch: Boolean(doneMeta.usedRealtimeSearch),
            sources: params.isVoiceMode && Array.isArray(doneMeta.sources) ? doneMeta.sources : [],
            diag: diagInfo
          };
        }
      }
    } else if (!res.ok) {
      const errData = await res.json().catch(() => null);
      if (errData?.error) {
        backendExplicitError = String(errData.error);
        backendHttpStatus = res.status;
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          backendExhaustedFullChain = true;
        }
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' && params.signal?.aborted) {
      throw err;
    }
    // Backend unreachable; fall through to direct Gemini REST stream (essential on standalone APK)
  }

  // If backend already ran the retry/quota check with the active key and hit 429/401/403/explicit error,
  // NEVER waste another cascade directly against Google.
  if (backendExhaustedFullChain && backendExplicitError) {
    recordRequestDiagnostics({
      id: `srv-err-${backendStartAt}`,
      mode: diagMode,
      source: params.isVoiceMode ? 'voice_llm' : 'chat',
      requestStartAt: backendStartAt,
      apiResponseAt: backendApiResponseAt || undefined,
      completedAt: Date.now(),
      totalGenerationMs: Date.now() - backendStartAt,
      retries: backendRetries,
      backoffMs: backendBackoffMs,
      httpStatus: backendHttpStatus,
      quotaScope: backendQuotaScope,
      error: backendExplicitError
    });
    return {
      reply: backendExplicitError,
      isCloudAI: false,
      isError: true,
      diag: {
        requestStartAt: backendStartAt,
        apiResponseAt: backendApiResponseAt || undefined,
        totalGenerationMs: Date.now() - backendStartAt,
        retries: backendRetries,
        backoffMs: backendBackoffMs,
        quotaScope: backendQuotaScope,
        httpStatus: backendHttpStatus
      }
    };
  }

  // 2. Direct Gemini REST SSE Stream fallback (for standalone APK or unreachable backend)
  if (hasUserGeminiKey) {
    let strictNewsItems: SearchSourceItem[] | undefined = prefetchedRssItems;
    if (searchClassification.isNewsQuery && !strictNewsItems) {
      const rssFallback = await fetchGoogleNewsRssClient(searchClassification);
      if (!rssFallback.ok) {
        const failText = buildNewsFeedErrorMessage(
          searchClassification.isBengali,
          rssFallback.error || 'Could not load feed'
        );
        params.onDelta?.(failText, failText);
        return {
          reply: failText,
          isCloudAI: false,
          usedRealtimeSearch: false,
          sources: []
        };
      }
      if (rssFallback.noMatchingNews || rssFallback.items.length === 0) {
        const noMatchText = buildNoMatchingNewsMessage(
          searchClassification.isBengali,
          rssFallback.topicQuery || searchClassification.searchQuery
        );
        params.onDelta?.(noMatchText, noMatchText);
        return {
          reply: noMatchText,
          isCloudAI: false,
          usedRealtimeSearch: false,
          sources: []
        };
      }
      strictNewsItems = rssFallback.items.slice(0, MAX_NEWS_RSS_RESULTS);
    }

    const sysPrompt = buildSystemInstruction(settings, params.memories, params.isVoiceMode, latestUserMsg, params.contextMode, isScreenSharing);
    const t0 = performance.now();
    let firstMs = -1;
    const timedOnDelta = (acc: string) => {
      if (firstMs < 0) firstMs = Math.round(performance.now() - t0);
      emitSanitizedDelta(acc);
    };
    const useSearchTool = searchClassification.needsSearch && !searchClassification.isNewsQuery;
    const runDirect = (items: SearchSourceItem[] | undefined, withSearchTool: boolean, extraNote = '') =>
      directGeminiStreamContent({
        apiKey: settings.customGeminiApiKey,
        messages: recentMessages,
        systemInstruction: sysPrompt + extraNote,
        screenFrameBase64: isScreenSharing ? cleanScreenFrame : undefined,
        enableGoogleSearch: withSearchTool,
        strictNewsItems: items,
        isBengali: isBn,
        isVoiceMode: params.isVoiceMode,
        asksAboutSports: searchClassification.asksAboutSports,
        contextMode: params.contextMode,
        signal: params.signal,
        onResponse: params.onResponse,
        onDelta: timedOnDelta
      });
    try {
      let directRes;
      try {
        directRes = await runDirect(strictNewsItems, useSearchTool);
      } catch (firstErr: any) {
        if (firstErr?.name === 'AbortError' && params.signal?.aborted) throw firstErr;
        const firstClassified = classifyGeminiError({ errorOrMessage: firstErr });
        // Only fall back from search tool if it wasn't a key/quota exhaustion error
        if (!useSearchTool || firstClassified.isRateLimit || firstClassified.quotaScope === 'auth') {
          throw firstErr;
        }
        firstMs = -1;
        const rss = await fetchGoogleNewsRssClient(searchClassification).catch(() => null);
        if (rss && rss.ok && rss.items.length > 0) {
          directRes = await runDirect(rss.items.slice(0, MAX_NEWS_RSS_RESULTS), false);
        } else {
          directRes = await runDirect(
            undefined,
            false,
            isBn
              ? '\n\nলাইভ ইন্টারনেট তথ্য এখন পাওয়া যাচ্ছে না। সর্বশেষ খবর বা এখনকার তথ্য নিশ্চিত না হলে স্পষ্ট বলুন যে আপনি এটা যাচাই করতে পারছেন না, অনুমান করে বানিয়ে বলবেন না।'
              : "\n\nLive internet data is unavailable right now. If you cannot verify the latest facts, say so clearly and do not guess."
          );
        }
      }
      recordChatTiming({
        model: lastDirectModel,
        firstMs: firstMs < 0 ? Math.round(performance.now() - t0) : firstMs,
        totalMs: Math.round(performance.now() - t0),
        search: searchClassification.needsSearch,
        skippedBackend: shouldSkipBackend(hasUserGeminiKey)
      });
      const finalParsed = finalizeReply(directRes.text);
      return {
        reply: finalParsed.cleanText,
        emotionStyle: finalParsed.emotionStyle,
        detectedLanguageCode: detectedLang.code,
        isCloudAI: true,
        usedRealtimeSearch: searchClassification.needsSearch,
        sources: [],
        diag: directRes.diag
      };
    } catch (directErr: any) {
      if (directErr?.name === 'AbortError' && params.signal?.aborted) {
        throw directErr;
      }
      return {
        reply: directErr?.message || backendExplicitError || 'Google Gemini request failed.',
        isCloudAI: false,
        isError: true
      };
    }
  }

  if (backendExplicitError) {
    return {
      reply: backendExplicitError,
      isCloudAI: false,
      isError: true
    };
  }

  // 3. Offline / Unconfigured fallback when no API key exists
  if (searchClassification.needsSearch) {
    const honestNotice = searchClassification.isBengali
      ? 'লাইভ গুগল ইন্টারনেট সার্চ এখন চালানো যাচ্ছে না কারণ ডিভাইসে বা সার্ভারে কোনো Gemini API Key যুক্ত নেই অথবা ইন্টারনেট/সার্ভার সংযোগ পাওয়া যাচ্ছে না। অনুগ্রহ করে Settings → Gemini API & Connection থেকে আপনার Google Gemini API Key যুক্ত করুন।'
      : 'Live Google Internet Search is currently unavailable because no Google Gemini API key is configured (or the search service is unreachable). Please add your Gemini API key in Settings → Gemini API & Connection to search live websites and breaking news.';
    params.onDelta?.(honestNotice, honestNotice);
    return {
      reply: honestNotice,
      isCloudAI: false,
      requiresKey: !hasUserGeminiKey,
      usedRealtimeSearch: false,
      sources: []
    };
  }

  const localReply = generateIntelligentAnswer({
    userQuestion: latestUserMsg,
    conversationHistory: params.messages,
    personality: settings.activePersonality,
    voiceIdentity: settings.activeIdentity,
    customPersonalityPrompt: settings.customPersonalityPrompt,
    isVoiceMode: params.isVoiceMode,
    memories: params.memories,
    memoryEnabled: settings.memoryEnabled
  });
  params.onDelta?.(localReply, localReply);

  return {
    reply: localReply,
    isCloudAI: false,
    requiresKey: !hasUserGeminiKey
  };
}

/**
 * Convenience non-streaming wrapper backed by the same unified Gemini stream pipeline.
 */
export async function sendUnifiedAiChat(params: {
  messages: Array<{ sender: 'user' | 'assistant'; text: string; usedRealtimeSearch?: boolean }>;
  settings: AppSettings;
  memories: UserMemory[];
  isVoiceMode: boolean;
  signal?: AbortSignal;
}): Promise<UnifiedChatResult> {
  return streamUnifiedAiChat(params);
}

/**
 * Transcribes recorded audio via backend /api/transcribe or direct Gemini REST API.
 * Used automatically when Android SpeechRecognizer reports Error 12/13 (missing language pack).
 */
export async function transcribeAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
  language: RecognitionLanguage;
  signal?: AbortSignal;
}): Promise<{ success: boolean; text?: string; error?: string }> {
  const settings = getAppSettings();
  const customGeminiKey = (settings.customGeminiApiKey || '').trim();
  const isBn = String(params.language || '').toLowerCase().startsWith('bn');
  const reqStart = Date.now();

  // 1. Try backend /api/transcribe first
  try {
    if (shouldSkipBackend(Boolean(customGeminiKey))) throw new Error('backend-skipped');
    const res = await apiFetch(
      '/api/transcribe',
      {
        method: 'POST',
        body: JSON.stringify({
          audioBase64: params.audioBase64,
          mimeType: params.mimeType,
          language: params.language,
          customGeminiKey
        })
      },
      14000,
      params.signal
    );
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success) {
      recordRequestDiagnostics({
        id: `stt-srv-${reqStart}`,
        mode: 'voice_view',
        source: 'stt',
        requestStartAt: reqStart,
        apiResponseAt: Date.now(),
        completedAt: Date.now(),
        totalGenerationMs: Date.now() - reqStart,
        retries: 0,
        backoffMs: 0,
        modelUsed: data.model,
        httpStatus: 200
      });
      return { success: true, text: String(data.text || '').trim() };
    }
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      return {
        success: false,
        error:
          data?.error ||
          formatGeminiFriendlyError(`HTTP ${res.status}`, res.status, {
            isBengali: isBn,
            source: 'stt',
            retryAfterHeader: res.headers.get('retry-after')
          })
      };
    }
    if (data?.error && !/requiresKey|API key/i.test(String(data.error)) && !customGeminiKey) {
      return { success: false, error: String(data.error) };
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
  }

  // 2. Direct Gemini REST fallback for standalone APK
  if (!customGeminiKey) {
    return {
      success: false,
      error: isBn
        ? 'ভয়েস ভাষা প্যাক ডিভাইসে নেই (Error 12)। ক্লাউড ট্রান্সক্রিপশনের জন্য Settings-এ Gemini API Key যুক্ত করুন।'
        : 'Voice language pack unavailable locally (Error 12). Add your Gemini API key in Settings for Cloud multilingual speech transcription.'
    };
  }

  const cleanBase64 = params.audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+_-]+;base64,/, '').trim();
  const langInfo = resolveSupportedLanguageInfo(params.language);
  const langHint =
    langInfo.code === 'auto'
      ? 'Auto-detect any spoken language (including Bengali/বাংলা, English, Hindi, Urdu, Nepali, Arabic, Spanish, French, or natural mixed code-switching). Preserve each language accurately in its native script without translating.'
      : `The speaker may speak ${langInfo.label} (${langInfo.nativeLabel}) or natural mixed ${langInfo.label}-English code-switching. Preserve ${langInfo.label} words in their native script and English words verbatim without translating either.`;

  let lastError = '';
  let totalRetries = 0;
  let totalBackoff = 0;

  for (let mi = 0; mi < GEMINI_TRANSCRIBE_CANDIDATES.length; mi++) {
    const modelId = GEMINI_TRANSCRIBE_CANDIDATES[mi];
    const maxRetries = mi === 0 ? 1 : 0;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
        const res = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': customGeminiKey
            },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    { inlineData: { mimeType: params.mimeType, data: cleanBase64 } },
                    {
                      text: `You are a precise speech-to-text transcriber. ${langHint} Transcribe this audio verbatim. Return ONLY the spoken text (or empty string if silence/noise), nothing else.`
                    }
                  ]
                }
              ]
            })
          },
          12000,
          params.signal
        );

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          const rawMsg = String(errJson?.error?.message || '');
          const classified = classifyGeminiError({
            errorOrMessage: errJson?.error ? { ...errJson.error, status: res.status } : rawMsg,
            httpStatus: res.status,
            retryAfterHeader: res.headers.get('retry-after'),
            source: 'stt'
          });
          lastError = formatLocalizedGeminiError(classified, isBn);

          if (
            classified.quotaScope === 'auth' ||
            classified.quotaScope === 'daily_rpd' ||
            classified.quotaScope === 'zero_limit_or_billing'
          ) {
            return { success: false, error: lastError };
          }
          if (attempt < maxRetries && classified.retryable) {
            const backoff = computeExponentialBackoffMs({
              attempt,
              retryAfterMs: classified.retryAfterMs,
              baseDelayMs: 900,
              maxWaitMs: 5000
            });
            if (!backoff.shouldWait) {
              return { success: false, error: lastError };
            }
            totalRetries += 1;
            totalBackoff += backoff.waitMs;
            await sleepWithAbort(backoff.waitMs, params.signal);
            continue;
          }
          if (classified.quotaScope === 'rpm_or_tpm') {
            return { success: false, error: lastError };
          }
          break;
        }

        const data = await res.json();
        const transcript = (data?.candidates?.[0]?.content?.parts || []).map((p: any) => p?.text || '').join('').trim();
        recordRequestDiagnostics({
          id: `stt-dir-${reqStart}`,
          mode: 'voice_view',
          source: 'stt',
          requestStartAt: reqStart,
          apiResponseAt: Date.now(),
          completedAt: Date.now(),
          totalGenerationMs: Date.now() - reqStart,
          retries: totalRetries,
          backoffMs: totalBackoff,
          modelUsed: modelId,
          httpStatus: 200
        });
        return { success: true, text: transcript };
      } catch (err: any) {
        if (err?.name === 'AbortError') throw err;
        break;
      }
    }
  }

  return {
    success: false,
    error: lastError || 'Cloud speech transcription failed. Check your internet connection or API key.'
  };
}

/**
 * Asks Gemini for a strict JSON answer (used for smart reminder extraction).
 * Bounded to at most 1 fast attempt (plus 1 fallback ONLY if model-missing 404), never looping 4 models.
 */
export async function generateGeminiJson(params: {
  apiKey: string;
  prompt: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<any | null> {
  const key = (params.apiKey || '').trim();
  if (!key) return null;
  const maxModels = Math.min(2, GEMINI_TEXT_CANDIDATES.length);
  for (let i = 0; i < maxModels; i++) {
    const modelId = GEMINI_TEXT_CANDIDATES[i];
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: params.prompt }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json' }
          })
        },
        params.timeoutMs ?? 2800,
        params.signal
      );
      if (!res.ok) {
        if (res.status === 404 && i === 0) continue;
        return null;
      }
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || [])
        .map((part: any) => part?.text || '')
        .join('')
        .trim();
      const clean = text.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
      return JSON.parse(clean);
    } catch (err: any) {
      if (err?.name === 'AbortError' && params.signal?.aborted) throw err;
      return null;
    }
  }
  return null;
}
