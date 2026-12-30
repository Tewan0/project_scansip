"use client";
import { startVisiblePolling } from "@/lib/visible-polling";
import { BOOLEAN_PREFERENCES, useStoredPreference } from "@/hooks/use-stored-preference";
import { OrderCardsSkeleton } from "@/components/loading-skeletons";
import { BillBoard } from "@/components/bill-board";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { COOKING_LABELS, type CookingStatus } from "@/lib/permissions";
import { Volume2, VolumeX } from "lucide-react";
import { waitTone } from "@/lib/table-board";
import { playWebAudioNotes } from "@/lib/sound-effects";

type Order = {
  id: string; orderNumber: string; billNumber: string; tableNumber: number | null; status: string; createdAt: string;
  customerNote: string | null; totalAmount?: string; paymentStatus?: string;
  items: { id: string; menuName: string; quantity: number; specialInstruction: string | null; status: CookingStatus }[];
};
const TONE_STYLES = {
  new: { border: "border-t-sky-500", text: "text-sky-700 dark:text-sky-400" },
  warn: { border: "border-t-amber-500", text: "text-amber-700 dark:text-amber-400" },
  late: { border: "border-t-red-500", text: "text-red-700 dark:text-red-400" },
} as const;

const SOUND_TYPES = ["melody", "dingdong", "marimba"] as const;
export type SoundType = typeof SOUND_TYPES[number];

const ORDER_SOUND_PATTERNS: Record<SoundType, readonly { freq: number; offset: number; duration: number; gain?: number; type?: OscillatorType }[]> = {
  melody: [
    { freq: 523.25, offset: 0, duration: 0.45, gain: 0.22 },
    { freq: 659.25, offset: 0.18, duration: 0.45, gain: 0.25 },
    { freq: 783.99, offset: 0.36, duration: 0.55, gain: 0.28 },
    { freq: 1046.50, offset: 0.58, duration: 1.1, gain: 0.35 },
    { freq: 2093.00, offset: 0.58, duration: 0.8, gain: 0.12 },
  ],
  dingdong: [
    { freq: 783.99, offset: 0, duration: 0.55, gain: 0.32 },
    { freq: 659.25, offset: 0.22, duration: 0.7, gain: 0.28 },
    { freq: 783.99, offset: 0.75, duration: 0.55, gain: 0.32 },
    { freq: 659.25, offset: 0.97, duration: 0.9, gain: 0.28 },
  ],
  marimba: [
    { freq: 698.46, offset: 0, duration: 0.35, gain: 0.3, type: "triangle" },
    { freq: 880.00, offset: 0.14, duration: 0.35, gain: 0.32, type: "triangle" },
    { freq: 1046.50, offset: 0.28, duration: 0.45, gain: 0.35, type: "triangle" },
    { freq: 1318.51, offset: 0.45, duration: 0.85, gain: 0.38, type: "triangle" },
  ],
};

export function playOrderSound(soundType: SoundType = "melody") {
  playWebAudioNotes(ORDER_SOUND_PATTERNS[soundType]);
}

export function OrderBoard({ mode }: { mode: "kitchen" | "frontdesk" }) {
  return mode === "frontdesk" ? <BillBoard /> : <KitchenOrderBoard />;
}

function KitchenOrderBoard() {
  const router = useRouter();
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [filter, setFilter] = useState("active");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string[]>([]);
  const [soundPreference, setSoundPreference] = useStoredPreference("kitchen_sound_enabled", "true", BOOLEAN_PREFERENCES);
  const soundEnabled = soundPreference === "true";
  const [selectedSound, setSelectedSound] = useStoredPreference("kitchen_sound_type", "melody", SOUND_TYPES);
  const [now, setNow] = useState(() => Date.now());
  const previousOrdersRef = useRef<Set<string> | null>(null);
  const soundSettingsRef = useRef({ enabled: soundEnabled, type: selectedSound });
  const soundMenuRef = useRef<HTMLDivElement | null>(null);
  const soundButtonRef = useRef<HTMLButtonElement | null>(null);
  const working = useRef(new Set<string>());
  const version = useRef({ value: 0 });
  const mounted = useRef(false);
  const [soundMenu, setSoundMenu] = useState(false);

  useEffect(() => {
    soundSettingsRef.current = { enabled: soundEnabled, type: selectedSound };
  }, [soundEnabled, selectedSound]);

  useEffect(() => {
    if (!soundMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSoundMenu(false);
        soundButtonRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (soundMenuRef.current && !soundMenuRef.current.contains(event.target as Node)) {
        setSoundMenu(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [soundMenu]);

  const handleSoundChange = (type: SoundType) => {
    setSelectedSound(type);
    playOrderSound(type);
  };

  const pendingRead = useRef<number | null>(null);
  const load = useCallback(async (afterMutation = false) => {
    // Polls share a pending read; each completed mutation needs a fresh snapshot.
    if (!afterMutation && pendingRead.current === version.current.value) return;
    const request = ++version.current.value;
    pendingRead.current = request;
    try {
      const response = await fetch("/api/orders", { cache: "no-store" });
      const result = await response.json();
      if (!mounted.current || request !== version.current.value) return;
      if (response.status === 401 || response.status === 403) { setOrders([]); router.replace("/workspace"); return; }
      if (!response.ok || !result.success) throw new Error(result.error || "โหลดออเดอร์ไม่สำเร็จ");
      if (previousOrdersRef.current !== null && soundSettingsRef.current.enabled) {
        const hasNewOrder = (result.data as Order[]).some(
          (o) => (o.status === "pending" || o.status === "preparing") && !previousOrdersRef.current!.has(o.id)
        );
        if (hasNewOrder) {
          playOrderSound(soundSettingsRef.current.type);
        }
      }
      previousOrdersRef.current = new Set((result.data as Order[]).map((o) => o.id));
      setNow(Date.now());
      setUpdatedAt(Date.now());
      setOrders(result.data); setError("");
    } catch (error) {
      if (mounted.current && request === version.current.value) setError(error instanceof Error ? error.message : "เชื่อมต่อไม่สำเร็จ");
    } finally {
      if (pendingRead.current === request) pendingRead.current = null;
      if (mounted.current && request === version.current.value) setLoading(false);
    }
  }, [router]);
  useEffect(() => {
    const generation = version.current;
    mounted.current = true;
    const initial = setTimeout(() => void load(), 0);
    const stopPolling = startVisiblePolling(() => { setNow(Date.now()); if (!working.current.size) void load(); }, 8000);
    return () => { mounted.current = false; ++generation.value; clearTimeout(initial); stopPolling(); };
  }, [load]);

  async function update(id: string, body: Record<string, unknown>) {
    if (working.current.has(id)) return;
    working.current.add(id); setBusy([...working.current]); ++version.current.value; setError("");
    try {
      const response = await fetch("/api/orders/" + id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "เปลี่ยนสถานะไม่สำเร็จ");
      await load(true);
    } catch (error) { setError(error instanceof Error ? error.message : "ทำรายการไม่สำเร็จ"); }
    finally { working.current.delete(id); if (mounted.current) setBusy([...working.current]); }
  }

  const visible = orders.filter((order) => filter === "active" ? ["pending", "preparing"].includes(order.status) : order.status === filter);
  visible.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const activeCount = orders.filter((order) => ["pending", "preparing"].includes(order.status)).length;
  const sounds = [["melody", "กระดิ่ง 4 จังหวะ"], ["dingdong", "ดิง-ดอง"], ["marimba", "มาริมบา"]] as const;

  return <section className="space-y-4 p-3 sm:p-4">
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="text-2xl font-bold">ครัว</h1>
      <p className="text-lg text-muted-foreground">รอทำ <strong className="text-2xl text-foreground tabular-nums">{activeCount}</strong> ออเดอร์</p>
      <span className="flex-1" />
      <span role="status" className={cn("inline-flex items-center gap-1.5 text-sm", error ? "text-destructive" : "text-muted-foreground")}>
        <span className={cn("size-2.5 rounded-full", error ? "bg-destructive" : updatedAt ? "bg-emerald-500" : "bg-muted-foreground/40")} />
        {error ? "ข้อมูลอาจไม่ล่าสุด" : "ข้อมูลสด"}
      </span>
      {error && <Button variant="outline" className="min-h-12" disabled={busy.length > 0} onClick={() => void load()}>ลองอีกครั้ง</Button>}
      <div className="flex rounded-xl border p-1" role="group" aria-label="สถานะออเดอร์">
        {[["active", "กำลังทำ"], ["served", "ทำเสร็จแล้ว"]].map(([value, label]) =>
          <Button key={value} variant={filter === value ? "default" : "ghost"} className="min-h-12 px-4 text-base" onClick={() => setFilter(value)}>{label}</Button>)}
      </div>
      <div ref={soundMenuRef} className="relative">
        <Button ref={soundButtonRef} variant="outline" className="min-h-12 gap-2 text-base" aria-expanded={soundMenu} aria-haspopup="menu" onClick={() => setSoundMenu(!soundMenu)}>
          {soundEnabled ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}เสียง
        </Button>
        {soundMenu && <div role="menu" aria-label="ตั้งค่าเสียงเตือน" className="absolute right-0 z-20 mt-2 w-60 space-y-1 rounded-xl border bg-popover p-2 shadow-lg">
          <Button variant="ghost" className="min-h-12 w-full justify-start" onClick={() => {
            const next = !soundEnabled;
            setSoundPreference(next ? "true" : "false");
            if (next) playOrderSound(selectedSound);
          }}>{soundEnabled ? "ปิดเสียงเตือน" : "เปิดเสียงเตือน"}</Button>
          {soundEnabled && sounds.map(([type, label]) =>
            <Button key={type} variant={selectedSound === type ? "secondary" : "ghost"} className="min-h-12 w-full justify-start" onClick={() => handleSoundChange(type)}>{label}</Button>)}
        </div>}
      </div>
    </div>
    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-base text-destructive">{error}</p>}
    {loading ? <OrderCardsSkeleton /> : visible.length === 0 ? <p className="rounded-2xl border p-10 text-center text-xl text-muted-foreground">ไม่มีออเดอร์ในสถานะนี้</p> :
    <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-4">
      {visible.map((order) => {
        const elapsedMin = Math.max(0, Math.floor((now - new Date(order.createdAt).getTime()) / 60000));
        const tone = waitTone(elapsedMin);
        const working = busy.includes(order.id);
        return (
          <article key={order.id} data-order={order.id} data-tone={tone}
            className={cn("flex flex-col overflow-hidden rounded-2xl border border-t-8 bg-card", TONE_STYLES[tone].border)}>
            <header className="flex items-start justify-between gap-3 p-4 pb-2">
              <div className="min-w-0">
                <h2 className="text-3xl font-bold">โต๊ะ {order.tableNumber ?? "—"}</h2>
                <p className="break-words text-xs text-muted-foreground">{order.orderNumber} · บิล {order.billNumber}</p>
              </div>
              <span className={cn("shrink-0 text-2xl font-bold tabular-nums", TONE_STYLES[tone].text)}>{elapsedMin} นาที</span>
            </header>
            {order.customerNote && <p className="mx-4 mb-2 break-words rounded-lg bg-amber-100 p-2.5 text-base font-medium text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">หมายเหตุ: {order.customerNote}</p>}
            <ul>
              {order.items.map((item) => <li key={item.id} className="flex items-center gap-3 border-t px-4 py-2.5">
                <span className={cn("text-xl font-bold tabular-nums", item.status === "ready" && "opacity-40")}>{item.quantity}×</span>
                <span className={cn("min-w-0 flex-1 break-words text-xl", item.status === "ready" && "opacity-40")}>
                  <span className={item.status === "ready" ? "line-through" : undefined}>{item.menuName}</span>
                  {item.specialInstruction && <span className="block text-base font-medium text-amber-700 dark:text-amber-400">{item.specialInstruction}</span>}
                  {item.status === "preparing" && <span className="block text-sm font-medium text-amber-700 dark:text-amber-400">{COOKING_LABELS.preparing}</span>}
                </span>
                {item.status === "pending" && <Button variant="outline" className="min-h-16 min-w-16 text-base" disabled={working}
                  onClick={() => update(order.id, { itemId: item.id, itemStatus: "preparing" })}>เริ่ม</Button>}
                {item.status !== "ready" && <Button className="min-h-16 min-w-16 bg-emerald-700 text-base text-white hover:bg-emerald-800" disabled={working}
                  onClick={() => update(order.id, { itemId: item.id, itemStatus: "ready" })}>เสร็จ</Button>}
              </li>)}
            </ul>
            <footer className="mt-auto p-4">
              {order.status !== "served"
                ? <Button className="min-h-16 w-full bg-emerald-700 text-lg font-semibold text-white hover:bg-emerald-800" disabled={working} onClick={() => update(order.id, { finishAll: true })}>{working ? "กำลังบันทึก…" : "ทำเสร็จทั้งใบ"}</Button>
                : <p className="text-base font-medium text-emerald-700 dark:text-emerald-300">พร้อมให้หน้าร้านนำไปเสิร์ฟ</p>}
            </footer>
          </article>
        );
      })}
    </div>}
  </section>;
}
