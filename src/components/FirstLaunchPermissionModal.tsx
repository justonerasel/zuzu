import React, { useCallback, useEffect, useState } from 'react';
import {
  Mic,
  Bell,
  MapPin,
  Camera,
  Sparkles,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  AlertCircle
} from 'lucide-react';
import {
  PermissionStatusState,
  checkAllPermissions,
  handlePermissionAction,
  openAndroidAppSettingsGuide
} from '../utils/permission';
import { playHapticSound } from '../utils/audio';

interface FirstLaunchPermissionModalProps {
  isOpen: boolean;
  onFinish: () => void;
}

interface OnboardingStep {
  id: 'microphone' | 'notifications' | 'fine_location' | 'camera';
  title: string;
  badge: string;
  requiredLabel: string;
  description: string;
  icon: React.FC<{ className?: string }>;
  accentClass: string;
}

const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'microphone',
    title: 'Microphone Access',
    badge: 'Voice Core',
    requiredLabel: 'Essential for Voice Mode',
    description:
      'Lets Zuzu hear your voice naturally across English, Bengali, Hindi, Urdu, and Nepali when you activate the Voice Orb.',
    icon: Mic,
    accentClass: 'bg-purple-100 text-purple-700 border-purple-200'
  },
  {
    id: 'notifications',
    title: 'Notifications & Alerts',
    badge: 'Reminders',
    requiredLabel: 'Recommended',
    description:
      'Delivers scheduled reminders and timed alerts on time without waking the screen unnecessarily.',
    icon: Bell,
    accentClass: 'bg-blue-100 text-blue-700 border-blue-200'
  },
  {
    id: 'fine_location',
    title: 'Location for Live Weather',
    badge: 'Optional',
    requiredLabel: 'Optional',
    description:
      'Allows the Home Weather Card to show accurate local forecasts when you tap GPS refresh. Never tracked in the background.',
    icon: MapPin,
    accentClass: 'bg-emerald-100 text-emerald-700 border-emerald-200'
  },
  {
    id: 'camera',
    title: 'Camera Access',
    badge: 'Optional',
    requiredLabel: 'Optional',
    description:
      'Used only if you ask Zuzu to capture or open the camera directly.',
    icon: Camera,
    accentClass: 'bg-amber-100 text-amber-700 border-amber-200'
  }
];

function formatStepStatus(status: PermissionStatusState): {
  label: string;
  tone: string;
} {
  switch (status) {
    case 'granted':
      return { label: 'Granted', tone: 'bg-emerald-100 text-emerald-800 border-emerald-300' };
    case 'permanently_denied':
      return { label: 'Blocked in Settings', tone: 'bg-rose-100 text-rose-800 border-rose-300' };
    case 'denied':
      return { label: 'Declined', tone: 'bg-amber-100 text-amber-800 border-amber-300' };
    case 'unsupported':
      return { label: 'Unavailable Here', tone: 'bg-slate-100 text-slate-600 border-slate-300' };
    default:
      return { label: 'Not Asked Yet', tone: 'bg-purple-50 text-purple-700 border-purple-200' };
  }
}

export const FirstLaunchPermissionModal: React.FC<FirstLaunchPermissionModalProps> = ({
  isOpen,
  onFinish
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [statuses, setStatuses] = useState<Record<string, PermissionStatusState>>({});
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const syncStatuses = useCallback(async () => {
    try {
      const snap = await checkAllPermissions();
      setStatuses(snap);
    } catch {}
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    syncStatuses();
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncStatuses();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [isOpen, syncStatuses]);

  if (!isOpen) return null;

  const currentStep = ONBOARDING_STEPS[stepIndex] || ONBOARDING_STEPS[0];
  const currentStatus: PermissionStatusState = statuses[currentStep.id] || 'prompt';
  const statusBadge = formatStepStatus(currentStatus);
  const StepIcon = currentStep.icon;
  const isLastStep = stepIndex >= ONBOARDING_STEPS.length - 1;

  const completeOnboarding = () => {
    localStorage.setItem('zuzu_first_launch_done', 'true');
    playHapticSound('switch');
    onFinish();
  };

  const advanceStep = () => {
    setFeedback(null);
    if (isLastStep) {
      completeOnboarding();
    } else {
      setStepIndex((prev) => prev + 1);
    }
  };

  const handleRequestCurrent = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setFeedback(null);
    playHapticSound('switch');

    try {
      if (currentStatus === 'permanently_denied') {
        openAndroidAppSettingsGuide();
        setFeedback('Opened App Settings. Enable permission, then return here.');
      } else {
        const res = await handlePermissionAction(currentStep.id);
        await syncStatuses();
        if (res.status === 'granted') {
          setFeedback(`${currentStep.title} enabled cleanly.`);
          setTimeout(() => {
            setIsBusy(false);
            advanceStep();
          }, 420);
          return;
        }
        setFeedback(res.message || 'You can enable this anytime in Settings > Permissions.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in select-none">
      <div className="bg-white/95 backdrop-blur-2xl border border-purple-200 rounded-3xl p-6 max-w-sm w-full shadow-2xl relative overflow-hidden text-slate-800">
        <div className="absolute -top-16 -right-16 w-40 h-40 bg-purple-300/30 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-16 -left-16 w-40 h-40 bg-blue-300/30 rounded-full blur-3xl pointer-events-none" />

        {/* Header */}
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <img
              src="/zuzu-logo.png"
              alt="Zuzu AI"
              className="w-9 h-9 rounded-xl object-cover border border-purple-200 shadow-xs"
            />
            <div>
              <div className="text-xs font-black text-slate-900 leading-tight">Zuzu AI Setup</div>
              <div className="text-[10px] font-semibold text-purple-600">
                Step {stepIndex + 1} of {ONBOARDING_STEPS.length}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={completeOnboarding}
            className="min-h-[36px] px-3 rounded-xl text-[11px] font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
          >
            Skip All
          </button>
        </div>

        {/* Step Progress Dots */}
        <div className="grid grid-cols-4 gap-1.5 mb-5">
          {ONBOARDING_STEPS.map((st, idx) => {
            const stGranted = statuses[st.id] === 'granted';
            const isActive = idx === stepIndex;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setStepIndex(idx);
                }}
                aria-label={`Go to ${st.title}`}
                className={`h-1.5 rounded-full transition-all ${
                  isActive
                    ? 'bg-purple-600'
                    : stGranted
                    ? 'bg-emerald-500'
                    : idx < stepIndex
                    ? 'bg-purple-200'
                    : 'bg-slate-200'
                }`}
              />
            );
          })}
        </div>

        {/* Active Step Card */}
        <div className="p-4 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <div
                className={`w-11 h-11 rounded-2xl border flex items-center justify-center flex-shrink-0 ${currentStep.accentClass}`}
              >
                <StepIcon className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {currentStep.requiredLabel}
                </div>
                <h3 className="text-base font-black text-slate-900 leading-snug">
                  {currentStep.title}
                </h3>
              </div>
            </div>

            <span
              className={`text-[10px] font-bold px-2.5 py-1 rounded-full border whitespace-nowrap ${statusBadge.tone}`}
            >
              {statusBadge.label}
            </span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            {currentStep.description}
          </p>

          {feedback && (
            <div className="p-2.5 rounded-xl bg-white border border-purple-200 text-[11px] text-slate-700 flex items-start gap-2">
              {currentStatus === 'granted' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-purple-600 flex-shrink-0 mt-0.5" />
              )}
              <span>{feedback}</span>
            </div>
          )}
        </div>

        {/* Privacy note */}
        <div className="mt-3.5 flex items-center justify-center gap-1.5 text-[10px] text-slate-500 font-medium">
          <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
          <span>Manage anytime inside Settings &gt; Permissions</span>
        </div>

        {/* Actions */}
        <div className="mt-5 flex flex-col gap-2">
          {currentStatus === 'granted' ? (
            <button
              type="button"
              onClick={advanceStep}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold text-xs shadow-md flex items-center justify-center gap-1.5 transition-all"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isLastStep ? 'Finish Setup' : 'Already Granted • Continue'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : currentStatus === 'unsupported' ? (
            <button
              type="button"
              onClick={advanceStep}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-bold text-xs shadow-md flex items-center justify-center gap-1.5 transition-all"
            >
              <span>{isLastStep ? 'Finish Setup' : 'Continue'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRequestCurrent}
              disabled={isBusy}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-blue-600 hover:opacity-95 disabled:opacity-60 text-white font-bold text-xs shadow-md shadow-purple-200 flex items-center justify-center gap-1.5 transition-all"
            >
              {isBusy ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : currentStatus === 'permanently_denied' ? (
                <ExternalLink className="w-4 h-4" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>
                {isBusy
                  ? 'Requesting...'
                  : currentStatus === 'permanently_denied'
                  ? 'Open App Settings'
                  : `Allow ${currentStep.title.replace(' Access', '')}`}
              </span>
            </button>
          )}

          {currentStatus !== 'granted' && currentStatus !== 'unsupported' && (
            <button
              type="button"
              onClick={advanceStep}
              className="w-full min-h-[44px] py-2 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs transition-colors"
            >
              {isLastStep ? 'Skip & Finish Setup' : 'Skip for Now'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
