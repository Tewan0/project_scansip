"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { startVisiblePolling } from "@/lib/visible-polling";
import { BOOLEAN_PREFERENCES, useStoredPreference } from "@/hooks/use-stored-preference";
import type { CustomerRequest } from "@/lib/customer-session-view";

export type StaffRequest = Pick<CustomerRequest, "id" | "kind" | "createdAt"> & { tableNumber: number };

export function playServiceBellSound() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number, gainVal = 0.25) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(gainVal, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };

    // Crisp hotel frontdesk bell chime: Ding-Ding! (1568Hz G6 -> 2093Hz C7)
    playTone(1567.98, now, 0.65, 0.28);
    playTone(3135.96, now, 0.45, 0.1);
    playTone(2093.00, now + 0.15, 1.0, 0.32);
    playTone(4186.01, now + 0.15, 0.6, 0.12);
  } catch {}
}

// Pending customer requests for the store (every 5 s) with a bell when a new one arrives.
export function useServiceRequests() {
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [requests, setRequests] = useState<StaffRequest[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string[]>([]);
  const [soundPreference, setSoundPreference] = useStoredPreference("service_sound_enabled", "true", BOOLEAN_PREFERENCES);
  const soundEnabled = soundPreference === "true";
  const previousRequestsRef = useRef<Set<string> | null>(null);
  const working = useRef(new Set<string>()), mounted = useRef(false), version = useRef({ value: 0 });

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundPreference(next ? "true" : "false");
    if (next) playServiceBellSound();
  };

  const pendingRead = useRef<number | null>(null);
  const load = useCallback(async (afterMutation = false) => {
    // Polls share a pending read; each completed mutation needs a fresh snapshot.
    if (!afterMutation && pendingRead.current === version.current.value) return;
    const current = ++version.current.value;
    pendingRead.current = current;
    try {
      const response = await fetch("/api/service-requests", { cache: "no-store" });
      const result = await response.json();
      if (!mounted.current || current !== version.current.value) return;
      if (response.status === 401 || response.status === 403) setRequests([]);
      if (!response.ok || !result.success) throw new Error(result.error || "โหลดคำขอไม่สำเร็จ");
      const list = (result.data || []) as StaffRequest[];
      if (previousRequestsRef.current !== null && soundEnabled) {
        const hasNewRequest = list.some((r) => !previousRequestsRef.current!.has(r.id));
        if (hasNewRequest) {
          playServiceBellSound();
        }
      }
      previousRequestsRef.current = new Set(list.map((r) => r.id));
      setUpdatedAt(Date.now());
      setRequests(list); setError("");
    } catch (error) { if (mounted.current && current === version.current.value) setError(error instanceof Error ? error.message : "เชื่อมต่อไม่ได้ กรุณาลองใหม่"); }
    finally {
      if (pendingRead.current === current) pendingRead.current = null;
      if (mounted.current && current === version.current.value) setLoading(false);
    }
  }, [soundEnabled]);

  useEffect(() => {
    const generation = version.current;
    mounted.current = true;
    const initial = setTimeout(() => void load(), 0);
    const stopPolling = startVisiblePolling(() => { if (!working.current.size) void load(); }, 5000);
    return () => { mounted.current = false; ++generation.value; clearTimeout(initial); stopPolling(); };
  }, [load]);

  async function resolve(id: string) {
    if (working.current.has(id)) return;
    working.current.add(id); setBusy([...working.current]); ++version.current.value;
    try {
      const response = await fetch(`/api/service-requests/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "resolved" }) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "บันทึกไม่สำเร็จ");
      await load(true);
    } catch (error) { if (mounted.current) setError(error instanceof Error ? error.message : "บันทึกไม่สำเร็จ กรุณาลองใหม่"); }
    finally { working.current.delete(id); if (mounted.current) setBusy([...working.current]); }
  }

  return { requests, updatedAt, loading, error, busy, resolve, soundEnabled, toggleSound, reload: load };
}
