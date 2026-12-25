import { DeviceContextState } from './types';

export function getInitialDeviceContext(): DeviceContextState {
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  const conn =
    typeof navigator !== 'undefined'
      ? ((navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection)
      : null;
  return {
    batteryLevel: 0.85,
    batteryCharging: false,
    batterySupported: false,
    isOnline,
    connectionType: typeof conn?.effectiveType === 'string' ? conn.effectiveType : isOnline ? 'wifi' : 'offline'
  };
}

/**
 * Lightweight, zero-permission listener for real Battery & Network status so
 * the miniature Doctor and Technician react context-awarily.
 */
export function subscribeDeviceContext(onChange: (next: DeviceContextState) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  let state = getInitialDeviceContext();
  let batteryRef: any = null;
  let disposed = false;

  const emit = () => {
    if (!disposed) onChange({ ...state });
  };

  const readConnection = () => {
    const conn =
      (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
    state.isOnline = navigator.onLine !== false;
    state.connectionType = !state.isOnline
      ? 'offline'
      : typeof conn?.effectiveType === 'string'
        ? conn.effectiveType
        : 'wifi';
    emit();
  };

  const readBattery = () => {
    if (!batteryRef) return;
    state.batterySupported = true;
    state.batteryLevel = typeof batteryRef.level === 'number' ? batteryRef.level : 0.85;
    state.batteryCharging = Boolean(batteryRef.charging);
    emit();
  };

  window.addEventListener('online', readConnection);
  window.addEventListener('offline', readConnection);

  const conn =
    (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
  if (conn && typeof conn.addEventListener === 'function') {
    conn.addEventListener('change', readConnection);
  }

  if (typeof (navigator as any).getBattery === 'function') {
    (navigator as any)
      .getBattery()
      .then((bat: any) => {
        if (disposed || !bat) return;
        batteryRef = bat;
        readBattery();
        if (typeof bat.addEventListener === 'function') {
          bat.addEventListener('levelchange', readBattery);
          bat.addEventListener('chargingchange', readBattery);
        }
      })
      .catch(() => {
        // Unsupported WebView — silently keep safe defaults
      });
  }

  return () => {
    disposed = true;
    window.removeEventListener('online', readConnection);
    window.removeEventListener('offline', readConnection);
    if (conn && typeof conn.removeEventListener === 'function') {
      conn.removeEventListener('change', readConnection);
    }
    if (batteryRef && typeof batteryRef.removeEventListener === 'function') {
      batteryRef.removeEventListener('levelchange', readBattery);
      batteryRef.removeEventListener('chargingchange', readBattery);
    }
  };
}
