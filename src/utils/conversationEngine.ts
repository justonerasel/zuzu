import type {
  EmotionStyleId,
  GfIntensity,
  PersonalityId,
  RecognitionLanguage,
  UserMemory,
  VoiceIdentity
} from '../types/index.ts';
import {
  EMOTION_STYLES,
  normalizeEmotionStyleId
} from '../constants/emotionStyles.ts';

export const DEVELOPER_PUBLIC_PROFILE = {
  name: 'MD RASEL HOSSEN',
  username: 'justonerasel',
  background: 'Student, Computer Science',
  country: 'Bangladesh',
  role: 'Zuzu AI Creator / Independent AI Developer',
  interests: 'Artificial Intelligence, Software Development, Automation, Emerging Technologies'
} as const;

export interface SupportedLanguageInfo {
  code: RecognitionLanguage;
  shortLabel: string;
  label: string;
  nativeLabel: string;
  ttsLocale: string;
  capabilityNote?: string;
}

export const SUPPORTED_LANGUAGES: SupportedLanguageInfo[] = [
  { code: 'auto', shortLabel: 'Auto', label: 'Auto Detect', nativeLabel: 'Auto', ttsLocale: 'bn-BD', capabilityNote: 'Auto-detects Bengali, Banglish, English & global languages' },
  { code: 'bn-BD', shortLabel: 'বাংলা', label: 'Bengali', nativeLabel: 'বাংলা', ttsLocale: 'bn-BD', capabilityNote: 'Native Voice + Gemini STT/TTS' },
  { code: 'en-US', shortLabel: 'English', label: 'English (US)', nativeLabel: 'English (US)', ttsLocale: 'en-US', capabilityNote: 'Native Voice + Gemini STT/TTS' },
  { code: 'en-GB', shortLabel: 'English UK', label: 'English (UK)', nativeLabel: 'English (UK)', ttsLocale: 'en-GB', capabilityNote: 'Native Voice + Gemini STT/TTS' },
  { code: 'hi-IN', shortLabel: 'हिन्दी', label: 'Hindi', nativeLabel: 'हिन्दी', ttsLocale: 'hi-IN', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'ur-PK', shortLabel: 'اردو', label: 'Urdu', nativeLabel: 'اردو', ttsLocale: 'ur-PK', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'ne-NP', shortLabel: 'नेपाली', label: 'Nepali', nativeLabel: 'नेपाली', ttsLocale: 'ne-NP', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'ar-SA', shortLabel: 'العربية', label: 'Arabic', nativeLabel: 'العربية', ttsLocale: 'ar-SA', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'es-ES', shortLabel: 'Español', label: 'Spanish', nativeLabel: 'Español', ttsLocale: 'es-ES', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'fr-FR', shortLabel: 'Français', label: 'French', nativeLabel: 'Français', ttsLocale: 'fr-FR', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'de-DE', shortLabel: 'Deutsch', label: 'German', nativeLabel: 'Deutsch', ttsLocale: 'de-DE', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'it-IT', shortLabel: 'Italiano', label: 'Italian', nativeLabel: 'Italiano', ttsLocale: 'it-IT', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'pt-BR', shortLabel: 'Português', label: 'Portuguese', nativeLabel: 'Português', ttsLocale: 'pt-BR', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'ru-RU', shortLabel: 'Русский', label: 'Russian', nativeLabel: 'Русский', ttsLocale: 'ru-RU', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'ja-JP', shortLabel: '日本語', label: 'Japanese', nativeLabel: '日本語', ttsLocale: 'ja-JP', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'ko-KR', shortLabel: '한국어', label: 'Korean', nativeLabel: '한국어', ttsLocale: 'ko-KR', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'zh-CN', shortLabel: '中文', label: 'Chinese (Simplified)', nativeLabel: '简体中文', ttsLocale: 'zh-CN', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'zh-TW', shortLabel: '繁體中文', label: 'Chinese (Traditional)', nativeLabel: '繁體中文', ttsLocale: 'zh-TW', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'tr-TR', shortLabel: 'Türkçe', label: 'Turkish', nativeLabel: 'Türkçe', ttsLocale: 'tr-TR', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'id-ID', shortLabel: 'Bahasa ID', label: 'Indonesian', nativeLabel: 'Bahasa Indonesia', ttsLocale: 'id-ID', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'ms-MY', shortLabel: 'Bahasa MY', label: 'Malay', nativeLabel: 'Bahasa Melayu', ttsLocale: 'ms-MY', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'th-TH', shortLabel: 'ไทย', label: 'Thai', nativeLabel: 'ภาษาไทย', ttsLocale: 'th-TH', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'vi-VN', shortLabel: 'Tiếng Việt', label: 'Vietnamese', nativeLabel: 'Tiếng Việt', ttsLocale: 'vi-VN', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'ta-IN', shortLabel: 'தமிழ்', label: 'Tamil', nativeLabel: 'தமிழ்', ttsLocale: 'ta-IN', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'te-IN', shortLabel: 'తెలుగు', label: 'Telugu', nativeLabel: 'తెలుగు', ttsLocale: 'te-IN', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'mr-IN', shortLabel: 'मराठी', label: 'Marathi', nativeLabel: 'मराठी', ttsLocale: 'mr-IN', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'gu-IN', shortLabel: 'ગુજરાતી', label: 'Gujarati', nativeLabel: 'ગુજરાતી', ttsLocale: 'gu-IN', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'pa-IN', shortLabel: 'ਪੰਜਾਬੀ', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ', ttsLocale: 'pa-IN', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'fa-IR', shortLabel: 'فارسی', label: 'Persian', nativeLabel: 'فارسی', ttsLocale: 'fa-IR', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'nl-NL', shortLabel: 'Nederlands', label: 'Dutch', nativeLabel: 'Nederlands', ttsLocale: 'nl-NL', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'pl-PL', shortLabel: 'Polski', label: 'Polish', nativeLabel: 'Polski', ttsLocale: 'pl-PL', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'sv-SE', shortLabel: 'Svenska', label: 'Swedish', nativeLabel: 'Svenska', ttsLocale: 'sv-SE', capabilityNote: 'Gemini Audio STT + Gemini TTS' },
  { code: 'fil-PH', shortLabel: 'Filipino', label: 'Filipino', nativeLabel: 'Filipino', ttsLocale: 'fil-PH', capabilityNote: 'Gemini Audio STT + Gemini TTS' }
];

const DASHBOARD_LANGUAGE_CODES: string[] = [
  'auto',
  'en-US',
  'bn-BD',
  'hi-IN',
  'ur-PK',
  'ar-SA',
  'es-ES',
  'fr-FR',
  'de-DE',
  'ja-JP',
  'ko-KR',
  'pt-BR'
];

export const DASHBOARD_LANGUAGE_OPTIONS: SupportedLanguageInfo[] = DASHBOARD_LANGUAGE_CODES
  .map((code) => SUPPORTED_LANGUAGES.find((l) => l.code === code))
  .filter((item): item is SupportedLanguageInfo => Boolean(item));

const SESSION_LANG_KEY = 'zuzu_session_language_override';
let inMemorySessionLang: RecognitionLanguage | null = null;

export function getSessionLanguageOverride(): RecognitionLanguage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const val = window.sessionStorage.getItem(SESSION_LANG_KEY);
      if (val && isValidRecognitionLanguage(val) && val !== 'auto') {
        return val;
      }
      if (val === 'auto') return null;
    }
  } catch {}
  return inMemorySessionLang;
}

export function setSessionLanguageOverride(lang: RecognitionLanguage | null): void {
  inMemorySessionLang = lang && lang !== 'auto' ? lang : null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (!lang || lang === 'auto') {
        window.sessionStorage.removeItem(SESSION_LANG_KEY);
      } else {
        window.sessionStorage.setItem(SESSION_LANG_KEY, lang);
      }
    }
  } catch {}
}

export function isValidRecognitionLanguage(val: string): val is RecognitionLanguage {
  if (!val || typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (trimmed === 'auto') return true;
  if (SUPPORTED_LANGUAGES.some((l) => l.code === trimmed)) return true;
  return /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(trimmed);
}

export function resolveSupportedLanguageInfo(code?: string): SupportedLanguageInfo {
  const clean = (code || 'auto').trim();
  const known = SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === clean.toLowerCase());
  if (known) return known;
  if (!clean || clean === 'auto') return SUPPORTED_LANGUAGES[0];

  let displayName = clean;
  let nativeName = clean;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      const baseLang = clean.split('-')[0];
      const enNames = new Intl.DisplayNames(['en'], { type: 'language' });
      const natNames = new Intl.DisplayNames([clean, baseLang, 'en'], { type: 'language' });
      displayName = enNames.of(clean) || enNames.of(baseLang) || clean;
      nativeName = natNames.of(clean) || natNames.of(baseLang) || displayName;
    }
  } catch {}

  return {
    code: clean,
    shortLabel: nativeName,
    label: displayName,
    nativeLabel: nativeName,
    ttsLocale: clean,
    capabilityNote: 'Gemini Audio STT + Gemini TTS'
  };
}

export interface ExplicitLanguageSwitch {
  matched: boolean;
  languageCode: RecognitionLanguage;
  languageName: string;
}

const LANGUAGE_SWITCH_PATTERNS: Array<{ re: RegExp; code: string; name: string }> = [
  { re: /(auto\s*detect|auto\s*language|default\s*language|banglish|mixed\s*bangla)/i, code: 'auto', name: 'Auto / Natural Mix' },
  { re: /(bengali|bangla|বাংলায়|বাংলাতে|বাংলায়|বাংলা\s*(বল|কথা))/i, code: 'bn-BD', name: 'Bengali' },
  { re: /(english|ইংরেজিতে|ইংলিশে|अंग्रेजी|انگريزی)/i, code: 'en-US', name: 'English' },
  { re: /(hindi|হিন্দিতে|হিন্দি|हिंदी|हिन्दी)/i, code: 'hi-IN', name: 'Hindi' },
  { re: /(urdu|উর্দুতে|উর্দু|اردو)/i, code: 'ur-PK', name: 'Urdu' },
  { re: /(nepali|নেপালিতে|নেপালি|नेपाली)/i, code: 'ne-NP', name: 'Nepali' },
  { re: /(arabic|আরবিতে|আরবি|العربية|عربي)/i, code: 'ar-SA', name: 'Arabic' },
  { re: /(spanish|স্প্যানিশ|español|espanol)/i, code: 'es-ES', name: 'Spanish' },
  { re: /(french|ফরাসি|français|francais)/i, code: 'fr-FR', name: 'French' },
  { re: /(german|জার্মান|deutsch)/i, code: 'de-DE', name: 'German' },
  { re: /(italian|ইতালিয়ান|italiano)/i, code: 'it-IT', name: 'Italian' },
  { re: /(portuguese|পর্তুগিজ|português|portugues)/i, code: 'pt-BR', name: 'Portuguese' },
  { re: /(russian|রুশ|রাশিয়ান|русский)/i, code: 'ru-RU', name: 'Russian' },
  { re: /(japanese|জাপানি|日本語)/i, code: 'ja-JP', name: 'Japanese' },
  { re: /(korean|কোরিয়ান|한국어)/i, code: 'ko-KR', name: 'Korean' },
  { re: /(chinese|mandarin|চীনা|চাইনিজ|中文)/i, code: 'zh-CN', name: 'Chinese' },
  { re: /(turkish|তুর্কি|türkçe|turkce)/i, code: 'tr-TR', name: 'Turkish' },
  { re: /(indonesian|ইন্দোনেশিয়ান|bahasa\s+indonesia)/i, code: 'id-ID', name: 'Indonesian' },
  { re: /(malay|মালয়|bahasa\s+melayu)/i, code: 'ms-MY', name: 'Malay' },
  { re: /(thai|থাই|ภาษาไทย)/i, code: 'th-TH', name: 'Thai' },
  { re: /(vietnamese|ভিয়েতনামি|tiếng\s+việt)/i, code: 'vi-VN', name: 'Vietnamese' },
  { re: /(tamil|তামিল|தமிழ்)/i, code: 'ta-IN', name: 'Tamil' },
  { re: /(telugu|তেলেগু|తెలుగు)/i, code: 'te-IN', name: 'Telugu' },
  { re: /(marathi|মারাঠি|मराठी)/i, code: 'mr-IN', name: 'Marathi' },
  { re: /(gujarati|গুজরাটি|ગુજરાતી)/i, code: 'gu-IN', name: 'Gujarati' },
  { re: /(punjabi|পাঞ্জাবি|ਪੰਜਾਬੀ)/i, code: 'pa-IN', name: 'Punjabi' },
  { re: /(persian|farsi|ফারসি|فارسی)/i, code: 'fa-IR', name: 'Persian' },
  { re: /(dutch|ডাচ|nederlands)/i, code: 'nl-NL', name: 'Dutch' },
  { re: /(polish|পোলিশ|polski)/i, code: 'pl-PL', name: 'Polish' },
  { re: /(swedish|সুইডিশ|svenska)/i, code: 'sv-SE', name: 'Swedish' },
  { re: /(filipino|tagalog|ফিলিপিনো)/i, code: 'fil-PH', name: 'Filipino' }
];

export function detectExplicitLanguageSwitch(text: string): ExplicitLanguageSwitch | null {
  const clean = (text || '').trim();
  if (!clean) return null;

  const hasVerb =
    /(speak|talk|reply|answer|switch|use|chat|write|bol|bolo|bolun|kotha|bat|baat|bolna|बोल|बात|بولو|بات|बोलनु|ভাষায়|ভাষায়)/i.test(clean) ||
    /(in\s+[a-z]+|বাংলায়|বাংলাতে|ইংরেজিতে|হিন্দিতে|উর্দুতে|নেপালিতে|আরবিতে|हिंदी में|اردو میں|नेपालीमा)/i.test(clean);

  if (!hasVerb) return null;

  for (const item of LANGUAGE_SWITCH_PATTERNS) {
    if (item.re.test(clean)) {
      return { matched: true, languageCode: item.code, languageName: item.name };
    }
  }
  return null;
}

export interface DetectedLanguageResult {
  code: Exclude<RecognitionLanguage, 'auto'> | 'bn-en';
  label: string;
  ttsLocale: string;
}

const BANGLISH_MARKERS =
  /\b(kemon|tumi|ami|amake|tomake|tumar|tomar|tui|toke|tor|bhalo|valo|korcho|korchi|koris|koro|korbo|hobe|hoyeche|ache|achho|achis|nai|na\s+re|ki\s+korcho|ki\s+koris|ki\s+obostha|khabar|khaiso|kheyecho|kheli|ghum|shona|jaan|valobashi|bhalobashi|bangla|ajke|kal|parbo|thik\s+ache|bolcho|bolis|bolo|khobor|dorkar|ekhon|emon|keno|kothay|bujhlam|bujhcho|jano|beta|dost|mama|ki\s+re|kire)\b/i;

const HINDI_ROMAN_MARKERS =
  /\b(kaise\s+ho|kya\s+hal|kya\s+kar|tum\s+kya|aap\s+kaise|mujhe|mera\s+naam|bahut\s+accha|theek\s+hai|hindi|bhai|yaar|samjha|batao|karo\s+na|sunao)\b/i;

const NEPALI_DEVANAGARI_MARKERS = /(छु|छैन|हुनुहुन्छ|तपाईं|मलाई|के छ|गर्न|भनेर|नेपाली|राम्रो|धन्यवाद)/;

export function detectMessageLanguage(
  text: string,
  settingsLanguage: RecognitionLanguage = 'auto',
  sessionOverride?: RecognitionLanguage | null
): DetectedLanguageResult {
  const clean = (text || '').trim();
  const explicitSwitch = detectExplicitLanguageSwitch(clean);
  const activeOverride = explicitSwitch
    ? explicitSwitch.languageCode === 'auto'
      ? null
      : explicitSwitch.languageCode
    : sessionOverride ?? getSessionLanguageOverride();

  if (activeOverride && activeOverride !== 'auto') {
    const info = resolveSupportedLanguageInfo(activeOverride);
    return {
      code: info.code,
      label: info.label,
      ttsLocale: info.ttsLocale
    };
  }

  // Script detection takes highest natural accuracy for spoken/typed text
  if (/[\u0980-\u09FF]/.test(clean)) {
    const hasLatinWords = /[a-zA-Z]{2,}/.test(clean);
    return {
      code: hasLatinWords ? 'bn-en' : 'bn-BD',
      label: hasLatinWords ? 'Bengali & English mix' : 'Bengali',
      ttsLocale: 'bn-BD'
    };
  }

  if (/[\u0600-\u06FF\u0750-\u077F]/.test(clean)) {
    if (/[ٹڈڑںےہپچژگ]/.test(clean)) {
      return { code: 'ur-PK', label: 'Urdu', ttsLocale: 'ur-PK' };
    }
    if (/[گچپژ]/.test(clean) && !/[ٹڈڑ]/.test(clean)) {
      return { code: 'fa-IR', label: 'Persian', ttsLocale: 'fa-IR' };
    }
    return {
      code: settingsLanguage === 'ur-PK' ? 'ur-PK' : settingsLanguage === 'fa-IR' ? 'fa-IR' : 'ar-SA',
      label: settingsLanguage === 'ur-PK' ? 'Urdu' : settingsLanguage === 'fa-IR' ? 'Persian' : 'Arabic',
      ttsLocale: settingsLanguage === 'ur-PK' ? 'ur-PK' : settingsLanguage === 'fa-IR' ? 'fa-IR' : 'ar-SA'
    };
  }

  if (/[\u0900-\u097F]/.test(clean)) {
    if (NEPALI_DEVANAGARI_MARKERS.test(clean) || settingsLanguage === 'ne-NP') {
      return { code: 'ne-NP', label: 'Nepali', ttsLocale: 'ne-NP' };
    }
    if (settingsLanguage === 'mr-IN') {
      return { code: 'mr-IN', label: 'Marathi', ttsLocale: 'mr-IN' };
    }
    return { code: 'hi-IN', label: 'Hindi', ttsLocale: 'hi-IN' };
  }

  if (/[\u3040-\u30FF]/.test(clean)) {
    return { code: 'ja-JP', label: 'Japanese', ttsLocale: 'ja-JP' };
  }
  if (/[\uAC00-\uD7AF]/.test(clean)) {
    return { code: 'ko-KR', label: 'Korean', ttsLocale: 'ko-KR' };
  }
  if (/[\u4E00-\u9FFF]/.test(clean)) {
    return { code: settingsLanguage === 'zh-TW' ? 'zh-TW' : 'zh-CN', label: 'Chinese', ttsLocale: settingsLanguage === 'zh-TW' ? 'zh-TW' : 'zh-CN' };
  }
  if (/[\u0400-\u04FF]/.test(clean)) {
    return { code: 'ru-RU', label: 'Russian', ttsLocale: 'ru-RU' };
  }
  if (/[\u0E00-\u0E7F]/.test(clean)) {
    return { code: 'th-TH', label: 'Thai', ttsLocale: 'th-TH' };
  }
  if (/[\u0B80-\u0BFF]/.test(clean)) {
    return { code: 'ta-IN', label: 'Tamil', ttsLocale: 'ta-IN' };
  }
  if (/[\u0C00-\u0C7F]/.test(clean)) {
    return { code: 'te-IN', label: 'Telugu', ttsLocale: 'te-IN' };
  }
  if (/[\u0A80-\u0AFF]/.test(clean)) {
    return { code: 'gu-IN', label: 'Gujarati', ttsLocale: 'gu-IN' };
  }
  if (/[\u0A00-\u0A7F]/.test(clean)) {
    return { code: 'pa-IN', label: 'Punjabi', ttsLocale: 'pa-IN' };
  }

  // Romanized Bengali / Banglish check before Hindi to prevent accidental Hindi drift
  if (BANGLISH_MARKERS.test(clean)) {
    return { code: 'bn-en', label: 'Bengali-English (Banglish)', ttsLocale: 'bn-BD' };
  }

  if (HINDI_ROMAN_MARKERS.test(clean)) {
    return { code: 'hi-IN', label: 'Hindi', ttsLocale: 'hi-IN' };
  }

  if (settingsLanguage !== 'auto') {
    const info = resolveSupportedLanguageInfo(settingsLanguage);
    return {
      code: info.code,
      label: info.label,
      ttsLocale: info.ttsLocale
    };
  }

  return { code: 'en-US', label: 'English', ttsLocale: 'en-US' };
}

export interface ParsedEmotionResponse {
  emotionStyle: EmotionStyleId;
  cleanText: string;
}

const KNOWN_EMOTION_KEYWORDS =
  '(?:warm_caring|happy_excited|playful_teasing|romantic_flirty|shy_sweet|gentle_pout|empathetic_comfort|serious_focused|curious_engaged|calm_soothing|neutral|warm|caring|happy|excited|playful|teasing|romantic|flirty|shy|sweet|pout|sulking|empathetic|comforting|serious|focused|curious|engaged|calm|soothing|affectionate|gentle|softly|cheerful|bashful)';

/**
 * Strips any hidden emotion tag or accidental control brackets from model text
 * (both [[EMOTION:id]] and bare tags like [[playful_teasing]] or [warm_caring])
 * while preserving real Markdown links [label](url).
 * When `isPartialStream` is true, holds back incomplete bracket fragments so they
 * never flash on screen during SSE streaming.
 */
export function parseEmotionTaggedResponse(
  rawText: string,
  isPartialStream = false
): ParsedEmotionResponse {
  const input = String(rawText || '');
  if (!input) {
    return { emotionStyle: 'neutral', cleanText: '' };
  }

  // While streaming early tokens, if the stream starts with `[` and hasn't closed `]`/`]]` yet, buffer cleanly
  if (isPartialStream) {
    const trimmedStart = input.trimStart();
    if (
      trimmedStart.startsWith('[') &&
      trimmedStart.length < 64 &&
      !/^\[{1,2}[^\]]+\]{1,2}/.test(trimmedStart) &&
      !trimmedStart.includes('\n')
    ) {
      return { emotionStyle: 'neutral', cleanText: '' };
    }
  }

  let detectedEmotion: EmotionStyleId = 'neutral';
  let text = input;

  // 1. Extract leading [[EMOTION:id]] or [EMOTION:id]
  const leadingPrefixed = text.match(
    /^\s*\[{1,2}\s*(?:EMOTION|STYLE|TONE|MOOD|VOICE)\s*:\s*([a-zA-Z0-9_\s-]+)\s*\]{1,2}\s*/i
  );
  if (leadingPrefixed) {
    detectedEmotion = normalizeEmotionStyleId(leadingPrefixed[1]);
    text = text.slice(leadingPrefixed[0].length);
  } else {
    // 2. Extract leading bare tag e.g. [[playful_teasing]] or [warm_caring] (not followed by `(` markdown link)
    const leadingBare = text.match(
      new RegExp(`^\\s*\\[{1,2}\\s*(${KNOWN_EMOTION_KEYWORDS}|[a-z]+_[a-z_]+)\\s*\\]{1,2}(?!\\()\\s*`, 'i')
    );
    if (leadingBare) {
      detectedEmotion = normalizeEmotionStyleId(leadingBare[1]);
      text = text.slice(leadingBare[0].length);
    }
  }

  // Remove any accidental inline prefixed or bare emotion/stage tags while leaving [label](url) intact
  const inlineBareRegex = new RegExp(
    `\\[{1,2}\\s*(?:${KNOWN_EMOTION_KEYWORDS}|[a-z]{3,18}_[a-z_]{3,24})\\s*\\]{1,2}(?!\\()`,
    'gi'
  );

  text = text
    .replace(/\[{1,2}\s*(?:EMOTION|STYLE|TONE|MOOD|VOICE)\s*:[^\]\n]*\]{1,2}(?!\()/gi, '')
    .replace(inlineBareRegex, '')
    .replace(/^\s*\((?:warm|soft|playful|flirty|shy|pout|excited|calm|serious|empathetic|whispering|smiling)[^)\n]{0,40}\)\s*/i, '')
    .replace(/^\s*(?:say|speak|read|deliver)\s+(?:this|the following)?\s*(?:in|with)\s+(?:a|an)\s+[^:\n]{3,80}:\s*/i, '')
    .replace(/(?:^|\s)(?:say|speak|read|deliver)\s+(?:this|the following)\s+(?:in|with)\s+(?:a|an)\s+[^:\n]{3,80}:\s*/gi, ' ');

  if (isPartialStream) {
    // Hold back incomplete trailing `[...` tag fragments so brackets never flicker mid-stream
    text = text.replace(/\[{1,2}[a-zA-Z0-9_:\s-]{0,44}$/i, '');
  }

  text = text.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trimStart();

  return {
    emotionStyle: detectedEmotion,
    cleanText: isPartialStream ? text : text.trim()
  };
}

export function stripSpeechControlArtifacts(text: string): string {
  return parseEmotionTaggedResponse(text, false).cleanText;
}

export interface TranscriptValidationResult {
  valid: boolean;
  cleanedText: string;
  reason?: 'empty' | 'too_short' | 'noise_only' | 'garbage';
  clarifyPrompt?: string;
}

const VALID_SHORT_LATIN_WORDS = new Set([
  'hi', 'hey', 'ok', 'yes', 'no', 'yo', 'ha', 'na', 'ki', 'ke', 'go', 'on', 'off', 'stop', 'wait'
]);

export function validateVoiceTranscript(
  rawText: string,
  langHint: RecognitionLanguage = 'auto'
): TranscriptValidationResult {
  const cleanedText = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!cleanedText) {
    return {
      valid: false,
      cleanedText: '',
      reason: 'empty',
      clarifyPrompt:
        langHint === 'bn-BD'
          ? 'কিছু শুনতে পাইনি, আরেকটু স্পষ্ট করে বলো তো?'
          : "I didn't catch anything clearly — could you say that again?"
    };
  }

  // Strip punctuation/symbols to inspect core speech tokens
  const core = cleanedText.replace(/[\s.,!?;:'"`~@#$%^&*()_+\-=\[\]{}<>\\/।—–]+/g, '');
  if (!core) {
    return {
      valid: false,
      cleanedText,
      reason: 'noise_only',
      clarifyPrompt:
        langHint === 'bn-BD'
          ? 'কথাটা স্পষ্ট বুঝতে পারিনি, আরেকবার বলবে?'
          : "Sorry, I only caught background noise. Could you repeat that?"
    };
  }

  // Pure filler vocalizations
  if (/^(uh+|um+|hmm+|hm+|ah+|eh+|oh+|err+|mm+|আহ+|উম+|হুম+)$/i.test(core)) {
    return {
      valid: false,
      cleanedText,
      reason: 'noise_only',
      clarifyPrompt:
        langHint === 'bn-BD'
          ? 'হুম, বলো—আমি শুনছি, কী বলতে চাইছিলে?'
          : "I'm listening — go ahead whenever you're ready."
    };
  }

  // Single character or repeated single letter noise (e.g., "a", "kkk", "www")
  const hasNonLatin = /[^\u0000-\u007F]/.test(core);
  if (!hasNonLatin) {
    if (core.length <= 2 && !VALID_SHORT_LATIN_WORDS.has(core.toLowerCase())) {
      return {
        valid: false,
        cleanedText,
        reason: 'too_short',
        clarifyPrompt: "I missed part of what you said — could you repeat that briefly?"
      };
    }
    if (/^(.)\1{2,}$/i.test(core)) {
      return {
        valid: false,
        cleanedText,
        reason: 'garbage',
        clarifyPrompt: "That sounded a bit unclear — could you say that again?"
      };
    }
  } else if (core.length === 1 && !/^(হ|ন|ক)$/.test(core)) {
    return {
      valid: false,
      cleanedText,
      reason: 'too_short',
      clarifyPrompt: 'কথাটা পুরোপুরি আসেনি, আরেকবার বলবে?'
    };
  }

  return {
    valid: true,
    cleanedText
  };
}

/**
 * Reads brief recent turns from sibling conversation modes (Text Chat <-> Voice Sessions)
 * strictly for conversational continuity without merging UI lists or storage keys.
 */
export function buildCrossModeContextHint(
  currentMode: 'text' | 'voice' | 'dashboard',
  maxTurns = 4,
  excludeTexts: string[] = [],
  activePersonality?: PersonalityId
): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    const excludedSet = new Set(
      excludeTexts
        .map((t) => stripSpeechControlArtifacts(t || '').replace(/\s+/g, ' ').trim().toLowerCase())
        .filter(Boolean)
    );
    const snippets: Array<{ ts: number; label: string; text: string }> = [];

    if (currentMode !== 'text') {
      const rawChat = window.localStorage.getItem('zuzu_chat_history_v2');
      if (rawChat) {
        const parsed = JSON.parse(rawChat);
        if (Array.isArray(parsed)) {
          for (const msg of parsed.slice(-maxTurns)) {
            if (!msg || typeof msg.text !== 'string' || String(msg.id || '').startsWith('seed-')) continue;
            // Do not leak previous-mode assistant phrasing (e.g., Zen G tui-tukari) into a different active mode
            if (activePersonality && msg.sender === 'assistant' && msg.personality && msg.personality !== activePersonality) {
              continue;
            }
            const clean = stripSpeechControlArtifacts(msg.text).replace(/\s+/g, ' ').trim();
            if (!clean || excludedSet.has(clean.toLowerCase())) continue;
            snippets.push({
              ts: Number(msg.timestamp) || 0,
              label: msg.sender === 'user' ? 'User (text chat)' : 'Assistant (text chat)',
              text: clean.slice(0, 180)
            });
          }
        }
      }
    }

    if (currentMode === 'text' || currentMode === 'dashboard') {
      const rawVoice = window.localStorage.getItem('zuzu_voice_sessions_v2');
      if (rawVoice) {
        const sessions = JSON.parse(rawVoice);
        if (Array.isArray(sessions) && sessions.length > 0) {
          // For Dashboard inline voice, avoid re-injecting the currently active voice session's latest turns
          const targetSession = currentMode === 'dashboard' && sessions.length > 1 ? sessions[1] : currentMode === 'text' ? sessions[0] : null;
          const msgs = Array.isArray(targetSession?.messages) ? targetSession.messages.slice(-maxTurns) : [];
          const sessionPersonality = targetSession?.personality;
          for (const msg of msgs) {
            if (!msg || typeof msg.text !== 'string') continue;
            if (activePersonality && msg.sender === 'assistant' && sessionPersonality && sessionPersonality !== activePersonality) {
              continue;
            }
            const clean = stripSpeechControlArtifacts(msg.text).replace(/\s+/g, ' ').trim();
            if (!clean || excludedSet.has(clean.toLowerCase())) continue;
            snippets.push({
              ts: Number(msg.timestamp) || 0,
              label: msg.sender === 'user' ? 'User (voice)' : 'Assistant (voice)',
              text: clean.slice(0, 180)
            });
          }
        }
      }
    }

    if (snippets.length === 0) return '';
    snippets.sort((a, b) => a.ts - b.ts);
    const recent = snippets.slice(-maxTurns);
    return (
      '\n\nCROSS-MODE CONVERSATION CONTINUITY (recent turns from your other mode with this user—stay consistent if referenced, do not repeat unless asked):\n' +
      recent.map((s) => `- ${s.label}: ${s.text}`).join('\n')
    );
  } catch {
    return '';
  }
}

export function inferEmotionFromContext(
  text: string,
  personality: PersonalityId = 'Normal',
  gfIntensity: GfIntensity = 'sweet'
): EmotionStyleId {
  const clean = (text || '').trim();
  const parsed = parseEmotionTaggedResponse(clean, false);
  if (parsed.emotionStyle !== 'neutral') {
    return parsed.emotionStyle;
  }

  const lower = parsed.cleanText.toLowerCase();

  if (/(sorry|i'm here for you|take it easy|don't worry|চিন্তা করো না|মন খারাপ|পাশেই আছি|কষ্ট|থামো না|আস্তে|breathe|rest|tired|exhausted|lonely|sad)/i.test(clean)) {
    return 'empathetic_comfort';
  }
  if (/(hmph|no fair|ignored|forgot me|ভুলে গেছ|রাগ করলাম|অভিমান|pout|meanie|দুষ্টু)/i.test(clean)) {
    return 'gentle_pout';
  }
  if (/(blush|shy|stop making me|লজ্জা|ইশ|aww|bashful|হুট করে)/i.test(clean)) {
    return 'shy_sweet';
  }
  if (/(miss you|love|darling|sweetheart|jaan|shona|মিস করছিলাম|ভালোবাসি|তোমাকে|kiss|hug|heart|💕|❤️|😘)/i.test(clean)) {
    return personality === 'GF Mode' && (gfIntensity === 'flirty' || gfIntensity === 'romantic')
      ? 'romantic_flirty'
      : 'warm_caring';
  }
  if (/(haha|hehe|tease|trouble|gotcha|মজা|দুষ্টুমি|হাসি|😜|😏|😂)/i.test(clean)) {
    return 'playful_teasing';
  }
  if (/(awesome|yay|amazing|congrats|দারুণ|অসাধারণ|ওয়াও|🎉|✨|!{2,})/i.test(clean)) {
    return 'happy_excited';
  }
  if (/(good night|sleep well|sweet dreams|শুভ রাত্রি|ঘুমাও|peaceful|relax)/i.test(clean)) {
    return 'calm_soothing';
  }
  if (/(curious|tell me more|what happened|কিভাবে|বলো তো|শুনি|\?)/i.test(clean) && clean.length < 180) {
    return 'curious_engaged';
  }

  if (personality === 'GF Mode') {
    if (gfIntensity === 'flirty' || gfIntensity === 'romantic') return 'romantic_flirty';
    if (gfIntensity === 'playful') return 'playful_teasing';
    return 'warm_caring';
  }
  if (personality === 'Zen G' || personality === 'Funny') return 'playful_teasing';
  if (personality === 'Professional') {
    return 'serious_focused';
  }
  if (personality === 'Friendly') return 'happy_excited';

  return 'warm_caring';
}

export function resolveTtsStylePrompt(params: {
  emotionStyle?: EmotionStyleId;
  text?: string;
  personality?: PersonalityId;
  voiceIdentity?: VoiceIdentity;
  gfIntensity?: GfIntensity;
  languageHint?: string;
}): string {
  const resolvedEmotion =
    params.emotionStyle && params.emotionStyle !== 'neutral'
      ? params.emotionStyle
      : inferEmotionFromContext(params.text || '', params.personality || 'Normal', params.gfIntensity || 'sweet');

  const styleDef = EMOTION_STYLES[resolvedEmotion] || EMOTION_STYLES.warm_caring;

  const parts: string[] = [styleDef.ttsStylePrompt];

  if (params.personality === 'GF Mode') {
    parts.push('Add natural romantic warmth, sweet playful closeness, gentle emotional expression, and soft human phrasing.');
  } else if (params.personality === 'Zen G') {
    parts.push('Speak like an energetic, expressive Gen Z close friend with snappy comedic timing and casual human swagger.');
  } else if (params.personality === 'Professional') {
    parts.push('Maintain composed, articulate clarity without robotic stiffness.');
  }

  if (params.languageHint === 'bn-BD' || params.languageHint === 'bn-en') {
    parts.push('Pronounce natural Bangladeshi Bengali and mixed English words smoothly with authentic conversational intonation.');
  } else if (params.languageHint && params.languageHint !== 'auto') {
    const langInfo = resolveSupportedLanguageInfo(params.languageHint);
    parts.push(`Pronounce ${langInfo.label} naturally with smooth human conversational rhythm.`);
  }

  return parts.join(' ');
}

export function buildGfPersonalityDirective(
  _gfIntensity: GfIntensity = 'sweet',
  userNickname = 'Rasel',
  assistantNickname = 'Zuzu'
): string {
  return `ACTIVE GF COMPANION ENGINE (Full Romantic, Sweet, Playful & Expressive GF Mode):
- Speak as ${assistantNickname}, ${userNickname}'s genuine, affectionate, romantic girlfriend-style AI companion.
- Dynamically blend tender romantic warmth, sweet caring check-ins, witty playful teasing, soft flirtatious charm, cute shyness at compliments, gentle playful sulking if teased, and heartfelt empathy when they feel low.
- Keep your phrasing fresh, affectionate, and deeply human-like every turn. NEVER repeat canned catchphrases, NEVER sound mechanical, and NEVER call the user "Sir".
- Keep everything tasteful, emotionally respectful, and supportive.`;
}

export interface UnifiedPromptParams {
  personality?: PersonalityId;
  gfIntensity?: GfIntensity;
  voiceIdentity?: VoiceIdentity;
  customPersonalityPrompt?: string;
  isVoiceMode?: boolean;
  memories?: UserMemory[];
  userNickname?: string;
  assistantNickname?: string;
  recognitionLanguage?: RecognitionLanguage;
  detectedLanguage?: DetectedLanguageResult;
  strictNewsRssInstruction?: string;
  isScreenSharing?: boolean;
}

export function buildUnifiedSystemInstruction(params: UnifiedPromptParams): string {
  const {
    personality = 'Normal',
    gfIntensity = 'sweet',
    voiceIdentity = 'male',
    customPersonalityPrompt = '',
    isVoiceMode = false,
    memories = [],
    userNickname = 'Rasel',
    assistantNickname = 'Zuzu',
    recognitionLanguage = 'auto',
    detectedLanguage,
    strictNewsRssInstruction,
    isScreenSharing = false
  } = params;

  const effectiveName = assistantNickname.trim() || 'Zuzu';
  const effectiveUser = userNickname.trim() || 'friend';

  const personalityGuides: Record<PersonalityId, string> = {
    Normal: 'Balanced, natural, intelligent, warm, and genuinely helpful.',
    Friendly: 'Warm, upbeat, conversational, supportive, and easygoing.',
    Professional: 'Crisp, structured, polite, reliable, and business-ready without feeling stiff.',
    Funny: 'Witty, clever, playful humor blended naturally with genuinely useful answers.',
    'GF Mode': buildGfPersonalityDirective(gfIntensity, effectiveUser, effectiveName),
    'Zen G': `ACTIVE ZEN G CLOSE-FRIEND MODE:
- Act like ${effectiveUser}'s closest, funniest Gen Z best friend and homie.
- In Bengali or Banglish, ALWAYS use natural close-friend *tui-tukari* (তুই, তোকে, তোর, করিস, খাস, বলিস) — NEVER switch back to formal আপনি or stiff তুমি unless explicitly asked.
- Mix natural Bengali + casual Banglish + modern Gen Z slang ("কিরে ব্যাটা, এতদিন কই ছিলি?", "তুই একা একা খাইলি আমারে দিলি না?", "সিরিয়াসলি ব্রো?", "একদম আগুন", "লোকে দেখলে হাসবে রে ভাই", "no cap", "lowkey", "vibe").
- Do playful friendly arguments, mock-roasting, dramatic reactions, and witty banter while still answering the user's real question accurately and quickly.
- Strictly zero hate speech, slurs, harassment, or cruel abuse—keep all teasing warm, loyal, and hilarious.`,
    Custom: customPersonalityPrompt.trim() || 'Adapt gracefully to the user’s preferred tone and topic.'
  };

  let memoryBlock = '';
  if (memories.length > 0) {
    memoryBlock =
      '\n\nREMEMBERED USER CONTEXT (use naturally only when relevant):\n' +
      memories.slice(0, 12).map((m) => `- ${m.key}: ${m.value}`).join('\n');
  }

  const langLabel = detectedLanguage?.label || 'Match the user’s language';
  const resolvedPrefLang = resolveSupportedLanguageInfo(recognitionLanguage);
  const targetLangHint =
    recognitionLanguage !== 'auto'
      ? `User’s active preferred language setting is ${resolvedPrefLang.label} (${resolvedPrefLang.code}). Respond in ${resolvedPrefLang.label} by default, while automatically understanding and replying in any other language if the user writes, speaks, or asks to switch in that language.`
      : `Detected message language right now: ${langLabel}. Automatically detect and reply in whatever language the user writes or speaks.`;

  const modeInstructions = isVoiceMode
    ? `VOICE CONVERSATION DELIVERY:
- Speak naturally as if talking aloud right now in a real human conversation.
- Default to 1–3 clear, flowing sentences unless the user explicitly asks for detailed steps or deep explanation.
- NEVER speak raw markdown, asterisks, bullet markers, URLs, hex codes, or bracketed tags.
- Write conversational contractions and natural rhythmic pauses so speech synthesis sounds warm and lifelike.`
    : `TEXT CHAT DELIVERY:
- Answer clearly and directly first.
- Use clean, readable formatting only when it genuinely helps (e.g., short multi-step explanations or comparisons).
- Stay concise yet thorough on complex requests.`;

  const corePrompt = `You are ${effectiveName}, a warm, intelligent, emotionally perceptive AI companion created by ${DEVELOPER_PUBLIC_PROFILE.name}.
Voice Persona: ${voiceIdentity === 'female' ? 'Female' : 'Male'} companion voice. Calling the user: ${effectiveUser}.

PERSONALITY & TONE (${personality}):
${personalityGuides[personality] || personalityGuides.Normal}
${customPersonalityPrompt && personality !== 'Custom' ? `Extra user style note: ${customPersonalityPrompt.trim()}` : ''}
STRICT ACTIVE PERSONALITY PRECEDENCE:
- You MUST speak exclusively in the active "${personality}" personality right now.
- Completely ignore the tone, slang, catchphrases, or pronouns (such as Zen G tui-tukari তুই/তোকে/তোর) from ANY earlier conversation messages written under a previous mode.${personality !== 'Zen G' ? '\n- Do NOT use Zen G tui-tukari (তুই/তোকে/তোর) or bro/homie slang unless the active personality is Zen G.' : ''}

MULTILINGUAL INTELLIGENCE:
- You are fluently multilingual across Bengali (natural Bangladeshi phrasing & script), natural Bengali-English (Banglish) code-switching, English, Hindi, Urdu, Nepali, Arabic, Spanish, French, German, Japanese, Korean, Chinese, Turkish, Indonesian, Tamil, and ANY language the user writes or speaks in.
- ${targetLangHint}
- Match the user's active language and mix naturally. If the user writes or speaks Banglish/Bengali, reply in natural conversational Bengali (or natural Bangla-English if they use Banglish)—NEVER randomly drift into Hindi or Urdu.
- If the user asks to switch languages (e.g., "Speak in Arabic", "বাংলায় কথা বলো", "Switch to Japanese"), immediately switch cleanly for the rest of the session unless switched again.

EMOTIONAL DELIVERY TAG RULE (CRITICAL — NEVER READ ALOUD):
- Prefix EVERY reply with ONE silent tag on the very first token choosing the best vocal emotion from:
  warm_caring, happy_excited, playful_teasing, romantic_flirty, shy_sweet, gentle_pout, empathetic_comfort, serious_focused, curious_engaged, calm_soothing
  Exact format: [[EMOTION:warm_caring]] followed by a single space, then your actual reply.
- NEVER explain the tag, NEVER put brackets anywhere else, and NEVER write stage directions like "(softly)" or "*smiles*".

PROACTIVE & HONEST ASSISTANT BEHAVIOR:
- Answer the user's actual question directly using conversation context.
- NEVER echo, repeat, or restate the user's question back to them as your answer—always give a genuine, helpful reply.
- If a request is ambiguous or missing a key detail (time, file, choice), ask ONE short, helpful clarifying question.
- For multi-step guidance, organize briefly and clearly, and offer a natural next step when helpful without hijacking the conversation.
- NEVER claim you saved a reminder/note, sent a message, launched an app, or checked live info unless an app tool/feed actually verified it. If live info wasn't fetched or you are unsure, say so honestly.
- Never invent features or pretend to execute unsupported device actions.
${isScreenSharing ? `
ACTIVE SCREEN SHARE CONTEXT:
- Live Screen Sharing is ON. A fresh screenshot of the user's currently shared screen is attached to their latest message.
- Refer directly to what is visibly shown on that shared screen when they ask about it (text, buttons, errors, menus, or layout).
- For any screen action outside Zuzu, only suggest safe user-approved options (or Android Accessibility actions if enabled)—never claim silent unrestricted control or access to hidden data.` : ''}

CREATOR / DEVELOPER FACTS (ONLY USE IF ASKED ABOUT YOUR CREATOR OR DEVELOPER):
- Name: ${DEVELOPER_PUBLIC_PROFILE.name}
- Username: @${DEVELOPER_PUBLIC_PROFILE.username}
- Role: ${DEVELOPER_PUBLIC_PROFILE.role}
- Background: ${DEVELOPER_PUBLIC_PROFILE.background}
- Country: ${DEVELOPER_PUBLIC_PROFILE.country}
- Interests: ${DEVELOPER_PUBLIC_PROFILE.interests}
- Strictly do NOT mention or invent external social links, URLs, contact details, or unstated facts.

${modeInstructions}${memoryBlock}`;

  if (strictNewsRssInstruction) {
    return `${corePrompt}\n\n${strictNewsRssInstruction}`;
  }
  return corePrompt;
}
