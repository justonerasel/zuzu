/**
 * Shared Gemini API quota classification, Retry-After parsing, exponential backoff,
 * localized EN/BN quota messaging, and conversation token-budget optimization.
 * Used identically across Express server (server.ts) and client pipeline (src/utils/apiConfig.ts).
 */

export type GeminiQuotaScope =
  | 'rpm_or_tpm'
  | 'daily_rpd'
  | 'zero_limit_or_billing'
  | 'server_overloaded'
  | 'model_unavailable'
  | 'auth'
  | 'network'
  | 'unknown';

export type GeminiPipelineSource = 'chat' | 'voice_llm' | 'tts' | 'stt' | 'intent' | 'vision' | 'image';

export interface GeminiErrorClassification {
  status: number;
  isRateLimit: boolean;
  quotaScope: GeminiQuotaScope;
  retryable: boolean;
  canSwitchModel: boolean;
  retryAfterMs: number | null;
  rawSanitized: string;
  friendlyEn: string;
  friendlyBn: string;
}

export const INTERACTIVE_MAX_BACKOFF_RETRIES = 2;
export const INTERACTIVE_MAX_RETRY_WAIT_MS = 8500;

export function sanitizeGeminiErrorText(raw: string): string {
  return String(raw || '')
    .replace(/AIza[0-9A-Za-z-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]');
}

export function unwrapGeminiErrorPayload(errOrRaw: unknown): {
  rawMessage: string;
  status?: number;
  details?: any[];
} {
  if (!errOrRaw) {
    return { rawMessage: '' };
  }
  if (typeof errOrRaw === 'string') {
    const clean = sanitizeGeminiErrorText(errOrRaw);
    if (clean.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(clean);
        const inner = parsed?.error?.message || parsed?.message || clean;
        const details = Array.isArray(parsed?.error?.details)
          ? parsed.error.details
          : Array.isArray(parsed?.details)
          ? parsed.details
          : undefined;
        const code = typeof parsed?.error?.code === 'number' ? parsed.error.code : undefined;
        return {
          rawMessage: sanitizeGeminiErrorText(String(inner)),
          status: code,
          details
        };
      } catch {
        return { rawMessage: clean };
      }
    }
    return { rawMessage: clean };
  }

  const anyErr = errOrRaw as any;
  const status = typeof anyErr?.status === 'number' ? anyErr.status : typeof anyErr?.code === 'number' ? anyErr.code : undefined;
  const rawMsg = typeof anyErr?.message === 'string' ? anyErr.message : String(anyErr || '');
  const unwrapped = unwrapGeminiErrorPayload(rawMsg);
  const directDetails = Array.isArray(anyErr?.details)
    ? anyErr.details
    : Array.isArray(anyErr?.error?.details)
    ? anyErr.error.details
    : undefined;

  return {
    rawMessage: unwrapped.rawMessage || sanitizeGeminiErrorText(rawMsg),
    status: status ?? unwrapped.status,
    details: directDetails ?? unwrapped.details
  };
}

/**
 * Parses HTTP `Retry-After` headers (`"12"` or HTTP-date), Google `RetryInfo.retryDelay` (`"14s"`, `"1.5s"`),
 * or inline message hints (`"Please retry in 14.23s"`). Returns milliseconds or null.
 */
export function parseRetryAfterMs(params: {
  retryAfterHeader?: string | null;
  details?: any[];
  rawMessage?: string;
}): number | null {
  const { retryAfterHeader, details, rawMessage } = params;

  if (retryAfterHeader && retryAfterHeader.trim()) {
    const trimmed = retryAfterHeader.trim();
    const numericSec = Number(trimmed);
    if (Number.isFinite(numericSec) && numericSec >= 0) {
      return Math.round(numericSec * 1000);
    }
    const parsedDate = Date.parse(trimmed);
    if (Number.isFinite(parsedDate)) {
      const delta = parsedDate - Date.now();
      if (delta > 0) return delta;
    }
  }

  if (Array.isArray(details)) {
    for (const d of details) {
      const delayStr = typeof d?.retryDelay === 'string' ? d.retryDelay : '';
      if (delayStr) {
        const m = delayStr.match(/([\d.]+)\s*s/i);
        if (m) {
          const sec = parseFloat(m[1]);
          if (Number.isFinite(sec) && sec >= 0) return Math.round(sec * 1000);
        }
      }
    }
  }

  if (rawMessage) {
    const inlineMatch = rawMessage.match(/retry\s+(?:in|after)\s+([\d.]+)\s*(s|sec|seconds|ms)/i);
    if (inlineMatch) {
      const val = parseFloat(inlineMatch[1]);
      if (Number.isFinite(val) && val >= 0) {
        return inlineMatch[2].toLowerCase() === 'ms' ? Math.round(val) : Math.round(val * 1000);
      }
    }
  }

  return null;
}

/**
 * Computes bounded exponential backoff with small jitter, respecting server Retry-After delays.
 * Returns null if the requested wait exceeds interactive limits (prevents 60s silent freezes).
 */
export function computeExponentialBackoffMs(params: {
  attempt: number; // 0-based retry index (0 = first retry, 1 = second retry)
  retryAfterMs?: number | null;
  baseDelayMs?: number;
  maxWaitMs?: number;
}): { shouldWait: boolean; waitMs: number } {
  const baseDelayMs = params.baseDelayMs ?? 1000;
  const maxWaitMs = params.maxWaitMs ?? INTERACTIVE_MAX_RETRY_WAIT_MS;
  const serverWait = params.retryAfterMs ?? null;

  // If Google explicitly says wait > maxWaitMs (e.g., 45s cooldown), fail fast and inform the user clearly.
  if (serverWait !== null && serverWait > maxWaitMs) {
    return { shouldWait: false, waitMs: serverWait };
  }

  const exp = Math.min(maxWaitMs, baseDelayMs * Math.pow(2, Math.max(0, params.attempt)));
  const jitter = Math.round(Math.random() * 280);
  const candidate = Math.min(maxWaitMs, exp + jitter);
  const waitMs = serverWait !== null ? Math.max(candidate, Math.min(maxWaitMs, serverWait)) : candidate;
  return { shouldWait: true, waitMs };
}

export function classifyGeminiError(params: {
  errorOrMessage: unknown;
  httpStatus?: number;
  retryAfterHeader?: string | null;
  source?: GeminiPipelineSource;
}): GeminiErrorClassification {
  const unwrapped = unwrapGeminiErrorPayload(params.errorOrMessage);
  const status = params.httpStatus ?? unwrapped.status ?? 0;
  const msg = unwrapped.rawMessage || '';
  const retryAfterMs = parseRetryAfterMs({
    retryAfterHeader: params.retryAfterHeader,
    details: unwrapped.details,
    rawMessage: msg
  });

  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|API_KEY_SERVICE_BLOCKED/i.test(msg)
  ) {
    const isForbidden = status === 403 || /PERMISSION_DENIED|API_KEY_SERVICE_BLOCKED/i.test(msg);
    return {
      status: isForbidden ? 403 : 401,
      isRateLimit: false,
      quotaScope: 'auth',
      retryable: false,
      canSwitchModel: false,
      retryAfterMs: null,
      rawSanitized: msg,
      friendlyEn: isForbidden
        ? 'Gemini API access denied (403). Enable the Generative Language API for this key in Google AI Studio.'
        : 'Invalid Gemini API Key. Please check your key in Settings > Gemini API & Connection.',
      friendlyBn: isForbidden
        ? 'Gemini API অ্যাক্সেস অনুমোদিত নয় (403)। Google AI Studio-তে Generative Language API চালু করুন।'
        : 'আপনার Gemini API Key-টি সঠিক নয়। অনুগ্রহ করে Settings → Gemini API & Connection থেকে Key যাচাই করুন।'
    };
  }

  const is429 =
    status === 429 || /RESOURCE_EXHAUSTED|\b429\b|quota|rate[- ]?limit|too many requests/i.test(msg);

  if (is429) {
    const waitSec = retryAfterMs && retryAfterMs > 0 ? Math.max(1, Math.ceil(retryAfterMs / 1000)) : null;

    // 1. Free-tier disabled / limit: 0 / billing required on this model or project
    if (
      /limit:\s*0|PerModel.*0|billing|check your plan and billing|GenerateRequestsPerDayPerProjectPerModel-FreeTier.*limit:\s*0/i.test(msg)
    ) {
      return {
        status: 429,
        isRateLimit: true,
        quotaScope: 'zero_limit_or_billing',
        retryable: false,
        canSwitchModel: params.source !== 'tts', // model-specific 0-limit on one text model might work on lite model, never retry loop
        retryAfterMs,
        rawSanitized: msg,
        friendlyEn:
          params.source === 'tts'
            ? 'Gemini voice (TTS) quota is 0 or restricted on this API key tier. Check your Google AI Studio quota or billing.'
            : 'This Gemini model has a 0 quota limit or requires an active tier/billing plan in Google AI Studio.',
        friendlyBn:
          params.source === 'tts'
            ? 'এই API Key-তে Gemini ভয়েস (TTS) কোটা সীমাবদ্ধ বা 0 রয়েছে। অনুগ্রহ করে Google AI Studio-তে কোটা বা বিলিং যাচাই করুন।'
            : 'এই Gemini মডেলের কোটা সীমা 0 বা Google AI Studio-তে বিলিং/প্ল্যান সক্রিয় করা প্রয়োজন।'
      };
    }

    // 2. Daily RPD exhaustion (do NOT retry immediately; wait for daily reset or upgrade tier)
    if (/PerDay|RequestsPerDay|\bRPD\b|daily.*quota|quota.*per day/i.test(msg)) {
      return {
        status: 429,
        isRateLimit: true,
        quotaScope: 'daily_rpd',
        retryable: false,
        canSwitchModel: false,
        retryAfterMs,
        rawSanitized: msg,
        friendlyEn:
          'Daily Gemini API request quota (RPD) is exhausted for this API key. Please wait until the daily reset or upgrade your tier in Google AI Studio.',
        friendlyBn:
          'এই API Key-এর আজকের দৈনিক Gemini কোটা (RPD) শেষ হয়ে গেছে। দৈনিক কোটা রিসেট হওয়া পর্যন্ত অপেক্ষা করুন অথবা Google AI Studio-তে প্ল্যান আপগ্রেড করুন।'
      };
    }

    // 3. Transient per-minute RPM or TPM rate limit
    const waitEn = waitSec ? ` Please wait ~${waitSec}s and try again.` : ' Please wait a few seconds and try again.';
    const waitBn = waitSec
      ? ` অনুগ্রহ করে প্রায় ${waitSec} সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।`
      : ' অনুগ্রহ করে কয়েক সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।';

    const sourceHintEn =
      params.source === 'tts'
        ? 'Gemini voice (TTS) rate limit reached (shared API key RPM/TPM quota).'
        : params.source === 'stt'
        ? 'Gemini speech transcription rate limit reached (shared API key RPM/TPM quota).'
        : 'Gemini API rate limit reached (RPM/TPM quota exceeded).';
    const sourceHintBn =
      params.source === 'tts'
        ? 'Gemini ভয়েস (TTS)-এর প্রতি মিনিটের লিমিট সাময়িকভাবে পূর্ণ হয়েছে (একই API Key কোটা)।'
        : params.source === 'stt'
        ? 'Gemini অডিও ট্রান্সক্রিপশন লিমিট সাময়িকভাবে পূর্ণ হয়েছে (একই API Key কোটা)।'
        : 'Gemini API-র প্রতি মিনিটের লিমিট (RPM/TPM) সাময়িকভাবে পূর্ণ হয়েছে।';

    return {
      status: 429,
      isRateLimit: true,
      quotaScope: 'rpm_or_tpm',
      retryable: true,
      canSwitchModel: false, // Do NOT storm 5 sibling models on project-level 429
      retryAfterMs,
      rawSanitized: msg,
      friendlyEn: `${sourceHintEn}${waitEn}`,
      friendlyBn: `${sourceHintBn}${waitBn}`
    };
  }

  if (status === 404 || /404|NOT_FOUND|not found|not supported for generateContent|unknown model|invalid model|model.*not available|thinking/i.test(msg)) {
    return {
      status: 404,
      isRateLimit: false,
      quotaScope: 'model_unavailable',
      retryable: false,
      canSwitchModel: true,
      retryAfterMs: null,
      rawSanitized: msg,
      friendlyEn: 'Requested Gemini model is currently unavailable. Please try again.',
      friendlyBn: 'নির্বাচিত Gemini মডেলটি এখন পাওয়া যাচ্ছে না। অনুগ্রহ করে আবার চেষ্টা করুন।'
    };
  }

  if (status === 503 || /\b503\b|UNAVAILABLE|high demand|overloaded|Service Unavailable/i.test(msg)) {
    return {
      status: 503,
      isRateLimit: false,
      quotaScope: 'server_overloaded',
      retryable: true,
      canSwitchModel: true,
      retryAfterMs,
      rawSanitized: msg,
      friendlyEn: 'Google Gemini servers are experiencing temporary high demand (503). Please try again in a moment.',
      friendlyBn: 'Google Gemini সার্ভারে এখন সাময়িক অতিরিক্ত চাপ রয়েছে (503)। একটু পর আবার চেষ্টা করুন।'
    };
  }

  if (/timed out|timeout|aborted|Failed to fetch|NetworkError|fetch failed|ENOTFOUND|ECONNREFUSED/i.test(msg)) {
    return {
      status: 504,
      isRateLimit: false,
      quotaScope: 'network',
      retryable: false,
      canSwitchModel: true,
      retryAfterMs: null,
      rawSanitized: msg,
      friendlyEn: 'Network timeout or offline: Unable to reach Google Gemini servers.',
      friendlyBn: 'নেটওয়ার্ক টাইমআউট বা ইন্টারনেট সংযোগের কারণে Google Gemini সার্ভারে পৌঁছানো যায়নি।'
    };
  }

  return {
    status: status || 502,
    isRateLimit: false,
    quotaScope: 'unknown',
    retryable: false,
    canSwitchModel: false,
    retryAfterMs: null,
    rawSanitized: msg,
    friendlyEn: msg || `Google Gemini API error${status ? ` (${status})` : ''}.`,
    friendlyBn: msg || `Google Gemini API ত্রুটি${status ? ` (${status})` : ''}।`
  };
}

export function formatLocalizedGeminiError(
  classification: GeminiErrorClassification,
  isBengali: boolean
): string {
  return isBengali ? classification.friendlyBn : classification.friendlyEn;
}

/**
 * Optimizes conversation history for token efficiency & low latency (TPM + TTFB)
 * while strictly keeping the latest user message intact and recent conversation flow coherent.
 */
export function trimConversationHistoryForTokenBudget<
  T extends { sender: 'user' | 'assistant' | 'model' | string; text: string }
>(
  messages: T[],
  options?: {
    maxMessages?: number;
    maxTotalChars?: number;
    maxOlderMessageChars?: number;
    maxLatestMessageChars?: number;
  }
): T[] {
  const maxMessages = options?.maxMessages ?? 8;
  const maxTotalChars = options?.maxTotalChars ?? 4800;
  const maxOlderMessageChars = options?.maxOlderMessageChars ?? 460;
  const maxLatestMessageChars = options?.maxLatestMessageChars ?? 3600;

  const clean = messages.filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0);
  if (clean.length === 0) return [];

  const sliced = clean.slice(-maxMessages);
  const lastIdx = sliced.length - 1;

  const truncateClean = (txt: string, limit: number): string => {
    const t = txt.trim();
    if (t.length <= limit) return t;
    const cut = t.slice(0, limit - 3);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}...`;
  };

  // Start with latest turn in full (up to maxLatestMessageChars), then pack newest-to-oldest within maxTotalChars
  const out: T[] = [];
  let remainingBudget = maxTotalChars;

  for (let i = lastIdx; i >= 0; i--) {
    const msg = sliced[i];
    const isLatest = i === lastIdx;
    const cap = isLatest ? maxLatestMessageChars : maxOlderMessageChars;
    const candidateText = truncateClean(msg.text, cap);

    if (isLatest) {
      out.unshift({ ...msg, text: candidateText });
      remainingBudget -= candidateText.length;
      continue;
    }

    if (remainingBudget <= 80) break;
    if (candidateText.length <= remainingBudget) {
      out.unshift({ ...msg, text: candidateText });
      remainingBudget -= candidateText.length;
    } else {
      const fitted = truncateClean(candidateText, remainingBudget);
      if (fitted.length >= 24) {
        out.unshift({ ...msg, text: fitted });
      }
      break;
    }
  }

  return out;
}
