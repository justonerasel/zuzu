import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Smartphone, ExternalLink, RefreshCw, Activity } from 'lucide-react';
import {
  AutomationStatus,
  getAutomationStatus,
  isAutomationAvailable,
  openAccessibilitySettings,
  openNotificationListenerSettings,
} from '../utils/automation';

const EMPTY: AutomationStatus = {
  accessibilityEnabled: false,
  accessibilityConnected: false,
  notificationListenerEnabled: false,
};

function StatusBadge({ on }: { on: boolean }) {
  return (
    <span
      className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
        on
          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
          : 'bg-slate-100 text-slate-600 border-slate-200'
      }`}
    >
      {on ? 'Active' : 'Off'}
    </span>
  );
}

export default function AutomationPanel() {
  const [status, setStatus] = useState<AutomationStatus>(EMPTY);
  const native = isAutomationAvailable();
  const [timing, setTiming] = useState<{
    model: string;
    firstMs: number;
    totalMs: number;
    search: boolean;
    skippedBackend: boolean;
    at: number;
  } | null>(null);

  const readTiming = useCallback(() => {
    try {
      const raw = localStorage.getItem('zuzu_last_chat_timing');
      setTiming(raw ? JSON.parse(raw) : null);
    } catch {
      setTiming(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    readTiming();
    setStatus(await getAutomationStatus());
  }, [readTiming]);

  useEffect(() => {
    refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  if (!native) {
    return (
      <div className="p-3.5 bg-white/90 border border-slate-200 rounded-2xl text-xs text-slate-600 flex items-center gap-2.5 shadow-xs">
        <div className="w-8 h-8 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center flex-shrink-0">
          <Smartphone className="w-4 h-4" />
        </div>
        <p className="text-[11px] leading-snug">
          Android Accessibility &amp; Notification Reader services activate inside the installed Android APK.
        </p>
      </div>
    );
  }

  return (
    <div className="p-4 bg-white/95 border border-teal-100 rounded-2xl shadow-xs space-y-3.5 text-slate-800">
      <div className="flex items-center justify-between">
        <div className="text-xs font-bold uppercase tracking-wider text-teal-900 flex items-center gap-1.5">
          <Smartphone className="w-4 h-4 text-teal-600" />
          <span>Device Control &amp; Reader Services</span>
        </div>
        <button
          type="button"
          onClick={refresh}
          className="min-h-[36px] px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold flex items-center gap-1 transition-colors"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Accessibility Service */}
      <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/80 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <span>Accessibility Control</span>
            <StatusBadge on={status.accessibilityConnected} />
          </div>
          <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
            Enables hands-free screen reading, scrolling, navigation, and voice tap actions.
          </p>
        </div>
        {!status.accessibilityConnected && (
          <button
            type="button"
            onClick={openAccessibilitySettings}
            className="min-h-[44px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-bold flex items-center gap-1.5 flex-shrink-0 transition-colors"
          >
            <span>Enable</span>
            <ExternalLink className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Notification Listener */}
      <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/80 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5 text-teal-600" />
            <span>Notification Reader</span>
            <StatusBadge on={status.notificationListenerEnabled} />
          </div>
          <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
            Allows Zuzu to read incoming alerts aloud when you ask.
          </p>
        </div>
        {!status.notificationListenerEnabled && (
          <button
            type="button"
            onClick={openNotificationListenerSettings}
            className="min-h-[44px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-bold flex items-center gap-1.5 flex-shrink-0 transition-colors"
          >
            <span>Enable</span>
            <ExternalLink className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Response Timing Snapshot */}
      <div className="border-t border-slate-100 pt-2.5 flex items-center justify-between gap-2 text-[10px] text-slate-500">
        <div className="flex items-center gap-1.5 font-medium">
          <Activity className="w-3.5 h-3.5 text-teal-600" />
          {timing ? (
            <span className="font-mono">
              Last reply: {timing.model || 'Gemini'} • {(timing.firstMs / 1000).toFixed(1)}s first / {(timing.totalMs / 1000).toFixed(1)}s total
            </span>
          ) : (
            <span>Ask a question in Chat to inspect response latency.</span>
          )}
        </div>
      </div>
    </div>
  );
}
