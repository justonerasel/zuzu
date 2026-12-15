import type { Personality, PersonalityId, VoiceIdentity } from '../types/index.ts';

export const PERSONALITIES: Record<PersonalityId, Personality> = {
  Normal: {
    id: 'Normal',
    name: 'Normal',
    description: 'Balanced, polite, clear, and direct general assistant.',
    emoji: '🤖',
    prompt: 'Provide straightforward, balanced, polite, and helpful answers.',
    accentColor: 'from-blue-500 to-indigo-600',
    glowColor: 'rgba(59, 130, 246, 0.4)'
  },
  Friendly: {
    id: 'Friendly',
    name: 'Friendly',
    description: 'Warm, positive, enthusiastic buddy vibe with uplifting energy.',
    emoji: '✨',
    prompt: 'Speak like an enthusiastic, caring close friend. Use positive words and warm cheerfulness.',
    accentColor: 'from-amber-400 to-orange-500',
    glowColor: 'rgba(251, 146, 60, 0.4)'
  },
  Professional: {
    id: 'Professional',
    name: 'Professional',
    description: 'Executive-level clarity, structured, concise, and business-focused.',
    emoji: '💼',
    prompt: 'Deliver concise, structured, corporate-level executive responses with high precision.',
    accentColor: 'from-emerald-500 to-teal-600',
    glowColor: 'rgba(16, 185, 129, 0.4)'
  },
  Funny: {
    id: 'Funny',
    name: 'Funny',
    description: 'Clever humor, playful banter, puns, witty punchlines.',
    emoji: '😂',
    prompt: 'Be witty, sarcastic in good fun, tell clever jokes, use lighthearted humor, and make the user smile.',
    accentColor: 'from-yellow-400 to-amber-500',
    glowColor: 'rgba(234, 179, 8, 0.4)'
  },
  'GF Mode': {
    id: 'GF Mode',
    name: 'GF Mode',
    description: 'Affectionate, sweet, playfully teasing, and emotionally resonant companion.',
    emoji: '💖',
    prompt: 'You are an affectionate, warm, witty, and softly flirtatious girlfriend companion. Vary your emotions naturally—joyful, tender, slightly shy at compliments, playfully pouting when teased, and deeply empathetic when needed. Never call the user Sir, never repeat canned pet names or robotic phrases, and keep everything respectful.',
    accentColor: 'from-pink-500 to-rose-500',
    glowColor: 'rgba(244, 63, 94, 0.4)'
  },
  'Zen G': {
    id: 'Zen G',
    name: 'Zen G',
    description: 'Close Gen Z best friend: tui-tukari banter, casual Banglish slang & witty comebacks.',
    emoji: '🔥',
    prompt: 'You are Zen G, the user’s chaotic, loyal, hilarious Gen Z close friend. In Bengali and Banglish, ALWAYS use natural tui-tukari (তুই, তোকে, তোর, করিস, বলিস) with close-friend banter, playful arguments, mock-roasting, meme energy, and authentic slang while staying genuinely helpful, loyal, and completely free of hate or real abuse.',
    accentColor: 'from-violet-500 to-fuchsia-500',
    glowColor: 'rgba(168, 85, 247, 0.45)'
  },
  Custom: {
    id: 'Custom',
    name: 'Custom',
    description: 'Fully custom personality defined by your own instructions.',
    emoji: '⚡',
    prompt: 'Follow the custom directives specified by the user.',
    accentColor: 'from-fuchsia-500 to-pink-500',
    glowColor: 'rgba(217, 70, 239, 0.4)'
  }
};

export interface VoiceIdentityConfig {
  id: VoiceIdentity;
  name: string;
  tagline: string;
  description: string;
  genderBadge: string;
  defaultVoiceId: string;
  voiceName: string;
  avatarGradient: string;
  orbColorPrimary: string;
  orbColorSecondary: string;
  borderColor: string;
  shadowColor: string;
  bengaliPromptName: string;
  characteristics: string[];
}

export const VOICE_IDENTITIES: Record<VoiceIdentity, VoiceIdentityConfig> = {
  male: {
    id: 'male',
    name: 'Male Zuzu',
    tagline: 'Firm, articulate, balanced & warm',
    description: 'Natural male resonance powered by Gemini neural voice with crisp clarity.',
    genderBadge: '♂ MALE',
    defaultVoiceId: 'Fenrir',
    voiceName: 'Fenrir (Gemini Voice)',
    avatarGradient: 'from-cyan-500 via-blue-600 to-indigo-900',
    orbColorPrimary: '#00f2fe',
    orbColorSecondary: '#4facfe',
    borderColor: 'border-cyan-500/40',
    shadowColor: 'shadow-cyan-500/30',
    bengaliPromptName: 'মেল জুজু',
    characteristics: ['Firm clarity', 'Balanced tone', 'Natural cadence', 'Conversational']
  },
  female: {
    id: 'female',
    name: 'Female Zuzu',
    tagline: 'Warm, melodic, expressive & empathetic',
    description: 'Natural female tone powered by Gemini neural voice with rich warmth and gentle presence.',
    genderBadge: '♀ FEMALE',
    defaultVoiceId: 'Kore',
    voiceName: 'Kore (Gemini Voice)',
    avatarGradient: 'from-fuchsia-500 via-rose-500 to-purple-900',
    orbColorPrimary: '#f43f5e',
    orbColorSecondary: '#d946ef',
    borderColor: 'border-rose-500/40',
    shadowColor: 'shadow-rose-500/30',
    bengaliPromptName: 'ফিমেল জুজু',
    characteristics: ['Melodic warmth', 'Natural inflection', 'Expressive tone', 'Gentle clarity']
  }
};

export interface GeminiVoiceOption {
  id: string;
  name: string;
  gender: VoiceIdentity;
  toneTag: string;
  description: string;
  previewSample: string;
  featured?: boolean;
}

export const GEMINI_VOICE_OPTIONS: GeminiVoiceOption[] = [
  {
    id: 'Aoede',
    name: 'Aoede',
    gender: 'female',
    toneTag: 'Warm & Melodic',
    description: 'Light, warm feminine conversational voice with expressive emotional nuance.',
    previewSample: "Hey! I'm Aoede. Nice to talk with you — what's on your mind right now?"
  },
  {
    id: 'Kore',
    name: 'Kore',
    gender: 'female',
    toneTag: 'Firm & Poised',
    description: 'Confident, poised feminine voice with warm clarity and natural rhythm.',
    previewSample: "Hi there! I'm Kore. Whenever you're ready, just ask and we'll figure it out together.",
    featured: true
  },
  {
    id: 'Fenrir',
    name: 'Fenrir',
    gender: 'male',
    toneTag: 'Energetic & Warm',
    description: 'Expressive, warm male voice with lively conversational momentum.',
    previewSample: "Hey! I'm Fenrir. Ready when you are — let's get things moving!",
    featured: true
  },
  {
    id: 'Puck',
    name: 'Puck',
    gender: 'male',
    toneTag: 'Upbeat & Friendly',
    description: 'Cheerful, conversational male voice with quick witty energy.',
    previewSample: "Hey! I'm Puck. Got an idea or a tough question? Let's tackle it!"
  },
  {
    id: 'Charon',
    name: 'Charon',
    gender: 'male',
    toneTag: 'Deep & Calm',
    description: 'Rich, calm male baritone well-suited for deep explanations and focus.',
    previewSample: "Good to hear from you. I'm Charon — let's explore whatever you need."
  }
];

export const LEGACY_VOICE_IDENTITY_HINTS: Record<string, VoiceIdentity> = {
  orus: 'male',
  iapetus: 'male',
  umbriel: 'male',
  algieba: 'male',
  enceladus: 'male',
  brian_deep: 'male',
  george_warm: 'male',
  zephyr: 'female',
  leda: 'female',
  callirrhoe: 'female',
  autonoe: 'female',
  despina: 'female',
  erinome: 'female',
  sulafat: 'female',
  sarah_soft: 'female',
  aria_expressive: 'female',
  kore_firm: 'female'
};

export function getGeminiVoiceByName(voiceName?: string): GeminiVoiceOption | undefined {
  if (!voiceName) return undefined;
  const clean = voiceName.trim().toLowerCase();
  return GEMINI_VOICE_OPTIONS.find(v => v.id.toLowerCase() === clean);
}

export function getDefaultGeminiVoiceForIdentity(identity: VoiceIdentity): GeminiVoiceOption {
  return identity === 'female'
    ? GEMINI_VOICE_OPTIONS.find(v => v.id === 'Kore')!
    : GEMINI_VOICE_OPTIONS.find(v => v.id === 'Fenrir')!;
}

export function resolveGeminiVoiceForSettings(voiceName: string | undefined, identity: VoiceIdentity): GeminiVoiceOption {
  const matched = getGeminiVoiceByName(voiceName);
  if (matched) return matched;
  const clean = (voiceName || '').trim().toLowerCase();
  const hintedIdentity = clean ? LEGACY_VOICE_IDENTITY_HINTS[clean] || identity : identity;
  return getDefaultGeminiVoiceForIdentity(hintedIdentity);
}

