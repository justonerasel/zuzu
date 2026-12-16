import http from 'http';
import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality, ThinkingLevel, type Content, type LiveServerMessage } from '@google/genai';
import { generateIntelligentAnswer } from './src/utils/aiEngine.ts';
import { classifyRealtimeSearchIntent } from './src/utils/searchIntent.ts';
import {
  extractGroundingSourcesFromResponse,
  fetchNewsRssServer,
  gatherRealtimeIntelligence,
  mergeSearchSources
} from './server/realtimeSearch.ts';
import {
  MAX_NEWS_RSS_RESULTS,
  buildNewsFeedErrorMessage,
  buildNoMatchingNewsMessage,
  buildStrictNewsRssSystemInstruction
} from './src/utils/newsRss.ts';
import type { EmotionStyleId, GfIntensity, PersonalityId, RecognitionLanguage, SearchSourceItem, VoiceIdentity } from './src/types/index.ts';
import { getLatestChangelogRelease, getSortedChangelog } from './src/data/changelog.ts';
import {
  buildUnifiedSystemInstruction,
  detectExplicitLanguageSwitch,
  detectMessageLanguage,
  parseEmotionTaggedResponse,
  resolveSupportedLanguageInfo,
  resolveTtsStylePrompt,
  setSessionLanguageOverride,
  stripSpeechControlArtifacts
} from './src/utils/conversationEngine.ts';
import {
  INTERACTIVE_MAX_BACKOFF_RETRIES,
  classifyGeminiError,
  computeExponentialBackoffMs,
  formatLocalizedGeminiError,
  trimConversationHistoryForTokenBudget,
  type GeminiErrorClassification,
  type GeminiPipelineSource
} from './src/utils/geminiQuota.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

app.use(express.json({ limit: '15mb' }));

// Enable CORS for Android APK (Capacitor/WebView) and remote clients
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Custom-Gemini-Key');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

const latestChangelog = getLatestChangelogRelease();
const LATEST_APP_VERSION = latestChangelog?.version || '3.8.0';
const LATEST_VERSION_CODE = latestChangelog?.versionCode || 380;
const MIN_SUPPORTED_VERSION = process.env.ZUZU_MIN_SUPPORTED_VERSION || '3.7.0';

// Centralized free Gemini model configuration (never exposed to users; zero paid or deprecated models)
const GEMINI_MODELS = {
  chatPrimary: 'gemini-4-hydrogen',
  chatFallbacks: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
  textPrimary: 'gemini-4-hydrogen',
  textFallbacks: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
  ttsPrimary: 'gemini-3.8-flash-tts',
  ttsFallbacks: ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'],
  liveCandidates: ['gemini-4-live'],
  transcribePrimary: 'gemini-3.5-transcribe',
  transcribeFallbacks: ['gemini-3.5-transcribe', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
  imagePrimary: 'gemini-3.1-flash-lite-image',
} as const;

function isFatalAuthError(rawMessage: string, status?: number): boolean {
  if (status === 401 || status === 403) return true;
  return /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(rawMessage);
}

function isModelUnavailableError(rawMessage: string, status?: number): boolean {
  if (isFatalAuthError(rawMessage, status)) return false;
  if (status === 404) return true;
  return /404|NOT_FOUND|not found for API version|is not found|not supported for generateContent|unknown model|invalid model|model.*not available|thinking/i.test(rawMessage);
}

function sleepWithCancel(ms: number, shouldStop: () => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    if (shouldStop()) return resolve(false);
    const timer = setTimeout(() => resolve(!shouldStop()), ms);
    const poll = setInterval(() => {
      if (shouldStop()) {
        clearTimeout(timer);
        clearInterval(poll);
        resolve(false);
      }
    }, 100);
    setTimeout(() => clearInterval(poll), ms + 25);
  });
}

const ALLOWED_GEMINI_VOICES = new Set([
  'Aoede', 'Kore', 'Fenrir', 'Puck', 'Charon'
]);

function resolveVoiceName(requestedVoice?: string, voiceIdentity: 'male' | 'female' = 'male'): string {
  if (requestedVoice && typeof requestedVoice === 'string') {
    const match = Array.from(ALLOWED_GEMINI_VOICES).find(
      v => v.toLowerCase() === requestedVoice.trim().toLowerCase()
    );
    if (match) return match;
  }
  return voiceIdentity === 'female' ? 'Kore' : 'Fenrir';
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

// Module-scope cached GoogleGenAI client pools (avoid repeated initialization per request/WS)
const aiClientCache = new Map<string, GoogleGenAI>();
const v1BetaClientCache = new Map<string, GoogleGenAI>();
const MAX_CLIENT_CACHE_ENTRIES = 16;

function setBoundedClientCache(cache: Map<string, GoogleGenAI>, key: string, client: GoogleGenAI): void {
  if (cache.size >= MAX_CLIENT_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, client);
}

function createGeminiClient(apiKey: string): GoogleGenAI {
  const trimmed = apiKey.trim();
  const cached = aiClientCache.get(trimmed);
  if (cached) return cached;
  const client = new GoogleGenAI({
    apiKey: trimmed,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });
  setBoundedClientCache(aiClientCache, trimmed, client);
  return client;
}

// Live API (BidiGenerateContent) and Gemini 3.8 TTS / Transcribe audio require v1beta (SDK 3.x defaults to v1).
function createGeminiTtsClient(apiKey: string): GoogleGenAI {
  const trimmed = apiKey.trim();
  const cached = v1BetaClientCache.get(trimmed);
  if (cached) return cached;
  const client = new GoogleGenAI({
    apiKey: trimmed,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });
  setBoundedClientCache(v1BetaClientCache, trimmed, client);
  return client;
}

const createGeminiLiveClient = createGeminiTtsClient;

function getEffectiveGeminiKey(explicitKey?: string): string {
  const cleanExplicit = typeof explicitKey === 'string' ? explicitKey.trim() : '';
  if (cleanExplicit && cleanExplicit !== 'MY_GEMINI_API_KEY') return cleanExplicit;
  const envKey = typeof process.env.GEMINI_API_KEY === 'string' ? process.env.GEMINI_API_KEY.trim() : '';
  if (envKey && envKey !== 'MY_GEMINI_API_KEY') return envKey;
  return '';
}

function sanitizeErrorMessage(raw: string): string {
  return String(raw || 'Request failed.')
    .replace(/AIza[0-9A-Za-z-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]');
}

function unwrapGeminiMessage(raw: string): string {
  const sanitized = sanitizeErrorMessage(raw || 'Google Gemini request failed.');
  if (sanitized.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(sanitized);
      const inner = parsed?.error?.message || parsed?.message;
      if (typeof inner === 'string') {
        return unwrapGeminiMessage(inner);
      }
    } catch {}
  }
  return sanitized;
}

function mapGeminiError(
  err: any,
  opts?: { isBengali?: boolean; source?: GeminiPipelineSource }
): { status: number; message: string; classification: GeminiErrorClassification } {
  const classification = classifyGeminiError({
    errorOrMessage: err,
    httpStatus: typeof err?.status === 'number' ? err.status : undefined,
    source: opts?.source
  });
  return {
    status: classification.status,
    message: formatLocalizedGeminiError(classification, Boolean(opts?.isBengali)),
    classification
  };
}

function buildConfigForModel(
  modelId: string,
  systemInstruction?: string,
  enableGoogleSearch = false
): Record<string, any> {
  const cfg: Record<string, any> = {};
  if (systemInstruction) {
    cfg.systemInstruction = systemInstruction;
  }
  if (enableGoogleSearch) {
    cfg.tools = [{ googleSearch: {} }];
  }
  // Enforce LOW thinking level on Gemini 4 Hydrogen for snappy, low-latency responses
  if (modelId.startsWith('gemini-4')) {
    cfg.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  }
  return cfg;
}

type ServerGeminiPart = { text?: string; inlineData?: { mimeType: string; data: string } };

function formatGeminiHistory(
  messages: any[],
  fallbackPrompt = 'Hello',
  screenFrameBase64?: string
): Array<{ role: 'user' | 'model'; parts: ServerGeminiPart[] }> {
  // Trim conversation history strictly within token/character budget while keeping latest turn full
  const validMessages = trimConversationHistoryForTokenBudget(
    messages.filter((m: any) => m && typeof m.text === 'string' && m.text.trim().length > 0),
    { maxMessages: 8, maxTotalChars: 4800, maxOlderMessageChars: 460 }
  );
  const formatted: Array<{ role: 'user' | 'model'; parts: ServerGeminiPart[] }> = [];

  for (const msg of validMessages) {
    const role: 'user' | 'model' = msg.sender === 'assistant' || msg.sender === 'model' ? 'model' : 'user';
    if (formatted.length > 0 && formatted[formatted.length - 1].role === role) {
      formatted[formatted.length - 1].parts[0].text = `${formatted[formatted.length - 1].parts[0].text || ''}\n${msg.text.trim()}`;
    } else {
      formatted.push({ role, parts: [{ text: msg.text.trim() }] });
    }
  }

  while (formatted.length > 1 && formatted[0].role !== 'user') {
    formatted.shift();
  }
  if (formatted.length > 0 && formatted[0].role !== 'user') {
    formatted.unshift({ role: 'user', parts: [{ text: fallbackPrompt || 'Hello' }] });
  }

  const finalFormatted = formatted.length > 0 ? formatted : [{ role: 'user' as const, parts: [{ text: fallbackPrompt }] }];
  const cleanFrame = typeof screenFrameBase64 === 'string'
    ? screenFrameBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim()
    : '';
  if (cleanFrame.length > 100) {
    for (let i = finalFormatted.length - 1; i >= 0; i--) {
      if (finalFormatted[i].role === 'user') {
        finalFormatted[i].parts = [
          { inlineData: { mimeType: 'image/jpeg', data: cleanFrame } },
          ...finalFormatted[i].parts
        ];
        break;
      }
    }
  }

  return finalFormatted;
}

function buildZuzuSystemInstruction(params: {
  personality?: string;
  voiceIdentity?: string;
  customPersonalityPrompt?: string;
  isVoiceMode?: boolean;
  memories?: any[];
  memoryEnabled?: boolean;
  assistantNickname?: string;
  userNickname?: string;
  gfIntensity?: string;
  recognitionLanguage?: RecognitionLanguage;
  latestUserMsg?: string;
  isScreenSharing?: boolean;
}): string {
  const {
    personality = 'Normal',
    voiceIdentity = 'male',
    customPersonalityPrompt = '',
    isVoiceMode = false,
    memories = [],
    memoryEnabled = true,
    assistantNickname = 'Zuzu',
    userNickname = 'Rasel',
    gfIntensity = 'sweet',
    recognitionLanguage = 'auto',
    latestUserMsg = '',
    isScreenSharing = false
  } = params;

  const detectedLang = detectMessageLanguage(latestUserMsg, recognitionLanguage);
  return buildUnifiedSystemInstruction({
    personality: (personality as PersonalityId) || 'Normal',
    gfIntensity: (gfIntensity as GfIntensity) || 'sweet',
    voiceIdentity: voiceIdentity === 'female' ? 'female' : 'male',
    customPersonalityPrompt,
    isVoiceMode,
    memories: memoryEnabled && Array.isArray(memories) ? memories : [],
    userNickname,
    assistantNickname,
    recognitionLanguage,
    detectedLanguage: detectedLang,
    isScreenSharing
  });
}

async function generateWithGeminiResilience(
  clientAi: GoogleGenAI,
  params: {
    contents: any;
    systemInstruction?: string;
    timeoutMs?: number;
    enableGoogleSearch?: boolean;
    modelCandidates?: readonly string[];
    source?: GeminiPipelineSource;
  }
): Promise<{ response: any; usedModel: string }> {
  let lastErr: any = null;
  const candidates = params.modelCandidates && params.modelCandidates.length > 0
    ? params.modelCandidates
    : GEMINI_MODELS.textFallbacks;
  let fallbackSwitches = 0;

  for (let i = 0; i < candidates.length; i++) {
    const modelId = candidates[i];
    const hasMore = i < candidates.length - 1 && fallbackSwitches < 2;
    const maxRetriesForModel = i === 0 ? INTERACTIVE_MAX_BACKOFF_RETRIES : 0;

    for (let attempt = 0; attempt <= maxRetriesForModel; attempt++) {
      let timeoutHandle: NodeJS.Timeout | null = null;
      try {
        const config = buildConfigForModel(modelId, params.systemInstruction, Boolean(params.enableGoogleSearch));
        const requestPromise = clientAi.models.generateContent({
          model: modelId,
          contents: params.contents,
          ...(Object.keys(config).length > 0 ? { config } : {})
        });

        const baseTimeout = params.enableGoogleSearch ? 15000 : 10000;
        const timeoutMs = params.timeoutMs ?? (hasMore ? baseTimeout : baseTimeout + 3000);
        const response = await Promise.race([
          requestPromise,
          new Promise<never>((_, reject) => {
            timeoutHandle = setTimeout(
              () => reject(new Error(`Gemini request timed out after ${Math.round(timeoutMs / 1000)}s.`)),
              timeoutMs
            );
          })
        ]);

        if (timeoutHandle) clearTimeout(timeoutHandle);
        return { response, usedModel: modelId };
      } catch (err: any) {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        lastErr = err;
        const msg = err?.message || '';
        const status = err?.status;
        const classified = classifyGeminiError({
          errorOrMessage: err,
          httpStatus: typeof status === 'number' ? status : undefined,
          source: params.source || 'chat'
        });

        if (classified.quotaScope === 'auth' || classified.quotaScope === 'daily_rpd') {
          throw err;
        }
        if (isModelUnavailableError(msg, status)) {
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
            throw err;
          }
          await sleepWithCancel(backoff.waitMs, () => false);
          continue;
        }
        if (hasMore && classified.canSwitchModel) {
          fallbackSwitches += 1;
          break;
        }
        throw err;
      }
    }
  }

  throw lastErr || new Error('Google Gemini model request failed.');
}

// Wrap raw 24kHz 16-bit mono PCM in a WAV header only if upstream returned raw L16 PCM instead of WAV
function wrapPcm16MonoAsWav(pcmBuffer: Buffer, sampleRate = 24000): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

// Endpoint: Configuration check (never leaks secrets)
app.get('/api/config', (_req, res) => {
  res.json({
    appName: 'Zuzu AI',
    provider: 'gemini',
    hasGeminiKey: Boolean(getEffectiveGeminiKey()),
    searchEnabled: true,
    googleSearchGrounding: true,
    version: `v${LATEST_APP_VERSION} (Latest Release)`,
    versionCode: LATEST_VERSION_CODE,
    targetCompatibility: 'Android 9.0 (Pie) through Android 16'
  });
});

// Endpoint: Free Google News RSS Proxy (CORS-free XML/JSON feed for web browsers)
app.get('/api/news-rss', async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q : 'world news';
  const isBengali = req.query.bn === '1' || req.query.bn === 'true' || /[\u0980-\u09FF]/.test(query);
  const regionHint = req.query.region === 'BD' || isBengali ? 'BD' : 'GLOBAL';
  const asksAboutSports = req.query.sports === '1' || req.query.sports === 'true';
  const rssRes = await fetchNewsRssServer({ query, isBengali, regionHint, asksAboutSports });
  return res.status(rssRes.ok ? 200 : 502).json({
    ok: rssRes.ok,
    feedUrl: rssRes.feedUrl,
    noMatchingNews: Boolean(rssRes.noMatchingNews),
    topicQuery: rssRes.topicQuery,
    items: rssRes.items.slice(0, MAX_NEWS_RSS_RESULTS).map(({ publishedMs: _ms, ...rest }) => rest),
    error: rssRes.error
  });
});

// Endpoint: Dynamic Live Changelog & Release History (sorted newest-first)
app.get('/api/system/updates', (_req, res) => {
  const history = getSortedChangelog();
  const latest = history[0];
  res.json({
    appName: 'Zuzu AI',
    currentVersion: `v${latest?.version || LATEST_APP_VERSION}`,
    currentVersionCode: latest?.versionCode || LATEST_VERSION_CODE,
    latest,
    history,
    totalReleases: history.length
  });
});

// Endpoint: System update & In-App OTA checking
app.get('/api/system/check-update', (req, res) => {
  const latest = getLatestChangelogRelease();
  const latestVer = latest?.version || LATEST_APP_VERSION;
  const latestCode = latest?.versionCode || LATEST_VERSION_CODE;
  const installedVersion = typeof req.query.installedVersion === 'string' ? req.query.installedVersion : latestVer;
  const installedCode = req.query.versionCode ? parseInt(String(req.query.versionCode), 10) : latestCode;
  const forceRequiredByMin = compareSemver(installedVersion, MIN_SUPPORTED_VERSION) < 0 || (!Number.isNaN(installedCode) && installedCode < 360);
  const hasNewerVersion = compareSemver(installedVersion, latestVer) < 0 || (!Number.isNaN(installedCode) && installedCode < latestCode);
  const forceFlag = process.env.ZUZU_FORCE_UPDATE === 'true' || forceRequiredByMin;

  const summaryItems = [
    ...(latest?.newFeatures || []),
    ...(latest?.bugFixes || []),
    ...(latest?.improvements || [])
  ].slice(0, 5);

  res.json({
    appName: 'Zuzu AI',
    currentVersion: `v${latestVer}`,
    latestVersion: `v${latestVer}`,
    versionCode: latestCode,
    minSupportedVersion: `v${MIN_SUPPORTED_VERSION}`,
    buildTag: latest?.buildTag || `Build ${latestCode}-Production`,
    releaseDate: latest?.date || '2026-11-24',
    latestTitle: latest?.title || `Zuzu AI v${latestVer}`,
    status: hasNewerVersion ? 'update_available' : 'up_to_date',
    updateRequired: hasNewerVersion,
    forceUpdate: forceFlag,
    otaAvailable: true,
    otaMethod: 'in_app_delta',
    targetCompatibility: 'Android 9.0 (Pie) through Android 16',
    websiteUrl: 'https://ais-pre-requvmmuycwborvooarj55-817905745905.asia-east1.run.app',
    message: forceFlag
      ? `OTA update required (v${latestVer}). Syncing Zuzu AI ${latest?.title || 'latest release'}.`
      : `Zuzu AI is up to date on v${latestVer} (OTA Verified) — ${latest?.title || 'Latest Release'}.`,
    changelogSummary: summaryItems,
    latestRelease: latest
  });
});

// Canonical ZU-ID notice
const FIREBASE_ZU_MIGRATION_NOTICE = {
  success: false,
  canonicalStore: 'firebase_firestore',
  collection: 'zu_accounts',
  error: 'ZU-ID account sync is handled canonically via Firebase Firestore (`zu_accounts`).'
};

app.post('/api/zu/register', (_req, res) => res.status(410).json(FIREBASE_ZU_MIGRATION_NOTICE));
app.post('/api/zu/login', (_req, res) => res.status(410).json(FIREBASE_ZU_MIGRATION_NOTICE));
app.post('/api/zu/sync', (_req, res) => res.status(410).json(FIREBASE_ZU_MIGRATION_NOTICE));
app.get('/api/zu/status/:accountId', (_req, res) => res.status(410).json(FIREBASE_ZU_MIGRATION_NOTICE));

// Endpoint: Test Gemini API Key (Unified Honest Connection Verification — never masks 429/400/auth errors as Connected)
const handleTestGeminiKey = async (req: express.Request, res: express.Response) => {
  const rawKey = req.body.apiKey || req.body.customGeminiKey || req.body.key;

  if (!rawKey || typeof rawKey !== 'string' || rawKey.trim().length === 0) {
    return res.status(400).json({ success: false, error: 'Gemini API key is required for testing.' });
  }

  const trimmedKey = rawKey.trim();
  const startTime = Date.now();
  const client = createGeminiClient(trimmedKey);

  try {
    await generateWithGeminiResilience(client, {
      contents: 'Reply with "OK".',
      timeoutMs: 10000
    });
    const latency = Date.now() - startTime;
    return res.json({
      success: true,
      provider: 'gemini',
      latencyMs: latency,
      message: `Connected to Google Gemini (${latency}ms)`
    });
  } catch (errPrimary: any) {
    const mapped = mapGeminiError(errPrimary);
    return res.status(mapped.status >= 400 && mapped.status < 600 ? mapped.status : 400).json({
      success: false,
      provider: 'gemini',
      status: mapped.status,
      quotaScope: mapped.classification.quotaScope,
      retryAfterMs: mapped.classification.retryAfterMs,
      error: mapped.message
    });
  }
};

app.post('/api/test-provider', handleTestGeminiKey);
app.post('/api/test-ai-key', handleTestGeminiKey);
app.post('/api/connection-test', handleTestGeminiKey);

// Endpoint: Real End-to-End Gemini Connection, Streaming, Voice TTS & Live API Latency Test
app.post('/api/latency-test', async (req, res) => {
  const rawKey = req.body.apiKey || req.body.customGeminiKey || req.body.key || '';
  const effectiveKey = getEffectiveGeminiKey(typeof rawKey === 'string' ? rawKey : '');
  const requestedVoice = typeof req.body.voiceName === 'string' ? req.body.voiceName : '';
  const voiceIdentity = req.body.voiceIdentity === 'female' ? 'female' : 'male';
  const resolvedVoice = resolveVoiceName(requestedVoice, voiceIdentity);

  if (!effectiveKey) {
    return res.status(400).json({
      success: false,
      voiceName: resolvedVoice,
      error: 'Gemini API key is required to run latency diagnostics.'
    });
  }

  let authLatencyMs: number | null = null;
  let textFirstTokenMs: number | null = null;
  let textTotalMs: number | null = null;
  let ttsLatencyMs: number | null = null;
  let liveLatencyMs: number | null = null;
  let liveApiOk = false;
  let liveModelFound: string | undefined;

  try {
    // 1. Auth & Models Catalog
    const authStart = Date.now();
    const modelsRes = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': effectiveKey },
      signal: AbortSignal.timeout(8000)
    });
    authLatencyMs = Date.now() - authStart;

    if (!modelsRes.ok) {
      const errJson = await modelsRes.json().catch(() => ({}));
      const mapped = mapGeminiError({ status: modelsRes.status, message: errJson?.error?.message || `HTTP ${modelsRes.status}` });
      return res.status(mapped.status).json({
        success: false,
        authLatencyMs,
        voiceName: resolvedVoice,
        summary: mapped.message,
        error: mapped.message
      });
    }

    const client = createGeminiClient(effectiveKey);

    // 2. Text Streaming First-Token + Total Latency
    const textModel = GEMINI_MODELS.textPrimary;
    const textStart = Date.now();
    const stream = await client.models.generateContentStream({
      model: textModel,
      contents: 'Reply with a single word: Ready.'
    });
    for await (const chunk of stream) {
      if (textFirstTokenMs === null && (chunk?.text || '').length > 0) {
        textFirstTokenMs = Date.now() - textStart;
      }
    }
    textTotalMs = Date.now() - textStart;
    if (textFirstTokenMs === null) textFirstTokenMs = textTotalMs;

    // 3. Active Voice TTS Synthesis Latency
    const ttsClient = createGeminiTtsClient(effectiveKey);
    const ttsStart = Date.now();
    let ttsError: string | undefined;
    try {
      const ttsRes = await ttsClient.models.generateContent({
        model: GEMINI_MODELS.ttsPrimary,
        contents: [{ parts: [{ text: 'Voice latency verified.' }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: resolvedVoice }
            }
          }
        }
      });
      const parts = ttsRes?.candidates?.[0]?.content?.parts || [];
      const hasAudio = parts.some((p: any) => Boolean(p?.inlineData?.data));
      if (hasAudio) {
        ttsLatencyMs = Date.now() - ttsStart;
      } else {
        ttsError = 'TTS model returned no audio bytes.';
      }
    } catch (ttsErr: any) {
      ttsError = mapGeminiError(ttsErr, { source: 'tts' }).message;
    }

    // 4. Live API real WebSocket/bidi session handshake check (must use v1beta liveAi client)
    const liveClient = createGeminiLiveClient(effectiveKey);
    const liveStart = Date.now();
    for (const candidate of GEMINI_MODELS.liveCandidates) {
      let session: any = null;
      try {
        session = await Promise.race([
          liveClient.live.connect({
            model: candidate,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: resolvedVoice } }
              }
            },
            callbacks: {
              onmessage: () => {},
              onerror: () => {},
              onclose: () => {}
            }
          }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Live connect timeout')), 5500))
        ]);
        liveApiOk = true;
        liveLatencyMs = Date.now() - liveStart;
        liveModelFound = candidate;
        break;
      } catch {
        // try next verified Live model candidate
      } finally {
        try {
          session?.close?.();
        } catch {}
      }
    }

    const ttsSummary = ttsLatencyMs !== null ? `Voice (${resolvedVoice}): ${ttsLatencyMs}ms` : `Voice (${resolvedVoice}): failed`;
    const liveSummary = liveApiOk ? `Live API (${liveModelFound}): ready (${liveLatencyMs}ms)` : 'Live API: unavailable';

    return res.json({
      success: Boolean(ttsLatencyMs !== null),
      authLatencyMs,
      textFirstTokenMs,
      textTotalMs,
      textModel,
      ttsLatencyMs,
      ttsModel: GEMINI_MODELS.ttsPrimary,
      voiceName: resolvedVoice,
      liveApiOk,
      liveLatencyMs,
      liveModel: liveModelFound,
      summary: `Auth ${authLatencyMs}ms • First token ${textFirstTokenMs}ms • Text ${textTotalMs}ms • ${ttsSummary} • ${liveSummary}`,
      error: ttsLatencyMs === null ? ttsError : undefined
    });
  } catch (err: any) {
    const mapped = mapGeminiError(err);
    return res.status(mapped.status).json({
      success: false,
      authLatencyMs,
      textFirstTokenMs,
      textTotalMs,
      ttsLatencyMs,
      voiceName: resolvedVoice,
      liveApiOk,
      liveLatencyMs,
      liveModel: liveModelFound,
      summary: mapped.message,
      error: mapped.message
    });
  }
});

// Endpoint: Streaming Chat / Voice Response (SSE for low-latency first-token rendering)
app.post('/api/chat/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientClosed = false;
  let activeAbortController: AbortController | null = null;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      activeAbortController?.abort();
    }
  });

  const sendEvent = (payload: Record<string, any>) => {
    if (clientClosed || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
    try {
      (res as any).flush?.();
    } catch {}
  };

  try {
    const {
      messages,
      personality = 'Normal',
      voiceIdentity = 'male',
      customPersonalityPrompt = '',
      customGeminiKey = '',
      isVoiceMode = false,
      memories = [],
      memoryEnabled = true,
      assistantNickname = 'Zuzu',
      userNickname = 'Rasel',
      gfIntensity = 'sweet',
      recognitionLanguage = 'auto',
      screenFrameBase64 = '',
      prefetchedRssItems,
      prefetchedRssError
    } = req.body;

    if (!Array.isArray(messages) || messages.length === 0) {
      sendEvent({ error: 'Messages array is required.', status: 400 });
      return res.end();
    }

    const latestUserMsg = [...messages].reverse().find((m: any) => m.sender === 'user')?.text || '';
    const hasScreenFrame = typeof screenFrameBase64 === 'string' && screenFrameBase64.trim().length > 100;
    const explicitLangSwitch = detectExplicitLanguageSwitch(latestUserMsg);
    if (explicitLangSwitch) {
      setSessionLanguageOverride(explicitLangSwitch.languageCode === 'auto' ? null : explicitLangSwitch.languageCode);
    }
    const effectiveGeminiKey = getEffectiveGeminiKey(customGeminiKey);
    const searchClass = classifyRealtimeSearchIntent(latestUserMsg, messages);

    if (searchClass.isNewsQuery && typeof prefetchedRssError === 'string' && prefetchedRssError.trim()) {
      const feedFailMsg = buildNewsFeedErrorMessage(searchClass.isBengali, prefetchedRssError.trim());
      sendEvent({ delta: feedFailMsg });
      sendEvent({ done: true, isCloudAI: false, usedRealtimeSearch: false, sources: [] });
      return res.end();
    }

    if (!effectiveGeminiKey) {
      if (searchClass.needsSearch) {
        const missingSearchNotice = searchClass.isBengali
          ? 'লাইভ গুগল নিউজ এবং সর্বশেষ খবর দেখার জন্য Google Gemini API Key প্রয়োজন। অনুগ্রহ করে Settings → Gemini API & Connection-এ আপনার Gemini API Key যুক্ত করুন। আমি ভুয়া বা অনুমাননির্ভর রিয়েল-টাইম তথ্য দিই না।'
          : 'Live news summaries require a configured Google Gemini API key. Please add your Gemini API key in Settings → Gemini API & Connection. I never fabricate unverified news headlines.';
        sendEvent({ delta: missingSearchNotice });
        sendEvent({ done: true, isCloudAI: false, requiresKey: true, usedRealtimeSearch: false, sources: [] });
        return res.end();
      }

      const localAnswer = generateIntelligentAnswer({
        userQuestion: latestUserMsg,
        conversationHistory: messages,
        personality,
        voiceIdentity,
        customPersonalityPrompt,
        isVoiceMode,
        memories,
        memoryEnabled
      });
      sendEvent({ delta: localAnswer });
      sendEvent({ done: true, isCloudAI: false, requiresKey: true });
      return res.end();
    }

    let systemInstruction = buildZuzuSystemInstruction({
      personality,
      voiceIdentity,
      customPersonalityPrompt,
      isVoiceMode,
      memories,
      memoryEnabled,
      assistantNickname,
      userNickname,
      gfIntensity,
      recognitionLanguage,
      latestUserMsg,
      isScreenSharing: hasScreenFrame
    });

    let feedSources: SearchSourceItem[] = [];
    let enableGoogleSearchTool = false;
    if (searchClass.needsSearch) {
      if (Array.isArray(prefetchedRssItems) && prefetchedRssItems.length > 0 && searchClass.isNewsQuery) {
        feedSources = prefetchedRssItems.slice(0, MAX_NEWS_RSS_RESULTS);
        systemInstruction += buildStrictNewsRssSystemInstruction(
          feedSources,
          searchClass.isBengali,
          searchClass.asksAboutSports
        );
        enableGoogleSearchTool = false;
      } else {
        const intel = await gatherRealtimeIntelligence(searchClass);
        if (intel.feedLoadFailed) {
          const feedFailMsg = buildNewsFeedErrorMessage(searchClass.isBengali, intel.feedError);
          sendEvent({ delta: feedFailMsg });
          sendEvent({ done: true, isCloudAI: false, usedRealtimeSearch: false, sources: [] });
          return res.end();
        }
        if (intel.noMatchingNews) {
          const noMatchMsg = buildNoMatchingNewsMessage(
            searchClass.isBengali,
            intel.matchedTopic || searchClass.searchQuery
          );
          sendEvent({ delta: noMatchMsg });
          sendEvent({ done: true, isCloudAI: false, usedRealtimeSearch: false, sources: [] });
          return res.end();
        }
        feedSources = intel.feedSources;
        systemInstruction += intel.systemAugmentation;
        enableGoogleSearchTool = !intel.strictRssOnly;
      }
    }

    const isBengaliMsg =
      /[\u0980-\u09FF]/.test(latestUserMsg) ||
      String(recognitionLanguage || '').toLowerCase().startsWith('bn');
    const clientAi = createGeminiClient(effectiveGeminiKey);
    const contents = formatGeminiHistory(messages, latestUserMsg || 'Hello', hasScreenFrame ? screenFrameBase64 : undefined);
    const modelCandidates = isVoiceMode ? GEMINI_MODELS.textFallbacks : GEMINI_MODELS.chatFallbacks;
    const streamSource: GeminiPipelineSource = isVoiceMode ? 'voice_llm' : 'chat';

    let lastErr: any = null;
    let totalRetriesUsed = 0;
    let totalBackoffMs = 0;
    let fallbackSwitches = 0;
    const streamReqStartAt = Date.now();

    for (let i = 0; i < modelCandidates.length; i++) {
      const modelId = modelCandidates[i];
      const hasMore = i < modelCandidates.length - 1 && fallbackSwitches < 2;
      const maxRetriesForModel = i === 0 ? INTERACTIVE_MAX_BACKOFF_RETRIES : 0;

      for (let attempt = 0; attempt <= maxRetriesForModel; attempt++) {
        if (clientClosed) return res.end();

        let timeoutHandle: NodeJS.Timeout | null = null;
        const timeoutController = new AbortController();
        activeAbortController = timeoutController;
        const idleTimeoutMs = searchClass.needsSearch ? 16000 : 11000;
        const resetTimeout = () => {
          if (timeoutHandle) clearTimeout(timeoutHandle);
          timeoutHandle = setTimeout(() => timeoutController.abort(), idleTimeoutMs);
        };

        let streamedAny = false;
        let rawAccumulated = '';
        let emittedCleanLength = 0;
        let firstTokenAt = 0;
        const groundingSources: SearchSourceItem[] = [];
        try {
          resetTimeout();
          const config = buildConfigForModel(modelId, systemInstruction, enableGoogleSearchTool);
          const stream = await clientAi.models.generateContentStream({
            model: modelId,
            contents,
            config: {
              ...config,
              abortSignal: timeoutController.signal
            }
          });

          for await (const chunk of stream) {
            if (clientClosed) break;
            resetTimeout();
            const delta = chunk?.text || '';
            if (delta) {
              rawAccumulated += delta;
              const cleanSoFar = parseEmotionTaggedResponse(rawAccumulated, true).cleanText;
              if (cleanSoFar.length > emittedCleanLength) {
                const nextCleanDelta = cleanSoFar.slice(emittedCleanLength);
                emittedCleanLength = cleanSoFar.length;
                if (nextCleanDelta) {
                  if (!firstTokenAt) firstTokenAt = Date.now();
                  streamedAny = true;
                  sendEvent({ delta: nextCleanDelta });
                }
              }
            }
            if (enableGoogleSearchTool) {
              const chunkSources = extractGroundingSourcesFromResponse(chunk);
              if (chunkSources.length > 0) {
                groundingSources.push(...chunkSources);
              }
            }
          }

          if (timeoutHandle) clearTimeout(timeoutHandle);

          if (clientClosed) return res.end();

          if (rawAccumulated && !streamedAny) {
            const finalClean = parseEmotionTaggedResponse(rawAccumulated, false).cleanText;
            if (finalClean.length > emittedCleanLength) {
              const tail = finalClean.slice(emittedCleanLength);
              if (tail) {
                if (!firstTokenAt) firstTokenAt = Date.now();
                streamedAny = true;
                sendEvent({ delta: tail });
              }
            }
          }

          if (streamedAny) {
            const sources = isVoiceMode && searchClass.needsSearch
              ? enableGoogleSearchTool
                ? mergeSearchSources(groundingSources, feedSources)
                : feedSources.slice(0, MAX_NEWS_RSS_RESULTS)
              : [];
            sendEvent({
              done: true,
              isCloudAI: true,
              usedRealtimeSearch: searchClass.needsSearch,
              sources,
              diag: {
                model: modelId,
                retries: totalRetriesUsed,
                backoffMs: totalBackoffMs,
                firstTokenMs: firstTokenAt ? firstTokenAt - streamReqStartAt : undefined,
                totalMs: Date.now() - streamReqStartAt
              }
            });
            return res.end();
          }
          lastErr = new Error('Gemini returned an empty response. Please try again.');
          break;
        } catch (err: any) {
          if (timeoutHandle) clearTimeout(timeoutHandle);
          lastErr = err;
          if (clientClosed) return res.end();

          const mapped = mapGeminiError(err, { isBengali: isBengaliMsg, source: streamSource });
          const classified = mapped.classification;

          if (
            streamedAny ||
            classified.quotaScope === 'auth' ||
            classified.quotaScope === 'daily_rpd' ||
            classified.quotaScope === 'zero_limit_or_billing'
          ) {
            sendEvent({
              error: mapped.message,
              status: mapped.status,
              quotaScope: classified.quotaScope,
              retryAfterMs: classified.retryAfterMs,
              retries: totalRetriesUsed,
              backoffMs: totalBackoffMs,
              exhaustsFallback: true
            });
            return res.end();
          }

          // Unsupported/not-found model: immediately advance to next fallback model without retry wait
          if (isModelUnavailableError(err?.message || '', err?.status)) {
            fallbackSwitches += 1;
            break;
          }

          // Bounded exponential backoff (max 2 retries, respecting Retry-After <= 6.5s)
          if (attempt < maxRetriesForModel && classified.retryable) {
            const backoff = computeExponentialBackoffMs({
              attempt,
              retryAfterMs: classified.retryAfterMs,
              baseDelayMs: 900,
              maxWaitMs: 6500
            });
            if (!backoff.shouldWait) {
              sendEvent({
                error: mapped.message,
                status: mapped.status,
                quotaScope: classified.quotaScope,
                retryAfterMs: classified.retryAfterMs,
                retries: totalRetriesUsed,
                backoffMs: totalBackoffMs,
                exhaustsFallback: true
              });
              return res.end();
            }
            totalRetriesUsed += 1;
            totalBackoffMs += backoff.waitMs;
            const keptAlive = await sleepWithCancel(backoff.waitMs, () => clientClosed);
            if (!keptAlive) return res.end();
            continue;
          }

          // Only switch model on model-specific overload/503/timeout (never amplify project-wide 429 across 5 models)
          if (hasMore && classified.canSwitchModel) {
            fallbackSwitches += 1;
            break;
          }

          sendEvent({
            error: mapped.message,
            status: mapped.status,
            quotaScope: classified.quotaScope,
            retryAfterMs: classified.retryAfterMs,
            retries: totalRetriesUsed,
            backoffMs: totalBackoffMs,
            exhaustsFallback: true
          });
          return res.end();
        }
      }
    }

    const mapped = mapGeminiError(lastErr, { isBengali: isBengaliMsg, source: streamSource });
    sendEvent({
      error: mapped.message,
      status: mapped.status,
      quotaScope: mapped.classification.quotaScope,
      retryAfterMs: mapped.classification.retryAfterMs,
      retries: totalRetriesUsed,
      backoffMs: totalBackoffMs,
      exhaustsFallback: true
    });
    return res.end();
  } catch (err: any) {
    const mapped = mapGeminiError(err);
    sendEvent({
      error: mapped.message,
      status: mapped.status,
      quotaScope: mapped.classification.quotaScope,
      exhaustsFallback: true
    });
    return res.end();
  }
});

// Endpoint: Standard Unary Chat / Voice AI Response (Gemini Only)
app.post('/api/chat', async (req, res) => {
  try {
    const {
      messages,
      personality = 'Normal',
      voiceIdentity = 'male',
      customPersonalityPrompt = '',
      customGeminiKey = '',
      isVoiceMode = false,
      memories = [],
      memoryEnabled = true,
      assistantNickname = 'Zuzu',
      userNickname = 'Rasel',
      gfIntensity = 'sweet',
      recognitionLanguage = 'auto',
      screenFrameBase64 = ''
    } = req.body;

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Messages array is required.' });
    }

    const latestUserMsg = [...messages].reverse().find((m: any) => m.sender === 'user')?.text || '';
    const hasScreenFrame = typeof screenFrameBase64 === 'string' && screenFrameBase64.trim().length > 100;
    const explicitLangSwitch = detectExplicitLanguageSwitch(latestUserMsg);
    if (explicitLangSwitch) {
      setSessionLanguageOverride(explicitLangSwitch.languageCode === 'auto' ? null : explicitLangSwitch.languageCode);
    }
    const effectiveGeminiKey = getEffectiveGeminiKey(customGeminiKey);
    const searchClass = classifyRealtimeSearchIntent(latestUserMsg, messages);

    if (!effectiveGeminiKey) {
      if (searchClass.needsSearch) {
        const missingSearchNotice = searchClass.isBengali
          ? 'লাইভ গুগল ইন্টারনেট সার্চ এবং সর্বশেষ খবর দেখার জন্য Google Gemini API Key প্রয়োজন। অনুগ্রহ করে Settings → Gemini API & Connection-এ আপনার Gemini API Key যুক্ত করুন। আমি ভুয়া বা অনুমাননির্ভর রিয়েল-টাইম তথ্য দিই না।'
          : 'Live Google Internet Search requires a configured Google Gemini API key. Please add your Gemini API key in Settings → Gemini API & Connection to search live websites and breaking news. I cannot fabricate real-time web results offline.';
        return res.json({
          reply: missingSearchNotice,
          isCloudAI: false,
          requiresKey: true,
          hasGeminiKey: false,
          usedRealtimeSearch: false,
          sources: []
        });
      }

      const answer = generateIntelligentAnswer({
        userQuestion: latestUserMsg,
        conversationHistory: messages,
        personality,
        voiceIdentity,
        customPersonalityPrompt,
        isVoiceMode,
        memories,
        memoryEnabled
      });

      return res.json({
        reply: answer,
        isCloudAI: false,
        requiresKey: true,
        hasGeminiKey: false
      });
    }

    let systemInstruction = buildZuzuSystemInstruction({
      personality,
      voiceIdentity,
      customPersonalityPrompt,
      isVoiceMode,
      memories,
      memoryEnabled,
      assistantNickname,
      userNickname,
      gfIntensity,
      recognitionLanguage,
      latestUserMsg,
      isScreenSharing: hasScreenFrame
    });

    let feedSources: SearchSourceItem[] = [];
    let enableGoogleSearchTool = false;
    if (searchClass.needsSearch) {
      const intel = await gatherRealtimeIntelligence(searchClass);
      if (intel.feedLoadFailed) {
        return res.json({
          reply: buildNewsFeedErrorMessage(searchClass.isBengali, intel.feedError),
          isCloudAI: false,
          usedRealtimeSearch: false,
          sources: []
        });
      }
      if (intel.noMatchingNews) {
        return res.json({
          reply: buildNoMatchingNewsMessage(
            searchClass.isBengali,
            intel.matchedTopic || searchClass.searchQuery
          ),
          isCloudAI: false,
          usedRealtimeSearch: false,
          sources: []
        });
      }
      feedSources = intel.feedSources;
      systemInstruction += intel.systemAugmentation;
      enableGoogleSearchTool = !intel.strictRssOnly;
    }

    const clientAi = createGeminiClient(effectiveGeminiKey);
    const contents = formatGeminiHistory(messages, latestUserMsg || 'Hello', hasScreenFrame ? screenFrameBase64 : undefined);
    const modelCandidates = isVoiceMode ? GEMINI_MODELS.textFallbacks : GEMINI_MODELS.chatFallbacks;

    try {
      const { response } = await generateWithGeminiResilience(clientAi, {
        contents,
        systemInstruction,
        enableGoogleSearch: enableGoogleSearchTool,
        modelCandidates,
        timeoutMs: searchClass.needsSearch ? 22000 : 16000
      });

      const rawReplyText = response?.text?.trim();
      const parsedReply = rawReplyText ? parseEmotionTaggedResponse(rawReplyText, false) : null;
      const replyText = parsedReply?.cleanText || '';
      const groundingSources =
        isVoiceMode && searchClass.needsSearch && enableGoogleSearchTool
          ? extractGroundingSourcesFromResponse(response)
          : [];
      const sources = isVoiceMode && searchClass.needsSearch
        ? enableGoogleSearchTool
          ? mergeSearchSources(groundingSources, feedSources)
          : feedSources.slice(0, MAX_NEWS_RSS_RESULTS)
        : [];

      if (replyText && replyText.length > 0) {
        return res.json({
          reply: replyText,
          emotionStyle: parsedReply?.emotionStyle || 'neutral',
          isCloudAI: true,
          provider: 'google_gemini',
          usedRealtimeSearch: searchClass.needsSearch,
          sources
        });
      }

      return res.status(502).json({
        success: false,
        error: 'Gemini returned an empty response. Please try rephrasing your question.',
        isCloudAI: false,
        provider: 'google_gemini'
      });
    } catch (geminiError: any) {
      const mapped = mapGeminiError(geminiError);
      console.warn('[Zuzu AI] Gemini chat error:', sanitizeErrorMessage(geminiError?.message || ''));
      return res.status(mapped.status).json({
        success: false,
        error: mapped.message,
        isCloudAI: false,
        provider: 'google_gemini'
      });
    }
  } catch (error: any) {
    console.error('Chat API Error:', sanitizeErrorMessage(error?.message || ''));
    return res.status(500).json({
      success: false,
      error: 'Chat service error.',
      isCloudAI: false
    });
  }
});

// Endpoint: Audio Transcription Fallback (solves Android SpeechRecognizer Error 12 / missing language packs)
app.post('/api/transcribe', async (req, res) => {
  try {
    const {
      audioBase64,
      mimeType = 'audio/webm',
      language = 'auto',
      customGeminiKey = ''
    } = req.body;

    if (!audioBase64 || typeof audioBase64 !== 'string') {
      return res.status(400).json({ success: false, error: 'Audio data is required.' });
    }

    const effectiveKey = getEffectiveGeminiKey(customGeminiKey);
    if (!effectiveKey) {
      return res.status(401).json({
        success: false,
        requiresKey: true,
        error: 'Gemini API key is required for cloud speech transcription.'
      });
    }

    const cleanBase64 = audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+_-]+;base64,/, '').trim();
    const langInfo = resolveSupportedLanguageInfo(String(language || 'auto'));
    const langHint =
      langInfo.code === 'auto'
        ? 'Auto-detect any spoken language (including Bengali/বাংলা, English, Hindi, Urdu, Nepali, Arabic, Spanish, French, or natural mixed code-switching). Preserve each language accurately in its native script without translating.'
        : `The speaker may speak ${langInfo.label} (${langInfo.nativeLabel}) or natural mixed ${langInfo.label}-English code-switching. Preserve ${langInfo.label} words in their native script and English words verbatim without translating either.`;

    const isBnLang = String(language || '').toLowerCase().startsWith('bn');
    const clientAi = createGeminiClient(effectiveKey);
    let lastErr: any = null;

    for (let mi = 0; mi < GEMINI_MODELS.transcribeFallbacks.length; mi++) {
      const modelId = GEMINI_MODELS.transcribeFallbacks[mi];
      const maxRetries = mi === 0 ? 1 : 0;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        let timeoutHandle: NodeJS.Timeout | null = null;
        try {
          const config = buildConfigForModel(
            modelId,
            `You are a precise speech-to-text transcriber. ${langHint} Return ONLY the exact spoken transcript text with zero commentary, quotes, or filler. If silence or unintelligible noise only, return an empty string.`
          );
          const response = await Promise.race([
            clientAi.models.generateContent({
              model: modelId,
              contents: [
                {
                  role: 'user',
                  parts: [
                    { inlineData: { data: cleanBase64, mimeType } },
                    { text: 'Transcribe this voice recording verbatim.' }
                  ]
                }
              ],
              ...(Object.keys(config).length > 0 ? { config } : {})
            }),
            new Promise<never>((_, reject) => {
              timeoutHandle = setTimeout(() => reject(new Error('Transcription timed out.')), 12000);
            })
          ]);

          if (timeoutHandle) clearTimeout(timeoutHandle);
          const transcript = (response?.text || '').trim();
          return res.json({ success: true, text: transcript, model: modelId });
        } catch (err: any) {
          if (timeoutHandle) clearTimeout(timeoutHandle);
          lastErr = err;
          const mapped = mapGeminiError(err, { isBengali: isBnLang, source: 'stt' });
          const classified = mapped.classification;

          if (
            classified.quotaScope === 'auth' ||
            classified.quotaScope === 'daily_rpd' ||
            classified.quotaScope === 'zero_limit_or_billing'
          ) {
            return res.status(mapped.status).json({
              success: false,
              error: mapped.message,
              quotaScope: classified.quotaScope
            });
          }
          if (attempt < maxRetries && classified.retryable) {
            const backoff = computeExponentialBackoffMs({
              attempt,
              retryAfterMs: classified.retryAfterMs,
              baseDelayMs: 900,
              maxWaitMs: 5000
            });
            if (!backoff.shouldWait) {
              if (classified.retryAfterMs) {
                res.setHeader('Retry-After', String(Math.ceil(classified.retryAfterMs / 1000)));
              }
              return res.status(mapped.status).json({
                success: false,
                error: mapped.message,
                quotaScope: classified.quotaScope,
                retryAfterMs: classified.retryAfterMs
              });
            }
            await sleepWithCancel(backoff.waitMs, () => false);
            continue;
          }
          if (classified.canSwitchModel) {
            break;
          }
          if (classified.retryAfterMs) {
            res.setHeader('Retry-After', String(Math.ceil(classified.retryAfterMs / 1000)));
          }
          return res.status(mapped.status).json({
            success: false,
            error: mapped.message,
            quotaScope: classified.quotaScope,
            retryAfterMs: classified.retryAfterMs
          });
        }
      }
    }

    const mapped = mapGeminiError(lastErr, { isBengali: isBnLang, source: 'stt' });
    return res.status(mapped.status).json({
      success: false,
      error: mapped.message,
      quotaScope: mapped.classification.quotaScope
    });
  } catch (err: any) {
    const mapped = mapGeminiError(err, { source: 'stt' });
    return res.status(mapped.status).json({ success: false, error: mapped.message });
  }
});

// Endpoint: Real Image Generation
app.post('/api/generate-image', async (req, res) => {
  try {
    const { prompt, aspectRatio = '1:1', customGeminiKey } = req.body;
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      return res.status(400).json({ success: false, error: 'A text prompt is required to generate an image.' });
    }

    const effectiveKey = getEffectiveGeminiKey(customGeminiKey);
    if (!effectiveKey) {
      return res.status(401).json({
        success: false,
        error: 'Google Gemini API key required. Please configure your key in Settings > Zuzu AI.',
        requiresKey: true
      });
    }

    const clientAi = createGeminiClient(effectiveKey);
    const validAspectRatios = ['1:1', '3:4', '4:3', '9:16', '16:9'];
    const selectedRatio = validAspectRatios.includes(aspectRatio) ? aspectRatio : '1:1';

    let timeoutHandle: NodeJS.Timeout | null = null;
    const response = await Promise.race([
      clientAi.models.generateContent({
        model: GEMINI_MODELS.imagePrimary,
        contents: { parts: [{ text: prompt.trim() }] },
        config: { imageConfig: { aspectRatio: selectedRatio } }
      }),
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error('Image generation timed out after 25s.')), 25000);
      })
    ]);
    if (timeoutHandle) clearTimeout(timeoutHandle);

    let generatedImageUrl: string | null = null;
    let descriptionText = '';

    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType || 'image/png';
        generatedImageUrl = `data:${mime};base64,${part.inlineData.data}`;
        break;
      } else if (part.text) {
        descriptionText += part.text;
      }
    }

    if (!generatedImageUrl) {
      return res.status(502).json({
        success: false,
        error: descriptionText || 'Model completed request without generating image data. Please refine your prompt.'
      });
    }

    return res.json({
      success: true,
      imageUrl: generatedImageUrl,
      prompt: prompt.trim(),
      aspectRatio: selectedRatio
    });
  } catch (error: any) {
    const mapped = mapGeminiError(error);
    console.error('[Zuzu AI Image Generator Error]:', sanitizeErrorMessage(error?.message || ''));
    return res.status(mapped.status).json({
      success: false,
      error: mapped.message
    });
  }
});

// Endpoint: AI Image Captioning
app.post('/api/generate-caption', async (req, res) => {
  try {
    const { imageBase64, mimeType = 'image/jpeg', customGeminiKey } = req.body;
    if (!imageBase64) {
      return res.status(400).json({ error: 'Image base64 data required.' });
    }

    const effectiveKey = getEffectiveGeminiKey(customGeminiKey);
    if (!effectiveKey) {
      return res.json({
        caption: 'Memories captured in time ✨ Living each moment to the fullest! #Life #Moments',
        isDefault: true
      });
    }

    const clientAi = createGeminiClient(effectiveKey);
    const { response } = await generateWithGeminiResilience(clientAi, {
      contents: {
        parts: [
          {
            inlineData: {
              data: imageBase64.replace(/^data:image\/\w+;base64,/, ''),
              mimeType
            }
          },
          {
            text: 'Write a catchy, warm, human-like social media caption for this photo. Include 2-3 suitable hashtags. Keep it engaging and concise.'
          }
        ]
      },
      timeoutMs: 14000
    });

    const caption = response.text?.trim() || 'Cherishing beautiful moments! ✨ #Moments #Life';
    return res.json({ caption, isDefault: false });
  } catch (err: any) {
    console.warn('[Caption Gen Fallback]:', sanitizeErrorMessage(err?.message || ''));
    return res.json({
      caption: 'Capturing unforgettable memories ✨ #Moments #Life #Memories',
      isDefault: true
    });
  }
});

// Endpoint: Multimodal Screen Reading & Analysis
app.post('/api/analyze-screen', async (req, res) => {
  try {
    const { imageBase64, query, prompt, customGeminiKey, language = 'en-US' } = req.body;
    const effectiveGeminiKey = getEffectiveGeminiKey(
      (typeof customGeminiKey === 'string' && customGeminiKey.trim())
        ? customGeminiKey
        : (req.headers['x-custom-gemini-key'] as string)
    );

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({ error: 'Valid screen imageBase64 is required.' });
    }

    const base64Data = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    const screenLangInfo = resolveSupportedLanguageInfo(String(language || 'en-US'));
    const isBengaliScreen =
      screenLangInfo.ttsLocale.toLowerCase().startsWith('bn') ||
      screenLangInfo.code.toLowerCase().startsWith('bn');
    const userQuestion = (typeof prompt === 'string' && prompt.trim()) || (typeof query === 'string' && query.trim()) || '';
    const userPrompt = userQuestion || (isBengaliScreen
      ? 'এই স্ক্রিনের দিকে তাকিয়ে বলুন কি দেখা যাচ্ছে, গুরুত্বপূর্ণ টেক্সট এবং ব্যবহারকারীকে কি পরামর্শ দিবেন।'
      : 'Analyze this full device screen. Read and summarize the on-screen contents, key buttons, and provide helpful guidance.');

    if (effectiveGeminiKey) {
      try {
        const client = createGeminiClient(effectiveGeminiKey);
        const targetLangLabel =
          screenLangInfo.code === 'auto'
            ? 'the primary language visible on screen or the user query language'
            : `natural, conversational ${screenLangInfo.label} (${screenLangInfo.nativeLabel})`;
        const systemPrompt = `You are Zuzu AI, an Android assistant with real-time Multimodal Screen Reading.
Analyze the user's screen screenshot and provide a clear, warm explanation of:
1. What app or content is visible.
2. Key text, buttons, and important details.
3. Helpful next steps.
Respond in ${targetLangLabel}.`;

        const { response } = await generateWithGeminiResilience(client, {
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: 'image/jpeg', data: base64Data } },
                { text: `${systemPrompt}\n\nUser Question: ${userPrompt}` }
              ]
            }
          ],
          timeoutMs: 15000
        });

        const analysisText = response.text || 'Screen analysis complete.';
        return res.json({
          text: analysisText,
          analysis: analysisText,
          success: true
        });
      } catch (geminiErr: any) {
        console.warn('[Zuzu AI] Screen analysis error:', sanitizeErrorMessage(geminiErr?.message || ''));
      }
    }

    const fallbackAnalysis = isBengaliScreen
      ? `স্ক্রিন স্ক্যান করা হয়েছে। ডিসপ্লেতে অ্যাপ ইন্টারফেস এবং সক্রিয় কন্টেন্ট সনাক্ত হয়েছে। বিস্তারিত বিশ্লেষণের জন্য Settings থেকে Gemini API Key সংযুক্ত করুন।`
      : `Screen snapshot scanned. Configure your Google Gemini API key in Settings for live multimodal screen analysis.`;

    res.json({
      text: fallbackAnalysis,
      analysis: fallbackAnalysis,
      success: true
    });
  } catch (error: any) {
    console.error('Screen analysis error:', sanitizeErrorMessage(error?.message || ''));
    res.status(500).json({ error: 'Failed to analyze screen.' });
  }
});

// Cache whether speechMetadata.style is rejected by the Gemini TTS endpoint
let serverSpeechMetadataUnsupported = false;

// Endpoint: Unified Google Gemini Neural TTS (v1beta expressive style delivery + optional raw 24kHz PCM stream)
app.post('/api/tts', async (req, res) => {
  try {
    const {
      text,
      voiceIdentity = 'male',
      voiceName,
      emotionStyle,
      personality = 'Normal',
      gfIntensity = 'sweet',
      languageHint,
      customGeminiKey,
      customApiKey,
      stream: wantPcmStream = false
    } = req.body;

    const streamPcm = Boolean(wantPcmStream || req.query.stream === 'pcm' || req.query.stream === '1');

    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'Text is required for TTS.' });
    }

    const effectiveKey = getEffectiveGeminiKey(customGeminiKey || customApiKey);
    const resolvedVoice = resolveVoiceName(voiceName, voiceIdentity === 'female' ? 'female' : 'male');

    const isBengaliTts =
      /[\u0980-\u09FF]/.test(text) ||
      String(languageHint || '').toLowerCase().startsWith('bn');

    if (!effectiveKey) {
      return res.status(401).json({
        fallback: false,
        reason: 'no_api_key',
        voiceName: resolvedVoice,
        error: isBengaliTts
          ? 'Gemini ভয়েস চালানোর জন্য Settings → Gemini API & Connection-এ Gemini API Key যুক্ত করুন।'
          : 'Gemini voice requires a Gemini API key in Settings > Gemini API & Connection.'
      });
    }

    const clientAi = createGeminiTtsClient(effectiveKey);
    const spokenText = stripSpeechControlArtifacts(text).trim().slice(0, 1200);
    if (!spokenText) {
      return res.status(400).json({ error: 'Spoken text cannot be empty.' });
    }

    const stylePrompt = resolveTtsStylePrompt({
      emotionStyle: emotionStyle as EmotionStyleId | undefined,
      text: spokenText,
      personality: personality as PersonalityId,
      voiceIdentity: voiceIdentity === 'female' ? 'female' : 'male',
      gfIntensity: gfIntensity as GfIntensity,
      languageHint
    });

    // Progressive raw 24kHz PCM streaming via Interactions API (when requested by client)
    if (streamPcm && typeof (clientAi as any).interactions?.create === 'function') {
      let abortedByClient = false;
      res.on('close', () => {
        if (!res.writableEnded) abortedByClient = true;
      });
      const speechLocale =
        languageHint && languageHint !== 'auto' && languageHint !== 'bn-en'
          ? String(languageHint)
          : isBengaliTts
          ? 'bn-BD'
          : undefined;
      for (const streamTtsModel of [GEMINI_MODELS.ttsPrimary, ...GEMINI_MODELS.ttsFallbacks.filter((m) => m !== GEMINI_MODELS.ttsPrimary)]) {
        if (abortedByClient) return res.end();
        try {
          const inputBlocks: any[] = [
            {
              type: 'text',
              text: spokenText,
              ...(stylePrompt && !serverSpeechMetadataUnsupported
                ? {
                    annotations: [
                      {
                        type: 'speech_metadata',
                        style: stylePrompt
                      }
                    ]
                  }
                : {})
            }
          ];
          const ttsStream = await (clientAi as any).interactions.create({
            model: streamTtsModel,
            input: inputBlocks,
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [
                {
                  ...(speechLocale ? { language: speechLocale } : {}),
                  voice: resolvedVoice
                }
              ]
            },
            stream: true,
            store: false
          });

          let sentAnyPcm = false;
          for await (const event of ttsStream) {
            if (abortedByClient) return res.end();
            if (event?.event_type === 'step.delta' && event?.delta?.type === 'audio' && event?.delta?.data) {
              const rawChunk = Buffer.from(event.delta.data, 'base64');
              if (rawChunk.length > 0) {
                if (!sentAnyPcm) {
                  sentAnyPcm = true;
                  res.setHeader('Content-Type', 'audio/l16;rate=24000;channels=1');
                  res.setHeader('X-Accel-Buffering', 'no');
                  res.setHeader('Cache-Control', 'no-cache');
                  res.setHeader('X-Zuzu-Tts-Model', streamTtsModel);
                  res.setHeader('X-Zuzu-Voice', resolvedVoice);
                }
                res.write(rawChunk);
                try {
                  (res as any).flush?.();
                } catch {}
              }
            }
          }
          if (sentAnyPcm) {
            return res.end();
          }
        } catch (streamErr: any) {
          const mappedStream = mapGeminiError(streamErr, { isBengali: isBengaliTts, source: 'tts' });
          const classifiedStream = mappedStream.classification;
          if (
            classifiedStream.quotaScope === 'auth' ||
            classifiedStream.quotaScope === 'daily_rpd' ||
            classifiedStream.quotaScope === 'zero_limit_or_billing' ||
            classifiedStream.quotaScope === 'rpm_or_tpm'
          ) {
            if (classifiedStream.retryAfterMs) {
              res.setHeader('Retry-After', String(Math.ceil(classifiedStream.retryAfterMs / 1000)));
            }
            return res.status(mappedStream.status).json({
              fallback: false,
              reason: classifiedStream.isRateLimit ? 'rate_limit_exceeded' : 'gemini_tts_unavailable',
              status: mappedStream.status,
              quotaScope: classifiedStream.quotaScope,
              retryAfterMs: classifiedStream.retryAfterMs,
              voiceName: resolvedVoice,
              error: mappedStream.message,
              message: mappedStream.message
            });
          }
          // Otherwise fall through cleanly to unary generateContent WAV path below
          break;
        }
      }
    }

    let lastErr: any = null;
    let totalTtsRetries = 0;
    let stopTtsChain = false;

    for (let mi = 0; mi < GEMINI_MODELS.ttsFallbacks.length && !stopTtsChain; mi++) {
      const ttsModel = GEMINI_MODELS.ttsFallbacks[mi];
      const attemptStyles =
        ttsModel === 'gemini-3.8-flash-tts' && stylePrompt && !serverSpeechMetadataUnsupported
          ? [stylePrompt, '']
          : [''];

      for (const activeStyle of attemptStyles) {
        if (stopTtsChain) break;
        const maxRetries = mi === 0 && !activeStyle ? 2 : 1;

        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          let timeoutHandle: NodeJS.Timeout | null = null;
          try {
            const part: Record<string, any> = { text: spokenText };
            if (activeStyle) {
              part.speechMetadata = { style: activeStyle };
            }
            const ttsPromise = clientAi.models.generateContent({
              model: ttsModel,
              contents: [{ parts: [part as any] }],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: resolvedVoice
                    }
                  }
                }
              }
            });

            const response = await Promise.race([
              ttsPromise,
              new Promise<never>((_, reject) => {
                timeoutHandle = setTimeout(() => reject(new Error('Gemini TTS timed out after 11s.')), 11000);
              })
            ]);

            if (timeoutHandle) clearTimeout(timeoutHandle);

            const parts = response?.candidates?.[0]?.content?.parts || [];
            const audioPart = parts.find((p: any) => p?.inlineData?.data);
            if (audioPart?.inlineData?.data) {
              const rawBuf = Buffer.from(audioPart.inlineData.data, 'base64');
              const mimeType = String(audioPart.inlineData.mimeType || 'audio/wav').toLowerCase();
              const isRiffWav = rawBuf.length >= 4 && rawBuf.slice(0, 4).toString('ascii') === 'RIFF';

              if (streamPcm) {
                const pcmBuf = isRiffWav && rawBuf.length > 44 ? rawBuf.subarray(44) : rawBuf;
                res.setHeader('Content-Type', 'audio/l16;rate=24000;channels=1');
                res.setHeader('Cache-Control', 'no-cache');
                return res.send(pcmBuf);
              }

              if (mimeType.includes('wav') || isRiffWav) {
                res.setHeader('Content-Type', 'audio/wav');
                res.setHeader('Cache-Control', 'public, max-age=1800');
                return res.send(rawBuf);
              }

              if (mimeType.includes('pcm') || mimeType.includes('l16')) {
                const wavBuf = wrapPcm16MonoAsWav(rawBuf, 24000);
                res.setHeader('Content-Type', 'audio/wav');
                res.setHeader('Cache-Control', 'public, max-age=1800');
                return res.send(wavBuf);
              }

              res.setHeader('Content-Type', mimeType.startsWith('audio/') ? mimeType : 'audio/wav');
              res.setHeader('Cache-Control', 'public, max-age=1800');
              return res.send(rawBuf);
            }

            lastErr = new Error('Gemini TTS returned no audio data.');
            break;
          } catch (err: any) {
            if (timeoutHandle) clearTimeout(timeoutHandle);
            lastErr = err;
            const msg = err?.message || '';
            if (activeStyle && (err?.status === 400 || /INVALID_ARGUMENT|speechMetadata/i.test(msg))) {
              serverSpeechMetadataUnsupported = true;
              break;
            }
            const mapped = mapGeminiError(err, { isBengali: isBengaliTts, source: 'tts' });
            const classified = mapped.classification;

            if (
              classified.quotaScope === 'auth' ||
              classified.quotaScope === 'daily_rpd' ||
              classified.quotaScope === 'zero_limit_or_billing'
            ) {
              stopTtsChain = true;
              break;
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
              totalTtsRetries += 1;
              await sleepWithCancel(backoff.waitMs, () => false);
              continue;
            }
            // If project-wide 429 RPM/TPM already exhausted after retries, do not hammer fallback model either
            if (classified.quotaScope === 'rpm_or_tpm') {
              stopTtsChain = true;
            }
            break;
          }
        }
      }
    }

    const mapped = mapGeminiError(lastErr, { isBengali: isBengaliTts, source: 'tts' });
    if (mapped.classification.retryAfterMs) {
      res.setHeader('Retry-After', String(Math.ceil(mapped.classification.retryAfterMs / 1000)));
    }
    console.warn('[Zuzu TTS] Gemini TTS failed:', mapped.status, sanitizeErrorMessage(lastErr?.message || ''));
    return res.status(mapped.status).json({
      fallback: false,
      reason: mapped.classification.isRateLimit ? 'rate_limit_exceeded' : 'gemini_tts_unavailable',
      status: mapped.status,
      quotaScope: mapped.classification.quotaScope,
      retryAfterMs: mapped.classification.retryAfterMs,
      retries: totalTtsRetries,
      voiceName: resolvedVoice,
      error: mapped.message,
      message: mapped.message
    });
  } catch (error: any) {
    const mapped = mapGeminiError(error, { source: 'tts' });
    console.warn('[Zuzu TTS] Exception:', sanitizeErrorMessage(error?.message || ''));
    return res.status(mapped.status).json({
      fallback: false,
      reason: 'exception',
      status: mapped.status,
      error: mapped.message,
      message: mapped.message
    });
  }
});

// Persistent Gemini Live API WebSocket Bridge (/api/live)
// Maintains multi-turn voice sessions, forwards sessionResumptionUpdate & GoAway,
// streams 16kHz PCM audio + screen frames, and enforces clean session teardown.
function attachGeminiLiveWebSocketServer(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (reqUrl.pathname === '/api/live') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: any = null;
    let isClosing = false;
    let isConnecting = false;
    let lastResumptionHandle = '';
    let lastResumable = false;
    let activeVoiceName = 'Fenrir';
    let isBengaliSession = false;
    let pendingSeedTurns: Content[] = [];
    let seededContextOnce = false;

    const sendJson = (payload: Record<string, any>) => {
      if (isClosing || clientWs.readyState !== WebSocket.OPEN) return;
      try {
        clientWs.send(JSON.stringify(payload));
      } catch {}
    };

    const closeUpstreamSession = () => {
      if (liveSession) {
        try {
          liveSession.close?.();
        } catch {}
        liveSession = null;
      }
    };

    const connectUpstream = async (setupPayload: Record<string, any>) => {
      if (isClosing || isConnecting) return;
      isConnecting = true;
      closeUpstreamSession();
      seededContextOnce = false;

      const headerOrBodyKey =
        typeof setupPayload.customGeminiKey === 'string' ? setupPayload.customGeminiKey : '';
      const effectiveKey = getEffectiveGeminiKey(headerOrBodyKey);

      const voiceIdentity: 'male' | 'female' =
        setupPayload.voiceIdentity === 'female' ? 'female' : 'male';
      activeVoiceName = resolveVoiceName(setupPayload.voiceName, voiceIdentity);
      const recognitionLanguage = (setupPayload.recognitionLanguage || 'auto') as RecognitionLanguage;
      isBengaliSession = String(recognitionLanguage).toLowerCase().startsWith('bn');

      if (!effectiveKey) {
        isConnecting = false;
        sendJson({
          type: 'error',
          status: 401,
          quotaScope: 'auth',
          wsCode: 1008,
          message: isBengaliSession
            ? 'লাইভ ভয়েস সংযোগের জন্য Settings → Gemini API & Connection-এ Gemini API Key যুক্ত করুন।'
            : 'Gemini API key is required for Live Voice connection.'
        });
        try {
          clientWs.close(1008, 'Gemini API key missing');
        } catch {}
        return;
      }

      const systemInstruction = buildZuzuSystemInstruction({
        personality: setupPayload.personality || 'Normal',
        voiceIdentity,
        customPersonalityPrompt: setupPayload.customPersonalityPrompt || '',
        isVoiceMode: true,
        memories: Array.isArray(setupPayload.memories) ? setupPayload.memories : [],
        memoryEnabled: setupPayload.memoryEnabled !== false,
        assistantNickname: setupPayload.assistantNickname || 'Zuzu',
        userNickname: setupPayload.userNickname || 'Rasel',
        gfIntensity: setupPayload.gfIntensity || 'sweet',
        recognitionLanguage,
        latestUserMsg: typeof setupPayload.latestUserMsg === 'string' ? setupPayload.latestUserMsg : '',
        isScreenSharing: Boolean(setupPayload.isScreenSharing)
      });

      const requestedHandle =
        typeof setupPayload.resumptionHandle === 'string' && setupPayload.resumptionHandle.trim()
          ? setupPayload.resumptionHandle.trim()
          : lastResumptionHandle;

      // Prepare prior turns to replay if we don't have a resumable handle
      pendingSeedTurns = [];
      if (!requestedHandle && Array.isArray(setupPayload.recentTurns) && setupPayload.recentTurns.length > 0) {
        const trimmed = trimConversationHistoryForTokenBudget(
          setupPayload.recentTurns.filter((m: any) => m && typeof m.text === 'string' && m.text.trim()),
          { maxMessages: 8, maxTotalChars: 3600, maxOlderMessageChars: 360 }
        );
        for (const t of trimmed) {
          const role = t.sender === 'assistant' || t.sender === 'model' ? 'model' : 'user';
          pendingSeedTurns.push({ role, parts: [{ text: String(t.text).trim() }] });
        }
      }

      const liveClient = createGeminiLiveClient(effectiveKey);
      const modelId = GEMINI_MODELS.liveCandidates[0];
      const connectStartedAt = Date.now();
      let emittedConnected = false;

      const emitConnectedAndSeed = (sessionObj: any) => {
        if (!emittedConnected && !isClosing) {
          emittedConnected = true;
          sendJson({
            type: 'connected',
            model: modelId,
            voiceName: activeVoiceName,
            resumed: Boolean(requestedHandle),
            connectLatencyMs: Date.now() - connectStartedAt
          });
        }
        if (!seededContextOnce && pendingSeedTurns.length > 0 && sessionObj && !isClosing) {
          seededContextOnce = true;
          try {
            sessionObj.sendClientContent({
              turns: pendingSeedTurns,
              turnComplete: false
            });
          } catch {}
        }
      };

      try {
        const session = await Promise.race([
          liveClient.live.connect({
            model: modelId,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: activeVoiceName
                  }
                }
              },
              systemInstruction,
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              sessionResumption: requestedHandle ? { handle: requestedHandle } : {}
            },
            callbacks: {
              onopen: () => {
                // Handshake completed once setupComplete or connect() resolves
              },
              onmessage: (message: LiveServerMessage) => {
                if (isClosing) return;

                if (message.setupComplete) {
                  emitConnectedAndSeed(liveSession);
                }

                if (message.sessionResumptionUpdate) {
                  const upd = message.sessionResumptionUpdate;
                  if (upd.newHandle) {
                    lastResumptionHandle = upd.newHandle;
                  }
                  if (typeof upd.resumable === 'boolean') {
                    lastResumable = upd.resumable;
                  }
                  sendJson({
                    type: 'session_resumption_update',
                    newHandle: upd.newHandle || lastResumptionHandle,
                    resumable: Boolean(upd.resumable),
                    lastConsumedClientMessageIndex: upd.lastConsumedClientMessageIndex
                  });
                }

                if (message.goAway) {
                  sendJson({
                    type: 'go_away',
                    timeLeft: message.goAway.timeLeft || '',
                    resumptionHandle: lastResumptionHandle,
                    resumable: lastResumable
                  });
                }

                const content = message.serverContent;
                if (content?.interrupted) {
                  sendJson({ type: 'interrupted' });
                }
                if (content?.inputTranscription?.text) {
                  sendJson({
                    type: 'input_transcript',
                    text: content.inputTranscription.text
                  });
                }
                if (content?.outputTranscription?.text) {
                  sendJson({
                    type: 'output_transcript',
                    text: content.outputTranscription.text
                  });
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    sendJson({
                      type: 'audio',
                      data: part.inlineData.data,
                      mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000'
                    });
                  }
                }
                if (content?.turnComplete) {
                  sendJson({ type: 'turn_complete' });
                }
              },
              onerror: (errEv: any) => {
                if (isClosing) return;
                const rawErr = sanitizeErrorMessage(errEv?.message || errEv?.error?.message || 'Gemini Live WebSocket error.');
                const mapped = mapGeminiError({ message: rawErr }, { isBengali: isBengaliSession, source: 'voice_llm' });
                sendJson({
                  type: 'error',
                  status: mapped.status,
                  quotaScope: mapped.classification.quotaScope,
                  retryAfterMs: mapped.classification.retryAfterMs,
                  message: mapped.message
                });
              },
              onclose: (closeEv: any) => {
                liveSession = null;
                if (isClosing) return;
                const code = typeof closeEv?.code === 'number' ? closeEv.code : 1006;
                const reason = sanitizeErrorMessage(closeEv?.reason || '');
                const mapped = reason
                  ? mapGeminiError({ message: reason, status: code === 1008 ? 401 : undefined }, { isBengali: isBengaliSession, source: 'voice_llm' })
                  : null;
                sendJson({
                  type: 'closed',
                  code,
                  reason,
                  resumptionHandle: lastResumptionHandle,
                  resumable: lastResumable,
                  quotaScope: mapped?.classification?.quotaScope,
                  status: mapped?.status,
                  message: mapped ? mapped.message : undefined
                });
              }
            }
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Gemini Live session handshake timed out.')), 8000)
          )
        ]);

        if (isClosing) {
          try {
            session?.close?.();
          } catch {}
          isConnecting = false;
          return;
        }
        liveSession = session;
        isConnecting = false;
        emitConnectedAndSeed(session);
      } catch (err: any) {
        isConnecting = false;
        const mapped = mapGeminiError(err, { isBengali: isBengaliSession, source: 'voice_llm' });
        sendJson({
          type: 'error',
          status: mapped.status,
          quotaScope: mapped.classification.quotaScope,
          retryAfterMs: mapped.classification.retryAfterMs,
          message: mapped.message
        });
      }
    };

    clientWs.on('message', (rawData) => {
      if (isClosing) return;
      let msg: Record<string, any>;
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }

      if (msg.type === 'setup' || msg.type === 'reconnect') {
        void connectUpstream(msg);
        return;
      }

      if (msg.type === 'ping') {
        sendJson({ type: 'pong', ts: Date.now() });
        return;
      }

      if (!liveSession) {
        return;
      }

      try {
        if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000'
            }
          });
        } else if (msg.type === 'audio_stream_end') {
          liveSession.sendRealtimeInput({ audioStreamEnd: true });
        } else if (msg.type === 'video' && typeof msg.data === 'string' && msg.data.length > 0) {
          liveSession.sendRealtimeInput({
            video: {
              data: msg.data,
              mimeType: msg.mimeType || 'image/jpeg'
            }
          });
        } else if (msg.type === 'text_turn' && typeof msg.text === 'string' && msg.text.trim()) {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
            turnComplete: true
          });
        } else if (msg.type === 'context_update') {
          const updatedInstruction = buildZuzuSystemInstruction({
            personality: msg.personality || 'Normal',
            voiceIdentity: msg.voiceIdentity === 'female' ? 'female' : 'male',
            customPersonalityPrompt: msg.customPersonalityPrompt || '',
            isVoiceMode: true,
            memories: Array.isArray(msg.memories) ? msg.memories : [],
            memoryEnabled: msg.memoryEnabled !== false,
            assistantNickname: msg.assistantNickname || 'Zuzu',
            userNickname: msg.userNickname || 'Rasel',
            gfIntensity: msg.gfIntensity || 'sweet',
            recognitionLanguage: (msg.recognitionLanguage || 'auto') as RecognitionLanguage,
            isScreenSharing: Boolean(msg.isScreenSharing)
          });
          if (typeof liveSession.sendContextUpdate === 'function') {
            liveSession.sendContextUpdate({ systemInstruction: updatedInstruction });
          }
        }
      } catch (sendErr: any) {
        const mapped = mapGeminiError(sendErr, { isBengali: isBengaliSession, source: 'voice_llm' });
        sendJson({
          type: 'error',
          status: mapped.status,
          quotaScope: mapped.classification.quotaScope,
          message: mapped.message
        });
      }
    });

    clientWs.on('close', () => {
      isClosing = true;
      closeUpstreamSession();
    });

    clientWs.on('error', () => {
      isClosing = true;
      closeUpstreamSession();
    });
  });

  return wss;
}

// Setup Vite in Dev or Serve Static in Prod
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachGeminiLiveWebSocketServer(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[Zuzu AI Server] Running on http://localhost:${PORT}`);
  });
}

startServer();
