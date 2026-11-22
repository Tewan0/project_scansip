"use client";

import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { THEME_STORAGE_KEY } from "@/lib/theme";

type Theme = "light" | "dark";
const THEME_EVENT = "scansip-theme-change";
let memoryPreference: Theme | null = null;

function getPreference(): Theme | null {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "dark" || saved === "light" ? saved : memoryPreference;
  } catch { return memoryPreference; }
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
  window.dispatchEvent(new Event(THEME_EVENT));
}

function subscribe(callback: () => void) {
  window.addEventListener(THEME_EVENT, callback);
  return () => window.removeEventListener(THEME_EVENT, callback);
}

function getSnapshot(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getServerSnapshot() { return null; }

// False during SSR and hydration, true afterwards: lets CSS transitions start only once mounted.
function subscribeNever() { return () => {}; }

// Without a saved choice the theme follows the system, except the kitchen screen which starts dark.
export function ThemeController() {
  const pathname = usePathname();
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const kitchen = (pathname ?? "").startsWith("/kitchen");
    const syncTheme = () => applyTheme(getPreference() ?? (kitchen || media.matches ? "dark" : "light"));
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY || event.key === null) {
        memoryPreference = null;
        syncTheme();
      }
    };
    syncTheme();
    media.addEventListener("change", syncTheme);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", syncTheme);
      window.removeEventListener("storage", onStorage);
    };
  }, [pathname]);
  return null;
}

// Sun→moon morph is pure CSS keyed off <html class="dark"> (see .theme-toggle in globals.css),
// so the icon is right on first paint; data-ready turns transitions on only after mount.
export function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const maskId = `theme-toggle-${useId().replace(/[^\w-]/g, "")}`;
  const ready = useSyncExternalStore(subscribeNever, () => true, () => false);
  const [pulse, setPulse] = useState(0);
  const label = theme === "dark" ? "เปลี่ยนเป็นโหมดสว่าง" : "เปลี่ยนเป็นโหมดมืด";
  return (
    <button type="button" data-ready={ready ? "true" : "false"}
      className={`theme-toggle relative inline-grid size-11 shrink-0 place-items-center rounded-full border outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 ${className}`}
      aria-label={label} title={label} aria-pressed={theme === "dark"}
      onClick={() => {
        const next = getSnapshot() === "dark" ? "light" : "dark";
        memoryPreference = next;
        try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* Use memory if storage is blocked. */ }
        applyTheme(next);
        setPulse(n => n + 1);
      }}>
      <svg className="theme-toggle-icon size-[22px]" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <mask id={maskId}>
          <rect width="24" height="24" fill="#fff" />
          <circle className="theme-toggle-bite" cx="19" cy="6" r="8" fill="#000" />
        </mask>
        <circle className="theme-toggle-core" cx="12" cy="12" r="9" fill="currentColor" stroke="none" mask={`url(#${maskId})`} />
        <g className="theme-toggle-rays">
          <path d="M12 1.5v2.5M12 20v2.5M1.5 12h2.5M20 12h2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8" />
        </g>
      </svg>
      {pulse > 0 && <span key={pulse} className="theme-toggle-ring" aria-hidden="true" />}
    </button>
  );
}
