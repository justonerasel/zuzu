export type UpdateCategory = 'Feature' | 'Fix' | 'Improvement' | 'Major';

export interface ChangelogRecord {
  id: string;
  version: string;
  versionCode: number;
  title: string;
  date: string;
  category: UpdateCategory;
  description: string;
  newFeatures: string[];
  bugFixes: string[];
  improvements: string[];
  buildTag: string;
}

/**
 * Centralized dynamic release & update history for Zuzu AI.
 * Entries can be added in any order; `getSortedChangelog` always orders newest-first.
 */
export const APP_CHANGELOG: ChangelogRecord[] = [
  {
    id: 'release-3.8.0',
    version: '3.8.0',
    versionCode: 380,
    title: 'Voice Switching, Faster Dashboard & In-App Updates',
    date: '2026-12-25',
    category: 'Major',
    description:
      'Fixed live voice gender and personality switching, sped up Dashboard voice replies, and added a real GitHub Releases APK update popup.',
    newFeatures: [
      'Natural voice commands to switch Male/Female voices and specific voices (Aoede, Kore, Fenrir, Puck, Charon)',
      'Voice commands to switch personality modes with confirmation in the newly selected mode',
      'In-app APK update dialog with version details, size, download progress, SHA-256 verification, and Android installer handoff'
    ],
    bugFixes: [
      'Fixed voice gender switching not updating the active Live voice session',
      'Fixed Zuzu staying in Zen G mode after selecting Girlfriend or Friendly mode',
      'Fixed Voice Orb stalling after microphone permission grant and removed unnecessary startup permission prompts'
    ],
    improvements: [
      'Dashboard voice now reuses the persistent Gemini Live WebSocket pipeline for faster replies',
      'Internal app voice/personality commands run without requiring Android Accessibility permission',
      'Trimmed changelog history to concise release notes synced with v3.8.0 (Build 380)'
    ],
    buildTag: 'Build 380'
  },
  {
    id: 'release-3.7.0',
    version: '3.7.0',
    versionCode: 370,
    title: 'Google Search Grounding & Reminders',
    date: '2026-11-20',
    category: 'Feature',
    description:
      'Added Gemini Google Search Grounding, recurring Android reminders, and Firebase authentication.',
    newFeatures: [
      'Gemini Google Search Grounding with clickable sources',
      'Custom and recurring Android AlarmManager reminders',
      'Firebase Google Sign-In and Phone OTP authentication'
    ],
    bugFixes: [
      'Fixed timezone formatting and overdue reminder tracking',
      'Removed deprecated third-party search token requirements'
    ],
    improvements: [
      'Unified Chat, Voice, Vision, and Image Generation under one Gemini API Key'
    ],
    buildTag: 'Build 370'
  },
  {
    id: 'release-3.6.0',
    version: '3.6.0',
    versionCode: 360,
    title: 'Native Android Speech & Particle Orb',
    date: '2026-11-12',
    category: 'Improvement',
    description:
      'Added the native Android SpeechRecognizer bridge, Bangla cloud fallback, and 3D Particle Orb styles.',
    newFeatures: [
      'Native Android SpeechRecognizer bridge with Bangla cloud fallback',
      'Four 3D holographic Particle Orb styles',
      'Personal memory vault with voice recall'
    ],
    bugFixes: [
      'Fixed double audio playback when interrupting TTS mid-response',
      'Stabilized edge-to-edge status bar insets on Android 9–16'
    ],
    improvements: [
      'Reduced streaming voice response latency'
    ],
    buildTag: 'Build 360'
  }
];

function compareVersionDescending(a: ChangelogRecord, b: ChangelogRecord): number {
  if (b.versionCode !== a.versionCode) {
    return b.versionCode - a.versionCode;
  }
  const pa = a.version.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = b.version.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return new Date(b.date).getTime() - new Date(a.date).getTime();
}

export function getSortedChangelog(records: ChangelogRecord[] = APP_CHANGELOG): ChangelogRecord[] {
  return [...records].sort(compareVersionDescending);
}

export function getLatestChangelogRelease(records: ChangelogRecord[] = APP_CHANGELOG): ChangelogRecord {
  const sorted = getSortedChangelog(records);
  return sorted[0];
}
