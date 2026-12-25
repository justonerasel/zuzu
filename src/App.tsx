import React, { useState, useEffect } from 'react';
import { ActiveTab, AppSettings, VoiceIdentity, VoiceSession } from './types';
import { 
  getAppSettings, 
  saveAppSettings, 
  performHistoryMigration, 
  getChatMessages, 
  getVoiceSessions,
  hydrateNativeSecureApiKey
} from './utils/storage';
import { AndroidFrame } from './components/AndroidFrame';
import { TopBar } from './components/TopBar';
import { BottomNav } from './components/BottomNav';
import { DashboardView } from './components/DashboardView';
import { ChatView } from './components/ChatView';
import { VoiceView } from './components/VoiceView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';
import { UpdatesView } from './components/UpdatesView';
import { MinimizedVoiceOverlay } from './components/MinimizedVoiceOverlay';
import { ImageCreatorView } from './components/ImageCreatorView';
import { FirstLaunchPermissionModal } from './components/FirstLaunchPermissionModal';
import { ApiKeyModal } from './components/ApiKeyModal';
import { ForceUpdateOverlay, ForceUpdatePayload } from './components/ForceUpdateOverlay';
import { AppUpdateDialog } from './components/AppUpdateDialog';
import { LivingCharactersOverlay } from './components/LivingCharactersOverlay';
import {
  stopSpeaking,
  resumeAudioContextOnGesture,
  setSpeakingMuted,
  setVoiceModeQuiet
} from './utils/audio';
import { apiFetch, APP_VERSION, APP_VERSION_CODE } from './utils/apiConfig';
import { getNativeZuzuPlugin } from './utils/permission';
import { forceCancelAllVoiceCapture } from './utils/speech';
import {
  computeNextRecurringTriggerMs,
  getRemindersList,
  setRemindersList,
  syncRemindersToNative
} from './utils/assistantStore';
import { getDefaultGeminiVoiceForIdentity, getGeminiVoiceByName } from './constants/personalities';
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { User } from 'firebase/auth';
import { FirebaseUserProfile } from './types';
import { subscribeFirebaseAuthState } from './utils/authService';
import {
  hydrateUserIsolatedWorkspace,
  loadOrCreateUserProfile
} from './utils/userCloudVault';
import { AuthModal } from './components/AuthModal';
import { SettingsCategoryId } from './components/SettingsView';
import { IntroSplash } from './components/IntroSplash';

let hasShownIntroSplashThisLaunch = false;

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => getAppSettings());
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [currentVoiceSession, setCurrentVoiceSession] = useState<VoiceSession | null>(null);
  const [isVoiceMinimized, setIsVoiceMinimized] = useState(false);
  const [voiceLiveStatus, setVoiceLiveStatus] = useState<'idle' | 'listening' | 'thinking' | 'speaking' | 'muted'>('idle');
  const [isVoiceSessionLive, setIsVoiceSessionLive] = useState(false);
  const [textMessageCount, setTextMessageCount] = useState(0);
  const [voiceSessionCount, setVoiceSessionCount] = useState(0);
  const [isBackendConnected, setIsBackendConnected] = useState(false);

  // Firebase Auth & Isolated Profile State
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<FirebaseUserProfile | null>(null);
  const [authModalConfig, setAuthModalConfig] = useState<{
    isOpen: boolean;
    mode: 'signin' | 'link_phone';
  }>({ isOpen: false, mode: 'signin' });
  const [settingsTargetCategory, setSettingsTargetCategory] = useState<SettingsCategoryId | null>(null);

  // Force Update Overlay State (only shown when server signals genuine required update)
  const [forceUpdateInfo, setForceUpdateInfo] = useState<ForceUpdatePayload | null>(null);
  const [dueReminderToast, setDueReminderToast] = useState<string | null>(null);

  // Fresh-start 2-second intro splash state (only once per fresh app start)
  const [showIntroSplash, setShowIntroSplash] = useState(() => {
    if (typeof window === 'undefined' || hasShownIntroSplashThisLaunch) return false;
    hasShownIntroSplashThisLaunch = true;
    return true;
  });

  // First-launch permission flow state
  const [showFirstLaunch, setShowFirstLaunch] = useState(() => {
    if (typeof window === 'undefined') return false;
    return !localStorage.getItem('zuzu_first_launch_done');
  });

  // Floating Gemini API Key Popup state
  const [apiKeyModalConfig, setApiKeyModalConfig] = useState<{
    isOpen: boolean;
    actionName?: string;
    onResume?: () => void;
  }>({ isOpen: false });

  // Initialize, hydrate Keystore credentials, configure StatusBar, sync reminders, check Update & migrate history
  useEffect(() => {
    performHistoryMigration();
    void hydrateNativeSecureApiKey().then((hydrated) => {
      setSettings(hydrated);
    });
    updateCounts();
    syncRemindersToNative().catch(() => {});

    if (Capacitor.isNativePlatform()) {
      StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
      StatusBar.setStyle({ style: Style.Light }).catch(() => {});
    }

    // Verify backend connectivity honestly (never report Connected before verification succeeds)
    apiFetch('/api/config')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(() => setIsBackendConnected(true))
      .catch(() => setIsBackendConnected(false));

    // Check Force Update policy
    apiFetch(`/api/system/check-update?installedVersion=${encodeURIComponent(APP_VERSION)}&versionCode=${APP_VERSION_CODE}`)
      .then(res => res.json())
      .then(data => {
        if (data?.forceUpdate) {
          setForceUpdateInfo({
            latestVersion: data.latestVersion || `v${APP_VERSION}`,
            minSupportedVersion: data.minSupportedVersion,
            websiteUrl: data.websiteUrl || 'https://ais-pre-requvmmuycwborvooarj55-817905745905.asia-east1.run.app',
            message: data.message || 'A required Zuzu AI OTA update is available.',
            changelogSummary: data.changelogSummary
          });
        }
      })
      .catch(() => {});
  }, []);

  // Subscribe to real Firebase Authentication state & isolate per-UID workspace
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeFirebaseAuthState(async (user) => {
      if (!active) return;
      setFirebaseUser(user);

      if (user) {
        try {
          const hydrated = await hydrateUserIsolatedWorkspace(user);
          if (!active) return;
          setUserProfile(hydrated.profile);
          setSettings(hydrated.settings);
          updateCounts();
        } catch {
          try {
            const fallbackProfile = await loadOrCreateUserProfile(user);
            if (active) setUserProfile(fallbackProfile);
          } catch {}
        }
      } else {
        setUserProfile(null);
        setSettings(getAppSettings());
        updateCounts();
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Refresh reactive counts on workspace changes
  useEffect(() => {
    const onWorkspaceSwitched = () => {
      setSettings(getAppSettings());
      updateCounts();
    };
    window.addEventListener('zuzu-workspace-switched', onWorkspaceSwitched);
    return () => window.removeEventListener('zuzu-workspace-switched', onWorkspaceSwitched);
  }, []);


  // Keep conversations, voice sessions, preferences, and API keys strictly local on device (no automatic background upload).

  // Update counts whenever tab switches or sessions update
  const updateCounts = () => {
    setTextMessageCount(getChatMessages().length);
    setVoiceSessionCount(getVoiceSessions().length);
  };

  useEffect(() => {
    updateCounts();
  }, [activeTab, currentVoiceSession]);

  // Poll due reminders every 20s and notify/advance recurring reminders (never auto-complete)
  useEffect(() => {
    const checkDueReminders = () => {
      try {
        const list = getRemindersList();
        if (list.length === 0) return;

        const now = Date.now();
        let updated = false;
        const nextList = list.map((rem) => {
          if (!rem.completed && !rem.notified && typeof rem.time === 'number' && rem.time <= now) {
            updated = true;
            setDueReminderToast(
              rem.description?.trim()
                ? `${rem.title} — ${rem.description.trim()}`
                : rem.title || 'Scheduled Reminder'
            );
            const nativePlugin = getNativeZuzuPlugin();
            if (!nativePlugin && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
              try {
                new Notification('Zuzu AI Reminder', {
                  body: rem.description?.trim()
                    ? `${rem.title} — ${rem.description.trim()}`
                    : rem.title || 'Reminder due now'
                });
              } catch {}
            }

            if (rem.recurrence && rem.recurrence !== 'none') {
              return {
                ...rem,
                time: computeNextRecurringTriggerMs(
                  rem.time,
                  rem.recurrence,
                  rem.recurrenceWeekday
                ),
                notified: false,
                completed: false,
                updatedAt: now
              };
            }
            return { ...rem, notified: true, completed: false, updatedAt: now };
          }
          return rem;
        });

        if (updated) {
          setRemindersList(nextList);
        }
      } catch {}
    };

    checkDueReminders();
    const timer = setInterval(checkDueReminders, 20000);
    return () => clearInterval(timer);
  }, []);

  const handleUpdateSettings = (partial: Partial<AppSettings>) => {
    const updated = saveAppSettings(partial);
    setSettings(updated);
  };

  const handleSelectIdentity = (identity: VoiceIdentity) => {
    const currentVoice = getGeminiVoiceByName(settings.geminiVoiceName);
    const nextVoice =
      currentVoice && currentVoice.gender === identity
        ? currentVoice.id
        : getDefaultGeminiVoiceForIdentity(identity).id;
    handleUpdateSettings({ activeIdentity: identity, geminiVoiceName: nextVoice });
  };

  const handleSelectTab = (tab: ActiveTab) => {
    if (tab === 'voice') {
      // Stop any Dashboard-inline voice capture before entering full Voice Mode
      window.dispatchEvent(new CustomEvent('zuzu-dashboard-voice-stop'));
      if (activeTab !== 'voice') {
        setIsVoiceMinimized(false);
      }
    } else if (activeTab === 'voice' && isVoiceSessionLive) {
      // Never kill an active Voice Mode conversation when switching to Chat, Settings, Permissions, History, or Home
      setIsVoiceMinimized(true);
    }

    if (tab !== 'settings') {
      setSettingsTargetCategory(null);
    }
    setActiveTab(tab);
  };

  const handleMinimizeVoice = () => {
    setIsVoiceMinimized(true);
    setActiveTab('dashboard');
  };

  const handleMaximizeVoice = () => {
    setIsVoiceMinimized(false);
    setActiveTab('voice');
  };

  const handleCloseMinimizedVoice = () => {
    window.dispatchEvent(new CustomEvent('zuzu-voice-stop'));
    forceCancelAllVoiceCapture();
    stopSpeaking();
    setSpeakingMuted(false);
    setVoiceModeQuiet('voiceview', false);
    setIsVoiceSessionLive(false);
    setVoiceLiveStatus('idle');
    setIsVoiceMinimized(false);
  };

  return (
    <AndroidFrame
      activeIdentity={settings.activeIdentity}
      settings={settings}
    >
      {/* Android Top Action Bar */}
      <TopBar
        activeIdentity={settings.activeIdentity}
        activePersonality={settings.activePersonality}
        onSelectIdentity={handleSelectIdentity}
        onOpenSettings={() => {
          setSettingsTargetCategory(null);
          handleSelectTab('settings');
        }}
        onOpenChat={() => handleSelectTab('chat')}
        onOpenHistory={() => handleSelectTab('history')}
        isBackendConnected={isBackendConnected}
        firebaseUser={firebaseUser}
        userProfile={userProfile}
        onOpenAuthModal={() => setAuthModalConfig({ isOpen: true, mode: 'signin' })}
        onOpenProfile={() => {
          setSettingsTargetCategory('profile');
          handleSelectTab('settings');
        }}
      />

      {/* Main View Area */}
      <main className="flex-1 flex flex-col overflow-hidden relative">
        {dueReminderToast && (
          <div className="mx-4 mt-2 px-3.5 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-bold shadow-lg flex items-center justify-between gap-2 z-40 animate-fade-in">
            <span className="truncate">Reminder: {dueReminderToast}</span>
            <button
              onClick={() => setDueReminderToast(null)}
              className="px-2 py-0.5 rounded-lg bg-white/20 hover:bg-white/30 text-[10px] font-extrabold flex-shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <DashboardView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onNavigateTab={handleSelectTab}
            textMessageCount={textMessageCount}
            voiceSessionCount={voiceSessionCount}
            isBackendConnected={isBackendConnected}
            onRequestApiKeyModal={(actionName, onResume) => setApiKeyModalConfig({ isOpen: true, actionName, onResume })}
          />
        )}

        {activeTab === 'chat' && (
          <ChatView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onRequestApiKeyModal={(actionName, onResume) => setApiKeyModalConfig({ isOpen: true, actionName, onResume })}
          />
        )}

        {(activeTab === 'voice' || isVoiceMinimized || isVoiceSessionLive) && (
          <div className={activeTab === 'voice' ? 'flex-1 flex flex-col overflow-hidden h-full' : 'hidden'}>
            <VoiceView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onMinimize={handleMinimizeVoice}
              onCancelSession={() => {
                setIsVoiceMinimized(false);
                setIsVoiceSessionLive(false);
                setVoiceLiveStatus('idle');
              }}
              onVoiceStatusChange={(status) => {
                setVoiceLiveStatus(status);
                if (status !== 'idle') {
                  setIsVoiceSessionLive(true);
                }
              }}
              onOpenHistory={() => handleSelectTab('history')}
              currentSession={currentVoiceSession}
              setCurrentSession={setCurrentVoiceSession}
              onRequestApiKeyModal={(actionName, onResume) => setApiKeyModalConfig({ isOpen: true, actionName, onResume })}
            />
          </div>
        )}

        {activeTab === 'history' && (
          <HistoryView settings={settings} />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onNavigateTab={handleSelectTab}
            initialCategory={settingsTargetCategory}
            firebaseUser={firebaseUser}
            userProfile={userProfile}
            onProfileUpdated={(updatedProfile) => {
              setUserProfile(updatedProfile);
              if (updatedProfile.displayName) {
                handleUpdateSettings({ userNickname: updatedProfile.displayName });
              }
            }}
            onOpenAuthModal={(mode = 'signin') =>
              setAuthModalConfig({ isOpen: true, mode })
            }
            onSignedOut={() => {
              setUserProfile(null);
              setSettings(getAppSettings());
              updateCounts();
            }}
          />
        )}

        {activeTab === 'updates' && (
          <UpdatesView
            onForceUpdateTriggered={(payload) => setForceUpdateInfo(payload)}
          />
        )}

        {activeTab === 'image_creator' && (
          <ImageCreatorView
            settings={settings}
            onBack={() => handleSelectTab('dashboard')}
            onOpenSettings={() => handleSelectTab('settings')}
          />
        )}


        {/* Floating Android Assistive Bubble if Voice Mode is minimized or navigated away while live */}
        {(isVoiceMinimized || (isVoiceSessionLive && activeTab !== 'voice')) && activeTab !== 'voice' && (
          <MinimizedVoiceOverlay
            activeIdentity={settings.activeIdentity}
            status={voiceLiveStatus}
            onMaximize={handleMaximizeVoice}
            onClose={handleCloseMinimizedVoice}
          />
        )}
      </main>

      {/* Android Bottom Navigation Bar */}
      <BottomNav
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        activeIdentity={settings.activeIdentity}
        isVoiceActive={Boolean(isVoiceSessionLive || isVoiceMinimized)}
        onMicClick={() => {
          resumeAudioContextOnGesture();
          window.dispatchEvent(new CustomEvent('zuzu-dashboard-voice-stop'));
          if (activeTab === 'voice') {
            window.dispatchEvent(new CustomEvent('zuzu-voice-orb-toggle'));
          } else if (isVoiceMinimized || isVoiceSessionLive) {
            handleMaximizeVoice();
          } else {
            handleSelectTab('voice');
            setTimeout(() => {
              window.dispatchEvent(new CustomEvent('zuzu-auto-start-voice', { detail: { remainingCommand: '' } }));
            }, 80);
          }
        }}
        onMicHoldCancel={() => {
          window.dispatchEvent(new CustomEvent('zuzu-voice-stop'));
          forceCancelAllVoiceCapture();
          stopSpeaking();
          setSpeakingMuted(false);
          setVoiceModeQuiet('voiceview', false);
          setIsVoiceMinimized(false);
          setIsVoiceSessionLive(false);
          setVoiceLiveStatus('idle');
          setCurrentVoiceSession(null);
        }}
      />

      {/* Independent Miniature 3D Living Characters Overlay */}
      <LivingCharactersOverlay
        enabled={settings.livingCharactersEnabled !== false && !showIntroSplash}
        activeTab={activeTab}
      />

      {/* First-Launch Permission Introduction Popup */}
      <FirstLaunchPermissionModal
        isOpen={showFirstLaunch && !showIntroSplash}
        onFinish={() => setShowFirstLaunch(false)}
      />

      {/* Fresh-Start 2-Second Intro Splash */}
      {showIntroSplash && (
        <IntroSplash onComplete={() => setShowIntroSplash(false)} />
      )}

      {/* Floating Gemini API Key Popup */}
      <ApiKeyModal
        isOpen={apiKeyModalConfig.isOpen}
        onClose={() => setApiKeyModalConfig(prev => ({ ...prev, isOpen: false }))}
        currentKey={settings.customGeminiApiKey}
        onSaveKey={(newKey) =>
          handleUpdateSettings({
            customGeminiApiKey: newKey,
            geminiEnabled: Boolean(newKey.trim())
          })
        }
        pendingActionName={apiKeyModalConfig.actionName}
        onSuccessResume={apiKeyModalConfig.onResume}
      />

      {/* In-App Official Release Update Popup */}
      <AppUpdateDialog />

      {/* Mandatory Force Update Overlay ("OTA Update Required") */}
      <ForceUpdateOverlay
        isOpen={Boolean(forceUpdateInfo)}
        updateInfo={forceUpdateInfo}
        onStartOtaUpdate={() => {
          setForceUpdateInfo(null);
          setActiveTab('updates');
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('zuzu-check-update'));
          }, 120);
        }}
      />

      {/* Firebase Authentication & Phone OTP Modal */}
      <AuthModal
        isOpen={authModalConfig.isOpen}
        mode={authModalConfig.mode}
        onClose={() => setAuthModalConfig((prev) => ({ ...prev, isOpen: false }))}
        onAuthenticated={async (authenticatedUser) => {
          setFirebaseUser(authenticatedUser);
          try {
            const p = await loadOrCreateUserProfile(authenticatedUser);
            setUserProfile(p);
          } catch {}
        }}
      />
    </AndroidFrame>
  );
}

