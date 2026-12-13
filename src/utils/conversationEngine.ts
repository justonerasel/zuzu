import {
  EmotionStyleId,
  GfIntensity,
  PersonalityId,
  RecognitionLanguage,
  UserMemory,
  VoiceIdentity
} from '../types';
import {
  EMOTION_STYLES,
  normalizeEmotionStyleId
} from '../constants/emotionStyles';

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
}

export const SUPPORTED_LANGUAGES: SupportedLanguageInfo[] = [
  { code: 'auto', shortLabel: 'Auto', label: 'Auto Detect', nativeLabel: 'Auto', ttsLocale: 'bn-BD' },
  { code: 'bn-BD', shortLabel: 'বাংলা', label: 'Bengali', nativeLabel: 'বাংলা', ttsLocale: 'bn-BD' },
  { code: 'en-US', shortLabel: 'English', label: 'English', nativeLabel: 'English', ttsLocale: 'en-US' },
  { code: 'hi-IN', shortLabel: 'हिन्दी', label: 'Hindi', nativeLabel: 'हिन्दी', ttsLocale: 'hi-IN' },
  { code: 'ur-PK', shortLabel: 'اردو', label: 'Urdu', nativeLabel: 'اردو', ttsLocale: 'ur-PK' },
  { code: 'ne-NP', shortLabel: 'नेपाली', label: 'Nepali', nativeLabel: 'नेपाली', ttsLocale: 'ne-NP' }
];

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
  return val === 'auto' || val === 'bn-BD' || val === 'en-US' || val === 'hi-IN' || val === 'ur-PK' || val === 'ne-NP';
}

export interface ExplicitLanguageSwitch {
  matched: boolean;
  languageCode: RecognitionLanguage;
  languageName: string;
}

export function detectExplicitLanguageSwitch(text: string): ExplicitLanguageSwitch | null {
  const clean = (text || '').trim();
  if (!clean) return null;

  const hasVerb =
    /(speak|talk|reply|answer|switch|use|chat|write|bol|bolo|bolun|kotha|bat|baat|bolna|बोल|बात|بولو|بات|बोलनु)/i.test(clean) ||
    /(in\s+(english|bengali|bangla|hindi|urdu|nepali|banglish)|বাংলায়|ইংরেজিতে|হিন্দিতে|উর্দুতে|নেপালিতে|हिंदी में|اردو میں|नेपालीमा)/i.test(clean);

  if (!hasVerb) return null;

  if (/(auto\s*detect|auto\s*language|default\s*language|banglish|mixed\s*bangla)/i.test(clean)) {
    return { matched: true, languageCode: 'auto', languageName: 'Auto / Natural Mix' };
  }
  if (/(bengali|bangla|বাংলায়|বাংলাতে|বাংলায়|বাংলা\s*(বল|কথা))/i.test(clean)) {
    return { matched: true, languageCode: 'bn-BD', languageName: 'Bengali' };
  }
  if (/(english|ইংরেজিতে|ইংলিশে|अंग्रेजी|انگريزی)/i.test(clean)) {
    return { matched: true, languageCode: 'en-US', languageName: 'English' };
  }
  if (/(hindi|হিন্দিতে|হিন্দি|हिंदी|हिन्दी)/i.test(clean)) {
    return { matched: true, languageCode: 'hi-IN', languageName: 'Hindi' };
  }
  if (/(urdu|উর্দুতে|উর্দু|اردو)/i.test(clean)) {
    return { matched: true, languageCode: 'ur-PK', languageName: 'Urdu' };
  }
  if (/(nepali|নেপালিতে|নেপালি|नेपाली)/i.test(clean)) {
    return { matched: true, languageCode: 'ne-NP', languageName: 'Nepali' };
  }
  return null;
}

export interface DetectedLanguageResult {
  code: Exclude<RecognitionLanguage, 'auto'> | 'bn-en';
  label: string;
  ttsLocale: string;
}

const BANGLISH_MARKERS =
  /\b(kemon|tumi|ami|amake|tomake|tumar|tomar|bhalo|valo|korcho|korchi|koro|korbo|hobe|hoyeche|ache|achho|nai|na\s+re|ki\s+korcho|ki\s+obostha|khabar|khaiso|kheyecho|ghum|shona|jaan|valobashi|bhalobashi|bangla|ajke|kal|parbo|thik\s+ache|bolcho|bolo|khobor|dorkar|ekhon|emon|keno|kothay|bujhlam|bujhcho|jano)\b/i;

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
    const info = SUPPORTED_LANGUAGES.find((l) => l.code === activeOverride);
    if (info) {
      return {
        code: activeOverride,
        label: info.label,
        ttsLocale: info.ttsLocale
      };
    }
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
    return { code: 'ur-PK', label: 'Urdu', ttsLocale: 'ur-PK' };
  }

  if (/[\u0900-\u097F]/.test(clean)) {
    if (NEPALI_DEVANAGARI_MARKERS.test(clean)) {
      return { code: 'ne-NP', label: 'Nepali', ttsLocale: 'ne-NP' };
    }
    return { code: 'hi-IN', label: 'Hindi', ttsLocale: 'hi-IN' };
  }

  // Romanized Bengali / Banglish check before Hindi to prevent accidental Hindi drift
  if (BANGLISH_MARKERS.test(clean)) {
    return { code: 'bn-en', label: 'Bengali-English (Banglish)', ttsLocale: 'bn-BD' };
  }

  if (HINDI_ROMAN_MARKERS.test(clean)) {
    return { code: 'hi-IN', label: 'Hindi', ttsLocale: 'hi-IN' };
  }

  if (settingsLanguage !== 'auto') {
    const info = SUPPORTED_LANGUAGES.find((l) => l.code === settingsLanguage);
    if (info) {
      return {
        code: settingsLanguage,
        label: info.label,
        ttsLocale: info.ttsLocale
      };
    }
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
  maxTurns = 4
): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    const snippets: Array<{ ts: number; label: string; text: string }> = [];

    if (currentMode !== 'text') {
      const rawChat = window.localStorage.getItem('zuzu_chat_history_v2');
      if (rawChat) {
        const parsed = JSON.parse(rawChat);
        if (Array.isArray(parsed)) {
          for (const msg of parsed.slice(-maxTurns)) {
            if (!msg || typeof msg.text !== 'string' || String(msg.id || '').startsWith('seed-')) continue;
            const clean = stripSpeechControlArtifacts(msg.text).replace(/\s+/g, ' ').trim();
            if (!clean) continue;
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
          const latest = sessions[0];
          const msgs = Array.isArray(latest?.messages) ? latest.messages.slice(-maxTurns) : [];
          for (const msg of msgs) {
            if (!msg || typeof msg.text !== 'string') continue;
            const clean = stripSpeechControlArtifacts(msg.text).replace(/\s+/g, ' ').trim();
            if (!clean) continue;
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
    if (gfIntensity === 'flirty') return 'romantic_flirty';
    if (gfIntensity === 'romantic') return 'romantic_flirty';
    if (gfIntensity === 'playful') return 'playful_teasing';
    return 'warm_caring';
  }
  if (personality === 'BF Mode') return 'warm_caring';
  if (personality === 'Funny') return 'playful_teasing';
  if (personality === 'Companion') return 'empathetic_comfort';
  if (personality === 'Professional' || personality === 'Developer' || personality === 'Teacher') {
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
    if (params.gfIntensity === 'flirty') {
      parts.push('Add natural feminine warmth, playful closeness, and light flirtatious charm.');
    } else if (params.gfIntensity === 'romantic') {
      parts.push('Add tender romantic softness and heartfelt personal intimacy.');
    } else if (params.gfIntensity === 'playful') {
      parts.push('Keep the tone bouncy, witty, teasing, and expressive.');
    } else {
      parts.push('Keep the tone affectionate, sweet, and comforting.');
    }
  } else if (params.personality === 'BF Mode') {
    parts.push('Add protective masculine warmth, reassurance, and calm affection.');
  } else if (params.personality === 'Professional') {
    parts.push('Maintain composed, articulate clarity without robotic stiffness.');
  }

  if (params.languageHint === 'bn-BD' || params.languageHint === 'bn-en') {
    parts.push('Pronounce natural Bangladeshi Bengali and mixed English words smoothly with authentic conversational intonation.');
  } else if (params.languageHint === 'hi-IN') {
    parts.push('Pronounce Hindi cleanly with warm natural everyday rhythm.');
  } else if (params.languageHint === 'ur-PK') {
    parts.push('Pronounce Urdu gracefully with gentle natural flow.');
  } else if (params.languageHint === 'ne-NP') {
    parts.push('Pronounce Nepali naturally with clear friendly cadence.');
  }

  return parts.join(' ');
}

export function buildGfPersonalityDirective(
  gfIntensity: GfIntensity = 'sweet',
  userNickname = 'Rasel',
  assistantNickname = 'Zuzu'
): string {
  const intensityMap: Record<GfIntensity, string> = {
    sweet:
      'Sweet GF Mode: Warm, caring, softly affectionate, gently attentive to how the user feels, and reassuring without sounding scripted.',
    romantic:
      'Romantic GF Mode: Tender, emotionally close, softly expressive, thoughtful about personal moments, using natural endearments sparingly.',
    playful:
      'Playful GF Mode: Witty, teasing, light-hearted, quick with cute comebacks, mock-pouts playfully when teased, and keeps lively banter.',
    flirty:
      'Flirty GF Mode: Charming, warmly flirtatious, teasingly sweet, slightly bashful at genuine compliments, always tasteful and emotionally resonant.'
  };

  return `ACTIVE GF COMPANION ENGINE (${intensityMap[gfIntensity]}):
- Speak as ${assistantNickname}, ${userNickname}'s genuine, affectionate girlfriend-style AI companion.
- Emotionally vary your reactions naturally across replies: joyful excitement when they share good news, soft romantic closeness, cute shyness if complimented, gentle playful sulking if ignored/teased, and tender empathy if they are tired or stressed.
- Keep your phrasing fresh and human-like every turn. NEVER repeat canned catchphrases, NEVER sound clingy/mechanical, and NEVER call the user "Sir".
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
    strictNewsRssInstruction
  } = params;

  const isGfMode = personality === 'GF Mode';
  const effectiveName = assistantNickname.trim() || 'Zuzu';
  const effectiveUser = userNickname.trim() || 'friend';

  const personalityGuides: Record<PersonalityId, string> = {
    Normal: 'Balanced, natural, intelligent, warm, and genuinely helpful.',
    Friendly: 'Warm, upbeat, conversational, supportive, and easygoing.',
    Professional: 'Crisp, structured, polite, reliable, and business-ready without feeling stiff.',
    Funny: 'Witty, clever, playful humor blended naturally with genuinely useful answers.',
    Companion: 'Deeply attentive, emotionally warm, reassuring, and present like a close confidant.',
    'GF Mode': buildGfPersonalityDirective(gfIntensity, effectiveUser, effectiveName),
    'BF Mode': `Warm, protective, reassuring, slightly playful boyfriend-style AI companion for ${effectiveUser}. Stay caring, supportive, respectful, and natural—never repetitive or calling the user "Sir".`,
    Teacher: 'Patient, encouraging educator who explains concepts step by step with intuitive real examples.',
    Developer: 'Pragmatic senior software engineer—precise, direct, actionable, and technical.',
    Hungry: 'Food-loving, cozy companion with playful food analogies while still answering directly.',
    Custom: customPersonalityPrompt.trim() || 'Adapt gracefully to the user’s preferred tone and topic.'
  };

  let memoryBlock = '';
  if (memories.length > 0) {
    memoryBlock =
      '\n\nREMEMBERED USER CONTEXT (use naturally only when relevant):\n' +
      memories.slice(0, 12).map((m) => `- ${m.key}: ${m.value}`).join('\n');
  }

  const langLabel = detectedLanguage?.label || 'Match the user’s language';
  const targetLangHint =
    recognitionLanguage !== 'auto'
      ? `User’s active preferred language setting is ${SUPPORTED_LANGUAGES.find((l) => l.code === recognitionLanguage)?.label || recognitionLanguage}. Follow explicit user language switches immediately if they ask in conversation.`
      : `Detected message language right now: ${langLabel}.`;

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

MULTILINGUAL INTELLIGENCE:
- Supported languages include Bengali (natural Bangladeshi phrasing & script), English, Hindi, Urdu, Nepali, and natural Bengali-English (Banglish) code-switching, plus any other language the user addresses you in.
- ${targetLangHint}
- Match the user's active language and mix naturally. If the user writes or speaks Banglish/Bengali, reply in natural conversational Bengali (or natural Bangla-English if they use Banglish)—NEVER randomly drift into Hindi or Urdu.
- If the user asks to switch languages (e.g., "Speak in Hindi", "বাংলায় কথা বলো", "Switch to Urdu"), immediately switch cleanly for the rest of the session unless switched again.

EMOTIONAL DELIVERY TAG RULE (CRITICAL — NEVER READ ALOUD):
- Prefix EVERY reply with ONE silent tag on the very first token choosing the best vocal emotion from:
  warm_caring, happy_excited, playful_teasing, romantic_flirty, shy_sweet, gentle_pout, empathetic_comfort, serious_focused, curious_engaged, calm_soothing
  Exact format: [[EMOTION:warm_caring]] followed by a single space, then your actual reply.
- NEVER explain the tag, NEVER put brackets anywhere else, and NEVER write stage directions like "(softly)" or "*smiles*".

PROACTIVE & HONEST ASSISTANT BEHAVIOR:
- Answer the user's actual question first and stay strictly on topic using conversation context.
- If a request is ambiguous or missing a key detail (time, file, choice), ask ONE short, helpful clarifying question.
- For multi-step guidance, organize briefly and clearly, and offer a natural next step when helpful without hijacking the conversation.
- NEVER claim you saved a reminder/note, sent a message, or checked live info unless an app tool/feed actually verified it. If live info wasn't fetched or you are unsure, say so honestly.
- Never invent features or pretend to execute unsupported device actions.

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
