"use client";

import { useEffect, useRef, useState } from "react";

const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || "";

interface TurnstileRenderOptions {
  sitekey: string;
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
  theme?: "auto" | "light" | "dark";
  size?: "normal" | "flexible" | "compact";
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export interface TurnstileWidgetProps {
  onToken: (token: string) => void;
  onExpire?: () => void;
}

export function TurnstileWidget({ onToken, onExpire }: TurnstileWidgetProps) {
  if (!SITE_KEY) return null;
  return <TurnstileWidgetInner siteKey={SITE_KEY} onToken={onToken} onExpire={onExpire} />;
}

function TurnstileWidgetInner({
  siteKey,
  onToken,
  onExpire,
}: TurnstileWidgetProps & { siteKey: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onExpireRef = useRef(onExpire);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    onTokenRef.current = onToken;
    onExpireRef.current = onExpire;
  }, [onToken, onExpire]);

  useEffect(() => {
    let cancelled = false;
    let scriptEl: HTMLScriptElement | null = null;
    let attachedListeners = false;

    const renderWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile || widgetIdRef.current !== null) {
        return;
      }
      try {
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: "auto",
          size: "flexible",
          callback: (token) => {
            setLoadFailed(false);
            onTokenRef.current(token);
          },
          "expired-callback": () => {
            onExpireRef.current?.();
          },
          "error-callback": () => {
            onExpireRef.current?.();
          },
        });
      } catch {
        setLoadFailed(true);
      }
    };

    const handleLoad = () => {
      renderWidget();
    };

    const handleError = () => {
      if (!cancelled) {
        setLoadFailed(true);
        onExpireRef.current?.();
      }
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const existing = document.querySelector<HTMLScriptElement>(
        `script[src="${TURNSTILE_SCRIPT_SRC}"]`
      );
      if (existing) {
        scriptEl = existing;
        existing.addEventListener("load", handleLoad);
        existing.addEventListener("error", handleError);
        attachedListeners = true;
      } else {
        const script = document.createElement("script");
        script.src = TURNSTILE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        script.addEventListener("load", handleLoad);
        script.addEventListener("error", handleError);
        document.head.appendChild(script);
        scriptEl = script;
        attachedListeners = true;
      }
    }

    return () => {
      cancelled = true;
      if (scriptEl && attachedListeners) {
        scriptEl.removeEventListener("load", handleLoad);
        scriptEl.removeEventListener("error", handleError);
      }
      if (widgetIdRef.current !== null && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore widget removal errors on unmount.
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  return (
    <div className="space-y-1.5 w-full max-w-full overflow-x-auto">
      <div ref={containerRef} className="min-h-16 w-full" />
      {loadFailed && (
        <p role="alert" className="text-xs text-destructive">
          ไม่สามารถโหลดระบบยืนยันตัวตนป้องกันบอทได้ กรุณารีเฟรชหน้าแล้วลองใหม่
        </p>
      )}
    </div>
  );
}
