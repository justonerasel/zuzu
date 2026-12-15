import type { EmotionStyleId, GfIntensity, PersonalityId } from '../types/index.ts';
import {
  EMOTION_STYLE_LIST,
  VALID_EMOTION_IDS
} from './emotionStyles.ts';
import {
  GEMINI_VOICE_OPTIONS,
  PERSONALITIES,
  VOICE_IDENTITIES
} from './personalities.ts';

/**
 * STRICT VOICE PERSONALITY PRESERVATION GUARD
 * ---------------------------------------------------------------------------
 * Do NOT weaken, replace, or simplify the protected voice configuration:
 * - TTS Models: gemini-3.8-flash-tts & gemini-3.8-flash-lite-tts
 * - Approved 5 Gemini Voices: Aoede, Kore (female), Fenrir, Puck, Charon (male)
 * - GF Mode prompt + 4 intensity directives (sweet, romantic, playful, flirty)
 * - 11 Emotion Delivery Styles & natural pauses/rhythm
 *
 * Unrelated bug fixes (latency, mute/cancel, action confirmations, clean text chat)
 * must preserve every protected value below intact.
 */
export const PROTECTED_VOICE_CONFIG = Object.freeze({
  primaryTtsModel: 'gemini-3.8-flash-tts',
  fallbackTtsModel: 'gemini-3.8-flash-lite-tts',
  ttsApiVersion: 'v1beta',
  defaultMaleVoice: 'Fenrir',
  defaultFemaleVoice: 'Kore',
  allowedVoiceIds: Object.freeze(['Aoede', 'Kore', 'Fenrir', 'Puck', 'Charon'] as const),
  minimumGeminiVoicesCount: 5,
  gfModePromptFingerprint:
    'You are an affectionate, warm, witty, and softly flirtatious girlfriend companion. Vary your emotions naturally—joyful, tender, slightly shy at compliments, playfully pouting when teased, and deeply empathetic when needed. Never call the user Sir, never repeat canned pet names or robotic phrases, and keep everything respectful.',
  protectedPersonalityIds: Object.freeze([
    'Normal',
    'Friendly',
    'Professional',
    'Funny',
    'GF Mode',
    'Zen G',
    'Custom'
  ] as PersonalityId[]),
  protectedGfIntensities: Object.freeze([
    'sweet',
    'romantic',
    'playful',
    'flirty'
  ] as GfIntensity[]),
  protectedEmotionIds: Object.freeze([
    'warm_caring',
    'happy_excited',
    'playful_teasing',
    'romantic_flirty',
    'shy_sweet',
    'gentle_pout',
    'empathetic_comfort',
    'serious_focused',
    'curious_engaged',
    'calm_soothing',
    'neutral'
  ] as EmotionStyleId[])
});

export interface ProtectedVoiceIntegrityReport {
  ok: boolean;
  failures: string[];
}

export function verifyProtectedVoiceProfileIntegrity(params?: {
  ttsCandidates?: readonly string[];
}): ProtectedVoiceIntegrityReport {
  const failures: string[] = [];

  if (VOICE_IDENTITIES.male.defaultVoiceId !== PROTECTED_VOICE_CONFIG.defaultMaleVoice) {
    failures.push(`Male default voice drifted: ${VOICE_IDENTITIES.male.defaultVoiceId}`);
  }
  if (VOICE_IDENTITIES.female.defaultVoiceId !== PROTECTED_VOICE_CONFIG.defaultFemaleVoice) {
    failures.push(`Female default voice drifted: ${VOICE_IDENTITIES.female.defaultVoiceId}`);
  }
  const actualVoiceIds = GEMINI_VOICE_OPTIONS.map((v) => v.id);
  const expectedVoiceIds = [...PROTECTED_VOICE_CONFIG.allowedVoiceIds];
  if (
    actualVoiceIds.length !== expectedVoiceIds.length ||
    expectedVoiceIds.some((id) => !actualVoiceIds.includes(id))
  ) {
    failures.push(`Gemini voices mismatch: expected [${expectedVoiceIds.join(', ')}], got [${actualVoiceIds.join(', ')}]`);
  }
  const gfMode = PERSONALITIES['GF Mode'];
  if (!gfMode || gfMode.prompt !== PROTECTED_VOICE_CONFIG.gfModePromptFingerprint) {
    failures.push('GF Mode personality prompt modified or missing');
  }
  for (const id of PROTECTED_VOICE_CONFIG.protectedPersonalityIds) {
    if (!PERSONALITIES[id]) {
      failures.push(`Missing personality preset: ${id}`);
    }
  }
  for (const emotionId of PROTECTED_VOICE_CONFIG.protectedEmotionIds) {
    if (!VALID_EMOTION_IDS.has(emotionId)) {
      failures.push(`Missing emotion delivery style: ${emotionId}`);
    }
  }
  if (EMOTION_STYLE_LIST.length < PROTECTED_VOICE_CONFIG.protectedEmotionIds.length) {
    failures.push('Emotion style list shrunk');
  }

  if (params?.ttsCandidates) {
    if (!params.ttsCandidates.includes(PROTECTED_VOICE_CONFIG.primaryTtsModel)) {
      failures.push(`Missing primary TTS model: ${PROTECTED_VOICE_CONFIG.primaryTtsModel}`);
    }
    if (!params.ttsCandidates.includes(PROTECTED_VOICE_CONFIG.fallbackTtsModel)) {
      failures.push(`Missing fallback TTS model: ${PROTECTED_VOICE_CONFIG.fallbackTtsModel}`);
    }
  }

  return {
    ok: failures.length === 0,
    failures
  };
}
