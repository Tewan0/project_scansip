"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { startVisiblePolling } from "@/lib/visible-polling";
import { BOOLEAN_PREFERENCES, useStoredPreference } from "@/hooks/use-stored-preference";
import type { CustomerRequest } from "@/lib/customer-session-view";
import { playWebAudioNotes } from "@/lib/sound-effects";

export type StaffRequest = Pick<CustomerRequest, "id" | "kind" | "createdAt"> & { tableNumber: number };

const SERVICE_BELL_NOTES = [
  { freq: 1567.98, offset: 0, duration: 0.65, gain: 0.28 },
  { freq: 3135.96, offset: 0, duration: 0.45, gain: 0.1 },
  { freq: 2093.00, offset: 0.15, duration: 1.0, gain: 0.32 },
  { freq: 4186.01, offset: 0.15, duration: 0.6, gain: 0.12 },
] as const;

export function playServiceBellSound() {
  playWebAudioNotes(SERVICE_BELL_NOTES);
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
  const soundEnabledRef = useRef(soundEnabled);
  const previousRequestsRef = useRef<Set<string> | null>(null);
  const working = useRef(new Set<string>()), mounted = useRef(false), version = useRef({ value: 0 });

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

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
      if (previousRequestsRef.current !== null && soundEnabledRef.current) {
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
  }, []);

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
