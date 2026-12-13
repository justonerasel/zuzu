import React, { useState } from 'react';
import { PhoneCall, MessageSquare, Youtube, Check, X, AlertCircle } from 'lucide-react';
import { PendingPhoneAction, executeConfirmedPhoneAction } from '../utils/actionSystem';

interface SmartActionBannerProps {
  action: PendingPhoneAction | null;
  onDismiss: () => void;
  onExecuted?: (statusMessage: string) => void;
}

export const SmartActionBanner: React.FC<SmartActionBannerProps> = ({
  action,
  onDismiss,
  onExecuted
}) => {
  const [isRunning, setIsRunning] = useState(false);

  if (!action) return null;

  const Icon =
    action.kind === 'call_phone'
      ? PhoneCall
      : action.kind === 'youtube_play'
      ? Youtube
      : MessageSquare;

  const titleLabel =
    action.kind === 'call_phone'
      ? action.isBengali
        ? 'কল নিশ্চিত করুন'
        : 'Confirm Phone Call'
      : action.kind === 'youtube_play'
      ? action.isBengali
        ? 'ইউটিউব খুলুন'
        : 'Confirm YouTube Search'
      : action.isBengali
      ? `${action.app.toUpperCase()} মেসেজ ড্রাফট`
      : `Confirm ${action.app.toUpperCase()} Draft`;

  const confirmButtonLabel =
    action.kind === 'call_phone'
      ? action.isBengali
        ? 'ডায়ালার খুলুন'
        : 'Confirm Call'
      : action.kind === 'youtube_play'
      ? action.isBengali
        ? 'ইউটিউব খুলুন'
        : 'Open YouTube'
      : action.isBengali
      ? 'ড্রাফট খুলুন'
      : 'Confirm & Open';

  const accentClasses =
    action.kind === 'call_phone'
      ? 'border-emerald-200 bg-emerald-50/95 text-emerald-900'
      : action.kind === 'youtube_play'
      ? 'border-rose-200 bg-rose-50/95 text-rose-900'
      : 'border-indigo-200 bg-indigo-50/95 text-indigo-900';

  const buttonClasses =
    action.kind === 'call_phone'
      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
      : action.kind === 'youtube_play'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : 'bg-indigo-600 hover:bg-indigo-700 text-white';

  const handleConfirm = async () => {
    if (isRunning) return;
    setIsRunning(true);
    try {
      const outcome = await executeConfirmedPhoneAction(action);
      onExecuted?.(outcome.message);
      onDismiss();
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div
      className={`mx-3 my-2 rounded-2xl border p-3 shadow-sm backdrop-blur-md transition-all ${accentClasses}`}
      role="region"
      aria-label={titleLabel}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/80 shadow-xs">
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-bold uppercase tracking-wider opacity-80">
            {titleLabel}
          </div>
          <div className="mt-0.5 text-xs font-semibold leading-snug break-words">
            {action.summaryText}
          </div>
          {action.kind === 'send_message' && action.limitationNote && (
            <div className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-white/70 px-2 py-1 text-[10px] leading-relaxed text-slate-700">
              <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
              <span>{action.limitationNote}</span>
            </div>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onDismiss}
          disabled={isRunning}
          className="inline-flex items-center gap-1 rounded-xl border border-slate-300/80 bg-white/90 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-white transition-colors"
        >
          <X className="h-3.5 w-3.5" />
          <span>{action.isBengali ? 'বাতিল' : 'Cancel'}</span>
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={isRunning}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[11px] font-bold shadow-xs transition-colors disabled:opacity-60 ${buttonClasses}`}
        >
          <Check className="h-3.5 w-3.5" />
          <span>{isRunning ? '...' : confirmButtonLabel}</span>
        </button>
      </div>
    </div>
  );
};
