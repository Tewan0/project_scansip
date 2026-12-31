"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: "release", listener: () => void) => void;
  removeEventListener?: (type: "release", listener: () => void) => void;
}

interface WakeLockLike {
  request: (type: "screen") => Promise<WakeLockSentinelLike>;
}

function getWakeLock(): WakeLockLike | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & { wakeLock?: WakeLockLike };
  return nav.wakeLock && typeof nav.wakeLock.request === "function" ? nav.wakeLock : null;
}

const noopSubscribe = () => () => {};
const getSupportedSnapshot = () => getWakeLock() !== null;
const getServerSupportedSnapshot = () => false;

export function useWakeLock(enabled = true): { supported: boolean; active: boolean } {
  const supported = useSyncExternalStore(
    noopSubscribe,
    getSupportedSnapshot,
    getServerSupportedSnapshot
  );
  const [acquired, setAcquired] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled || !supported) return;
    const wakeLock = getWakeLock();
    if (!wakeLock) return;

    let cancelled = false;
    let requesting = false;

    const handleRelease = () => {
      sentinelRef.current = null;
      if (!cancelled && mountedRef.current) setAcquired(false);
    };

    const detachSentinel = () => {
      const current = sentinelRef.current;
      if (!current) return;
      sentinelRef.current = null;
      current.removeEventListener?.("release", handleRelease);
      const releasePromise = !current.released
        ? Promise.resolve(current.release()).catch(() => {})
        : Promise.resolve();
      void releasePromise.finally(() => {
        if (mountedRef.current) setAcquired(false);
      });
    };

    const requestLock = async () => {
      if (cancelled || requesting) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (sentinelRef.current && !sentinelRef.current.released) return;
      requesting = true;
      try {
        const sentinel = await wakeLock.request("screen");
        if (cancelled) {
          void Promise.resolve(sentinel.release()).catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
        sentinel.addEventListener?.("release", handleRelease);
        if (mountedRef.current) setAcquired(true);
      } catch {
        if (!cancelled && mountedRef.current) setAcquired(false);
      } finally {
        requesting = false;
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void requestLock();
      }
    };

    void requestLock();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      cancelled = true;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      detachSentinel();
    };
  }, [enabled, supported]);

  return { supported, active: enabled && supported && acquired };
}
