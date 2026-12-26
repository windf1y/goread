/**
 * Optional JS bridge installed by the Android WebView wrapper. In a normal
 * browser window.GoReadAndroid does not exist and every helper is a no-op.
 */
export type NativeAuthInvalidation = 'logout' | 'expired';

declare global {
  interface Window {
    GoReadAndroid?: {
      onAuthInvalidated?: (reason: string) => void;
      getAppVersion?: () => string;
      checkForUpdate?: () => void;
      setScreenBrightness?: (level: number) => void;
    };
  }
}

export function isNativeApp(): boolean {
  return typeof window !== 'undefined' && typeof window.GoReadAndroid?.onAuthInvalidated === 'function';
}

export function notifyNativeAuthInvalidated(reason: NativeAuthInvalidation): void {
  try {
    window.GoReadAndroid?.onAuthInvalidated?.(reason);
  } catch {
    // A stale WebView bridge must never break the web logout/expiry flow.
  }
}

export function getNativeAppVersion(): string | null {
  try {
    const value = window.GoReadAndroid?.getAppVersion?.();
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export function requestNativeUpdateCheck(): boolean {
  try {
    if (typeof window.GoReadAndroid?.checkForUpdate !== 'function') return false;
    window.GoReadAndroid.checkForUpdate();
    return true;
  } catch {
    return false;
  }
}

export function setNativeBrightness(level: number): boolean {
  try {
    if (typeof window.GoReadAndroid?.setScreenBrightness !== 'function') return false;
    const clamped = Math.min(1, Math.max(0.05, level));
    window.GoReadAndroid.setScreenBrightness(clamped);
    return true;
  } catch {
    return false;
  }
}
