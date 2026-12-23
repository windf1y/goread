/**
 * Optional JS bridge installed by the Android WebView wrapper. In a normal
 * browser window.GoReadAndroid does not exist and every helper is a no-op.
 */
export type NativeAuthInvalidation = 'logout' | 'expired';

declare global {
  interface Window {
    GoReadAndroid?: {
      onAuthInvalidated?: (reason: string) => void;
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
