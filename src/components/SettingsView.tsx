import React, { useState, useEffect } from 'react';
import { 
  Settings, 
  Volume2, 
  ShieldCheck, 
  Key, 
  Sparkles, 
  Check, 
  RotateCcw, 
  Play, 
  Globe2, 
  FileText,
  CheckCircle2,
  Mic,
  Cpu,
  Trash2,
  AlertTriangle,
  ExternalLink,
  ShieldAlert,
  Gauge,
  Brain,
  Plus,
  Edit2,
  X,
  Bookmark,
  User,
  ChevronRight,
  ChevronLeft,
  Smile,
  Activity,
  Palette,
  Code2,
  Heart,
  Bot,
  Search,
  Zap,
  Disc,
  Sparkle,
  Radio,
  MapPin,
  GraduationCap,
  Camera,
  RefreshCw,
  Sliders,
  Eye,
  EyeOff,
  VolumeX,
  Moon,
  ClipboardPaste,
  Square,
  Bell,
  Clock,
  Lock
} from 'lucide-react';
import { 
  AppSettings, 
  PersonalityId, 
  VoiceIdentity, 
  UserMemory, 
  MemoryCategory,
  OrbStyleId,
  OrbColorScheme,
  OrbRotationSpeed,
  OrbGlowIntensity,
  OrbParticleDensity,
  ThemePresetId,
  GfIntensity,
  ActiveTab,
  FirebaseUserProfile
} from '../types';
import {
  PERSONALITIES,
  VOICE_IDENTITIES,
  GEMINI_VOICE_OPTIONS,
  GeminiVoiceOption,
  getDefaultGeminiVoiceForIdentity,
  resolveGeminiVoiceForSettings
} from '../constants/personalities';

import { 
  DEFAULT_SETTINGS, 
  clearChatHistory, 
  clearVoiceHistory, 
  getChatMessages, 
  getVoiceSessions,
  getMemories,
  saveMemory,
  updateMemory,
  deleteMemory,
  clearAllMemories
} from '../utils/storage';
import { speakText, stopSpeaking, playHapticSound } from '../utils/audio';
import { 
  validateGeminiApiKey, 
  runGeminiLatencyAndConnectionTest,
  GeminiLatencyAndConnectionReport,
  APP_VERSION 
} from '../utils/apiConfig';
import { 
  PERMISSION_CATEGORY_TABS,
  PERMISSION_DEFINITIONS, 
  PermissionCategoryId,
  PermissionStatusState, 
  checkAllPermissions, 
  handlePermissionAction, 
  openAndroidAppSettingsGuide 
} from '../utils/permission';
import { ParticleOrb, OrbState } from './ParticleOrb';
import AutomationPanel from './AutomationPanel';
import {
  DEVELOPER_PUBLIC_PROFILE,
  SUPPORTED_LANGUAGES,
  resolveSupportedLanguageInfo,
  setSessionLanguageOverride
} from '../utils/conversationEngine';
import {
  subscribeVoiceConnectionDiagnostics,
  type VoiceSessionConnectionDiagnostics
} from '../utils/voiceDiagnostics';
import { THEME_PRESETS, isValidHexColor, getThemeDetails } from '../utils/theme';
import { User as FirebaseAuthUser } from 'firebase/auth';
import {
  linkGoogleToCurrentUser,
  resizeAvatarImageFile,
  signOutFirebaseUser,
  unlinkAuthProvider
} from '../utils/authService';
import {
  deleteAccountAndPrivateData,
  performIsolatedSignOutCleanup,
  pushActiveVaultToCloud,
  updateAuthenticatedUserProfile
} from '../utils/userCloudVault';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (settings: Partial<AppSettings>) => void;
  onNavigateTab?: (tab: ActiveTab) => void;
  initialCategory?: SettingsCategoryId | null;
  firebaseUser?: FirebaseAuthUser | null;
  userProfile?: FirebaseUserProfile | null;
  onProfileUpdated?: (profile: FirebaseUserProfile) => void;
  onOpenAuthModal?: (mode?: 'signin' | 'link_phone') => void;
  onSignedOut?: () => void;
}

export type SettingsCategoryId = 
  | 'profile'
  | 'zuzu_ai'
  | 'personality'
  | 'orb_animation'
  | 'theme'
  | 'permissions'
  | 'about_developer';

interface CategoryCardInfo {
  id: SettingsCategoryId;
  title: string;
  subtitle: string;
  icon: React.ElementType;
  badge?: string;
  colorTheme: {
    bg: string;
    border: string;
    iconBg: string;
    iconColor: string;
    pillBg: string;
    pillColor: string;
  };
}

const CATEGORIES: CategoryCardInfo[] = [
  {
    id: 'profile',
    title: 'Account & Profile',
    subtitle: 'Google & Mobile OTP login, profile, nickname & language',
    icon: User,
    badge: 'Account',
    colorTheme: {
      bg: 'bg-purple-50/70 hover:bg-purple-50',
      border: 'border-purple-200/80',
      iconBg: 'bg-purple-100 text-purple-700',
      iconColor: 'text-purple-600',
      pillBg: 'bg-purple-100/80',
      pillColor: 'text-purple-700'
    }
  },
  {
    id: 'zuzu_ai',
    title: 'Gemini API & Connection',
    subtitle: 'One Google Gemini API key for both text & voice',
    icon: Key,
    badge: 'Gemini AI',
    colorTheme: {
      bg: 'bg-blue-50/70 hover:bg-blue-50',
      border: 'border-blue-200/80',
      iconBg: 'bg-blue-100 text-blue-700',
      iconColor: 'text-blue-600',
      pillBg: 'bg-blue-100/80',
      pillColor: 'text-blue-700'
    }
  },
  {
    id: 'personality',
    title: 'Personality, Voice & Mode',
    subtitle: '5 Gemini voices, 7 AI modes, playback calibration & greeting',
    icon: Smile,
    badge: '5 Voices • 7 Modes',
    colorTheme: {
      bg: 'bg-fuchsia-50/70 hover:bg-fuchsia-50',
      border: 'border-fuchsia-200/80',
      iconBg: 'bg-fuchsia-100 text-fuchsia-700',
      iconColor: 'text-fuchsia-600',
      pillBg: 'bg-fuchsia-100/80',
      pillColor: 'text-fuchsia-700'
    }
  },
  {
    id: 'orb_animation',
    title: '3D Dot & Particle Orb',
    subtitle: 'Flagship Celestial Iris + 10 Holographic & Particle Orbs',
    icon: Disc,
    badge: '11 Orb Styles',
    colorTheme: {
      bg: 'bg-indigo-50/70 hover:bg-indigo-50',
      border: 'border-indigo-200/80',
      iconBg: 'bg-indigo-100 text-indigo-700',
      iconColor: 'text-indigo-600',
      pillBg: 'bg-indigo-100/80',
      pillColor: 'text-indigo-700'
    }
  },
  {
    id: 'theme',
    title: 'Theme & Appearance',
    subtitle: 'Cool color styles, Hex color input & display shell',
    icon: Palette,
    badge: 'Cool Colors',
    colorTheme: {
      bg: 'bg-violet-50/70 hover:bg-violet-50',
      border: 'border-violet-200/80',
      iconBg: 'bg-violet-100 text-violet-700',
      iconColor: 'text-violet-600',
      pillBg: 'bg-violet-100/80',
      pillColor: 'text-violet-700'
    }
  },
  {
    id: 'permissions',
    title: 'Permissions Center',
    subtitle: 'Smart minimal permissions for Voice, Reminders, GPS & Camera',
    icon: ShieldCheck,
    badge: `${PERMISSION_DEFINITIONS.length} Minimal Perms`,
    colorTheme: {
      bg: 'bg-teal-50/70 hover:bg-teal-50',
      border: 'border-teal-200/80',
      iconBg: 'bg-teal-100 text-teal-700',
      iconColor: 'text-teal-600',
      pillBg: 'bg-teal-100/80',
      pillColor: 'text-teal-700'
    }
  },
  {
    id: 'about_developer',
    title: 'About & Developer',
    subtitle: `MD RASEL HOSSEN • Zuzu AI v${APP_VERSION} build info`,
    icon: Code2,
    badge: 'Author',
    colorTheme: {
      bg: 'bg-rose-50/70 hover:bg-rose-50',
      border: 'border-rose-200/80',
      iconBg: 'bg-rose-100 text-rose-700',
      iconColor: 'text-rose-600',
      pillBg: 'bg-rose-100/80',
      pillColor: 'text-rose-700'
    }
  }
];


const ORB_STYLES: Array<{
  id: OrbStyleId;
  name: string;
  desc: string;
  badge: string;
}> = [
  {
    id: 'celestial_iris',
    name: 'Celestial Iris',
    desc: 'Flagship holographic sphere with dual gyro rings, resonance wave & stardust satellites',
    badge: 'Flagship'
  },
  {
    id: 'aurora_flow',
    name: 'Aurora Flow',
    desc: 'Glass sphere filled with flowing aurora light and soft ribbons',
    badge: 'New'
  },
  {
    id: 'plasma_core',
    name: 'Plasma Core',
    desc: 'Hot glowing core with orbiting rings and living energy arcs',
    badge: 'New'
  },
  {
    id: 'galaxy_spiral',
    name: 'Galaxy',
    desc: 'A spinning spiral galaxy of thousands of glowing stars',
    badge: 'New'
  },
  {
    id: 'pulse_ripple',
    name: 'Pulse Ripple',
    desc: 'Sound-wave ripples and a live equalizer ring around a bright sphere',
    badge: 'New'
  },
  {
    id: 'crystal_geo',
    name: 'Crystal',
    desc: 'Rotating crystal sphere made of glowing lines and light nodes',
    badge: 'New'
  },
  {
    id: 'nebula_fluid',
    name: 'Nebula Fluid',
    desc: 'Liquid layers of colour that morph and breathe like a nebula',
    badge: 'New'
  },
  {
    id: 'purple_spiral_globe',
    name: 'Purple Spiral Dot Globe',
    desc: 'Dense spiral dot rows with bright white highlights, soft halo, thin orbit ring & floating side particles',
    badge: 'Signature'
  },
  {
    id: 'glass_iridescent_wave',
    name: 'Glass Iridescent Orb',
    desc: 'Smooth translucent glass sphere with layered iridescent light waves flowing around a bright soft core',
    badge: 'Liquid Glass'
  },
  {
    id: 'blue_violet_matrix',
    name: 'Blue-Violet Particle Matrix',
    desc: 'Structured latitude & longitude dot lines in a deep blue-to-violet gradient with animated data flow',
    badge: 'Lat/Long Matrix'
  },
  {
    id: 'magenta_cyan_mesh',
    name: 'Magenta-Cyan Glowing Mesh',
    desc: 'Glowing wireframe geodesic mesh with luminous crossing nodes & travelling pulse waves',
    badge: 'Wireframe Mesh'
  }
];

function renderSmartOrbGlyph(styleId: OrbStyleId) {
  const map: Record<string, [string, string, string]> = {
    celestial_iris: ['#e0e7ff', '#8b5cf6', '#140b2e'],
    aurora_flow: ['#c4b5fd', '#7c3aed', '#1e1b4b'],
    plasma_core: ['#fde68a', '#f472b6', '#4c1d95'],
    galaxy_spiral: ['#ffffff', '#a855f7', '#1e1b4b'],
    pulse_ripple: ['#ffffff', '#d946ef', '#312e81'],
    crystal_geo: ['#e0f2fe', '#6366f1', '#1e1b4b'],
    nebula_fluid: ['#fbcfe8', '#8b5cf6', '#2e1065']
  };
  const c = map[styleId] || map.aurora_flow;
  const gid = `smartGlyph_${styleId}`;
  return (
    <svg viewBox="0 0 36 36" className="w-8 h-8" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id={gid} cx="40%" cy="35%" r="75%">
          <stop offset="0%" stopColor={c[0]} />
          <stop offset="55%" stopColor={c[1]} />
          <stop offset="100%" stopColor={c[2]} />
        </radialGradient>
      </defs>
      <circle cx="18" cy="18" r="12.5" fill={`url(#${gid})`} />
      <ellipse cx="18" cy="18" rx="16" ry="5.5" transform="rotate(-20 18 18)" stroke={c[0]} strokeOpacity="0.7" strokeWidth="1.1" />
      {styleId === 'celestial_iris' && (
        <ellipse cx="18" cy="18" rx="15" ry="4.5" transform="rotate(26 18 18)" stroke="#38bdf8" strokeOpacity="0.85" strokeWidth="1.0" />
      )}
    </svg>
  );
}

function renderOrbStyleGlyph(styleId: OrbStyleId, isSelected: boolean) {
  const strokeMain = isSelected ? '#4f46e5' : '#475569';
  switch (styleId) {
    case 'purple_spiral_globe':
      return (
        <svg viewBox="0 0 36 36" className="w-8 h-8" fill="none" aria-hidden="true">
          <circle cx="18" cy="18" r="11" fill={isSelected ? '#311068' : '#1e1b4b'} />
          <ellipse cx="18" cy="18" rx="15.5" ry="5.5" transform="rotate(-18 18 18)" stroke="#a855f7" strokeWidth="1.3" strokeOpacity="0.85" />
          <circle cx="14" cy="13" r="1.4" fill="#ffffff" />
          <circle cx="19" cy="11.5" r="1.5" fill="#d8b4fe" />
          <circle cx="23.5" cy="15" r="1.3" fill="#ffffff" />
          <circle cx="12" cy="18" r="1.3" fill="#c084fc" />
          <circle cx="17.5" cy="18" r="1.7" fill="#ffffff" />
          <circle cx="22.5" cy="20.5" r="1.4" fill="#c084fc" />
          <circle cx="15" cy="23.5" r="1.3" fill="#ffffff" />
          <circle cx="20" cy="24.5" r="1.2" fill="#a855f7" />
        </svg>
      );
    case 'glass_iridescent_wave':
      return (
        <svg viewBox="0 0 36 36" className="w-8 h-8" fill="none" aria-hidden="true">
          <defs>
            <radialGradient id="glassThumbGrad" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
              <stop offset="45%" stopColor="#a78bfa" stopOpacity="0.7" />
              <stop offset="100%" stopColor="#311068" stopOpacity="0.95" />
            </radialGradient>
          </defs>
          <circle cx="18" cy="18" r="12" fill="url(#glassThumbGrad)" stroke="#c4b5fd" strokeWidth="1.2" />
          <path d="M8 19 C13 13, 21 24, 28 16" stroke="#67e8f9" strokeWidth="1.8" strokeLinecap="round" strokeOpacity="0.9" />
          <path d="M9 22 C15 17, 22 14, 27 21" stroke="#f472b6" strokeWidth="1.6" strokeLinecap="round" strokeOpacity="0.85" />
          <ellipse cx="14" cy="12.5" rx="3.5" ry="1.8" transform="rotate(-25 14 12.5)" fill="#ffffff" fillOpacity="0.6" />
        </svg>
      );
    case 'blue_violet_matrix':
      return (
        <svg viewBox="0 0 36 36" className="w-8 h-8" fill="none" aria-hidden="true">
          <circle cx="18" cy="18" r="12" fill="#0f172a" stroke="#6366f1" strokeWidth="1.1" />
          <ellipse cx="18" cy="18" rx="5.5" ry="12" stroke="#38bdf8" strokeWidth="1" strokeDasharray="1.5 2" />
          <ellipse cx="18" cy="18" rx="9.5" ry="12" stroke="#818cf8" strokeWidth="0.9" strokeDasharray="1.5 2" />
          <path d="M7.5 14 H28.5 M6.5 18 H29.5 M7.5 22 H28.5" stroke="#a78bfa" strokeWidth="1" strokeDasharray="1.5 2" />
          <circle cx="22" cy="14" r="1.6" fill="#67e8f9" />
          <circle cx="14" cy="22" r="1.6" fill="#ffffff" />
        </svg>
      );
    case 'magenta_cyan_mesh':
      return (
        <svg viewBox="0 0 36 36" className="w-8 h-8" fill="none" aria-hidden="true">
          <circle cx="18" cy="18" r="12" fill="#13092b" />
          <polygon points="18,6 28,13 24,26 12,26 8,13" stroke="#e879f9" strokeWidth="1.1" fill="none" />
          <polygon points="18,6 24,26 8,13 28,13 12,26" stroke="#22d3ee" strokeWidth="0.95" fill="none" strokeOpacity="0.85" />
          <circle cx="18" cy="6" r="1.5" fill="#22d3ee" />
          <circle cx="28" cy="13" r="1.5" fill="#f472b6" />
          <circle cx="8" cy="13" r="1.5" fill="#60a5fa" />
          <circle cx="24" cy="26" r="1.5" fill="#22d3ee" />
          <circle cx="12" cy="26" r="1.5" fill="#f472b6" />
          <circle cx="18" cy="17.5" r="1.8" fill="#ffffff" />
        </svg>
      );
    default:
      return renderSmartOrbGlyph(styleId);
  }
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onNavigateTab,
  initialCategory = null,
  firebaseUser = null,
  userProfile = null,
  onProfileUpdated,
  onOpenAuthModal,
  onSignedOut
}) => {
  // Navigation State
  const normalizeCategory = (cat: SettingsCategoryId | string | null): SettingsCategoryId | null => {
    if (!cat) return null;
    if (cat === 'voice_speech') return 'personality';
    return cat as SettingsCategoryId;
  };
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId | null>(() =>
    normalizeCategory(initialCategory)
  );
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (initialCategory) {
      setActiveCategory(normalizeCategory(initialCategory));
    }
  }, [initialCategory]);

  // Profile state
  const [userNickname, setUserNickname] = useState(
    userProfile?.displayName || settings.userNickname || 'Rasel'
  );
  const [assistantNickname, setAssistantNickname] = useState(settings.assistantNickname || 'Zuzu');
  const [isEditingAssistantNick, setIsEditingAssistantNick] = useState(false);
  const [greetingStyle, setGreetingStyle] = useState<'friendly' | 'formal' | 'cheerful'>('friendly');
  const [timeBasedGreetings, setTimeBasedGreetings] = useState(true);

  // Unified Google Gemini API & Connection State
  const [geminiKeyInput, setGeminiKeyInput] = useState(settings.customGeminiApiKey || '');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [runningLatencyTest, setRunningLatencyTest] = useState(false);
  const [geminiTestStatus, setGeminiTestStatus] = useState<string | null>(null);
  const [geminiLatencyMs, setGeminiLatencyMs] = useState<number | null>(null);
  const [geminiLatencyReport, setGeminiLatencyReport] = useState<GeminiLatencyAndConnectionReport | null>(null);
  const [geminiValidation, setGeminiValidation] = useState<'idle' | 'validating' | 'valid' | 'failed'>('idle');
  const [voiceConnDiag, setVoiceConnDiag] = useState<VoiceSessionConnectionDiagnostics | null>(null);

  useEffect(() => {
    return subscribeVoiceConnectionDiagnostics(setVoiceConnDiag);
  }, []);

  useEffect(() => {
    setGeminiKeyInput(settings.customGeminiApiKey || '');
  }, [settings.customGeminiApiKey]);

  // Voice Preview State
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);

  // Orb Live Preview State & Language Search State
  const [previewOrbState, setPreviewOrbState] = useState<OrbState>('idle');
  const [langSearchQuery, setLangSearchQuery] = useState('');
  const [customLocaleInput, setCustomLocaleInput] = useState('');

  // Reset Confirmation Modal State
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);
  const [resetApiKeysToggle, setResetApiKeysToggle] = useState(false);

  // Custom Theme Input state
  const [customHexInput, setCustomHexInput] = useState(settings.customBgColor || '#FAF5FF');
  const [customHexError, setCustomHexError] = useState<string | null>(null);

  // Profile image error fallback state
  const [profileImgError, setProfileImgError] = useState(false);

  // Smart Minimal Permissions Center State
  const [permissionStatuses, setPermissionStatuses] = useState<Record<string, PermissionStatusState>>({});
  const [isCheckingPermissions, setIsCheckingPermissions] = useState(false);
  const [permCategoryFilter, setPermCategoryFilter] = useState<PermissionCategoryId>('all');
  const [permActionLoadingId, setPermActionLoadingId] = useState<string | null>(null);
  const [permNotice, setPermNotice] = useState<string | null>(null);

  // History & Storage state
  const [confirmClearType, setConfirmClearType] = useState<'text' | 'voice' | null>(null);
  const [chatCount, setChatCount] = useState(0);
  const [voiceCount, setVoiceCount] = useState(0);

  // Long-Term Memory State
  const [memories, setMemories] = useState<UserMemory[]>(() => getMemories());
  const [isAddingMemory, setIsAddingMemory] = useState(false);
  const [newMemKey, setNewMemKey] = useState('');
  const [newMemVal, setNewMemVal] = useState('');
  const [newMemCategory, setNewMemCategory] = useState<MemoryCategory>('personal');
  const [memError, setMemError] = useState<string | null>(null);

  // Firebase Account & Profile Management State
  const [authBusyAction, setAuthBusyAction] = useState<string | null>(null);
  const [authStatusMsg, setAuthStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);

  useEffect(() => {
    const nextName = userProfile?.displayName || settings.userNickname;
    if (nextName) {
      setUserNickname(nextName);
    }
  }, [userProfile?.displayName, settings.userNickname]);

  useEffect(() => {
    const onWorkspaceSwitch = () => {
      setMemories(getMemories());
      updateCounts();
    };
    window.addEventListener('zuzu-workspace-switched', onWorkspaceSwitch);
    return () => window.removeEventListener('zuzu-workspace-switched', onWorkspaceSwitch);
  }, []);


  const refreshAllPermissions = async () => {
    setIsCheckingPermissions(true);
    try {
      const statuses = await checkAllPermissions();
      setPermissionStatuses(statuses);
    } finally {
      setIsCheckingPermissions(false);
    }
  };

  const handlePermAction = async (id: string) => {
    setPermActionLoadingId(id);
    setPermNotice(null);
    playHapticSound('message_sent');
    try {
      const res = await handlePermissionAction(id);
      if (res.message) {
        setPermNotice(res.message);
      }
      const updated = await checkAllPermissions();
      setPermissionStatuses(updated);
      if (res.success) {
        playHapticSound('listen_start');
      } else {
        playHapticSound('listen_stop');
      }
    } finally {
      setPermActionLoadingId(null);
    }
  };

  useEffect(() => {
    refreshAllPermissions();
    updateCounts();
  }, []);

  const updateCounts = () => {
    setChatCount(getChatMessages().length);
    setVoiceCount(getVoiceSessions().length);
  };

  const handlePasteGeminiKey = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip && clip.trim()) {
        setGeminiKeyInput(clip.trim());
        setGeminiValidation('idle');
        setGeminiLatencyMs(null);
        setGeminiTestStatus('Pasted key from clipboard. Tap Save & Apply or Test Connection.');
        playHapticSound('message_sent');
      } else {
        setGeminiTestStatus('Clipboard is empty.');
        playHapticSound('listen_stop');
      }
    } catch {
      setGeminiTestStatus('Clipboard access denied. Paste directly into the input field.');
      playHapticSound('listen_stop');
    }
  };

  const handleClearGeminiKey = () => {
    setGeminiKeyInput('');
    onUpdateSettings({
      customGeminiApiKey: '',
      geminiEnabled: true
    });
    setGeminiValidation('idle');
    setGeminiLatencyMs(null);
    setGeminiTestStatus('Gemini API key cleared.');
    playHapticSound('listen_stop');
  };

  const handleSaveAndApplyGemini = async () => {
    const keyToSave = geminiKeyInput.trim();
    onUpdateSettings({
      customGeminiApiKey: keyToSave,
      geminiEnabled: true
    });
    playHapticSound('message_sent');

    if (!keyToSave) {
      setGeminiValidation('idle');
      setGeminiLatencyMs(null);
      setGeminiTestStatus('Gemini API key cleared.');
      return;
    }

    setTestingGemini(true);
    setGeminiValidation('validating');
    setGeminiLatencyMs(null);
    setGeminiTestStatus('Applying configuration & verifying connection...');
    try {
      const result = await validateGeminiApiKey(keyToSave);
      if (result.success) {
        setGeminiValidation('valid');
        setGeminiLatencyMs(result.latencyMs || null);
        setGeminiTestStatus('Saved & connected for both Text & Voice conversations.');
        playHapticSound('listen_start');
      } else {
        setGeminiValidation('failed');
        setGeminiLatencyMs(null);
        setGeminiTestStatus(result.message || 'Saved, but connection check failed.');
        playHapticSound('listen_stop');
      }
    } catch (err: any) {
      setGeminiValidation('failed');
      setGeminiLatencyMs(null);
      setGeminiTestStatus(err?.message || 'Saved, but network unreachable.');
      playHapticSound('listen_stop');
    } finally {
      setTestingGemini(false);
    }
  };

  const handleTestGemini = async () => {
    const keyToTest = geminiKeyInput.trim() || settings.customGeminiApiKey.trim();
    if (!keyToTest) {
      setGeminiValidation('idle');
      setGeminiLatencyMs(null);
      setGeminiLatencyReport(null);
      setGeminiTestStatus('Please enter a Gemini API key first.');
      playHapticSound('listen_stop');
      return;
    }

    setTestingGemini(true);
    setGeminiValidation('validating');
    setGeminiLatencyMs(null);
    setGeminiTestStatus('Testing Google Gemini connection...');
    playHapticSound('message_sent');
    try {
      const result = await validateGeminiApiKey(keyToTest);
      if (result.success) {
        setGeminiValidation('valid');
        setGeminiLatencyMs(result.latencyMs || null);
        setGeminiTestStatus(result.message || 'Connected to Google Gemini.');
        playHapticSound('listen_start');
      } else {
        setGeminiValidation('failed');
        setGeminiLatencyMs(null);
        setGeminiTestStatus(result.message || 'Connection failed: Invalid API key.');
        playHapticSound('listen_stop');
      }
    } catch (err: any) {
      setGeminiValidation('failed');
      setGeminiLatencyMs(null);
      setGeminiTestStatus(err?.message || 'Network error verifying Gemini API.');
      playHapticSound('listen_stop');
    } finally {
      setTestingGemini(false);
    }
  };

  const handleRunLatencyTest = async () => {
    const keyToTest = geminiKeyInput.trim() || settings.customGeminiApiKey.trim();
    if (!keyToTest) {
      setGeminiValidation('idle');
      setGeminiLatencyReport(null);
      setGeminiTestStatus('Please enter a Gemini API key first to run the Latency Test.');
      playHapticSound('listen_stop');
      return;
    }

    const activeVoice = resolveGeminiVoiceForSettings(settings.geminiVoiceName, settings.activeIdentity);
    setRunningLatencyTest(true);
    setGeminiValidation('validating');
    setGeminiLatencyReport(null);
    setGeminiTestStatus(`Running live Auth, Text Streaming, ${activeVoice.name} Voice TTS & Live API latency test...`);
    playHapticSound('message_sent');

    try {
      const report = await runGeminiLatencyAndConnectionTest({
        apiKey: keyToTest,
        voiceName: activeVoice.id,
        voiceIdentity: activeVoice.gender
      });
      setGeminiLatencyReport(report);
      if (report.success) {
        setGeminiValidation('valid');
        setGeminiLatencyMs(report.textFirstTokenMs ?? report.authLatencyMs ?? null);
        setGeminiTestStatus(report.summary);
        playHapticSound('listen_start');
      } else {
        setGeminiValidation('failed');
        setGeminiLatencyMs(report.authLatencyMs ?? null);
        setGeminiTestStatus(report.error || report.summary);
        playHapticSound('listen_stop');
      }
    } catch (err: any) {
      setGeminiValidation('failed');
      setGeminiLatencyReport(null);
      setGeminiTestStatus(err?.message || 'Latency test failed.');
      playHapticSound('listen_stop');
    } finally {
      setRunningLatencyTest(false);
    }
  };

  const handlePreviewGeminiVoice = (voice: GeminiVoiceOption) => {
    if (previewingVoiceId === voice.id) {
      stopSpeaking();
      setPreviewingVoiceId(null);
      return;
    }

    stopSpeaking();
    setPreviewingVoiceId(voice.id);
    playHapticSound('switch');

    speakText({
      text: voice.previewSample,
      voiceIdentity: voice.gender,
      voiceName: voice.id,
      volume: settings.volume ?? 1.0,
      customGeminiKey: settings.customGeminiApiKey,
      speechRate: settings.speechRate || 1.0,
      onStart: () => setPreviewingVoiceId(voice.id),
      onEnd: () => setPreviewingVoiceId(null),
      onError: () => setPreviewingVoiceId(null)
    });
  };

  const handleAddMemory = (e: React.FormEvent) => {
    e.preventDefault();
    setMemError(null);
    const result = saveMemory({
      key: newMemKey,
      value: newMemVal,
      category: newMemCategory,
      source: 'explicit'
    });
    if (!result.success) {
      setMemError(result.error || 'Failed to save memory.');
      playHapticSound('listen_stop');
      return;
    }
    setMemories(getMemories());
    setNewMemKey('');
    setNewMemVal('');
    setIsAddingMemory(false);
    playHapticSound('message_sent');
  };

  const handleClearChat = () => {
    clearChatHistory();
    setConfirmClearType(null);
    updateCounts();
    playHapticSound('listen_stop');
  };

  const handleClearVoice = () => {
    clearVoiceHistory();
    setConfirmClearType(null);
    updateCounts();
    playHapticSound('listen_stop');
  };

  const handleOpenResetDialog = () => {
    setResetApiKeysToggle(false);
    setShowResetConfirmModal(true);
    playHapticSound('message_sent');
  };

  const handleConfirmReset = () => {
    // Reset general configuration while preserving Gemini API key (unless opted out), memories & chat history
    const newSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      customGeminiApiKey: resetApiKeysToggle ? '' : (settings.customGeminiApiKey || ''),
      userNickname: settings.userNickname,
      assistantNickname: settings.assistantNickname,
      zuLastSyncedAt: settings.zuLastSyncedAt
    };
    onUpdateSettings(newSettings);
    setCustomHexInput('#FAF5FF');
    setShowResetConfirmModal(false);
    playHapticSound('listen_start');
  };

  const handleApplyCustomHex = () => {
    if (!isValidHexColor(customHexInput)) {
      setCustomHexError('Please enter a valid Hex code (e.g. #FAF5FF or #F0F7FF)');
      playHapticSound('listen_stop');
      return;
    }
    setCustomHexError(null);
    onUpdateSettings({
      themePreset: 'custom',
      customBgColor: customHexInput.trim().toUpperCase()
    });
    playHapticSound('message_sent');
  };

  const filteredCategories = CATEGORIES.filter(c => 
    c.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    c.subtitle.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const themeDetails = getThemeDetails(settings);

  return (
    <div 
      className="flex-1 flex flex-col h-full relative overflow-hidden select-none transition-colors duration-300"
      style={themeDetails.containerStyle}
    >
      {/* Ambient Cool Glow */}
      <div className="absolute top-0 right-0 w-80 h-80 bg-purple-200/30 rounded-full blur-3xl pointer-events-none -z-0" />
      <div className="absolute bottom-10 left-0 w-80 h-80 bg-blue-200/25 rounded-full blur-3xl pointer-events-none -z-0" />

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 pb-12 z-10 custom-scrollbar">

        {/* ============================================================== */}
        {/* VIEW 1: MASTER CATEGORIES LIST (When activeCategory === null)    */}
        {/* ============================================================== */}
        {activeCategory === null ? (
          <div className="space-y-4 animate-fade-in">
            {/* Header with Title and Reset */}
            <div className="flex items-center justify-between pt-1">
              <div>
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-purple-100 border border-purple-200 text-purple-700 flex items-center justify-center shadow-xs">
                    <Settings className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold tracking-tight">
                      Settings &amp; Preferences
                    </h2>
                    <p className="text-[11px] opacity-70">
                      Zuzu AI v{APP_VERSION} • Personalize your assistant
                    </p>
                  </div>
                </div>
              </div>

              <button
                onClick={handleOpenResetDialog}
                className="px-2.5 py-1.5 rounded-xl bg-white/90 hover:bg-white text-slate-700 text-xs font-semibold flex items-center gap-1 border border-purple-100 shadow-xs transition-colors"
                title="Reset All Settings to Defaults"
              >
                <RotateCcw className="w-3 h-3 text-slate-400" />
                <span>Reset</span>
              </button>
            </div>

            {/* Branding Banner */}
            <div className="p-3.5 bg-gradient-to-r from-purple-100/90 via-indigo-50 to-blue-50 border border-purple-200/80 rounded-2xl shadow-xs flex items-center justify-between text-slate-800">
              <div className="flex items-center gap-3">
                <img
                  src="/zuzu-logo.png"
                  alt="Zuzu AI"
                  className="w-16 h-16 rounded-2xl object-cover shadow-md border border-purple-200 flex-shrink-0"
                />
                <div>
                  <div className="text-sm font-extrabold flex items-center gap-1.5">
                    <span>Zuzu AI</span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Voice Identity &amp; Expression • Intelligent Android Assistant
                  </div>
                </div>
              </div>
              <div className="text-right">
                <span className="text-[10px] font-mono text-purple-700 font-bold bg-white/80 px-2 py-0.5 rounded-md border border-purple-200">
                  v{APP_VERSION}
                </span>
              </div>
            </div>

            {/* Quick Search Bar */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search settings categories..."
                className="w-full bg-white/90 text-xs text-slate-800 pl-9 pr-3 py-2.5 rounded-xl border border-purple-100/80 placeholder-slate-400 focus:outline-none focus:border-purple-300 shadow-xs"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* 8 Category Cards (Notice: Single About & Developer entry, No duplicate) */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-bold opacity-70 uppercase tracking-wider px-1 flex items-center justify-between">
                <span>Categories ({filteredCategories.length})</span>
                <span className="font-mono text-[10px] text-purple-600">Tap to open</span>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                {filteredCategories.map((cat) => {
                  const Icon = cat.icon;
                  return (
                    <button
                      key={cat.id}
                      onClick={() => {
                        playHapticSound('switch');
                        setActiveCategory(cat.id);
                      }}
                      className={`w-full p-3.5 rounded-2xl border transition-all text-left flex items-center justify-between shadow-xs hover:shadow-sm ${cat.colorTheme.bg} ${cat.colorTheme.border} group`}
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-10 h-10 rounded-xl ${cat.colorTheme.iconBg} flex items-center justify-center flex-shrink-0 shadow-xs group-hover:scale-105 transition-transform`}>
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="pr-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-800">
                              {cat.title}
                            </span>
                            {cat.badge && (
                              <span className={`text-[9px] font-semibold px-1.5 py-0.2 rounded-md ${cat.colorTheme.pillBg} ${cat.colorTheme.pillColor}`}>
                                {cat.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1 leading-normal">
                            {cat.subtitle}
                          </p>
                        </div>
                      </div>

                      <div className="w-7 h-7 rounded-lg bg-white/80 border border-slate-200/60 flex items-center justify-center text-slate-400 group-hover:text-purple-600 group-hover:border-purple-200 transition-colors flex-shrink-0">
                        <ChevronRight className="w-4 h-4" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* History Storage Summary Card */}
            <div className="p-3.5 bg-white/80 border border-purple-100 rounded-2xl shadow-xs space-y-2 text-slate-800">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-purple-600" />
                  <span>Isolated Data Stores</span>
                </span>
                {onNavigateTab ? (
                  <button
                    type="button"
                    onClick={() => {
                      playHapticSound('switch');
                      onNavigateTab('history');
                    }}
                    className="text-[10px] font-mono text-purple-700 bg-purple-50 hover:bg-purple-100 px-2.5 py-0.5 rounded-full border border-purple-200 font-bold flex items-center gap-1 transition-colors"
                  >
                    <span>Open History</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                ) : (
                  <span className="text-[10px] font-mono text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full border border-purple-200 font-bold">
                    Active
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    playHapticSound('switch');
                    onNavigateTab?.('chat');
                  }}
                  className="p-2 bg-purple-50/50 hover:bg-purple-100/60 border border-purple-100/60 rounded-xl transition-colors"
                >
                  <div className="text-[10px] text-slate-500 uppercase font-semibold">Chat Messages</div>
                  <div className="text-base font-extrabold text-purple-700">{chatCount}</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playHapticSound('switch');
                    onNavigateTab?.('history');
                  }}
                  className="p-2 bg-blue-50/50 hover:bg-blue-100/60 border border-blue-100/60 rounded-xl transition-colors"
                >
                  <div className="text-[10px] text-slate-500 uppercase font-semibold">Voice Sessions</div>
                  <div className="text-base font-extrabold text-blue-700">{voiceCount}</div>
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* ============================================================== */
          /* VIEW 2: DEDICATED CATEGORY SUB-PAGE                            */
          /* ============================================================== */
          <div className="space-y-4 animate-fade-in">
            {/* Top Back Navigation Bar */}
            <div className="flex items-center justify-between pb-1 border-b border-purple-100/80">
              <button
                onClick={() => {
                  playHapticSound('switch');
                  setActiveCategory(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-purple-200 text-purple-700 text-xs font-bold shadow-xs hover:bg-purple-50 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back to Settings</span>
              </button>

              <div className="text-[11px] font-mono opacity-60">
                Category {CATEGORIES.findIndex(c => c.id === activeCategory) + 1} of {CATEGORIES.length}
              </div>
            </div>

            {/* Category Header Banner */}
            {(() => {
              const currentCat = CATEGORIES.find(c => c.id === activeCategory);
              if (!currentCat) return null;
              const Icon = currentCat.icon;
              return (
                <div className={`p-4 rounded-2xl border shadow-xs ${currentCat.colorTheme.bg} ${currentCat.colorTheme.border} flex items-center gap-3 text-slate-800`}>
                  <div className={`w-11 h-11 rounded-xl ${currentCat.colorTheme.iconBg} flex items-center justify-center shadow-xs flex-shrink-0`}>
                    <Icon className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-800">
                      {currentCat.title}
                    </h3>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {currentCat.subtitle}
                    </p>
                  </div>
                </div>
              );
            })()}

            {/* ----------------------------------------------------------- */}
            {/* 1. PROFILE & IDENTITY SUB-PAGE                             */}
            {/* ----------------------------------------------------------- */}
            {activeCategory === 'profile' && (() => {
              const providers = (firebaseUser?.providerData || []).map((p) => p.providerId);
              const hasGoogleLinked = providers.includes('google.com');
              const hasPhoneLinked = providers.includes('phone') || Boolean(firebaseUser?.phoneNumber);
              const canUnlink = providers.length > 1;
              const avatarSrc = userProfile?.photoData || firebaseUser?.photoURL || '';
              const activeDisplayName =
                userProfile?.displayName ||
                firebaseUser?.displayName ||
                userNickname ||
                'Zuzu User';

              return (
              <div className="space-y-3.5 animate-fade-in text-slate-800">
                {/* Profile Summary & Display Name / Photo Editor */}
                <div className="p-4 bg-white/90 border border-purple-100 rounded-2xl shadow-xs space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-purple-500 to-indigo-500 text-white flex items-center justify-center font-extrabold text-xl shadow-sm overflow-hidden flex-shrink-0 border border-purple-200">
                      {avatarSrc ? (
                        <img
                          src={avatarSrc}
                          alt={activeDisplayName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span>{activeDisplayName.slice(0, 2).toUpperCase()}</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-slate-800">User Profile</div>
                      <div className="text-sm font-black text-purple-700 truncate">{activeDisplayName}</div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {firebaseUser
                          ? firebaseUser.email || firebaseUser.phoneNumber || `UID: ${firebaseUser.uid.slice(0, 10)}...`
                          : 'Private Local Mode • Data stays strictly on this device'}
                      </div>
                    </div>
                    {firebaseUser && (
                      <label className="px-2.5 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 border border-purple-200 text-[10px] font-bold text-purple-700 cursor-pointer flex-shrink-0">
                        <span>{authBusyAction === 'photo' ? 'Saving...' : 'Photo'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={Boolean(authBusyAction)}
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file || !firebaseUser) return;
                            setAuthBusyAction('photo');
                            setAuthStatusMsg(null);
                            try {
                              const compressed = await resizeAvatarImageFile(file);
                              const updated = await updateAuthenticatedUserProfile(firebaseUser, {
                                photoData: compressed
                              });
                              onProfileUpdated?.(updated);
                              setAuthStatusMsg({ type: 'ok', text: 'Profile photo updated & synced.' });
                              playHapticSound('message_sent');
                            } catch (err: any) {
                              setAuthStatusMsg({
                                type: 'err',
                                text: err?.message || 'Failed to update profile photo.'
                              });
                              playHapticSound('listen_stop');
                            } finally {
                              setAuthBusyAction(null);
                            }
                          }}
                        />
                      </label>
                    )}
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    <label className="text-[11px] font-semibold text-slate-600">
                      Display Name / Nickname (What Zuzu calls you):
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={userNickname}
                        onChange={(e) => {
                          const val = e.target.value;
                          setUserNickname(val);
                          onUpdateSettings({ userNickname: val });
                        }}
                        placeholder="e.g. Rasel, Alex, Boss"
                        className="flex-1 bg-purple-50/50 text-xs text-slate-800 px-3 py-2 rounded-xl border border-purple-100 focus:outline-none focus:border-purple-300"
                      />
                      {firebaseUser && (
                        <button
                          type="button"
                          disabled={Boolean(authBusyAction) || !userNickname.trim()}
                          onClick={async () => {
                            if (!firebaseUser) return;
                            setAuthBusyAction('save_name');
                            setAuthStatusMsg(null);
                            try {
                              const updated = await updateAuthenticatedUserProfile(firebaseUser, {
                                displayName: userNickname.trim()
                              });
                              onProfileUpdated?.(updated);
                              setAuthStatusMsg({ type: 'ok', text: 'Display name saved to Firebase Profile.' });
                              playHapticSound('message_sent');
                            } catch (err: any) {
                              setAuthStatusMsg({ type: 'err', text: err?.message || 'Could not save display name.' });
                            } finally {
                              setAuthBusyAction(null);
                            }
                          }}
                          className="px-3 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold disabled:opacity-50"
                        >
                          {authBusyAction === 'save_name' ? 'Saving...' : 'Save'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Firebase Authentication Account Card */}
                <div className="p-4 bg-white/95 border border-indigo-200 rounded-2xl shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <img
                        src="/zuzu-logo.png"
                        alt="Zuzu AI Account"
                        className="w-11 h-11 rounded-xl object-cover border border-indigo-200 shadow-xs flex-shrink-0"
                      />
                      <div>
                        <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <span>Firebase Cloud Account</span>
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${
                              firebaseUser
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {firebaseUser ? 'Signed In' : 'Guest'}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Google Sign-In &amp; Mobile OTP • Strict UID data isolation
                        </div>
                      </div>
                    </div>
                  </div>

                  {firebaseUser ? (
                    <div className="space-y-3 pt-2 border-t border-slate-100">
                      {/* Verified Identities & Linked Providers */}
                      <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-100 space-y-1.5 text-[11px]">
                        {firebaseUser.email && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-500 font-semibold">Email:</span>
                            <span className="font-bold text-slate-800 truncate">{firebaseUser.email}</span>
                          </div>
                        )}
                        {firebaseUser.phoneNumber && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-500 font-semibold">Mobile:</span>
                            <span className="font-mono font-bold text-slate-800">{firebaseUser.phoneNumber}</span>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 font-semibold">Last manual backup:</span>
                          <span className="text-slate-600">
                            {settings.zuLastSyncedAt ? new Date(settings.zuLastSyncedAt).toLocaleString() : 'Local-only (Manual backup)'}
                          </span>
                        </div>

                        <div className="pt-1.5 flex flex-wrap gap-1.5">
                          {hasGoogleLinked && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-indigo-200 text-[10px] font-bold text-indigo-800">
                              <span>Google Linked</span>
                              {canUnlink && (
                                <button
                                  type="button"
                                  disabled={Boolean(authBusyAction)}
                                  onClick={async () => {
                                    setAuthBusyAction('unlink_google');
                                    setAuthStatusMsg(null);
                                    try {
                                      const res = await unlinkAuthProvider('google.com');
                                      if (!res.success) {
                                        setAuthStatusMsg({ type: 'err', text: res.error || 'Could not unlink Google.' });
                                      } else {
                                        setAuthStatusMsg({ type: 'ok', text: 'Google account unlinked.' });
                                      }
                                    } finally {
                                      setAuthBusyAction(null);
                                    }
                                  }}
                                  className="text-rose-600 hover:underline ml-1"
                                >
                                  Unlink
                                </button>
                              )}
                            </span>
                          )}
                          {hasPhoneLinked && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-emerald-200 text-[10px] font-bold text-emerald-800">
                              <span>Phone OTP Linked</span>
                              {canUnlink && (
                                <button
                                  type="button"
                                  disabled={Boolean(authBusyAction)}
                                  onClick={async () => {
                                    setAuthBusyAction('unlink_phone');
                                    setAuthStatusMsg(null);
                                    try {
                                      const res = await unlinkAuthProvider('phone');
                                      if (!res.success) {
                                        setAuthStatusMsg({ type: 'err', text: res.error || 'Could not unlink phone.' });
                                      } else {
                                        setAuthStatusMsg({ type: 'ok', text: 'Phone number unlinked.' });
                                      }
                                    } finally {
                                      setAuthBusyAction(null);
                                    }
                                  }}
                                  className="text-rose-600 hover:underline ml-1"
                                >
                                  Unlink
                                </button>
                              )}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Account Linking Buttons */}
                      {(!hasGoogleLinked || !hasPhoneLinked) && (
                        <div className="space-y-1.5">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Link Another Sign-In Method
                          </div>
                          <div className="flex gap-2 flex-wrap">
                            {!hasGoogleLinked && (
                              <button
                                type="button"
                                disabled={Boolean(authBusyAction)}
                                onClick={async () => {
                                  setAuthBusyAction('link_google');
                                  setAuthStatusMsg(null);
                                  try {
                                    const res = await linkGoogleToCurrentUser();
                                    if (res.success) {
                                      setAuthStatusMsg({ type: 'ok', text: 'Google account linked cleanly.' });
                                      playHapticSound('message_sent');
                                    } else if (!res.cancelled) {
                                      setAuthStatusMsg({ type: 'err', text: res.error || 'Could not link Google.' });
                                    }
                                  } finally {
                                    setAuthBusyAction(null);
                                  }
                                }}
                                className="flex-1 min-h-[40px] py-2 px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800"
                              >
                                {authBusyAction === 'link_google' ? 'Linking Google...' : '+ Link Google'}
                              </button>
                            )}
                            {!hasPhoneLinked && (
                              <button
                                type="button"
                                disabled={Boolean(authBusyAction)}
                                onClick={() => onOpenAuthModal?.('link_phone')}
                                className="flex-1 min-h-[40px] py-2 px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800"
                              >
                                + Link Mobile (OTP)
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Manual Backup & Sign Out */}
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={Boolean(authBusyAction)}
                          onClick={async () => {
                            setAuthBusyAction('sync');
                            setAuthStatusMsg(null);
                            try {
                              const res = await pushActiveVaultToCloud(firebaseUser, true);
                              setAuthStatusMsg({
                                type: res.success ? 'ok' : 'err',
                                text: res.message
                              });
                              if (res.success && res.syncedAt) {
                                onUpdateSettings({ zuLastSyncedAt: res.syncedAt });
                                playHapticSound('message_sent');
                              }
                            } catch (err: any) {
                              setAuthStatusMsg({ type: 'err', text: err?.message || 'Backup failed.' });
                            } finally {
                              setAuthBusyAction(null);
                            }
                          }}
                          className="min-h-[40px] py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-xs disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${authBusyAction === 'sync' ? 'animate-spin' : ''}`} />
                          <span>{authBusyAction === 'sync' ? 'Backing up...' : 'Backup Now'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(authBusyAction)}
                          onClick={async () => {
                            setAuthBusyAction('signout');
                            setAuthStatusMsg(null);
                            try {
                              const uid = firebaseUser.uid;
                              await signOutFirebaseUser();
                              const cleanGuest = performIsolatedSignOutCleanup(uid);
                              onUpdateSettings(cleanGuest);
                              onSignedOut?.();
                              setMemories(getMemories());
                              updateCounts();
                              setAuthStatusMsg({
                                type: 'ok',
                                text: 'Signed out cleanly. Private session data has been cleared.'
                              });
                              playHapticSound('listen_stop');
                            } finally {
                              setAuthBusyAction(null);
                            }
                          }}
                          className="min-h-[40px] py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
                        >
                          Sign Out
                        </button>
                      </div>

                      {/* Account Deletion */}
                      <div className="pt-2 border-t border-slate-100">
                        {!confirmDeleteAccount ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAccount(true)}
                            className="text-[11px] font-bold text-rose-600 hover:text-rose-800 hover:underline"
                          >
                            Delete Account &amp; Private Cloud Data...
                          </button>
                        ) : (
                          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                            <p className="text-[11px] font-semibold text-rose-900">
                              Permanently delete your Firebase account and all private cloud chats, voice sessions, notes, reminders, and memories? This cannot be undone.
                            </p>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={Boolean(authBusyAction)}
                                onClick={async () => {
                                  setAuthBusyAction('delete');
                                  setAuthStatusMsg(null);
                                  try {
                                    await deleteAccountAndPrivateData(firebaseUser);
                                    setConfirmDeleteAccount(false);
                                    onSignedOut?.();
                                    setMemories(getMemories());
                                    updateCounts();
                                    setAuthStatusMsg({
                                      type: 'ok',
                                      text: 'Account and private data permanently deleted.'
                                    });
                                  } catch (err: any) {
                                    setConfirmDeleteAccount(false);
                                    setAuthStatusMsg({
                                      type: 'err',
                                      text:
                                        err?.code === 'auth/requires-recent-login'
                                          ? 'For your security, sign out and sign back in freshly before deleting your account.'
                                          : err?.message || 'Account deletion failed.'
                                    });
                                  } finally {
                                    setAuthBusyAction(null);
                                  }
                                }}
                                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold"
                              >
                                {authBusyAction === 'delete' ? 'Deleting...' : 'Confirm Permanent Delete'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAccount(false)}
                                className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 text-[11px] font-bold"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5 pt-2 border-t border-slate-100">
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Sign in with Google or Mobile OTP only if you want optional profile isolation or manual backup. Conversations remain strictly local on this device and API keys are never uploaded.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenAuthModal?.('signin')}
                          className="min-h-[44px] py-2.5 px-3 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white text-xs font-bold shadow-xs"
                        >
                          Continue with Google
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenAuthModal?.('signin')}
                          className="min-h-[44px] py-2.5 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-xs font-bold"
                        >
                          Mobile Number (OTP)
                        </button>
                      </div>
                    </div>
                  )}

                  {authStatusMsg && (
                    <div
                      className={`p-2.5 rounded-xl border text-[11px] font-medium ${
                        authStatusMsg.type === 'err'
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      }`}
                    >
                      {authStatusMsg.text}
                    </div>
                  )}
                </div>

                {/* Assistant Nickname Customization (Requirement 4) */}
                <div className="p-4 bg-white/90 border border-purple-100 rounded-2xl shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-xs">
                        {assistantNickname.slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <div className="text-xs font-bold text-slate-800">Assistant Nickname</div>
                        <div className="text-[10px] text-slate-500">What you personally call your assistant</div>
                      </div>
                    </div>
                    <span className="text-xs font-mono font-bold text-purple-700 bg-purple-50 px-2.5 py-1 rounded-xl border border-purple-200">
                      "{settings.assistantNickname || 'Zuzu'}"
                    </span>
                  </div>

                  <div className="space-y-2 pt-1 border-t border-slate-100">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={assistantNickname}
                        onChange={(e) => setAssistantNickname(e.target.value)}
                        placeholder="e.g. Maya, Zuzu, Jarvis"
                        className="flex-1 bg-purple-50/50 text-xs text-slate-800 px-3 py-2 rounded-xl border border-purple-100 focus:outline-none focus:border-purple-300"
                      />
                      <button
                        onClick={() => {
                          const saved = assistantNickname.trim() || 'Zuzu';
                          setAssistantNickname(saved);
                          onUpdateSettings({ assistantNickname: saved });
                          playHapticSound('message_sent');
                        }}
                        className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shadow-xs transition-colors"
                      >
                        Save
                      </button>
                      <button
                        onClick={() => {
                          setAssistantNickname('Zuzu');
                          onUpdateSettings({ assistantNickname: 'Zuzu' });
                          playHapticSound('switch');
                        }}
                        className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs transition-colors"
                        title="Reset Nickname to Zuzu"
                      >
                        Reset
                      </button>
                    </div>

                    <div className="p-2.5 bg-purple-50/70 border border-purple-100 rounded-xl text-[10px] text-purple-900 space-y-1">
                      <div className="font-bold flex items-center gap-1">
                        <Sparkles className="w-3 h-3 text-purple-600" />
                        <span>Voice Wake-Word Customization:</span>
                      </div>
                      <p className="text-slate-600">
                        You can address your assistant directly in text and voice commands: <br />
                        <span className="font-semibold text-purple-800">"Hey {settings.assistantNickname || 'Maya'}"</span> or <span className="font-semibold text-purple-800">"{settings.assistantNickname || 'Maya'}, open weather."</span>
                      </p>
                    </div>
                  </div>
                </div>




                {/* Language Preference (Dynamic Multilingual Support) */}
                <div className="p-4 bg-white/90 border border-purple-100 rounded-2xl shadow-xs space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <Globe2 className="w-3.5 h-3.5 text-purple-600" />
                      <span>Language &amp; Speech Preference</span>
                    </div>
                    <span className="text-[10px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full border border-purple-200">
                      {resolveSupportedLanguageInfo(settings.recognitionLanguage).shortLabel}
                    </span>
                  </div>

                  <input
                    type="text"
                    value={langSearchQuery}
                    onChange={(e) => setLangSearchQuery(e.target.value)}
                    placeholder="Search language or locale (e.g. Bengali, Japanese, Arabic, fr-FR)..."
                    className="w-full bg-purple-50/40 text-xs text-slate-800 px-3 py-2 rounded-xl border border-purple-100 focus:outline-none focus:border-purple-300"
                  />

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[240px] overflow-y-auto pr-1">
                    {SUPPORTED_LANGUAGES.filter((lang) => {
                      const q = langSearchQuery.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        lang.label.toLowerCase().includes(q) ||
                        lang.nativeLabel.toLowerCase().includes(q) ||
                        lang.code.toLowerCase().includes(q)
                      );
                    }).map((lang) => (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => {
                          setSessionLanguageOverride(lang.code === 'auto' ? null : lang.code);
                          onUpdateSettings({ recognitionLanguage: lang.code });
                          playHapticSound('switch');
                        }}
                        className={`min-h-[44px] py-2 px-2 text-[11px] font-semibold rounded-xl border text-center transition-all flex flex-col items-center justify-center ${
                          settings.recognitionLanguage === lang.code
                            ? 'bg-purple-100/90 border-purple-300 text-purple-800 font-bold shadow-xs'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <span className="truncate max-w-full">{lang.nativeLabel}</span>
                        <span className="text-[9px] opacity-70 truncate max-w-full">{lang.label}</span>
                      </button>
                    ))}
                  </div>

                  <div className="flex gap-2 pt-1 border-t border-slate-100">
                    <input
                      type="text"
                      value={customLocaleInput}
                      onChange={(e) => setCustomLocaleInput(e.target.value)}
                      placeholder="Custom BCP-47 locale (e.g. es-MX, bn-IN, ar-EG)"
                      className="flex-1 bg-slate-50 text-[11px] font-mono text-slate-800 px-2.5 py-1.5 rounded-xl border border-slate-200 focus:outline-none focus:border-purple-300"
                    />
                    <button
                      type="button"
                      disabled={!/^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/i.test(customLocaleInput.trim())}
                      onClick={() => {
                        const clean = customLocaleInput.trim();
                        if (!clean) return;
                        const info = resolveSupportedLanguageInfo(clean);
                        setSessionLanguageOverride(info.code === 'auto' ? null : info.code);
                        onUpdateSettings({ recognitionLanguage: info.code });
                        setCustomLocaleInput('');
                        playHapticSound('switch');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold disabled:opacity-40"
                    >
                      Apply
                    </button>
                  </div>

                  <p className="text-[10px] text-slate-500 leading-relaxed">
                    On-device recognition depends on installed phone language packs; if a local pack is unavailable, Zuzu automatically uses Gemini cloud speech &amp; voice when your API key is set.
                  </p>
                </div>
              </div>
              );
            })()}

            {/* ----------------------------------------------------------- */}
            {/* 2. UNIFIED GEMINI API & CONNECTION SUB-PAGE                 */}
            {/* ----------------------------------------------------------- */}
            {activeCategory === 'zuzu_ai' && (
              <div className="space-y-3.5 animate-fade-in text-slate-800">
                <div className="p-4 bg-white/95 border border-blue-200 rounded-2xl shadow-xs space-y-3.5">
                  {/* Header & Connection Status */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center flex-shrink-0">
                        <Key className="w-4 h-4 text-blue-600" />
                      </div>
                      <div>
                        <div className="text-xs font-extrabold text-slate-800">
                          Gemini API &amp; Connection
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Powers both Text &amp; Voice conversations
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 flex-shrink-0">
                      <span
                        className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border flex items-center gap-1 ${
                          geminiValidation === 'valid'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : geminiValidation === 'failed'
                            ? 'bg-rose-100 text-rose-800 border-rose-300'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            geminiValidation === 'valid'
                              ? 'bg-emerald-500'
                              : geminiValidation === 'failed'
                              ? 'bg-rose-500'
                              : geminiValidation === 'validating'
                              ? 'bg-blue-500 animate-pulse'
                              : 'bg-slate-400'
                          }`}
                        />
                        <span>
                          {geminiValidation === 'valid'
                            ? 'Connected'
                            : geminiValidation === 'failed'
                            ? 'Error'
                            : geminiValidation === 'validating'
                            ? 'Checking...'
                            : 'Disconnected'}
                        </span>
                      </span>
                      {geminiValidation === 'valid' && geminiLatencyMs !== null && (
                        <span className="text-[9px] font-mono text-emerald-700 font-semibold">
                          Latency: {geminiLatencyMs}ms
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Single Key Input + Show/Hide */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-[10px] font-bold text-slate-600">
                      <span>Google Gemini API Key</span>
                      <a
                        href="https://aistudio.google.com/app/apikey"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:text-blue-700 flex items-center gap-0.5 font-semibold"
                      >
                        <span>Get free key</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>

                    <div className="relative">
                      <input
                        type={showGeminiKey ? 'text' : 'password'}
                        value={geminiKeyInput}
                        onChange={(e) => {
                          setGeminiKeyInput(e.target.value);
                          setGeminiValidation('idle');
                          setGeminiLatencyMs(null);
                          setGeminiTestStatus(null);
                        }}
                        placeholder="AIzaSy..."
                        className="w-full bg-slate-50 text-xs font-mono text-slate-800 px-3 py-2.5 pr-9 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500 focus:bg-white transition-all"
                      />
                      <button
                        type="button"
                        onClick={() => setShowGeminiKey(!showGeminiKey)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                        title={showGeminiKey ? 'Hide API Key' : 'Show API Key'}
                      >
                        {showGeminiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    {/* Paste Clipboard & Clear */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handlePasteGeminiKey}
                        className="py-1.5 px-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <ClipboardPaste className="w-3.5 h-3.5 text-blue-600" />
                        <span>Paste Clipboard</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleClearGeminiKey}
                        disabled={!geminiKeyInput && !settings.customGeminiApiKey}
                        className="py-1.5 px-3 rounded-xl bg-slate-50 hover:bg-rose-50 hover:text-rose-700 border border-slate-200 hover:border-rose-200 text-slate-600 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Clear</span>
                      </button>
                    </div>

                    {/* Test Connection, Save & Apply, and Latency Test */}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleTestGemini}
                        disabled={testingGemini || runningLatencyTest}
                        className="py-2.5 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${testingGemini ? 'animate-spin' : ''}`} />
                        <span>{testingGemini ? 'Testing...' : 'Test Connection'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleSaveAndApplyGemini}
                        disabled={testingGemini || runningLatencyTest}
                        className="py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Save &amp; Apply</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleRunLatencyTest}
                      disabled={testingGemini || runningLatencyTest}
                      className="w-full py-2.5 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      <Activity className={`w-3.5 h-3.5 ${runningLatencyTest ? 'animate-pulse' : ''}`} />
                      <span>{runningLatencyTest ? 'Running Latency Test...' : 'Run Latency Test (Chat, Voice TTS & Live API)'}</span>
                    </button>
                  </div>

                  {/* Status / Diagnostic Message */}
                  {geminiTestStatus && (
                    <div
                      className={`p-2.5 rounded-xl border text-[11px] font-medium flex items-start gap-2 ${
                        geminiValidation === 'valid'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : geminiValidation === 'failed'
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : 'bg-blue-50 border-blue-200 text-blue-900'
                      }`}
                    >
                      {geminiValidation === 'valid' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                      ) : geminiValidation === 'failed' ? (
                        <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
                      ) : (
                        <Sparkles className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                      )}
                      <span>{geminiTestStatus}</span>
                    </div>
                  )}

                  {/* Detailed Real Latency Breakdown */}
                  {geminiLatencyReport && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                        <span>Live Gemini Latency Breakdown</span>
                        <span className="font-mono text-indigo-700">{geminiLatencyReport.voiceName} Voice</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                          <div className="text-[10px] text-slate-500">Auth / Key Check</div>
                          <div className="font-mono font-bold text-slate-900">
                            {geminiLatencyReport.authLatencyMs !== null ? `${geminiLatencyReport.authLatencyMs} ms` : '—'}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                          <div className="text-[10px] text-slate-500">First Token (TTFB)</div>
                          <div className="font-mono font-bold text-slate-900">
                            {geminiLatencyReport.textFirstTokenMs !== null ? `${geminiLatencyReport.textFirstTokenMs} ms` : '—'}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                          <div className="text-[10px] text-slate-500">Voice TTS ({geminiLatencyReport.voiceName})</div>
                          <div className="font-mono font-bold text-slate-900">
                            {geminiLatencyReport.ttsLatencyMs !== null ? `${geminiLatencyReport.ttsLatencyMs} ms` : 'Unavailable'}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                          <div className="text-[10px] text-slate-500">Live API ({geminiLatencyReport.liveModel || 'gemini-4-live'})</div>
                          <div className={`font-mono font-bold ${geminiLatencyReport.liveApiOk ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {geminiLatencyReport.liveApiOk
                              ? `Ready (${geminiLatencyReport.liveLatencyMs ?? 0} ms)`
                              : 'Unavailable'}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Honest Voice Session Connection & Latency Diagnostics */}
                  {voiceConnDiag && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                          Voice Session Diagnostics
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            voiceConnDiag.status === 'connected'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : voiceConnDiag.status === 'connecting' || voiceConnDiag.status === 'reconnecting'
                              ? 'bg-blue-100 text-blue-800 border-blue-300'
                              : voiceConnDiag.status === 'quota_limited'
                              ? 'bg-amber-100 text-amber-800 border-amber-300'
                              : voiceConnDiag.status === 'error'
                              ? 'bg-rose-100 text-rose-800 border-rose-300'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {voiceConnDiag.status === 'connected'
                            ? 'Connected'
                            : voiceConnDiag.status === 'connecting'
                            ? 'Connecting...'
                            : voiceConnDiag.status === 'reconnecting'
                            ? 'Reconnecting...'
                            : voiceConnDiag.status === 'quota_limited'
                            ? 'Quota Limited (429)'
                            : voiceConnDiag.status === 'error'
                            ? 'Error'
                            : 'Disconnected'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[10px]">
                        <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                          <div className="text-slate-500">Transport / Resumption</div>
                          <div className="font-mono font-bold text-slate-900">
                            {voiceConnDiag.mode === 'live_ws'
                              ? 'Live WebSocket'
                              : voiceConnDiag.mode === 'streaming_pipeline'
                              ? 'Streaming PCM'
                              : 'Idle'}{' '}
                            • {voiceConnDiag.resumptionHandlePresent ? 'Resumable' : 'Standard'}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                          <div className="text-slate-500">API / TTS Latency</div>
                          <div className="font-mono font-bold text-slate-900">
                            {typeof voiceConnDiag.apiResponseMs === 'number' ? `${voiceConnDiag.apiResponseMs}ms` : '—'} /{' '}
                            {typeof voiceConnDiag.ttsTimeMs === 'number' ? `${voiceConnDiag.ttsTimeMs}ms` : '—'}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                          <div className="text-slate-500">Reconnects / GoAway</div>
                          <div className="font-mono font-bold text-slate-900">
                            {voiceConnDiag.reconnectCount} / {voiceConnDiag.goAwayCount}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white border border-slate-200/80">
                          <div className="text-slate-500">Error / WS Code</div>
                          <div className="font-mono font-bold text-slate-900">
                            {voiceConnDiag.lastErrorCode ?? voiceConnDiag.wsCloseCode ?? 'None'}
                          </div>
                        </div>
                      </div>

                      {voiceConnDiag.disconnectReason && (
                        <div className="text-[10px] text-slate-600 font-mono break-words bg-white px-2.5 py-1.5 rounded-lg border border-slate-200/70">
                          {voiceConnDiag.disconnectReason}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Privacy & Data Security Architecture Notice */}
                <div className="p-3.5 bg-slate-50 border border-slate-200/90 rounded-2xl space-y-2 text-slate-600">
                  <div className="flex items-center gap-2 text-slate-800">
                    <Lock className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                    <span className="text-xs font-extrabold">Privacy &amp; Data Security</span>
                  </div>
                  <div className="text-[11px] leading-relaxed space-y-1.5">
                    <p>
                      <strong className="text-slate-800">Local Device Storage:</strong> Chat history, voice conversations, notes, and API credentials stay on this device (encrypted in Android Keystore on the app; header-authenticated on HTTPS with no query-string key exposure and no automatic conversation uploads).
                    </p>
                    <p>
                      <strong className="text-slate-800">Google Gemini Processing:</strong> When you send a message, speak in Voice mode, or share your screen, your active prompt, audio, or screen frames are sent securely to Google Gemini servers only to generate your reply.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ----------------------------------------------------------- */}
            {/* 3. PERSONALITY, VOICE & MODE SUB-PAGE                       */}
            {/* ----------------------------------------------------------- */}
            {activeCategory === 'personality' && (
              <div className="space-y-3.5 animate-fade-in text-slate-800">
                {/* 7 Personalities Card */}
                <div className="p-4 bg-white/90 border border-fuchsia-100 rounded-2xl shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Smile className="w-3.5 h-3.5 text-fuchsia-600" />
                      <span>7 Personalities (incl. Zen G &amp; GF Mode)</span>
                    </div>
                    <span className="text-[10px] text-fuchsia-700 font-mono bg-fuchsia-50 px-2 py-0.5 rounded-full border border-fuchsia-200">
                      7 Modes
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {Object.values(PERSONALITIES).map((p) => {
                      const isSelected = settings.activePersonality === p.id;
                      return (
                        <button
                          key={p.id}
                          onClick={() => {
                            const patch: Partial<AppSettings> = { activePersonality: p.id };
                            if (p.id === 'GF Mode' && settings.activePersonality !== 'GF Mode') {
                              patch.previousPersonality = settings.activePersonality;
                            }
                            onUpdateSettings(patch);
                            playHapticSound('switch');
                          }}
                          className={`p-2.5 rounded-xl border text-left transition-all flex items-center justify-between ${
                            isSelected
                              ? 'bg-fuchsia-50 border-fuchsia-400 text-fuchsia-900 font-bold shadow-xs'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <div className="flex items-center gap-2 truncate">
                            <span className="text-base">{p.emoji}</span>
                            <div className="text-xs truncate">{p.name}</div>
                          </div>
                          {isSelected && <Check className="w-3.5 h-3.5 text-fuchsia-600 stroke-[3]" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Voice Selection (5 Verified Gemini Voices) */}
                <div className="p-4 bg-white/95 border border-fuchsia-100 rounded-2xl shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Volume2 className="w-3.5 h-3.5 text-fuchsia-600" />
                      <span>Assistant Voice</span>
                    </div>
                    <span className="text-[10px] font-mono text-fuchsia-700 bg-fuchsia-50 px-2 py-0.5 rounded-full border border-fuchsia-200 font-bold">
                      Active: {resolveGeminiVoiceForSettings(settings.geminiVoiceName, settings.activeIdentity).name}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {GEMINI_VOICE_OPTIONS.map((voice) => {
                      const activeVoice = resolveGeminiVoiceForSettings(settings.geminiVoiceName, settings.activeIdentity);
                      const isSelected = activeVoice.id === voice.id;
                      const isPreviewing = previewingVoiceId === voice.id;
                      return (
                        <div
                          key={voice.id}
                          className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                            isSelected
                              ? 'bg-fuchsia-50/90 border-fuchsia-400 shadow-xs ring-1 ring-fuchsia-300/40'
                              : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100/60'
                          }`}
                        >
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-bold text-slate-800">{voice.name}</span>
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.2 rounded border ${
                                  voice.gender === 'female'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-blue-50 text-blue-700 border-blue-200'
                                }`}
                              >
                                {voice.gender === 'female' ? 'Female' : 'Male'}
                              </span>
                              <span className="text-[9px] font-mono bg-white px-1.5 py-0.2 rounded border border-slate-200 text-slate-600">
                                {voice.toneTag}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">{voice.description}</div>
                          </div>

                          <div className="flex items-center gap-1.5 flex-shrink-0">
                            <button
                              type="button"
                              onClick={() => handlePreviewGeminiVoice(voice)}
                              className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1 transition-colors ${
                                isPreviewing
                                  ? 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                                  : 'bg-fuchsia-100 hover:bg-fuchsia-200 text-fuchsia-800'
                              }`}
                              title="Preview this voice"
                            >
                              {isPreviewing ? (
                                <Square className="w-2.5 h-2.5 fill-current" />
                              ) : (
                                <Play className="w-2.5 h-2.5 fill-current" />
                              )}
                              <span>{isPreviewing ? 'Stop' : 'Preview'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onUpdateSettings({
                                  geminiVoiceName: voice.id,
                                  activeIdentity: voice.gender
                                });
                                playHapticSound('switch');
                              }}
                              className={`px-3 py-1.5 rounded-lg text-[10px] font-bold border transition-colors ${
                                isSelected
                                  ? 'bg-fuchsia-600 text-white border-fuchsia-600 shadow-xs'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              {isSelected ? 'Active ✓' : 'Select'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Speech Speed & Volume Playback Calibration */}
                <div className="p-4 bg-white/90 border border-fuchsia-100 rounded-2xl shadow-xs space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Gauge className="w-3.5 h-3.5 text-fuchsia-600" />
                      <span>Playback Calibration</span>
                    </div>
                    <span className="text-[10px] font-mono text-fuchsia-700 bg-fuchsia-50 px-2 py-0.5 rounded-full border border-fuchsia-200">
                      {settings.speechRate.toFixed(2)}x • {Math.round((settings.volume ?? 1.0) * 100)}%
                    </span>
                  </div>

                  {/* Speech Rate Slider & Presets */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">Speech Speed Rate:</span>
                      <span className="font-mono text-fuchsia-700 font-bold bg-fuchsia-50 px-2 py-0.5 rounded border border-fuchsia-200">
                        {settings.speechRate.toFixed(2)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0.75"
                      max="1.5"
                      step="0.05"
                      value={settings.speechRate}
                      onChange={(e) => onUpdateSettings({ speechRate: parseFloat(e.target.value) })}
                      className="w-full accent-fuchsia-600 h-2 bg-slate-200 rounded-lg cursor-pointer"
                    />
                    <div className="grid grid-cols-4 gap-1.5 pt-1">
                      {[
                        { rate: 0.75, label: '0.75x Calm' },
                        { rate: 1.0, label: '1.0x Normal' },
                        { rate: 1.25, label: '1.25x Dynamic' },
                        { rate: 1.5, label: '1.5x Fast' }
                      ].map((item) => (
                        <button
                          key={item.rate}
                          onClick={() => {
                            onUpdateSettings({ speechRate: item.rate });
                            playHapticSound('switch');
                          }}
                          className={`py-1 text-[10px] font-bold rounded-lg border transition-all ${
                            Math.abs(settings.speechRate - item.rate) < 0.04
                              ? 'bg-fuchsia-600 text-white border-fuchsia-600 shadow-xs'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Volume Slider & Presets */}
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700 flex items-center gap-1">
                        <Volume2 className="w-3.5 h-3.5 text-fuchsia-600" />
                        <span>Speech Volume Level:</span>
                      </span>
                      <span className="font-mono text-fuchsia-700 font-bold bg-fuchsia-50 px-2 py-0.5 rounded border border-fuchsia-200">
                        {Math.round((settings.volume ?? 1.0) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={settings.volume ?? 1.0}
                      onChange={(e) => onUpdateSettings({ volume: parseFloat(e.target.value) })}
                      className="w-full accent-fuchsia-600 h-2 bg-slate-200 rounded-lg cursor-pointer"
                    />
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      {[
                        { vol: 0.0, label: 'Mute (0%)' },
                        { vol: 0.5, label: 'Balanced (50%)' },
                        { vol: 1.0, label: 'Full (100%)' }
                      ].map((item) => (
                        <button
                          key={item.vol}
                          onClick={() => {
                            onUpdateSettings({ volume: item.vol });
                            playHapticSound('switch');
                          }}
                          className={`py-1 text-[10px] font-bold rounded-lg border transition-all ${
                            Math.abs((settings.volume ?? 1.0) - item.vol) < 0.04
                              ? 'bg-fuchsia-600 text-white border-fuchsia-600 shadow-xs'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Greeting Style & Timing (Requirement 6) */}
                <div className="p-4 bg-white/90 border border-fuchsia-100 rounded-2xl shadow-xs space-y-3">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-fuchsia-600" />
                    <span>Greeting Style &amp; Timing</span>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-semibold text-slate-500">Standard Greeting Style:</label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'friendly', label: 'Friendly ✨' },
                        { id: 'formal', label: 'Formal 💼' },
                        { id: 'cheerful', label: 'Cheerful 🌟' }
                      ].map(g => (
                        <button
                          key={g.id}
                          onClick={() => {
                            setGreetingStyle(g.id as any);
                            onUpdateSettings({ greetingStyle: g.id as any });
                            playHapticSound('switch');
                          }}
                          className={`py-2 px-1 text-[11px] font-semibold rounded-xl border text-center transition-all ${
                            (settings.greetingStyle || greetingStyle) === g.id
                              ? 'bg-fuchsia-100/90 border-fuchsia-300 text-fuchsia-800 font-bold shadow-xs'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-slate-700">Time-based Greetings</div>
                      <div className="text-[10px] text-slate-500">Good Morning / Afternoon / Evening</div>
                    </div>
                    <button
                      onClick={() => {
                        const next = !settings.timeBasedGreetings;
                        setTimeBasedGreetings(next);
                        onUpdateSettings({ timeBasedGreetings: next });
                        playHapticSound('switch');
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                        settings.timeBasedGreetings !== false
                          ? 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {settings.timeBasedGreetings !== false ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ----------------------------------------------------------- */}
            {/* 5. CHARACTER & ORB AVATAR SUB-PAGE                        */}
            {/* ----------------------------------------------------------- */}
            {activeCategory === 'orb_animation' && (
              <div className="space-y-3.5 animate-fade-in text-slate-800">
                {/* Live Orb Canvas Preview */}
                <div className="p-4 bg-white/95 border border-indigo-100 rounded-2xl shadow-xs flex flex-col items-center justify-center relative overflow-hidden">
                  <div className="w-full flex items-center justify-between mb-2">
                    <div className="text-[10px] font-mono uppercase font-bold text-indigo-600 tracking-wider flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5" />
                      <span>Live Orb Preview</span>
                    </div>
                    <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
                      {ORB_STYLES.find(s => s.id === settings.orbStyle)?.name || settings.orbStyle}
                    </span>
                  </div>

                  <div className="w-full flex items-center justify-center py-2 rounded-2xl bg-gradient-to-b from-slate-950 via-[#140b2e] to-slate-900 border border-indigo-950/60 shadow-inner">
                    <ParticleOrb
                      state={previewOrbState}
                      style={settings.orbStyle}
                      colorScheme={settings.orbColor}
                      rotationSpeed={settings.orbRotationSpeed}
                      glowIntensity={settings.orbGlowIntensity}
                      particleDensity={settings.orbParticleDensity}
                      size={224}
                    />
                  </div>

                  {/* Animation State Switch */}
                  <div className="flex flex-wrap items-center justify-center gap-1 mt-3 bg-indigo-50/70 p-1 rounded-xl border border-indigo-100 w-full">
                    {(['idle', 'listening', 'thinking', 'speaking', 'error'] as OrbState[]).map(st => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setPreviewOrbState(st)}
                        className={`flex-1 min-w-[54px] px-2 py-1.5 text-[10px] font-bold rounded-lg uppercase tracking-wider transition-all ${
                          previewOrbState === st
                            ? st === 'error'
                              ? 'bg-rose-600 text-white shadow-xs'
                              : 'bg-indigo-600 text-white shadow-xs'
                            : 'text-indigo-700 hover:bg-indigo-100/60'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 4 Orb Styles Selection Grid */}
                <div className="p-4 bg-white/90 border border-indigo-100 rounded-2xl shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Disc className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Orb Visual Style ({ORB_STYLES.length} Styles)</span>
                    </div>
                    <span className="text-[10px] font-mono text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-200 font-bold">
                      {ORB_STYLES.find(s => s.id === settings.orbStyle)?.badge}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    {ORB_STYLES.map(style => {
                      const isSelected = settings.orbStyle === style.id;
                      return (
                        <button
                          key={style.id}
                          type="button"
                          onClick={() => {
                            playHapticSound('switch');
                            onUpdateSettings({ orbStyle: style.id });
                          }}
                          className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between ${
                            isSelected
                              ? 'bg-indigo-100/90 border-indigo-500 text-indigo-950 ring-2 ring-indigo-400/30 shadow-xs'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            {renderOrbStyleGlyph(style.id, isSelected)}
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                              isSelected ? 'bg-indigo-200 text-indigo-900' : 'bg-slate-200 text-slate-600'
                            }`}>
                              {style.badge}
                            </span>
                          </div>
                          <div className="mt-2">
                            <div className="text-xs font-bold flex items-center justify-between gap-1">
                              <span className="leading-tight">{style.name}</span>
                              {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-indigo-600 stroke-[3]" />}
                            </div>
                            <div className="text-[10px] opacity-80 leading-snug mt-1">{style.desc}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Orb Color Scheme */}
                <div className="p-4 bg-white/90 border border-indigo-100 rounded-2xl shadow-xs space-y-2.5">
                  <div className="text-xs font-bold text-slate-800">Orb Color Scheme</div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {[
                      { id: 'purple', name: 'Purple', bg: 'bg-purple-500' },
                      { id: 'cyan', name: 'Cyan', bg: 'bg-cyan-500' },
                      { id: 'rose', name: 'Rose', bg: 'bg-rose-500' },
                      { id: 'mint', name: 'Mint', bg: 'bg-emerald-500' },
                      { id: 'amber', name: 'Amber', bg: 'bg-amber-500' }
                    ].map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          playHapticSound('switch');
                          onUpdateSettings({ orbColor: c.id as any });
                        }}
                        className={`p-2 rounded-xl border text-center flex flex-col items-center gap-1 transition-all ${
                          settings.orbColor === c.id
                            ? 'bg-indigo-100 border-indigo-400 shadow-xs'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className={`w-4 h-4 rounded-full ${c.bg} shadow-xs`} />
                        <span className="text-[9px] font-bold text-slate-700 capitalize">{c.name}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Dynamics: Speed, Glow & Density */}
                <div className="p-4 bg-white/90 border border-indigo-100 rounded-2xl shadow-xs space-y-3">
                  <div className="text-xs font-bold text-slate-800">Rotation Speed &amp; Dynamics</div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-semibold text-slate-500">Rotation Speed:</label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'slow', label: 'Slow (0.5x)' },
                        { id: 'normal', label: 'Normal (1.0x)' },
                        { id: 'fast', label: 'Fast (1.8x)' }
                      ].map(s => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => onUpdateSettings({ orbRotationSpeed: s.id as any })}
                          className={`py-1.5 text-[10px] rounded-lg border font-semibold ${
                            settings.orbRotationSpeed === s.id
                              ? 'bg-indigo-100 text-indigo-800 border-indigo-300 font-bold'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1 pt-2 border-t border-slate-100">
                    <label className="text-[10px] font-semibold text-slate-500">Glow Intensity:</label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'soft', label: 'Soft' },
                        { id: 'medium', label: 'Medium' },
                        { id: 'intense', label: 'Intense' }
                      ].map(g => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => onUpdateSettings({ orbGlowIntensity: g.id as any })}
                          className={`py-1.5 text-[10px] rounded-lg border font-semibold ${
                            settings.orbGlowIntensity === g.id
                              ? 'bg-indigo-100 text-indigo-800 border-indigo-300 font-bold'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1 pt-2 border-t border-slate-100">
                    <label className="text-[10px] font-semibold text-slate-500">Particle Density:</label>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'eco', label: 'Eco (1500)' },
                        { id: 'standard', label: 'Standard (1850)' },
                        { id: 'ultra', label: 'Ultra (2200)' }
                      ].map(d => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => onUpdateSettings({ orbParticleDensity: d.id as any })}
                          className={`py-1.5 text-[10px] rounded-lg border font-semibold ${
                            settings.orbParticleDensity === d.id
                              ? 'bg-indigo-100 text-indigo-800 border-indigo-300 font-bold'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ----------------------------------------------------------- */}
            {/* 6. THEME & APPEARANCE SUB-PAGE (Requirement PART 2)         */}
            {/* ----------------------------------------------------------- */}
            {activeCategory === 'theme' && (
              <div className="space-y-3.5 animate-fade-in text-slate-800">
                {/* Preset Themes */}
                <div className="p-4 bg-white/90 border border-violet-100 rounded-2xl shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-violet-600" />
                      <span>Preset Theme Palettes ({THEME_PRESETS.length} Styles)</span>
                    </div>
                    <button
                      onClick={() => {
                        onUpdateSettings({
                          themePreset: 'lavender',
                          customBgColor: '#FAF5FF',
                          customCardColor: '#FFFFFF',
                          customAccentColor: '#8B5CF6'
                        });
                        setCustomHexInput('#FAF5FF');
                        playHapticSound('listen_stop');
                      }}
                      className="text-[10px] font-bold text-violet-700 bg-violet-100 px-2 py-0.5 rounded-lg flex items-center gap-1 hover:bg-violet-200 transition-colors"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>Reset Theme</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2">
                    {THEME_PRESETS.map(preset => {
                      const isSelected = settings.themePreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          onClick={() => {
                            playHapticSound('switch');
                            onUpdateSettings({
                              themePreset: preset.id,
                              customBgColor: preset.bgColor,
                              customCardColor: preset.cardColor,
                              customAccentColor: preset.accentColor
                            });
                            setCustomHexInput(preset.bgColor);
                          }}
                          className={`p-3 rounded-xl border text-left transition-all flex items-center justify-between ${
                            isSelected
                              ? 'bg-violet-100/90 border-violet-400 font-bold shadow-xs'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <div 
                              className="w-7 h-7 rounded-lg border border-slate-300 shadow-xs flex-shrink-0"
                              style={{ backgroundColor: preset.bgColor }}
                            />
                            <div>
                              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                <span>{preset.name}</span>
                                <span className="text-[10px] font-mono opacity-60 font-normal">({preset.bgColor})</span>
                              </div>
                              <div className="text-[10px] text-slate-500 mt-0.5">{preset.description}</div>
                            </div>
                          </div>
                          {isSelected && <Check className="w-4 h-4 text-violet-600 stroke-[3]" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Custom Hex Color Code Input & Live Preview */}
                <div className="p-4 bg-white/90 border border-violet-100 rounded-2xl shadow-xs space-y-3">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-violet-600" />
                    <span>Custom Hex Color Code Input</span>
                  </div>

                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Set a custom background color code (such as <code className="bg-purple-100 text-purple-800 px-1 py-0.5 rounded font-mono font-bold">#FAF5FF</code>).
                  </p>

                  <div className="space-y-1.5">
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <input
                          type="text"
                          value={customHexInput}
                          onChange={(e) => {
                            setCustomHexInput(e.target.value);
                            setCustomHexError(null);
                          }}
                          placeholder="#FAF5FF"
                          className="w-full bg-slate-50 text-xs font-mono font-bold text-slate-800 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-violet-400"
                        />
                      </div>
                      <button
                        onClick={handleApplyCustomHex}
                        className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-xs transition-colors"
                      >
                        Apply Hex
                      </button>
                    </div>

                    {customHexError && (
                      <p className="text-[10px] text-rose-600 font-semibold">{customHexError}</p>
                    )}
                  </div>

                  {/* Live Palette Swatches Preview */}
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Live Palette Swatches:</span>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="p-2 rounded-xl border border-slate-200 flex flex-col items-center gap-1" style={{ backgroundColor: themeDetails.bgColor }}>
                        <span className="text-[9px] font-bold text-slate-700 bg-white/80 px-1.5 py-0.5 rounded">Background</span>
                        <span className="text-[10px] font-mono font-bold text-slate-800">{themeDetails.bgColor}</span>
                      </div>
                      <div className="p-2 rounded-xl border border-slate-200 flex flex-col items-center gap-1" style={{ backgroundColor: themeDetails.cardColor }}>
                        <span className="text-[9px] font-bold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">Cards</span>
                        <span className="text-[10px] font-mono font-bold text-slate-800">{themeDetails.cardColor}</span>
                      </div>
                      <div className="p-2 rounded-xl border border-slate-200 flex flex-col items-center gap-1" style={{ backgroundColor: themeDetails.accentColor }}>
                        <span className="text-[9px] font-bold text-white bg-black/30 px-1.5 py-0.5 rounded">Accent</span>
                        <span className="text-[10px] font-mono font-bold text-white">{themeDetails.accentColor}</span>
                      </div>
                    </div>
                  </div>

                </div>

                {/* Zuzu Living Characters Toggle */}
                <div className="p-4 bg-white/90 border border-violet-100 rounded-2xl shadow-xs flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-800">
                      Zuzu 3D Companion
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      One tiny high-res 3D companion that freely explores the screen, plays activities, and reacts to app events.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.livingCharactersEnabled !== false}
                    onClick={() => {
                      playHapticSound('switch');
                      onUpdateSettings({
                        livingCharactersEnabled: settings.livingCharactersEnabled === false
                      });
                    }}
                    className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                      settings.livingCharactersEnabled !== false ? 'bg-violet-600' : 'bg-slate-300'
                    }`}
                    title="Toggle Zuzu Living Characters"
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                        settings.livingCharactersEnabled !== false ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            {/* ----------------------------------------------------------- */}
            {/* 7. CLEAN ZUZU PERMISSIONS CENTER                            */}
            {/* ----------------------------------------------------------- */}
            {activeCategory === 'permissions' && (() => {
              const grantedCount = PERMISSION_DEFINITIONS.filter(
                (p) => permissionStatuses[p.id] === 'granted'
              ).length;
              const filteredPerms = PERMISSION_DEFINITIONS.filter(
                (p) => permCategoryFilter === 'all' || p.category === permCategoryFilter
              );

              return (
                <div className="space-y-3.5 animate-fade-in text-slate-800">
                  {/* Summary Card */}
                  <div className="p-4 bg-white/95 border border-teal-200/80 rounded-2xl shadow-xs space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-teal-900 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-teal-600" />
                        <span>Permissions Center</span>
                      </span>
                      <span className="text-[10px] font-bold bg-teal-50 text-teal-800 px-2.5 py-0.5 rounded-full border border-teal-200">
                        {grantedCount} / {PERMISSION_DEFINITIONS.length} Granted
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Every permission is isolated to the exact feature that needs it and can be enabled or reviewed individually at any time.
                    </p>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={refreshAllPermissions}
                        disabled={isCheckingPermissions}
                        className="min-h-[44px] py-2 px-3 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-bold border border-slate-200 flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-teal-600 ${isCheckingPermissions ? 'animate-spin' : ''}`}
                        />
                        <span>{isCheckingPermissions ? 'Checking...' : 'Refresh Status'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={openAndroidAppSettingsGuide}
                        className="min-h-[44px] py-2 px-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-bold shadow-xs flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>App Settings</span>
                      </button>
                    </div>
                  </div>

                  {/* Category Filter Tabs */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                    {PERMISSION_CATEGORY_TABS.map((tab) => {
                      const count =
                        tab.id === 'all'
                          ? PERMISSION_DEFINITIONS.length
                          : PERMISSION_DEFINITIONS.filter((p) => p.category === tab.id).length;
                      const isActive = permCategoryFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setPermCategoryFilter(tab.id);
                            playHapticSound('switch');
                          }}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap border transition-all flex-shrink-0 ${
                            isActive
                              ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                              : 'bg-white/90 text-slate-600 border-slate-200 hover:border-teal-300'
                          }`}
                        >
                          {tab.label} ({count})
                        </button>
                      );
                    })}
                  </div>

                  {/* Status Feedback Banner */}
                  {permNotice && (
                    <div className="p-3 bg-teal-50 border border-teal-200 rounded-xl text-teal-950 text-xs flex items-center justify-between gap-2 animate-fade-in shadow-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Sparkles className="w-3.5 h-3.5 text-teal-600 flex-shrink-0" />
                        <span className="truncate">{permNotice}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPermNotice(null)}
                        className="p-1 text-teal-600 hover:text-teal-900 flex-shrink-0"
                        aria-label="Dismiss permission message"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Clean Individual Permission Cards */}
                  <div className="space-y-2.5">
                    {filteredPerms.map((def) => {
                      const status = permissionStatuses[def.id] || 'prompt';
                      const isLoading = permActionLoadingId === def.id;
                      const Icon =
                        def.category === 'microphone'
                          ? def.id === 'microphone'
                            ? Mic
                            : Volume2
                          : def.category === 'notifications'
                          ? Bell
                          : def.category === 'location'
                          ? MapPin
                          : def.category === 'camera'
                          ? Camera
                          : def.category === 'files_media'
                          ? FileText
                          : def.category === 'alarms_reminders'
                          ? Clock
                          : Globe2;

                      const badgeStyle =
                        status === 'granted'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : status === 'system_required'
                          ? 'bg-amber-100 text-amber-800 border-amber-300'
                          : status === 'unsupported'
                          ? 'bg-slate-100 text-slate-600 border-slate-300'
                          : status === 'permanently_denied'
                          ? 'bg-rose-100 text-rose-800 border-rose-300'
                          : 'bg-slate-100 text-slate-700 border-slate-200';

                      const badgeLabel =
                        status === 'granted'
                          ? 'Granted'
                          : status === 'system_required'
                          ? 'System Req'
                          : status === 'permanently_denied'
                          ? 'Blocked'
                          : status === 'denied'
                          ? 'Denied'
                          : status === 'unsupported'
                          ? 'APK Only'
                          : 'Ready';

                      return (
                        <div
                          key={def.id}
                          className="p-3.5 bg-white/95 border border-slate-200/80 rounded-2xl shadow-xs flex items-center justify-between gap-3 text-slate-800"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200/60 text-teal-700 flex items-center justify-center flex-shrink-0 mt-0.5">
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-bold text-slate-900">
                                  {def.name}
                                </span>
                                <span
                                  className={`text-[9px] font-bold px-2 py-0.5 rounded-full border ${badgeStyle}`}
                                >
                                  {badgeLabel}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                                {def.whyNeeded}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handlePermAction(def.id)}
                            disabled={isLoading || status === 'unsupported'}
                            className={`min-h-[44px] px-3.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 flex-shrink-0 transition-all shadow-xs ${
                              status === 'granted'
                                ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                                : status === 'system_required'
                                ? 'bg-amber-500 hover:bg-amber-600 text-white'
                                : status === 'permanently_denied'
                                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                                : status === 'unsupported'
                                ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                : 'bg-teal-600 hover:bg-teal-700 text-white'
                            }`}
                          >
                            {isLoading ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            ) : status === 'granted' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            ) : status === 'permanently_denied' ? (
                              <ExternalLink className="w-3.5 h-3.5" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isLoading
                                ? 'Wait'
                                : status === 'granted'
                                ? 'Active'
                                : status === 'permanently_denied'
                                ? 'Settings'
                                : status === 'unsupported'
                                ? 'APK'
                                : def.isSpecialSystemSetting
                                ? 'Configure'
                                : 'Enable'}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Device Control & Notification Reader Section */}
                  <AutomationPanel />

                  {/* Privacy Architecture Note */}
                  <div className="p-4 bg-slate-900 text-white rounded-2xl shadow-md space-y-1.5">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-teal-400" />
                      <span className="text-xs font-bold text-teal-300 uppercase tracking-wide">
                        On-Demand Privacy
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      Zuzu AI requests zero Contacts, Phone Call, SMS, or System Overlay permissions and asks only for device capabilities tied directly to active tools.
                    </p>
                  </div>
                </div>
              );
            })()}

            {/* ----------------------------------------------------------- */}
            {/* 8. ABOUT & DEVELOPER SUB-PAGE                               */}
            {/* ----------------------------------------------------------- */}
            {activeCategory === 'about_developer' && (
              <div className="space-y-4 animate-fade-in text-slate-800">
                {/* Clean Centered Developer Profile Card */}
                <div className="p-6 bg-white/95 border border-rose-100 rounded-3xl shadow-xs text-center flex flex-col items-center">
                  {/* Centered Profile Photo */}
                  <div className="relative mb-3.5">
                    {!profileImgError ? (
                      <img
                        src="/developer_profile.jpg"
                        alt={DEVELOPER_PUBLIC_PROFILE.name}
                        onError={(e) => {
                          const target = e.currentTarget as HTMLImageElement;
                          if (target.src.includes('.jpg')) {
                            target.src = '/developer_profile.png';
                          } else {
                            setProfileImgError(true);
                          }
                        }}
                        className="w-28 h-28 rounded-full object-cover object-[center_10%] border-4 border-white shadow-xl ring-4 ring-rose-200"
                      />
                    ) : (
                      <div className="w-28 h-28 rounded-full bg-gradient-to-tr from-rose-500 via-purple-600 to-indigo-600 text-white flex items-center justify-center font-black text-2xl shadow-xl border-4 border-white ring-4 ring-rose-200">
                        RH
                      </div>
                    )}
                    <div className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-xs border-2 border-white">
                      <Heart className="w-4 h-4 fill-current" />
                    </div>
                  </div>

                  {/* Developer Name & Role */}
                  <h3 className="text-xl font-black text-slate-900 tracking-tight">
                    {DEVELOPER_PUBLIC_PROFILE.name}
                  </h3>
                  <p className="text-xs font-semibold text-rose-600 mt-0.5">
                    {DEVELOPER_PUBLIC_PROFILE.role}
                  </p>

                  {/* Strictly Approved Identity Details */}
                  <div className="mt-4 space-y-2.5 w-full max-w-xs">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2.5 text-left">
                      <div className="w-8 h-8 rounded-lg bg-slate-200 text-slate-800 flex items-center justify-center flex-shrink-0">
                        <User className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 font-semibold uppercase">Username</div>
                        <div className="text-xs font-bold text-slate-800 font-mono">
                          @{DEVELOPER_PUBLIC_PROFILE.username}
                        </div>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-purple-50/70 border border-purple-100 flex items-center gap-2.5 text-left">
                      <div className="w-8 h-8 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center flex-shrink-0">
                        <GraduationCap className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 font-semibold uppercase">Background</div>
                        <div className="text-xs font-bold text-slate-800">
                          {DEVELOPER_PUBLIC_PROFILE.background}
                        </div>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-100 flex items-center gap-2.5 text-left">
                      <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center flex-shrink-0">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 font-semibold uppercase">Country</div>
                        <div className="text-xs font-bold text-slate-800">
                          {DEVELOPER_PUBLIC_PROFILE.country}
                        </div>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-100 flex items-start gap-2.5 text-left">
                      <div className="w-8 h-8 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Code2 className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 font-semibold uppercase">Interests</div>
                        <div className="text-xs font-bold text-slate-800 leading-relaxed">
                          {DEVELOPER_PUBLIC_PROFILE.interests}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Official Application Info Card */}
                <div className="p-4 bg-white/90 border border-slate-200/80 rounded-2xl shadow-xs space-y-2.5 text-center flex flex-col items-center">
                  <img
                    src="/zuzu-logo.png"
                    alt="Zuzu AI"
                    className="w-20 h-20 rounded-2xl object-cover shadow-md border border-purple-200"
                  />
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-50 text-purple-700 text-xs font-bold border border-purple-200">
                    <span>Zuzu AI</span>
                    <span className="text-[10px] font-mono opacity-60">• v{APP_VERSION}-android</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Confirmation Modals for Clear Storage */}
      {confirmClearType && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white border border-purple-100 rounded-3xl p-5 max-w-xs w-full text-center shadow-xl">
            <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-3">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <h4 className="font-bold text-slate-800 text-sm">
              Clear {confirmClearType === 'text' ? 'Chat History' : 'Voice Sessions'}?
            </h4>
            <p className="text-xs text-slate-500 mt-1.5">
              {confirmClearType === 'text'
                ? 'This will delete typed conversations. Your Voice History remains untouched.'
                : 'This will delete voice recordings and transcripts. Your Text Chat History remains untouched.'}
            </p>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => setConfirmClearType(null)}
                className="flex-1 py-2 rounded-xl bg-slate-100 text-xs text-slate-600 font-semibold hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                onClick={confirmClearType === 'text' ? handleClearChat : handleClearVoice}
                className="flex-1 py-2 rounded-xl bg-rose-600 text-xs text-white font-bold hover:bg-rose-700 shadow-sm"
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Settings Reset (Requirement 5) */}
      {showResetConfirmModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in select-none">
          <div className="bg-white border border-purple-200 rounded-3xl p-6 max-w-sm w-full text-center shadow-2xl relative overflow-hidden text-slate-800">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center mx-auto mb-3.5 border border-amber-200 shadow-xs">
              <RotateCcw className="w-6 h-6" />
            </div>

            <h4 className="font-black text-slate-900 text-base tracking-tight">
              Reset Zuzu AI Settings?
            </h4>

            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              Are you sure you want to reset your settings? This action will restore default assistant personality, voice preferences, and theme styling.
            </p>

            <div className="mt-3 p-2.5 rounded-xl bg-purple-50/70 border border-purple-100 text-[11px] text-purple-900 text-left flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-purple-600 flex-shrink-0 mt-0.5" />
              <span>Your API keys, chat history, and long-term memories are safely preserved.</span>
            </div>

            <label className="mt-3 flex items-center gap-2 text-left cursor-pointer text-xs text-slate-600 select-none">
              <input
                type="checkbox"
                checked={resetApiKeysToggle}
                onChange={(e) => setResetApiKeysToggle(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-purple-600 focus:ring-purple-400"
              />
              <span className="text-[11px]">Also clear saved API keys</span>
            </label>

            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                className="py-2.5 rounded-xl bg-slate-100 text-xs text-slate-700 font-semibold hover:bg-slate-200 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReset}
                className="py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-xs text-white font-bold shadow-md shadow-purple-200 transition-all"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

