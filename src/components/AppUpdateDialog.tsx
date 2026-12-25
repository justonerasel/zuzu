import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Download,
  HardDrive,
  ShieldCheck,
  Sparkles,
  Tag,
  X
} from 'lucide-react';
import {
  AppUpdateInfo,
  cancelUpdateDownload,
  checkForAppUpdateDetailed,
  formatBytes,
  formatReleaseDate,
  getInstallInfo,
  installDownloadedUpdate,
  installedBuildNumber,
  installedVersionLabel,
  isUpdateInstallSupported,
  onUpdateDone,
  onUpdateProgress,
  openInstallPermissionSettings,
  startUpdateDownload
} from '../utils/appUpdate';

type Phase = 'ready' | 'downloading' | 'installing' | 'permission' | 'error';

const CHECK_GAP_MS = 6 * 60 * 60 * 1000;

/**
 * In-app Update Available popup for Zuzu AI.
 * Checks official GitHub Releases, verifies SHA-256 integrity, shows real download progress,
 * and launches the standard Android user-confirmed installer (never silent install).
 */
export const AppUpdateDialog: React.FC = () => {
  const [info, setInfo] = useState<AppUpdateInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('ready');
  const [percent, setPercent] = useState(0);
  const [downloaded, setDownloaded] = useState(0);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [installedVersion, setInstalledVersion] = useState(() => installedVersionLabel());
  const [installedBuild, setInstalledBuild] = useState(() => installedBuildNumber());
  const lastCheckRef = useRef(0);
  const dismissedBuildRef = useRef<string>('');
  const phaseRef = useRef<Phase>('ready');
  phaseRef.current = phase;

  const canInstallNative = isUpdateInstallSupported();

  const runCheck = useCallback(async (force: boolean) => {
    if (phaseRef.current === 'downloading' || phaseRef.current === 'installing') return;
    const now = Date.now();
    if (!force && now - lastCheckRef.current < CHECK_GAP_MS) return;
    lastCheckRef.current = now;

    const result = await checkForAppUpdateDetailed();
    setInstalledVersion(result.installedVersion);
    setInstalledBuild(result.installedBuild);

    if (result.status !== 'update_available' || !result.update) {
      if (force) {
        window.dispatchEvent(
          new CustomEvent('zuzu-update-check-result', { detail: result })
        );
      }
      return;
    }

    const updateKey = `${result.update.version}:${result.update.build}`;
    if (!force && dismissedBuildRef.current === updateKey) return;

    setInfo(result.update);
    setPhase('ready');
    setError('');
    setPercent(0);
    setDownloaded(0);
    setTotal(result.update.sizeBytes || 0);
    setOpen(true);
    if (force) {
      window.dispatchEvent(
        new CustomEvent('zuzu-update-check-result', { detail: result })
      );
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void getInstallInfo().then((ii) => {
      if (alive && ii) {
        if (ii.versionName) setInstalledVersion(ii.versionName);
        if (ii.versionCode > 0) setInstalledBuild(ii.versionCode);
      }
    });

    const first = canInstallNative ? setTimeout(() => void runCheck(false), 3500) : null;
    const onVisible = () => {
      if (canInstallNative && document.visibilityState === 'visible') {
        void runCheck(false);
      }
    };
    const onManual = () => void runCheck(true);
    const onOpenWithInfo = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail as AppUpdateInfo | undefined;
      if (detail?.version) {
        setInfo(detail);
        setPhase('ready');
        setError('');
        setPercent(0);
        setDownloaded(0);
        setTotal(detail.sizeBytes || 0);
        setOpen(true);
      }
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('zuzu-check-update', onManual);
    window.addEventListener('zuzu-show-update-dialog', onOpenWithInfo);

    let offProgress: (() => void) | null = null;
    let offDone: (() => void) | null = null;
    void onUpdateProgress((p) => {
      setDownloaded(p.downloaded);
      setTotal(p.total);
      setPercent(p.percent);
    }).then((off) => {
      if (alive) offProgress = off;
      else off();
    });

    void onUpdateDone((d) => {
      if (d.ok && d.needsPermission) {
        setPhase('permission');
      } else if (d.ok) {
        setPhase('installing');
      } else if (d.error === 'cancelled') {
        setPhase('ready');
      } else {
        setError(d.error || 'Download failed. Please try again.');
        setPhase('error');
      }
    }).then((off) => {
      if (alive) offDone = off;
      else off();
    });

    return () => {
      alive = false;
      if (first) clearTimeout(first);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('zuzu-check-update', onManual);
      window.removeEventListener('zuzu-show-update-dialog', onOpenWithInfo);
      offProgress?.();
      offDone?.();
    };
  }, [canInstallNative, runCheck]);

  if (!open || !info) return null;

  const startDownload = async () => {
    setError('');
    setPercent(0);
    setDownloaded(0);
    setTotal(info.sizeBytes || 0);
    if (!canInstallNative) {
      setError('Direct APK installation runs inside the Zuzu AI Android app.');
      setPhase('error');
      return;
    }
    setPhase('downloading');
    try {
      await startUpdateDownload(info);
    } catch (e: any) {
      setError(e?.message || 'Could not start download.');
      setPhase('error');
    }
  };

  const handleLater = () => {
    dismissedBuildRef.current = `${info.version}:${info.build}`;
    setOpen(false);
  };

  const allowAndInstall = async () => {
    await openInstallPermissionSettings();
    const onBack = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onBack);
        void installDownloadedUpdate().then((res) => {
          if (res.started) setPhase('installing');
        });
      }
    };
    document.addEventListener('visibilitychange', onBack);
  };

  const shownTotal = total || info.sizeBytes || 0;
  const noteLines = info.notes
    .split('\n')
    .map((line) => line.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 5);

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Update Available"
    >
      <div className="w-full max-w-sm rounded-3xl bg-white border border-purple-200/90 shadow-2xl shadow-purple-950/25 overflow-hidden">
        {/* Top Accent Header */}
        <div className="bg-gradient-to-br from-purple-600 via-violet-600 to-indigo-600 px-5 pt-5 pb-4 text-white relative">
          {phase !== 'downloading' && (
            <button
              type="button"
              onClick={handleLater}
              aria-label="Close update dialog"
              className="absolute top-3.5 right-3.5 p-1.5 rounded-full bg-white/15 hover:bg-white/25 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <div className="flex items-center gap-3">
            <img
              src="/zuzu-logo.png"
              alt="Zuzu AI"
              className="w-11 h-11 rounded-2xl object-cover ring-2 ring-white/40 shadow-md flex-shrink-0"
            />
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-purple-100">
                <Sparkles className="w-3 h-3" />
                <span>Update Available</span>
              </div>
              <h2 className="text-lg font-black tracking-tight leading-tight truncate">
                Zuzu AI v{info.version}
              </h2>
            </div>
          </div>
        </div>

        {/* Details Body */}
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-2xl bg-purple-50 border border-purple-100 p-2.5">
              <div className="text-[10px] font-bold text-purple-700 uppercase">Latest</div>
              <div className="font-black text-slate-900 mt-0.5 font-mono">
                v{info.version}
              </div>
              <div className="text-[10px] text-slate-500 font-mono">
                Build {info.build}
              </div>
            </div>
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-2.5">
              <div className="text-[10px] font-bold text-slate-500 uppercase">Installed</div>
              <div className="font-bold text-slate-800 mt-0.5 font-mono">
                v{installedVersion}
              </div>
              <div className="text-[10px] text-slate-500 font-mono">
                Build {installedBuild}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-600 bg-slate-50/80 border border-slate-100 rounded-xl px-3 py-2">
            <span className="flex items-center gap-1.5 font-medium">
              <HardDrive className="w-3.5 h-3.5 text-purple-600" />
              <span>{info.sizeBytes > 0 ? formatBytes(info.sizeBytes) : 'Size unavailable'}</span>
            </span>
            <span className="flex items-center gap-1.5 font-medium">
              <Calendar className="w-3.5 h-3.5 text-purple-600" />
              <span>{formatReleaseDate(info.publishedAt)}</span>
            </span>
          </div>

          {/* Short Update Description */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
              <Tag className="w-3.5 h-3.5 text-purple-600" />
              <span>What&apos;s New</span>
            </div>
            <ul className="space-y-1 text-xs text-slate-600 max-h-28 overflow-y-auto pr-1">
              {noteLines.map((line, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-purple-500 mt-1.5 flex-shrink-0" />
                  <span className="leading-snug">{line}</span>
                </li>
              ))}
            </ul>
          </div>

          {info.sha256 && (
            <div className="flex items-center gap-1.5 text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-xl px-2.5 py-1.5 font-medium">
              <ShieldCheck className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">SHA-256 verification enabled</span>
            </div>
          )}

          {/* Download Progress */}
          {phase === 'downloading' && (
            <div className="space-y-1.5">
              <div className="h-2.5 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-purple-600 to-indigo-600 transition-all duration-200"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-600 font-mono">
                <span>Downloading...</span>
                <span>
                  {percent}% {shownTotal > 0 ? `(${formatBytes(downloaded)} / ${formatBytes(shownTotal)})` : ''}
                </span>
              </div>
            </div>
          )}

          {phase === 'installing' && (
            <div className="flex items-start gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-3 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
              <span>Download verified. Android installer opened — tap Update to finish.</span>
            </div>
          )}

          {phase === 'permission' && (
            <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
              <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
              <span>Allow &ldquo;Install unknown apps&rdquo; for Zuzu AI to continue with the Android installer.</span>
            </div>
          )}

          {phase === 'error' && error && (
            <div className="flex items-start gap-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl p-3">
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Actions */}
          <div className="space-y-2 pt-1">
            {(phase === 'ready' || phase === 'error') && (
              <button
                type="button"
                onClick={startDownload}
                className="w-full py-3 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-bold text-sm shadow-lg shadow-purple-600/25 flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
              >
                <Download className="w-4 h-4" />
                <span>{phase === 'error' ? 'Retry Update' : 'Update Now'}</span>
              </button>
            )}

            {phase === 'downloading' && (
              <button
                type="button"
                onClick={() => void cancelUpdateDownload()}
                className="w-full py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm transition-all"
              >
                Cancel Download
              </button>
            )}

            {phase === 'permission' && (
              <button
                type="button"
                onClick={allowAndInstall}
                className="w-full py-3 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 text-white font-bold text-sm shadow-md active:scale-[0.99] transition-all"
              >
                Allow &amp; Install
              </button>
            )}

            {phase !== 'downloading' && (
              <button
                type="button"
                onClick={handleLater}
                className="w-full py-2.5 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 font-semibold text-xs transition-all"
              >
                Later
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AppUpdateDialog;
