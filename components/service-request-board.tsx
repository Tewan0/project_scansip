// @refresh reset
"use client";
import { RefreshStatus } from "@/components/refresh-status";
import { ServiceRequestsSkeleton } from "@/components/loading-skeletons";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { REQUEST_LABELS } from "@/lib/customer-session-view";
import { useServiceRequests } from "@/hooks/use-service-requests";
import { RotateCw, Volume2, VolumeX } from "lucide-react";

export { playServiceBellSound } from "@/hooks/use-service-requests";

export function ServiceRequestBoard() {
  const { requests, updatedAt, loading, error, busy, resolve, soundEnabled, toggleSound, reload: load } = useServiceRequests();
  return <section aria-label="คำขอจากลูกค้า" className="space-y-3 rounded-xl border border-primary/30 bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <h2 className="font-bold">คำขอจากลูกค้า ({requests.length})</h2>
        <span className="relative flex size-2 shrink-0">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full size-2 bg-emerald-500"></span>
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={toggleSound}
          className={cn(
            "h-8 px-2.5 text-xs gap-1.5 cursor-pointer rounded-md transition-colors",
            soundEnabled
              ? "text-emerald-700 dark:text-emerald-300 font-semibold"
              : "text-muted-foreground"
          )}
          title={soundEnabled ? "เปิดเสียงเตือนเรียกพนักงานอยู่ (คลิกเพื่อปิด)" : "ปิดเสียงเตือนอยู่ (คลิกเพื่อเปิด)"}
        >
          {soundEnabled ? <Volume2 className="size-3.5 text-emerald-600 dark:text-emerald-400" /> : <VolumeX className="size-3.5 text-muted-foreground" />}
          <span>{soundEnabled ? "เสียงเตือน" : "ปิดเสียง"}</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-8 rounded-lg cursor-pointer transition-colors"
          disabled={busy.length > 0}
          onClick={() => void load()}
          title="อัปเดตคำขอ"
          aria-label="อัปเดตคำขอ"
        >
          <RotateCw className="size-3.5" />
        </Button>
      </div>
    </div>
    <p className="text-xs text-muted-foreground">อัปเดตทุก 5 วินาที · กดดำเนินการแล้วหลังช่วยลูกค้า รับเงินจากหน้าบิลและปิดโต๊ะจากผังโต๊ะ</p>
    <RefreshStatus updatedAt={updatedAt} failed={Boolean(error)} />
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {loading ? <ServiceRequestsSkeleton /> : !error && !requests.length ? <p className="text-sm text-muted-foreground">ไม่มีคำขอที่รออยู่</p> : null}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {requests.map((request) => {
        const isBill = request.kind === "bill";
        return (
          <div
            key={request.id}
            className={cn(
              "space-y-2.5 rounded-xl border p-4 shadow-xs transition-all animate-in fade-in-50 zoom-in-95 duration-200 relative overflow-hidden",
              isBill
                ? "border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/20"
                : "border-amber-500/40 bg-amber-50/40 dark:bg-amber-950/20"
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex min-w-0 items-center gap-2 font-semibold text-foreground break-words">
                <span className="relative flex size-2 shrink-0">
                  <span
                    className={cn(
                      "animate-ping absolute inline-flex h-full w-full rounded-full opacity-75",
                      isBill ? "bg-emerald-400" : "bg-amber-400"
                    )}
                  ></span>
                  <span
                    className={cn(
                      "relative inline-flex rounded-full size-2",
                      isBill ? "bg-emerald-500" : "bg-amber-500"
                    )}
                  ></span>
                </span>
                โต๊ะ {request.tableNumber} · {REQUEST_LABELS[request.kind]}
              </p>
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] font-semibold py-0.5 px-2",
                  isBill
                    ? "border-emerald-300 bg-emerald-100/60 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : "border-amber-300 bg-amber-100/60 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                )}
              >
                {isBill ? "เช็กบิล" : "เรียกบริการ"}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {new Date(request.createdAt).toLocaleTimeString("th-TH", {
                timeZone: "Asia/Bangkok",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
            <Button
              className="min-h-11 w-full font-medium active:scale-[0.99] transition-transform shadow-xs"
              disabled={busy.includes(request.id)}
              onClick={() => void resolve(request.id)}
            >
              {busy.includes(request.id) ? "กำลังบันทึก…" : "ดำเนินการแล้ว"}
            </Button>
          </div>
        );
      })}
    </div>
  </section>;
}
