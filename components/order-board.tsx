"use client";
import { startVisiblePolling } from "@/lib/visible-polling";
import { BOOLEAN_PREFERENCES, useStoredPreference } from "@/hooks/use-stored-preference";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useWakeLock } from "@/hooks/use-wake-lock";
import { OrderCardsSkeleton } from "@/components/loading-skeletons";
import { BillBoard } from "@/components/bill-board";
import { MenuAvailabilityDrawer } from "@/components/menu-availability-drawer";
import { PrintSheetDialog, type PrintJob } from "@/components/print-sheet";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { COOKING_LABELS, type CookingStatus } from "@/lib/permissions";
import { formatSelectedOptionsSummary, type SelectedOrderOption } from "@/lib/menu-options";
import { Ban, Printer, Undo2, Volume2, VolumeX, WifiOff, X } from "lucide-react";
import { waitTone } from "@/lib/table-board";
import {
  getAudioUnlockState,
  playWebAudioNotes,
  subscribeAudioUnlockState,
  unlockAudio,
} from "@/lib/sound-effects";

type Order = {
  id: string; orderNumber: string; billNumber: string; tableNumber: number | null;
  channel?: "dine_in" | "takeaway"; queueLabel?: string | null;
  status: string; createdAt: string;
  deliveredAt?: string | null;
  customerNote: string | null; totalAmount?: string; paymentStatus?: string;
  items: { id: string; menuName: string; quantity: number; specialInstruction: string | null; selectedOptions?: SelectedOrderOption[]; status: CookingStatus }[];
};
type UndoTarget = {
  orderId: string;
  orderNumber: string;
  tableNumber: number | null;
  itemId?: string;
  label: string;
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

const getServerAudioState = () => "unsupported" as const;

export function playOrderSound(soundType: SoundType = "melody") {
  playWebAudioNotes(ORDER_SOUND_PATTERNS[soundType]);
}

export function OrderBoard({ mode }: { mode: "kitchen" | "frontdesk" }) {
  return mode === "frontdesk" ? <BillBoard /> : <KitchenOrderBoard />;
}

function KitchenOrderBoard() {
  const router = useRouter();
  const isOnline = useOnlineStatus();
  useWakeLock(true);
  const audioState = useSyncExternalStore(
    subscribeAudioUnlockState,
    getAudioUnlockState,
    getServerAudioState
  );
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [storeName, setStoreName] = useState<string>("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [filter, setFilter] = useState("active");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string[]>([]);
  const [soundPreference, setSoundPreference] = useStoredPreference("kitchen_sound_enabled", "true", BOOLEAN_PREFERENCES);
  const soundEnabled = soundPreference === "true";
  const [selectedSound, setSelectedSound] = useStoredPreference("kitchen_sound_type", "melody", SOUND_TYPES);
  const [now, setNow] = useState(() => Date.now());
  const [undoTarget, setUndoTarget] = useState<UndoTarget | null>(null);
  const [menuDrawerOpen, setMenuDrawerOpen] = useState(false);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const previousOrdersRef = useRef<Set<string> | null>(null);
  const soundSettingsRef = useRef({ enabled: soundEnabled, type: selectedSound });
  const soundMenuRef = useRef<HTMLDivElement | null>(null);
  const soundButtonRef = useRef<HTMLButtonElement | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const working = useRef(new Set<string>());
  const version = useRef({ value: 0 });
  const mounted = useRef(false);
  const [soundMenu, setSoundMenu] = useState(false);

  const clearUndo = useCallback(() => {
    if (undoTimerRef.current !== null) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoTarget(null);
  }, []);

  const scheduleUndo = useCallback((target: UndoTarget) => {
    if (undoTimerRef.current !== null) {
      clearTimeout(undoTimerRef.current);
    }
    setUndoTarget(target);
    undoTimerRef.current = setTimeout(() => {
      undoTimerRef.current = null;
      if (mounted.current) setUndoTarget(null);
    }, 10_000);
  }, []);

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
    void unlockAudio();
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
      if (result.store && typeof result.store.name === "string") {
        setStoreName(result.store.name);
      }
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

  // Keep wait-minute timers advancing locally every 30s even while offline (declared before polling).
  useEffect(() => {
    const clockTimer = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearInterval(clockTimer);
    };
  }, []);

  useEffect(() => {
    const generation = version.current;
    mounted.current = true;
    const initial = setTimeout(() => void load(), 0);
    const stopPolling = startVisiblePolling(() => { setNow(Date.now()); if (!working.current.size) void load(); }, 8000);
    return () => {
      mounted.current = false;
      ++generation.value;
      clearTimeout(initial);
      stopPolling();
      if (undoTimerRef.current !== null) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
    };
  }, [load]);

  async function update(id: string, body: Record<string, unknown>) {
    if (working.current.has(id)) return;
    working.current.add(id); setBusy([...working.current]); ++version.current.value; setError("");
    const targetOrder = orders.find((o) => o.id === id) ?? null;
    try {
      const response = await fetch("/api/orders/" + id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "เปลี่ยนสถานะไม่สำเร็จ");
      const targetLabel =
        targetOrder?.channel === "takeaway"
          ? `กลับบ้าน · คิว ${targetOrder.queueLabel || "-"}`
          : `โต๊ะ ${targetOrder?.tableNumber ?? "—"}`;
      if (body.recall === true) {
        clearUndo();
      } else if (body.finishAll === true) {
        scheduleUndo({
          orderId: id,
          orderNumber: targetOrder?.orderNumber ?? id,
          tableNumber: targetOrder?.tableNumber ?? null,
          label: `ทำเสร็จทั้งใบ · ${targetLabel} (${targetOrder?.orderNumber ?? id})`,
        });
      } else if (body.itemStatus === "ready" && typeof body.itemId === "string") {
        const bumpedItem = targetOrder?.items.find((item) => item.id === body.itemId);
        scheduleUndo({
          orderId: id,
          orderNumber: targetOrder?.orderNumber ?? id,
          tableNumber: targetOrder?.tableNumber ?? null,
          itemId: body.itemId,
          label: `ทำเสร็จแล้ว: ${bumpedItem?.menuName ?? "รายการ"} · ${targetLabel}`,
        });
      }
      await load(true);
    } catch (error) { setError(error instanceof Error ? error.message : "ทำรายการไม่สำเร็จ"); }
    finally { working.current.delete(id); if (mounted.current) setBusy([...working.current]); }
  }

  function recall(orderId: string, itemId?: string) {
    return update(orderId, { recall: true, ...(itemId ? { itemId } : {}) });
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
      <span
        role="status"
        className={cn(
          "inline-flex items-center gap-1.5 text-sm",
          !isOnline
            ? "font-semibold text-amber-800 dark:text-amber-300"
            : error
              ? "text-destructive"
              : "text-muted-foreground"
        )}
      >
        <span
          className={cn(
            "size-2.5 rounded-full",
            !isOnline
              ? "bg-amber-500"
              : error
                ? "bg-destructive"
                : updatedAt
                  ? "bg-emerald-500"
                  : "bg-muted-foreground/40"
          )}
        />
        {!isOnline ? "ออฟไลน์" : error ? "ข้อมูลอาจไม่ล่าสุด" : "ข้อมูลสด"}
      </span>
      {error && <Button variant="outline" className="min-h-12" disabled={busy.length > 0} onClick={() => void load()}>ลองอีกครั้ง</Button>}
      <Button
        variant="outline"
        className="min-h-11 gap-2 text-base"
        onClick={() => setMenuDrawerOpen(true)}
      >
        <Ban className="size-4" aria-hidden="true" />ปิดเมนูหมด
      </Button>
      <div className="flex rounded-xl border p-1" role="group" aria-label="สถานะออเดอร์">
        {[["active", "กำลังทำ"], ["served", "ทำเสร็จแล้ว"]].map(([value, label]) =>
          <Button key={value} variant={filter === value ? "default" : "ghost"} className="min-h-12 px-4 text-base" onClick={() => setFilter(value)}>{label}</Button>)}
      </div>
      <div ref={soundMenuRef} className="relative">
        <Button ref={soundButtonRef} variant="outline" className="min-h-12 gap-2 text-base" aria-expanded={soundMenu} aria-haspopup="menu" onClick={() => setSoundMenu(!soundMenu)}>
          {soundEnabled ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}เสียง
        </Button>
        {soundMenu && <div role="menu" aria-label="ตั้งค่าเสียงเตือน" className="absolute left-0 sm:left-auto sm:right-0 z-20 mt-2 w-60 max-w-[calc(100vw-1.5rem)] space-y-1 rounded-xl border bg-popover p-2 shadow-lg">
          <Button variant="ghost" className="min-h-12 w-full justify-start" onClick={() => {
            const next = !soundEnabled;
            setSoundPreference(next ? "true" : "false");
            if (next) {
              void unlockAudio();
              playOrderSound(selectedSound);
            }
          }}>{soundEnabled ? "ปิดเสียงเตือน" : "เปิดเสียงเตือน"}</Button>
          {soundEnabled && sounds.map(([type, label]) =>
            <Button key={type} variant={selectedSound === type ? "secondary" : "ghost"} className="min-h-12 w-full justify-start" onClick={() => handleSoundChange(type)}>{label}</Button>)}
        </div>}
      </div>
    </div>

    {!isOnline && (
      <div
        role="alert"
        className="flex items-center gap-2.5 rounded-xl border border-amber-400 bg-amber-100 p-3 text-base font-medium text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100"
      >
        <WifiOff className="size-5 shrink-0" aria-hidden="true" />
        <span>การเชื่อมต่อขาดหาย — กำลังรออินเทอร์เน็ต ออเดอร์ใหม่จะไม่เข้าจนกว่าจะกลับมาออนไลน์</span>
      </div>
    )}

    {soundEnabled && audioState === "locked" && (
      <Button
        type="button"
        variant="outline"
        className="min-h-11 w-full justify-center gap-2 border-amber-400 bg-amber-100 text-base font-semibold text-amber-950 hover:bg-amber-200 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100 dark:hover:bg-amber-900/60"
        onClick={() => void unlockAudio()}
      >
        <Volume2 className="size-5" aria-hidden="true" />
        แตะเพื่อเปิดเสียงเตือนออเดอร์ใหม่
      </Button>
    )}

    {undoTarget && (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400 bg-amber-50 p-3 text-base text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100"
      >
        <span className="min-w-0 flex-1 break-words font-medium">{undoTarget.label}</span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-1.5"
            disabled={busy.includes(undoTarget.orderId)}
            onClick={() => void recall(undoTarget.orderId, undoTarget.itemId)}
          >
            <Undo2 className="size-4" aria-hidden="true" />ดึงกลับไปทำ (Undo)
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label="ปิดแถบดึงกลับ"
            onClick={clearUndo}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    )}

    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-base text-destructive">{error}</p>}
    {loading ? <OrderCardsSkeleton /> : visible.length === 0 ? <p className="rounded-2xl border p-10 text-center text-xl text-muted-foreground">ไม่มีออเดอร์ในสถานะนี้</p> :
    <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {visible.map((order) => {
        const elapsedMin = Math.max(0, Math.floor((now - new Date(order.createdAt).getTime()) / 60000));
        const tone = waitTone(elapsedMin);
        const working = busy.includes(order.id);
        return (
          <article key={order.id} data-order={order.id} data-tone={tone}
            className={cn("flex flex-col overflow-hidden rounded-2xl border border-t-8 bg-card", TONE_STYLES[tone].border)}>
            <header className="flex flex-wrap items-start justify-between gap-3 p-4 pb-2">
              <div className="min-w-0 flex-1">
                {order.channel === "takeaway" ? (
                  <h2 className="inline-flex max-w-full items-center break-words rounded-lg bg-teal-600 px-2.5 py-1 text-xl font-extrabold text-white dark:bg-teal-500 dark:text-teal-950">
                    กลับบ้าน · คิว {order.queueLabel || "-"}
                  </h2>
                ) : (
                  <h2 className="text-3xl font-bold">โต๊ะ {order.tableNumber ?? "—"}</h2>
                )}
                <p className="mt-1 break-words text-xs text-muted-foreground">{order.orderNumber} · บิล {order.billNumber}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <span className={cn("text-2xl font-bold tabular-nums", TONE_STYLES[tone].text)}>{elapsedMin} นาที</span>
                <button
                  type="button"
                  onClick={() => setPrintJob({ kind: "kitchen", storeName: storeName || undefined, order })}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Printer className="size-4" aria-hidden="true" />พิมพ์ใบครัว
                </button>
              </div>
            </header>
            {order.customerNote && <p className="mx-4 mb-2 break-words rounded-lg bg-amber-100 p-2.5 text-base font-medium text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">หมายเหตุ: {order.customerNote}</p>}
            <ul>
              {order.items.map((item) => {
                const optionsSummary = formatSelectedOptionsSummary(item.selectedOptions);
                return <li key={item.id} className="flex flex-wrap items-center gap-2.5 border-t px-4 py-2.5 sm:flex-nowrap">
                <span className={cn("shrink-0 text-xl font-bold tabular-nums", item.status === "ready" && "opacity-40")}>{item.quantity}×</span>
                <span className={cn("min-w-[9.5rem] flex-1 break-words text-xl", item.status === "ready" && "opacity-40")}>
                  <span className={item.status === "ready" ? "line-through" : undefined}>{item.menuName}</span>
                  {optionsSummary && <span className="mt-0.5 block text-base font-semibold text-sky-800 dark:text-sky-300">{optionsSummary}</span>}
                  {item.specialInstruction && <span className="block text-base font-medium text-amber-700 dark:text-amber-400">{item.specialInstruction}</span>}
                  {item.status === "preparing" && <span className="block text-sm font-medium text-amber-700 dark:text-amber-400">{COOKING_LABELS.preparing}</span>}
                </span>
                {item.status !== "ready" && <div className="ml-auto flex shrink-0 gap-2">
                  {item.status === "pending" && <Button variant="outline" className="min-h-16 min-w-16 text-base" disabled={working}
                    onClick={() => update(order.id, { itemId: item.id, itemStatus: "preparing" })}>เริ่ม</Button>}
                  <Button className="min-h-16 min-w-16 bg-emerald-700 text-base text-white hover:bg-emerald-800" disabled={working}
                    onClick={() => update(order.id, { itemId: item.id, itemStatus: "ready" })}>เสร็จ</Button>
                </div>}
              </li>;
              })}
            </ul>
            <footer className="mt-auto p-4">
              {order.status !== "served"
                ? <Button className="min-h-16 w-full bg-emerald-700 text-lg font-semibold text-white hover:bg-emerald-800" disabled={working} onClick={() => update(order.id, { finishAll: true })}>{working ? "กำลังบันทึก…" : "ทำเสร็จทั้งใบ"}</Button>
                : <div className="space-y-2">
                    <p className="text-base font-medium text-emerald-700 dark:text-emerald-300">
                      {order.deliveredAt ? "เสิร์ฟให้ลูกค้าแล้ว" : "พร้อมให้หน้าร้านนำไปเสิร์ฟ"}
                    </p>
                    {!order.deliveredAt && (
                      <Button
                        variant="outline"
                        className="min-h-11 w-full gap-2 text-base"
                        disabled={working}
                        onClick={() => void recall(order.id)}
                      >
                        <Undo2 className="size-4" aria-hidden="true" />ดึงกลับไปทำ
                      </Button>
                    )}
                  </div>}
            </footer>
          </article>
        );
      })}
    </div>}
    <MenuAvailabilityDrawer open={menuDrawerOpen} onOpenChange={setMenuDrawerOpen} />
    <PrintSheetDialog job={printJob} onClose={() => setPrintJob(null)} />
  </section>;
}
