export type VoiceIdentity = 'male' | 'female';

export type PersonalityId =
  | 'Normal'
  | 'Friendly'
  | 'Professional'
  | 'Funny'
  | 'GF Mode'
  | 'Zen G'
  | 'Custom';

export type GfIntensity = 'sweet' | 'romantic' | 'playful' | 'flirty';

export type RecognitionLanguage = string; // 'auto' | any BCP-47 locale tag (e.g. 'bn-BD', 'en-US', 'hi-IN', 'ar-SA', ...)

export type EmotionStyleId =
  | 'warm_caring'
  | 'happy_excited'
  | 'playful_teasing'
  | 'romantic_flirty'
  | 'shy_sweet'
  | 'gentle_pout'
  | 'empathetic_comfort'
  | 'serious_focused'
  | 'curious_engaged'
  | 'calm_soothing'
  | 'neutral';

export interface Personality {
  id: PersonalityId;
  name: string;
  description: string;
  emoji: string;
  prompt: string;
  accentColor: string;
  glowColor: string;
}

export type ConversationType = 'text' | 'voice';

export interface SearchSourceItem {
  title: string;
  url: string;
  sourceName: string;
  publishedAt?: string;
  ageLabel?: string;
  isWithin20Min?: boolean;
  snippet?: string;
}

export interface NotebookNote {
  id: string;
  text: string;
  category?: string;
  timestamp: number;
  updatedAt?: number;
}

export type ReminderRecurrence = 'none' | 'daily' | 'weekly' | 'weekday';

export interface UserReminder {
  id: string;
  title: string;
  description?: string;
  time: number;
  completed: boolean;
  notified?: boolean;
  recurrence?: ReminderRecurrence;
  recurrenceWeekday?: number; // 0 = Sunday .. 6 = Saturday
  createdAt?: number;
  updatedAt?: number;
  completedAt?: number;
}

export interface UploadedFileMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
  source: 'screen_share' | 'screen_assistant' | 'profile_avatar' | 'chat';
  uploadedAt: number;
}

export interface FirebaseUserProfile {
  uid: string;
  displayName: string;
  email: string;
  phoneNumber: string;
  photoData: string;
  providers: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

// Strict separation: Text Chat message
export interface ChatMessage {
  id: string;
  conversation_type: 'text';
  sender: 'user' | 'assistant';
  text: string;
  timestamp: number;
  voiceIdentity: VoiceIdentity;
  personality: PersonalityId;
  sources?: SearchSourceItem[];
  usedRealtimeSearch?: boolean;
}

// Strict separation: Voice Conversation message
export interface VoiceMessage {
  id: string;
  conversation_type: 'voice';
  sessionId: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: number;
  voiceIdentity: VoiceIdentity;
  audioDuration?: number;
  isSwitchCommand?: boolean;
  sources?: SearchSourceItem[];
  usedRealtimeSearch?: boolean;
}

// Strict separation: Voice Session Container
export interface VoiceSession {
  id: string;
  conversation_type: 'voice';
  title: string;
  startTime: number;
  endTime?: number;
  voiceIdentity: VoiceIdentity;
  personality: PersonalityId;
  messages: VoiceMessage[];
}

export type MemoryCategory = 'personal' | 'preference' | 'work' | 'custom';

// Strict separation: Long-Term Memory System
export interface UserMemory {
  id: string;
  key: string; // e.g. "User's Name", "Favorite Food", "Profession"
  value: string; // e.g. "Rasel", "Biryani", "Full-Stack Developer"
  category: MemoryCategory;
  createdAt: number;
  updatedAt: number;
  source: 'explicit' | 'learned';
}

export type OrbStyleId = 
  | 'celestial_iris'         // Signature Dashboard Orb: layered holographic iris rings, harmonic orbitals & fluid core
  | 'glass_iridescent_wave'  // Style 1: Glass Iridescent Wave (Translucent glowing orb with fluid internal light waves)
  | 'blue_violet_matrix'     // Style 2: Blue-Violet Particle Matrix (Dense glowing blue-to-violet matrix dots with fluid wave motion)
  | 'magenta_cyan_mesh'      // Style 3: Magenta-Cyan Glowing Mesh (Intricate particle mesh with vibrant magenta, cyan, and blue neon glowing dot gradients)
  | 'purple_spiral_globe'    // Style 4: Purple Spiral Dot Globe (Precise spherical grid with concentric purple and white glowing dot lines & orbit rings)
  | 'aurora_flow'            // Smart orb 1: flowing aurora light inside a glass sphere
  | 'plasma_core'            // Smart orb 2: hot plasma core with orbiting rings and energy arcs
  | 'galaxy_spiral'          // Smart orb 3: spiral galaxy of glowing stars
  | 'pulse_ripple'           // Smart orb 4: sound-wave ripples and equalizer ring
  | 'crystal_geo'            // Smart orb 5: rotating crystal geodesic sphere
  | 'nebula_fluid';          // Smart orb 6: liquid morphing nebula

export type OrbColorScheme = 'purple' | 'cyan' | 'rose' | 'mint' | 'amber';
export type OrbRotationSpeed = 'slow' | 'normal' | 'fast';
export type OrbGlowIntensity = 'soft' | 'medium' | 'intense';
export type OrbParticleDensity = 'eco' | 'standard' | 'ultra';

export type ThemePresetId = 
  | 'lavender'   // Lavender Dream
  | 'cool_blue'  // Cool Sky
  | 'mint'       // Mint Crystal
  | 'soft_pink'  // Soft Rose Pastel
  | 'emerald'    // Emerald Oasis
  | 'amber'      // Sunset Amber
  | 'custom';

export interface AppSettings {
  activeIdentity: VoiceIdentity;
  activePersonality: PersonalityId;
  previousPersonality?: PersonalityId;
  customPersonalityPrompt: string;
  continuousListening: boolean;
  memoryEnabled: boolean; // Long-Term Memory toggle
  // Unified Google Gemini AI Configuration (powers both Text & Voice)
  geminiEnabled: boolean;
  customGeminiApiKey: string;
  geminiVoiceName: string;

  // Voice Calibration & Speech Preferences
  speechRate: number;
  soundEffects: boolean;
  recognitionLanguage: RecognitionLanguage;
  viewMode: 'android_frame' | 'fullscreen';

  // Orb Customization
  orbStyle: OrbStyleId;
  orbColor: OrbColorScheme;
  orbRotationSpeed: OrbRotationSpeed;
  orbGlowIntensity: OrbGlowIntensity;
  orbParticleDensity: OrbParticleDensity;

  // Theme & Appearance
  themePreset: ThemePresetId;
  customBgColor: string;
  customCardColor: string;
  customAccentColor: string;
  livingCharactersEnabled?: boolean;

  // Profile & Identity
  userNickname: string;
  assistantNickname: string; // Custom nickname user calls their assistant (e.g. Maya)
  aiNickname: string;
  greetingStyle: 'friendly' | 'formal' | 'cheerful';
  timeBasedGreetings: boolean;

  // GF Mode Preferences
  gfIntensity: GfIntensity;
  gfGreetingEnabled: boolean;

  // Audio volume
  volume: number;

  // Weather Location Persistence
  lastWeatherCity?: string;
  lastWeatherCountry?: string;
  lastWeatherLat?: number;
  lastWeatherLon?: number;
  lastWeatherIsGPS?: boolean;

  // Custom ZU-ID Account Persistence (Custom Username + Firebase Firestore)
  zuAccountId?: string;
  zuUsername?: string;
  zuFullName?: string;
  zuPhone?: string;
  zuToken?: string;
  zuVaultKey?: string;
  zuLastSyncedAt?: number;
}

export type ActiveTab = 'dashboard' | 'chat' | 'voice' | 'history' | 'settings' | 'updates' | 'image_creator';

