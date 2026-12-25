import React, { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  X,
  History,
  AlertCircle,
  Download
} from 'lucide-react';
import { playHapticSound } from '../utils/audio';
import { apiFetch, APP_VERSION, APP_VERSION_CODE } from '../utils/apiConfig';
import {
  AppUpdateInfo,
  checkForAppUpdateDetailed,
  getInstallInfo,
  installedBuildNumber,
  installedVersionLabel,
  isUpdateInstallSupported,
  UPDATE_RELEASES_PAGE
} from '../utils/appUpdate';
import {
  ChangelogRecord,
  getSortedChangelog
} from '../data/changelog';
import type { ForceUpdatePayload } from './ForceUpdateOverlay';

interface UpdatesViewProps {
  onForceUpdateTriggered?: (payload: ForceUpdatePayload) => void;
}

type StatusTone = 'info' | 'success' | 'warning';

function getReleaseBulletList(release: ChangelogRecord): string[] {
  return [
    ...release.newFeatures,
    ...release.bugFixes,
    ...release.improvements
  ]
    .map((item) => item.trim())
    .filter(Boolean);
}

export const UpdatesView: React.FC<UpdatesViewProps> = ({ onForceUpdateTriggered: _onForceUpdateTriggered }) => {
  const [isChecking, setIsChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusTone, setStatusTone] = useState<StatusTone>('info');
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [installedVersion, setInstalledVersion] = useState<string>(() => installedVersionLabel() || APP_VERSION);
  const [installedBuild, setInstalledBuild] = useState<number>(() => installedBuildNumber() || APP_VERSION_CODE);
  const [changelogHistory, setChangelogHistory] = useState<ChangelogRecord[]>(() =>
    getSortedChangelog()
  );
  const [isLoadingChangelog, setIsLoadingChangelog] = useState(false);

  const canInstallNative = isUpdateInstallSupported();
  const sortedReleases = getSortedChangelog(changelogHistory);

  const fetchDynamicUpdates = useCallback(async () => {
    setIsLoadingChangelog(true);
    try {
      const res = await apiFetch('/api/system/updates', {}, 8000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.history) && data.history.length > 0) {
          setChangelogHistory(getSortedChangelog(data.history));
        }
      }
    } catch {
      // Keep bundled changelog fallback cleanly when offline
    } finally {
      setIsLoadingChangelog(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void fetchDynamicUpdates();
    void getInstallInfo().then((ii) => {
      if (!alive || !ii) return;
      if (ii.versionName) setInstalledVersion(ii.versionName);
      if (ii.versionCode > 0) setInstalledBuild(ii.versionCode);
    });
    return () => {
      alive = false;
    };
  }, [fetchDynamicUpdates]);

  const handleOpenUpdateDialog = (info: AppUpdateInfo) => {
    playHapticSound('switch');
    window.dispatchEvent(new CustomEvent('zuzu-show-update-dialog', { detail: info }));
  };

  const handleCheckStatus = async () => {
    if (isChecking) return;
    setIsChecking(true);
    setStatusMessage(null);
    playHapticSound('switch');

    try {
      const [result] = await Promise.all([
        checkForAppUpdateDetailed(),
        fetchDynamicUpdates()
      ]);

      setInstalledVersion(result.installedVersion);
      setInstalledBuild(result.installedBuild);

      if (result.status === 'update_available' && result.update) {
        setAvailableUpdate(result.update);
        setStatusTone('info');
        setStatusMessage(
          `Update available: v${result.update.version} (Build ${result.update.build}).`
        );
        window.dispatchEvent(
          new CustomEvent('zuzu-show-update-dialog', { detail: result.update })
        );
        playHapticSound('message_sent');
      } else if (result.status === 'up_to_date') {
        setAvailableUpdate(null);
        setStatusTone('success');
        setStatusMessage(
          `Zuzu AI is up to date on v${result.installedVersion} (Build ${result.installedBuild}).`
        );
        playHapticSound('listen_stop');
      } else {
        setAvailableUpdate(null);
        setStatusTone('warning');
        setStatusMessage(
          result.error || 'Could not reach the official release server right now.'
        );
        playHapticSound('listen_stop');
      }
    } catch {
      setAvailableUpdate(null);
      setStatusTone('warning');
      setStatusMessage('Unable to check for updates right now. Please try again later.');
      playHapticSound('listen_stop');
    } finally {
      setIsChecking(false);
    }
  };

  const bannerClasses =
    statusTone === 'success'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
      : statusTone === 'warning'
        ? 'bg-amber-50 border-amber-200 text-amber-950'
        : 'bg-purple-50 border-purple-200 text-purple-950';

  const bannerIconClasses =
    statusTone === 'success'
      ? 'text-emerald-600'
      : statusTone === 'warning'
        ? 'text-amber-600'
        : 'text-purple-600';

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 pb-8 select-none">
      {/* Header & Real Update Check Card */}
      <div className="rounded-3xl bg-white/85 backdrop-blur-xl border border-white/90 p-5 shadow-lg shadow-purple-900/5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/zuzu-logo.png"
              alt="Zuzu AI"
              className="w-12 h-12 rounded-2xl object-cover shadow-md border border-purple-200 flex-shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-lg font-black text-slate-800 tracking-tight truncate">
                App Updates
              </h1>
              <p className="text-xs text-slate-500 font-mono truncate">
                Installed: v{installedVersion} (Build {installedBuild})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCheckStatus}
            disabled={isChecking}
            className="px-3.5 py-2.5 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white shadow-md shadow-purple-600/25 transition-all flex items-center gap-1.5 text-xs font-bold active:scale-95 disabled:opacity-50 flex-shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isChecking || isLoadingChangelog ? 'animate-spin' : ''}`} />
            <span>{isChecking ? 'Checking...' : 'Check Updates'}</span>
          </button>
        </div>

        {statusMessage && (
          <div className={`p-3 rounded-2xl border text-xs flex items-center justify-between gap-2 ${bannerClasses}`}>
            <div className="flex items-center gap-2 min-w-0">
              {statusTone === 'warning' ? (
                <AlertCircle className={`w-4 h-4 flex-shrink-0 ${bannerIconClasses}`} />
              ) : (
                <CheckCircle2 className={`w-4 h-4 flex-shrink-0 ${bannerIconClasses}`} />
              )}
              <span className="font-medium leading-snug">{statusMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="opacity-60 hover:opacity-100 flex-shrink-0"
              aria-label="Dismiss status message"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {availableUpdate && (
          <button
            type="button"
            onClick={() => handleOpenUpdateDialog(availableUpdate)}
            className="w-full py-2.5 px-4 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white text-xs font-bold shadow-md flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
          >
            <Download className="w-4 h-4" />
            <span>View Update v{availableUpdate.version} (Build {availableUpdate.build})</span>
          </button>
        )}

        <div className="flex items-start gap-2 text-[11px] text-slate-500 pt-0.5">
          <ShieldCheck className="w-3.5 h-3.5 text-purple-600 flex-shrink-0 mt-0.5" />
          <span>
            {canInstallNative
              ? 'Official signed APKs are verified via SHA-256 and opened in the standard Android installer.'
              : 'Direct APK updates run inside the Android app. Web preview checks official releases read-only.'}{' '}
            <a
              href={UPDATE_RELEASES_PAGE}
              target="_blank"
              rel="noopener noreferrer"
              className="text-purple-700 font-semibold hover:underline"
            >
              Releases
            </a>
          </span>
        </div>
      </div>

      {/* Simple Update Changelog: Version Number + Short List of Changes & Bug Fixes */}
      <div className="rounded-3xl bg-white/85 backdrop-blur-xl border border-purple-100 p-5 shadow-sm space-y-3 text-slate-800">
        <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800 uppercase tracking-wider">
          <History className="w-4 h-4 text-purple-600" />
          <span>Changelog</span>
        </div>

        <div className="space-y-3">
          {sortedReleases.map((release, index) => {
            const items = getReleaseBulletList(release);
            return (
              <div
                key={release.id}
                className={`rounded-2xl p-4 border space-y-2 ${
                  index === 0
                    ? 'bg-purple-50/60 border-purple-200/80'
                    : 'bg-white/90 border-slate-200/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-black font-mono text-slate-900">
                    v{release.version}
                  </h2>
                  {index === 0 && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-600 text-white">
                      Latest
                    </span>
                  )}
                </div>

                <ul className="space-y-1.5">
                  {items.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-xs text-slate-700 leading-snug">
                      <span className="w-1.5 h-1.5 rounded-full bg-purple-500 mt-1.5 flex-shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
