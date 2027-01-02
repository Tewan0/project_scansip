"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Category } from "@/lib/menu-fields";

function sortCategories(list: Category[]): Category[] {
  return [...list].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

export function CategoryManagerDialog({
  open,
  onOpenChange,
  categories,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: Category[];
  onChanged: () => void | Promise<void>;
}) {
  const [items, setItems] = useState<Category[]>(() => sortCategories(categories));
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const workingRef = useRef(false);

  if (!open) return null;

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = newName.trim();
    if (workingRef.current || !trimmed) return;
    workingRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const nextSortOrder =
        items.length > 0
          ? Math.max(...items.map((cat, idx) => cat.sortOrder ?? idx)) + 1
          : 0;
      const response = await fetch("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, sortOrder: nextSortOrder }),
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.data) {
        throw new Error(result.error || "เพิ่มหมวดหมู่ไม่สำเร็จ");
      }
      setItems((prev) => sortCategories([...prev, result.data as Category]));
      setNewName("");
      setNotice(`เพิ่มหมวดหมู่ “${result.data.name}” แล้ว`);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "เพิ่มหมวดหมู่ไม่สำเร็จ");
    } finally {
      workingRef.current = false;
      setBusy(false);
    }
  }

  async function handleRename(id: string) {
    const trimmed = editingName.trim();
    if (workingRef.current || !trimmed) return;
    workingRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/categories/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.data) {
        throw new Error(result.error || "เปลี่ยนชื่อหมวดหมู่ไม่สำเร็จ");
      }
      setItems((prev) =>
        sortCategories(
          prev.map((cat) => (cat.id === id ? (result.data as Category) : cat))
        )
      );
      setEditingId(null);
      setEditingName("");
      setNotice(`เปลี่ยนชื่อเป็น “${result.data.name}” แล้ว`);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "เปลี่ยนชื่อหมวดหมู่ไม่สำเร็จ");
    } finally {
      workingRef.current = false;
      setBusy(false);
    }
  }

  async function handleMove(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (workingRef.current || targetIndex < 0 || targetIndex >= items.length) return;
    workingRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const current = items[index];
      const neighbor = items[targetIndex];
      const reordered = [...items];
      reordered[index] = neighbor;
      reordered[targetIndex] = current;

      let updates: { id: string; sortOrder: number }[];
      if (
        current.sortOrder !== null &&
        neighbor.sortOrder !== null &&
        current.sortOrder !== neighbor.sortOrder
      ) {
        updates = [
          { id: current.id, sortOrder: neighbor.sortOrder },
          { id: neighbor.id, sortOrder: current.sortOrder },
        ];
      } else {
        updates = reordered
          .map((cat, idx) => ({ id: cat.id, sortOrder: idx, prev: cat.sortOrder }))
          .filter((entry) => entry.prev !== entry.sortOrder)
          .map(({ id, sortOrder }) => ({ id, sortOrder }));
      }

      const updatedById = new Map<string, Category>();
      for (const patch of updates) {
        const response = await fetch(`/api/categories/${patch.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sortOrder: patch.sortOrder }),
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.error || "จัดลำดับหมวดหมู่ไม่สำเร็จ");
        }
        updatedById.set(
          patch.id,
          result.data ?? {
            ...(reordered.find((c) => c.id === patch.id) as Category),
            sortOrder: patch.sortOrder,
          }
        );
      }

      setItems(
        sortCategories(reordered.map((cat) => updatedById.get(cat.id) ?? cat))
      );
      setNotice("อัปเดตลำดับหมวดหมู่แล้ว");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "จัดลำดับหมวดหมู่ไม่สำเร็จ");
    } finally {
      workingRef.current = false;
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (workingRef.current) return;
    workingRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/categories/${id}`, {
        method: "DELETE",
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || "ลบหมวดหมู่ไม่สำเร็จ");
      }
      setItems((prev) => prev.filter((cat) => cat.id !== id));
      setConfirmDeleteId(null);
      if (editingId === id) {
        setEditingId(null);
        setEditingName("");
      }
      setNotice("ลบหมวดหมู่แล้ว");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "ลบหมวดหมู่ไม่สำเร็จ");
    } finally {
      workingRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !workingRef.current) onOpenChange(false);
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>จัดการหมวดหมู่เมนู</DialogTitle>
          <DialogDescription>
            เพิ่ม เปลี่ยนชื่อ จัดลำดับ หรือลบหมวดหมู่ที่แสดงในหน้าสั่งอาหารของลูกค้า
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleCreate} className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="ชื่อหมวดหมู่ใหม่ เช่น เครื่องดื่ม, ของหวาน"
            aria-label="ชื่อหมวดหมู่ใหม่"
            disabled={busy}
            className="min-h-11 flex-1"
          />
          <Button
            type="submit"
            disabled={busy || !newName.trim()}
            className="min-h-11 shrink-0 gap-1.5"
          >
            <Plus className="size-4" aria-hidden="true" />
            เพิ่มหมวดหมู่
          </Button>
        </form>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        {notice && (
          <p
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
          >
            {notice}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
          {items.length === 0 ? (
            <p className="rounded-xl border border-dashed py-8 text-center text-sm text-muted-foreground">
              ยังไม่มีหมวดหมู่เมนู เพิ่มหมวดหมู่แรกด้านบนได้เลย
            </p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {items.map((cat, index) => {
                const isEditing = editingId === cat.id;
                const isConfirmingDelete = confirmDeleteId === cat.id;

                return (
                  <li key={cat.id} className="space-y-2 p-3">
                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          value={editingName}
                          onChange={(event) => setEditingName(event.target.value)}
                          aria-label={`ชื่อใหม่ของหมวดหมู่ ${cat.name}`}
                          disabled={busy}
                          className="min-h-11 w-full sm:min-w-0 sm:flex-1"
                        />
                        <Button
                          type="button"
                          className="min-h-11 gap-1"
                          disabled={busy || !editingName.trim()}
                          onClick={() => void handleRename(cat.id)}
                        >
                          <Check className="size-4" aria-hidden="true" />
                          บันทึก
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11"
                          disabled={busy}
                          onClick={() => {
                            setEditingId(null);
                            setEditingName("");
                          }}
                        >
                          <X className="size-4" aria-hidden="true" />
                          ยกเลิก
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <span className="min-w-0 flex-1 font-medium break-words">
                          {cat.name}
                        </span>
                        <div className="flex shrink-0 items-center justify-end gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="size-11"
                            disabled={busy || index === 0}
                            aria-label={`เลื่อนขึ้น ${cat.name}`}
                            title="เลื่อนขึ้น"
                            onClick={() => void handleMove(index, -1)}
                          >
                            <ArrowUp className="size-4" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="size-11"
                            disabled={busy || index === items.length - 1}
                            aria-label={`เลื่อนลง ${cat.name}`}
                            title="เลื่อนลง"
                            onClick={() => void handleMove(index, 1)}
                          >
                            <ArrowDown className="size-4" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="size-11"
                            disabled={busy}
                            aria-label={`แก้ไขชื่อ ${cat.name}`}
                            title="เปลี่ยนชื่อ"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setEditingId(cat.id);
                              setEditingName(cat.name);
                            }}
                          >
                            <Pencil className="size-4" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="size-11 text-destructive hover:border-destructive/40"
                            disabled={busy}
                            aria-label={`ลบหมวดหมู่ ${cat.name}`}
                            title="ลบหมวดหมู่"
                            onClick={() => {
                              setEditingId(null);
                              setConfirmDeleteId(
                                isConfirmingDelete ? null : cat.id
                              );
                            }}
                          >
                            <Trash2 className="size-4" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    )}

                    {isConfirmingDelete && (
                      <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
                        <p className="font-medium text-foreground">
                          ยืนยันลบหมวดหมู่ “{cat.name}” ?
                        </p>
                        <p className="text-xs text-muted-foreground">
                          เมนูในหมวดนี้จะไม่ถูกลบ แค่เปลี่ยนเป็นไม่ระบุหมวดหมู่
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="destructive"
                            className="min-h-11"
                            disabled={busy}
                            onClick={() => void handleDelete(cat.id)}
                          >
                            ยืนยันลบหมวดหมู่
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            className="min-h-11"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            ยกเลิก
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
