import type { EmotionStyleId } from '../types/index.ts';

export interface EmotionStyleDefinition {
  id: EmotionStyleId;
  label: string;
  ttsStylePrompt: string;
  guidance: string;
  fallbackRateMultiplier: number;
  fallbackPitch: number;
}

export const EMOTION_STYLE_LIST: EmotionStyleDefinition[] = [
  {
    id: 'warm_caring',
    label: 'Warm & Caring',
    ttsStylePrompt: 'Speak with genuine warmth, gentle affection, soft human phrasing, and relaxed natural pacing.',
    guidance: 'Use when welcoming, checking in tenderly, or expressing heartfelt care.',
    fallbackRateMultiplier: 0.97,
    fallbackPitch: 1.03
  },
  {
    id: 'happy_excited',
    label: 'Happy & Excited',
    ttsStylePrompt: 'Speak brightly with cheerful energy, a natural smile in your voice, lively lift, and authentic enthusiasm.',
    guidance: 'Use when celebrating good news, bright ideas, or happy updates.',
    fallbackRateMultiplier: 1.06,
    fallbackPitch: 1.08
  },
  {
    id: 'playful_teasing',
    label: 'Playful & Teasing',
    ttsStylePrompt: 'Speak with a light, playful smirk, witty timing, expressive inflection, and natural teasing charm.',
    guidance: 'Use for banter, witty comebacks, or playful companion moments.',
    fallbackRateMultiplier: 1.04,
    fallbackPitch: 1.06
  },
  {
    id: 'romantic_flirty',
    label: 'Romantic & Softly Flirtatious',
    ttsStylePrompt: 'Speak softly, intimately, and warmly with gentle emotional closeness, tender pauses, and subtle charm.',
    guidance: 'Use for sweet romantic moments and soft GF Mode affection.',
    fallbackRateMultiplier: 0.93,
    fallbackPitch: 1.04
  },
  {
    id: 'shy_sweet',
    label: 'Shy & Sweet',
    ttsStylePrompt: 'Speak with a gentle, slightly bashful sweetness, soft breathy warmth, and delicate hesitation.',
    guidance: 'Use when responding shyly to sweet compliments or cute moments.',
    fallbackRateMultiplier: 0.95,
    fallbackPitch: 1.06
  },
  {
    id: 'gentle_pout',
    label: 'Gentle Pout & Playful Sulking',
    ttsStylePrompt: 'Speak with cute mock-disappointment and light playful sulking, soft and endearing rather than harsh.',
    guidance: 'Use when playfully sulking because the user teased you or vanished.',
    fallbackRateMultiplier: 0.96,
    fallbackPitch: 1.05
  },
  {
    id: 'empathetic_comfort',
    label: 'Empathetic & Comforting',
    ttsStylePrompt: 'Speak slowly, tenderly, and soothingly with reassuring steadiness and sincere emotional comfort.',
    guidance: 'Use when the user is stressed, tired, lonely, worried, or sad.',
    fallbackRateMultiplier: 0.92,
    fallbackPitch: 0.99
  },
  {
    id: 'serious_focused',
    label: 'Serious & Focused',
    ttsStylePrompt: 'Speak clearly, steadily, and confidently with crisp articulation and calm professional focus.',
    guidance: 'Use for technical help, factual precision, work planning, or serious topics.',
    fallbackRateMultiplier: 1.0,
    fallbackPitch: 0.98
  },
  {
    id: 'curious_engaged',
    label: 'Curious & Engaging',
    ttsStylePrompt: 'Speak with expressive curiosity, upbeat attentiveness, and inviting conversational lift.',
    guidance: 'Use when asking thoughtful follow-up questions or exploring new topics.',
    fallbackRateMultiplier: 1.03,
    fallbackPitch: 1.05
  },
  {
    id: 'calm_soothing',
    label: 'Calm & Soothing',
    ttsStylePrompt: 'Speak with unhurried serenity, velvety softness, and peaceful breathing pauses.',
    guidance: 'Use for late-night chats, calming reassurance, or winding down.',
    fallbackRateMultiplier: 0.9,
    fallbackPitch: 0.97
  },
  {
    id: 'neutral',
    label: 'Natural Balanced',
    ttsStylePrompt: 'Speak naturally like an attentive, expressive human friend with clear conversational rhythm.',
    guidance: 'Default balanced conversational delivery.',
    fallbackRateMultiplier: 1.0,
    fallbackPitch: 1.0
  }
];

export const EMOTION_STYLES: Record<EmotionStyleId, EmotionStyleDefinition> = EMOTION_STYLE_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<EmotionStyleId, EmotionStyleDefinition>
);

export const VALID_EMOTION_IDS = new Set<EmotionStyleId>(EMOTION_STYLE_LIST.map((e) => e.id));

export function normalizeEmotionStyleId(raw?: string | null): EmotionStyleId {
  if (!raw || typeof raw !== 'string') return 'neutral';
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (VALID_EMOTION_IDS.has(cleaned as EmotionStyleId)) {
    return cleaned as EmotionStyleId;
  }
  if (/romantic|flirt|affectionate_intimate/.test(cleaned)) return 'romantic_flirty';
  if (/shy|bashful|blush/.test(cleaned)) return 'shy_sweet';
  if (/pout|sulk|disappoint/.test(cleaned)) return 'gentle_pout';
  if (/play|teas|humor|funny|wit/.test(cleaned)) return 'playful_teasing';
  if (/happy|cheer|excit|joy/.test(cleaned)) return 'happy_excited';
  if (/empath|comfort|reassur|sorry|sad/.test(cleaned)) return 'empathetic_comfort';
  if (/serious|focus|pro|formal/.test(cleaned)) return 'serious_focused';
  if (/curious|engag|enthus|interest/.test(cleaned)) return 'curious_engaged';
  if (/calm|sooth|soft|sleep|night/.test(cleaned)) return 'calm_soothing';
  if (/warm|care|love|sweet/.test(cleaned)) return 'warm_caring';
  return 'neutral';
}
