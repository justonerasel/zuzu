import { getNativeZuzuPlugin } from './permission';

export type ScreenShareSource = 'native' | 'web' | null;

export interface ScreenShareSnapshot {
  isSharing: boolean;
  source: ScreenShareSource;
  latestFrameBase64: string | null;
  width: number;
  height: number;
  lastUpdatedAt: number | null;
  error: string | null;
}

const snapshot: ScreenShareSnapshot = {
  isSharing: false,
  source: null,
  latestFrameBase64: null,
  width: 0,
  height: 0,
  lastUpdatedAt: null,
  error: null
};

type Listener = (state: ScreenShareSnapshot) => void;
const listeners = new Set<Listener>();

let nativePollTimer: ReturnType<typeof setInterval> | null = null;
let nativeListenerHandle: { remove?: () => Promise<void> | void } | null = null;
let webStream: MediaStream | null = null;
let webVideoEl: HTMLVideoElement | null = null;
let webCanvasEl: HTMLCanvasElement | null = null;
let webPollTimer: ReturnType<typeof setInterval> | null = null;

function emitSnapshot() {
  const copy: ScreenShareSnapshot = { ...snapshot };
  listeners.forEach((cb) => {
    try {
      cb(copy);
    } catch {}
  });
}

export function getScreenShareSnapshot(): ScreenShareSnapshot {
  return { ...snapshot };
}

export function isScreenShareActive(): boolean {
  return snapshot.isSharing;
}

export function subscribeScreenShare(listener: Listener): () => void {
  listeners.add(listener);
  try {
    listener({ ...snapshot });
  } catch {}
  return () => {
    listeners.delete(listener);
  };
}

function clearNativeWatchers() {
  if (nativePollTimer) {
    clearInterval(nativePollTimer);
    nativePollTimer = null;
  }
  if (nativeListenerHandle?.remove) {
    try {
      void nativeListenerHandle.remove();
    } catch {}
  }
  nativeListenerHandle = null;
}

function clearWebCapture() {
  if (webPollTimer) {
    clearInterval(webPollTimer);
    webPollTimer = null;
  }
  if (webStream) {
    try {
      webStream.getTracks().forEach((t) => t.stop());
    } catch {}
    webStream = null;
  }
  if (webVideoEl) {
    try {
      webVideoEl.pause();
      webVideoEl.srcObject = null;
    } catch {}
    webVideoEl = null;
  }
  webCanvasEl = null;
}

function resetSnapshot(error: string | null = null) {
  snapshot.isSharing = false;
  snapshot.source = null;
  snapshot.latestFrameBase64 = null;
  snapshot.width = 0;
  snapshot.height = 0;
  snapshot.lastUpdatedAt = null;
  snapshot.error = error;
  emitSnapshot();
}

function captureFromWebVideo(): string | null {
  if (!webVideoEl || !snapshot.isSharing || snapshot.source !== 'web') return null;
  const vw = webVideoEl.videoWidth || 0;
  const vh = webVideoEl.videoHeight || 0;
  if (vw <= 0 || vh <= 0) return snapshot.latestFrameBase64;

  const maxDim = 720;
  const scale = Math.max(vw, vh) > maxDim ? maxDim / Math.max(vw, vh) : 1;
  const outW = Math.max(2, Math.round(vw * scale));
  const outH = Math.max(2, Math.round(vh * scale));

  if (!webCanvasEl) {
    webCanvasEl = document.createElement('canvas');
  }
  if (webCanvasEl.width !== outW || webCanvasEl.height !== outH) {
    webCanvasEl.width = outW;
    webCanvasEl.height = outH;
  }

  const ctx = webCanvasEl.getContext('2d');
  if (!ctx) return snapshot.latestFrameBase64;
  ctx.drawImage(webVideoEl, 0, 0, outW, outH);
  const dataUrl = webCanvasEl.toDataURL('image/jpeg', 0.72);
  const rawBase64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  snapshot.latestFrameBase64 = rawBase64;
  snapshot.width = outW;
  snapshot.height = outH;
  snapshot.lastUpdatedAt = Date.now();
  snapshot.error = null;
  return rawBase64;
}

async function ensureNativeWatchers(nativePlugin: any): Promise<void> {
  if (!nativePlugin) return;
  if (!nativeListenerHandle && typeof nativePlugin.addListener === 'function') {
    try {
      nativeListenerHandle = await nativePlugin.addListener('screenShareStateChanged', (payload: any) => {
        const active = Boolean(payload?.active);
        if (!active) {
          clearNativeWatchers();
          resetSnapshot(null);
        } else {
          snapshot.isSharing = true;
          snapshot.source = 'native';
          snapshot.error = null;
          emitSnapshot();
        }
      });
    } catch {}
  }
  if (!nativePollTimer) {
    nativePollTimer = setInterval(() => {
      if (snapshot.isSharing && snapshot.source === 'native') {
        void pollNativeFrameOnce();
      }
    }, 1200);
  }
}

async function pollNativeFrameOnce(): Promise<string | null> {
  const nativePlugin = getNativeZuzuPlugin();
  if (!nativePlugin?.captureScreenShareFrame) return null;
  try {
    const res = await nativePlugin.captureScreenShareFrame();
    if (!res?.active) {
      clearNativeWatchers();
      resetSnapshot(null);
      return null;
    }
    snapshot.isSharing = true;
    snapshot.source = 'native';
    const rawFrame =
      typeof res.frameBase64 === 'string' && res.frameBase64.length > 32
        ? res.frameBase64
        : typeof res.base64 === 'string' && res.base64.length > 32
        ? res.base64
        : '';
    if (rawFrame) {
      snapshot.latestFrameBase64 = rawFrame;
      snapshot.width = Number(res.width || snapshot.width || 0);
      snapshot.height = Number(res.height || snapshot.height || 0);
      snapshot.lastUpdatedAt = Number(res.timestampMs || res.capturedAt || Date.now());
      snapshot.error = null;
      emitSnapshot();
      return rawFrame;
    }
    return snapshot.latestFrameBase64;
  } catch {
    return snapshot.latestFrameBase64;
  }
}

export async function syncNativeScreenShareStatus(): Promise<ScreenShareSnapshot> {
  const nativePlugin = getNativeZuzuPlugin();
  if (!nativePlugin?.getScreenShareStatus) {
    return getScreenShareSnapshot();
  }
  try {
    const status = await nativePlugin.getScreenShareStatus();
    if (status?.active) {
      snapshot.isSharing = true;
      snapshot.source = 'native';
      snapshot.error = null;
      if (typeof status.width === 'number') snapshot.width = status.width;
      if (typeof status.height === 'number') snapshot.height = status.height;
      emitSnapshot();
      await ensureNativeWatchers(nativePlugin);
      void pollNativeFrameOnce();
    } else if (snapshot.source === 'native') {
      clearNativeWatchers();
      resetSnapshot(null);
    }
  } catch {}
  return getScreenShareSnapshot();
}

export async function startScreenShare(): Promise<{
  started: boolean;
  source: ScreenShareSource;
  message: string;
}> {
  if (typeof window === 'undefined') {
    return { started: false, source: null, message: 'Screen sharing is only available in interactive sessions.' };
  }

  const nativePlugin = getNativeZuzuPlugin();
  if (nativePlugin?.startScreenShare) {
    clearWebCapture();
    clearNativeWatchers();

    await ensureNativeWatchers(nativePlugin);

    try {
      const res = await nativePlugin.startScreenShare();
      const isStarted = Boolean(res?.started || res?.active || res?.granted);
      if (isStarted) {
        snapshot.isSharing = true;
        snapshot.source = 'native';
        snapshot.error = null;
        const initialFrame =
          typeof res?.frameBase64 === 'string' && res.frameBase64.length > 32
            ? res.frameBase64
            : typeof res?.base64 === 'string' && res.base64.length > 32
            ? res.base64
            : '';
        if (initialFrame) {
          snapshot.latestFrameBase64 = initialFrame;
          snapshot.width = Number(res?.width || snapshot.width || 0);
          snapshot.height = Number(res?.height || snapshot.height || 0);
          snapshot.lastUpdatedAt = Number(res?.timestampMs || res?.capturedAt || Date.now());
        }
        emitSnapshot();

        // Capture an initial frame quickly, then keep a light preview heartbeat
        setTimeout(() => void pollNativeFrameOnce(), 350);
        await ensureNativeWatchers(nativePlugin);

        return {
          started: true,
          source: 'native',
          message: String(res?.message || 'Screen sharing is now active.')
        };
      }
      clearNativeWatchers();
      const msg = String(res?.message || res?.reason || 'Screen sharing permission was declined.');
      resetSnapshot(msg);
      return { started: false, source: null, message: msg };
    } catch (err: any) {
      clearNativeWatchers();
      const msg = String(err?.message || 'Could not start Android screen sharing.');
      resetSnapshot(msg);
      return { started: false, source: null, message: msg };
    }
  }

  if (!navigator?.mediaDevices?.getDisplayMedia) {
    const msg = 'Live screen sharing is not supported in this browser or runtime.';
    resetSnapshot(msg);
    return { started: false, source: null, message: msg };
  }

  try {
    clearWebCapture();
    clearNativeWatchers();

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 2, max: 5 } },
      audio: false
    });

    webStream = stream;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play().catch(() => {});
    webVideoEl = video;

    const [videoTrack] = stream.getVideoTracks();
    if (videoTrack) {
      videoTrack.onended = () => {
        clearWebCapture();
        resetSnapshot(null);
      };
    }

    snapshot.isSharing = true;
    snapshot.source = 'web';
    snapshot.error = null;
    emitSnapshot();

    setTimeout(() => {
      captureFromWebVideo();
      emitSnapshot();
    }, 250);

    webPollTimer = setInterval(() => {
      if (snapshot.isSharing && snapshot.source === 'web') {
        captureFromWebVideo();
        emitSnapshot();
      }
    }, 1200);

    return {
      started: true,
      source: 'web',
      message: 'Live screen sharing is active.'
    };
  } catch (err: any) {
    clearWebCapture();
    const isCancelled = err?.name === 'NotAllowedError' || err?.name === 'AbortError';
    const msg = isCancelled
      ? 'Screen sharing permission was cancelled.'
      : String(err?.message || 'Could not start screen sharing.');
    resetSnapshot(msg);
    return { started: false, source: null, message: msg };
  }
}

export async function stopScreenShare(): Promise<void> {
  const nativePlugin = getNativeZuzuPlugin();
  clearNativeWatchers();
  clearWebCapture();
  if (nativePlugin?.stopScreenShare) {
    try {
      await nativePlugin.stopScreenShare();
    } catch {}
  }
  resetSnapshot(null);
}

/**
 * Fetches the freshest available JPEG base64 frame when Screen Share is active.
 * Returns null immediately when Screen Share is inactive.
 */
export async function captureFreshScreenFrame(): Promise<string | null> {
  if (!snapshot.isSharing) return null;

  if (snapshot.source === 'native') {
    const fresh = await pollNativeFrameOnce();
    return fresh || snapshot.latestFrameBase64;
  }

  if (snapshot.source === 'web') {
    const frame = captureFromWebVideo();
    if (frame) {
      emitSnapshot();
    }
    return frame || snapshot.latestFrameBase64;
  }

  return null;
}
