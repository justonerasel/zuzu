import { Capacitor, registerPlugin } from '@capacitor/core';
import { APP_VERSION, APP_VERSION_CODE } from './apiConfig';
import { BUILD_NUMBER } from './buildInfo';

/** Official GitHub repository publishing Zuzu AI APK releases and version.json manifest. */
export const UPDATE_REPO = 'justonerasel/zuzu';
export const UPDATE_APK_NAME = 'Zuzu-AI.apk';
export const UPDATE_MANIFEST_NAME = 'version.json';
export const UPDATE_MANIFEST_URL = `https://github.com/${UPDATE_REPO}/releases/latest/download/${UPDATE_MANIFEST_NAME}`;
export const UPDATE_RAW_MANIFEST_URL = `https://raw.githubusercontent.com/${UPDATE_REPO}/main/${UPDATE_MANIFEST_NAME}`;
export const UPDATE_CHECK_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const UPDATE_RELEASES_PAGE = `https://github.com/${UPDATE_REPO}/releases`;

export interface AppUpdateInfo {
  version: string;
  build: number;
  tag: string;
  title: string;
  sizeBytes: number;
  sha256: string;
  publishedAt: string;
  notes: string;
  apkUrl: string;
  releaseUrl: string;
  installedVersion: string;
  installedBuild: number;
  isNewer: boolean;
}

export interface UpdateInstallInfo {
  versionName: string;
  versionCode: number;
  canInstall: boolean;
}

export interface UpdateProgress {
  downloaded: number;
  total: number;
  percent: number;
}

export interface UpdateDone {
  ok: boolean;
  error: string;
  needsPermission: boolean;
}

export interface UpdateCheckResult {
  status: 'update_available' | 'up_to_date' | 'unavailable';
  update: AppUpdateInfo | null;
  installedVersion: string;
  installedBuild: number;
  error?: string;
}

const ZuzuUpdate: any =
  typeof window !== 'undefined' ? registerPlugin<any>('ZuzuUpdate') : null;

export function isUpdateInstallSupported(): boolean {
  try {
    return Capacitor.isNativePlatform() && Boolean(ZuzuUpdate?.downloadAndInstall);
  } catch {
    return false;
  }
}

export function installedBuildNumber(): number {
  return BUILD_NUMBER > 0 ? BUILD_NUMBER : APP_VERSION_CODE;
}

export function installedVersionLabel(): string {
  return APP_VERSION;
}

export function parseSemverFromText(raw: string): string {
  const match = /v?(\d+\.\d+(?:\.\d+)?)/i.exec(raw || '');
  return match ? match[1] : '';
}

export function parseBuildFromTag(tag: string, name = ''): number {
  const buildKeyword = /(?:build|b)[-_\s]*(\d+)/i.exec(`${tag} ${name}`);
  if (buildKeyword) return parseInt(buildKeyword[1], 10);
  const tailNum = /(\d+)\s*$/.exec(tag || '');
  if (tailNum) return parseInt(tailNum[1], 10);
  return 0;
}

export function compareSemver(a: string, b: string): number {
  const pa = (a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = (b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function isHttpsReleaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizeReleaseNotes(rawBody: string): string {
  const cleaned = String(rawBody || '')
    .replace(/sha-?256:?\s*`?[0-9a-f]{64}`?/gi, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return 'Bug fixes and stability improvements.';
  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 6);
  return lines.join('\n');
}

/**
 * Parses an official Zuzu version.json manifest payload containing versionCode, versionName,
 * permanent HTTPS apkUrl, optional sha256/sizeBytes/publishedAt, and short changelog.
 */
export function parseVersionManifestPayload(
  data: any,
  installedVersion = APP_VERSION,
  installedBuild = installedBuildNumber()
): AppUpdateInfo | null {
  if (!data || typeof data !== 'object') return null;

  const rawCode = Number(data.versionCode ?? data.build ?? 0);
  const versionCode = Number.isFinite(rawCode) && rawCode > 0 ? Math.floor(rawCode) : 0;
  const rawName = String(data.versionName ?? data.version ?? '').trim();
  const versionName = parseSemverFromText(rawName) || rawName.replace(/^v/i, '');
  const apkUrl = String(data.apkUrl ?? data.downloadUrl ?? '').trim();

  if (!versionName && versionCode === 0) return null;
  if (!apkUrl || !isHttpsReleaseUrl(apkUrl)) return null;

  const rawChangelog = Array.isArray(data.changelog)
    ? data.changelog.map((item: any) => String(item || '').trim()).filter(Boolean).join('\n')
    : String(data.changelog ?? data.notes ?? '');

  const sha256 = String(data.sha256 || '').replace(/^sha256:/i, '').trim().toLowerCase();
  const validSha256 = /^[0-9a-f]{64}$/.test(sha256) ? sha256 : '';
  const sizeBytes = Number(data.sizeBytes ?? data.size ?? 0);
  const releaseUrl = String(data.releaseUrl || UPDATE_RELEASES_PAGE).trim();

  const buildNewer = versionCode > 0 && installedBuild > 0 && versionCode > installedBuild;
  const semverNewer = Boolean(versionName && compareSemver(versionName, installedVersion) > 0);
  const isNewer = buildNewer || (versionCode === 0 && semverNewer) || (semverNewer && versionCode >= installedBuild);

  return {
    version: versionName || installedVersion,
    build: versionCode || installedBuild,
    tag: `v${versionName || installedVersion}`,
    title: String(data.title || `Zuzu AI v${versionName || installedVersion}`),
    sizeBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0,
    sha256: validSha256,
    publishedAt: String(data.publishedAt || ''),
    notes: sanitizeReleaseNotes(rawChangelog),
    apkUrl,
    releaseUrl: isHttpsReleaseUrl(releaseUrl) ? releaseUrl : UPDATE_RELEASES_PAGE,
    installedVersion,
    installedBuild,
    isNewer
  };
}

export function parseGitHubReleasePayload(
  data: any,
  installedVersion = APP_VERSION,
  installedBuild = installedBuildNumber()
): AppUpdateInfo | null {
  if (!data || typeof data !== 'object') return null;

  const assets = Array.isArray(data.assets) ? data.assets : [];
  const asset =
    assets.find((a: any) => a?.name === UPDATE_APK_NAME) ||
    assets.find((a: any) => String(a?.name || '').toLowerCase().endsWith('.apk'));

  const apkUrl = String(asset?.browser_download_url || '').trim();
  if (apkUrl && !isHttpsReleaseUrl(apkUrl)) {
    return null;
  }

  const tag = String(data.tag_name || '').trim();
  const title = String(data.name || '').trim();
  const version = parseSemverFromText(tag) || parseSemverFromText(title) || tag.replace(/^v/i, '');
  const build = parseBuildFromTag(tag, title);
  const body = String(data.body || '');

  const shaFromDigest = String(asset?.digest || '').replace(/^sha256:/i, '').trim();
  const shaFromBody = /sha-?256:?\s*`?([0-9a-f]{64})/i.exec(body)?.[1] || '';
  const sha256 = (shaFromDigest || shaFromBody).toLowerCase();

  const semverNewer = Boolean(version && compareSemver(version, installedVersion) > 0);
  const buildNewer = Boolean(build > 0 && installedBuild > 0 && build > installedBuild);
  const isNewer = Boolean(apkUrl) && (buildNewer || semverNewer);

  return {
    version: version || installedVersion,
    build: build || installedBuild,
    tag: tag || `v${version || installedVersion}`,
    title: title || `Zuzu AI v${version || installedVersion}`,
    sizeBytes: Number(asset?.size || 0),
    sha256,
    publishedAt: String(data.published_at || ''),
    notes: sanitizeReleaseNotes(body),
    apkUrl,
    releaseUrl: String(data.html_url || UPDATE_RELEASES_PAGE),
    installedVersion,
    installedBuild,
    isNewer
  };
}

export async function getInstallInfo(): Promise<UpdateInstallInfo | null> {
  if (!isUpdateInstallSupported()) return null;
  try {
    return await ZuzuUpdate.getInstallInfo();
  } catch {
    return null;
  }
}

async function fetchJsonWithSignal(url: string, signal: AbortSignal, accept?: string): Promise<any | null> {
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: accept ? { Accept: accept } : undefined,
      signal
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Checks official permanent distribution sources in priority order (never temporary Actions Artifacts):
 * 1. GitHub Releases latest `version.json` manifest
 * 2. Official GitHub Releases REST API (`/releases/latest`)
 * 3. Repository `main` branch `version.json` manifest
 */
export async function checkForAppUpdateDetailed(signal?: AbortSignal): Promise<UpdateCheckResult> {
  const nativeInfo = await getInstallInfo();
  const installedVersion = nativeInfo?.versionName?.trim() || APP_VERSION;
  const installedBuild =
    nativeInfo?.versionCode && nativeInfo.versionCode > 0
      ? nativeInfo.versionCode
      : installedBuildNumber();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    // 1. Permanent GitHub Release version.json manifest
    const releaseManifest = await fetchJsonWithSignal(UPDATE_MANIFEST_URL, controller.signal);
    const fromReleaseManifest = releaseManifest
      ? parseVersionManifestPayload(releaseManifest, installedVersion, installedBuild)
      : null;
    if (fromReleaseManifest) {
      return {
        status: fromReleaseManifest.isNewer ? 'update_available' : 'up_to_date',
        update: fromReleaseManifest.isNewer ? fromReleaseManifest : null,
        installedVersion,
        installedBuild
      };
    }

    // 2. Official GitHub Releases REST API
    const releaseApi = await fetchJsonWithSignal(
      UPDATE_CHECK_URL,
      controller.signal,
      'application/vnd.github+json'
    );
    const fromReleaseApi = releaseApi
      ? parseGitHubReleasePayload(releaseApi, installedVersion, installedBuild)
      : null;
    if (fromReleaseApi) {
      return {
        status: fromReleaseApi.isNewer ? 'update_available' : 'up_to_date',
        update: fromReleaseApi.isNewer ? fromReleaseApi : null,
        installedVersion,
        installedBuild
      };
    }

    // 3. Repo-root version.json manifest fallback
    const rawManifest = await fetchJsonWithSignal(UPDATE_RAW_MANIFEST_URL, controller.signal);
    const fromRawManifest = rawManifest
      ? parseVersionManifestPayload(rawManifest, installedVersion, installedBuild)
      : null;
    if (fromRawManifest) {
      return {
        status: fromRawManifest.isNewer ? 'update_available' : 'up_to_date',
        update: fromRawManifest.isNewer ? fromRawManifest : null,
        installedVersion,
        installedBuild
      };
    }

    return {
      status: 'unavailable',
      update: null,
      installedVersion,
      installedBuild,
      error: 'No published GitHub Release or version manifest found yet.'
    };
  } catch {
    return {
      status: 'unavailable',
      update: null,
      installedVersion,
      installedBuild,
      error: 'Unable to reach official release server.'
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function checkForAppUpdate(signal?: AbortSignal): Promise<AppUpdateInfo | null> {
  const res = await checkForAppUpdateDetailed(signal);
  return res.status === 'update_available' ? res.update : null;
}

export async function startUpdateDownload(info: AppUpdateInfo): Promise<void> {
  if (!isUpdateInstallSupported()) {
    throw new Error('Direct APK installation is only available in the Android app.');
  }
  if (!isHttpsReleaseUrl(info.apkUrl)) {
    throw new Error('Update download must use a verified HTTPS URL.');
  }
  await ZuzuUpdate.downloadAndInstall({ url: info.apkUrl, sha256: info.sha256 });
}

export async function cancelUpdateDownload(): Promise<void> {
  try {
    await ZuzuUpdate?.cancelDownload?.();
  } catch {}
}

export async function openInstallPermissionSettings(): Promise<void> {
  try {
    await ZuzuUpdate?.openInstallPermissionSettings?.();
  } catch {}
}

export async function installDownloadedUpdate(): Promise<{ started: boolean; needsPermission?: boolean }> {
  try {
    return await ZuzuUpdate.installDownloaded();
  } catch {
    return { started: false };
  }
}

export async function onUpdateProgress(cb: (p: UpdateProgress) => void): Promise<() => void> {
  if (!isUpdateInstallSupported()) return () => {};
  const handle = await ZuzuUpdate.addListener('updateProgress', cb);
  return () => handle?.remove?.();
}

export async function onUpdateDone(cb: (d: UpdateDone) => void): Promise<() => void> {
  if (!isUpdateInstallSupported()) return () => {};
  const handle = await ZuzuUpdate.addListener('updateDone', cb);
  return () => handle?.remove?.();
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

export function formatReleaseDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
