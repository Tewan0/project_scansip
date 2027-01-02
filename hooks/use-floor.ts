"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { startVisiblePolling } from "@/lib/visible-polling";
import { TABLE_STATUS_LABELS } from "@/lib/table-settings";
import { customerQrToken, customerQrExpiresAt } from "@/lib/customer-qr";

export interface TableItem {
  id: string;
  tableNumber: number;
  status: keyof typeof TABLE_STATUS_LABELS;
  currentSessionToken: string | null;
  currentQrToken: string | null;
  qrExpiresAt: string | null;
  sessionStartedAt: string | null;
}

export type FloorAction = "sync_tables" | "open_session" | "close_session" | "renew_qr";
export type FloorFields = {
  count?: number;
  tableNumber?: number;
  expectedSessionToken?: string | null;
  expectedQrToken?: string | null;
};

function uniqueTables(items: TableItem[]) {
  return Array.from(new Map(items.map((table) => [table.tableNumber, table])).values())
    .sort((a, b) => a.tableNumber - b.tableNumber);
}

// Floor plan reads (every 10 s), table actions and the ordering-QR dialog state.
// A mutation bumps the request version so an in-flight poll cannot overwrite its result.
export function useFloor() {
  const [tables, setTables] = useState<TableItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [processing, setProcessing] = useState<string | null>(null);
  const [canManageTables, setCanManageTables] = useState(false);
  const [storeSlug, setStoreSlug] = useState("");
  const [storeName, setStoreName] = useState("");
  const [storeAddress, setStoreAddress] = useState<string | null>(null);
  const [storeContactPhone, setStoreContactPhone] = useState<string | null>(null);
  const [storeMaxTables, setStoreMaxTables] = useState<number | null>(null);
  const [activeQrTable, setActiveQrTable] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [actionError, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const error = actionError ?? readError;
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);
  const requests = useRef({ version: 0, mounted: false });
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pendingRead = useRef<number | null>(null);
  const fetchTables = useCallback(async () => {
    if (!requests.current.mounted || busy.current || pendingRead.current === requests.current.version) return;
    const version = ++requests.current.version;
    pendingRead.current = version;
    try {
      const res = await fetch("/api/tables", { cache: "no-store" });
      const json = await res.json();
      if (version !== requests.current.version) return;
      if (!res.ok || !json.success) {
        if (res.status === 401 || res.status === 403) {
          setTables([]);
          setCanManageTables(false);
        }
        throw new Error(json.error || "โหลดผังโต๊ะไม่สำเร็จ");
      }
      setReadError(null);
      setTables(uniqueTables(json.data || []));
      setNow(Date.now());
      setStoreSlug(json.store?.slug || json.store?.id || "");
      setStoreName(json.store?.name || "");
      setStoreAddress(json.store?.address ?? null);
      setStoreContactPhone(json.store?.contactPhone ?? null);
      const rawMaxTables = json.store?.maxTables;
      setStoreMaxTables(
        typeof rawMaxTables === "number" && Number.isInteger(rawMaxTables) && rawMaxTables >= 1
          ? rawMaxTables
          : null
      );
      setCanManageTables(json.canManageTables === true);
    } catch (err) {
      if (version === requests.current.version) setReadError(err instanceof Error ? err.message : "ไม่สามารถเชื่อมต่อได้ กรุณาลองใหม่");
    } finally {
      if (pendingRead.current === version) pendingRead.current = null;
      if (version === requests.current.version) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const requestState = requests.current;
    requestState.mounted = true;
    const initialLoad = setTimeout(() => void fetchTables(), 0);
    const stopPolling = startVisiblePolling(() => { setNow(Date.now()); void fetchTables(); }, 10000);
    return () => {
      clearTimeout(initialLoad);
      stopPolling();
      requestState.mounted = false;
      requestState.version++;
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, [fetchTables]);

  const qrTable = tables.find((table) => table.tableNumber === activeQrTable && table.currentSessionToken);
  const qrExpired = qrTable ? (customerQrExpiresAt(qrTable) ?? 0) <= now : false;
  const expiryLabel = (table: TableItem) => {
    const expiry = customerQrExpiresAt(table);
    return expiry === null || expiry <= now ? "QR หมดอายุ" : "QR ใช้ได้ถึง " + new Date(expiry).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" }) + " น.";
  };

  // Resolves true when the server accepted the action.
  async function performAction(action: FloorAction, fields: FloorFields): Promise<boolean> {
    if (busy.current) return false;
    let ok = false;
    busy.current = true;
    requests.current.version++;
    setProcessing(action === "sync_tables" ? "count" : String(fields.tableNumber));
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/tables", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...fields }),
      });
      const json = await res.json();
      if (!requests.current.mounted) return false;
      if (!res.ok || !json.success) throw new Error(json.error || "บันทึกไม่สำเร็จ");
      ok = true;
      if (action === "sync_tables") {
        setTables(uniqueTables(json.data));
        setNotice(`บันทึกจำนวนโต๊ะเป็น ${fields.count} โต๊ะแล้ว`);
      } else {
        const updated: TableItem = json.data;
        setTables((previous) => previous.map((table) => table.tableNumber === updated.tableNumber ? updated : table));
        if (action === "open_session") {
          setCopied(false);
          setActiveQrTable(updated.tableNumber);
        } else if (action === "renew_qr") {
          setCopied(false);
          setActiveQrTable(updated.tableNumber);
          setNotice(`ออก QR ใหม่สำหรับโต๊ะ ${updated.tableNumber} แล้ว`);
        } else {
          setActiveQrTable(null);
          setNotice(`ปิดโต๊ะ ${updated.tableNumber} แล้ว`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "ไม่สามารถเชื่อมต่อได้ กรุณาลองใหม่");
    } finally {
      busy.current = false;
      setProcessing(null);
      void fetchTables();
    }
    return ok;
  }

  function getOrderingUrl(table: TableItem) {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return `${origin}/r/${encodeURIComponent(storeSlug)}/table/${table.tableNumber}?token=${encodeURIComponent(customerQrToken(table) || "")}`;
  }

  async function copyOrderingUrl(table: TableItem) {
    try {
      await navigator.clipboard.writeText(getOrderingUrl(table));
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("คัดลอกลิงก์ไม่ได้ กรุณาเลือกและคัดลอกลิงก์จากช่องใต้ QR");
    }
  }

  function showQr(tableNumber: number) { setCopied(false); setActiveQrTable(tableNumber); }

  return {
    tables, isLoading, processing, canManageTables, storeSlug, storeName, storeAddress, storeContactPhone, storeMaxTables, error, readError, notice, now,
    activeQrTable, setActiveQrTable, showQr, qrTable, qrExpired, expiryLabel, copied,
    performAction, fetchTables, clearError: () => setError(null), getOrderingUrl, copyOrderingUrl,
  };
}

export type Floor = ReturnType<typeof useFloor>;
