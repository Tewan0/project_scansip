"use client";

import { MENU_DESCRIPTION_MAX_LENGTH, MENU_DESCRIPTION_LENGTH_ERROR, type Category, type MenuItem } from "@/lib/menu-fields";
import { normalizeMenuOptionGroups, type MenuOptionGroup } from "@/lib/menu-options";
import { MenuOptionGroupsEditor } from "@/components/menu-option-groups-editor";
import { imageUploadProblem, IMAGE_ACCEPT, IMAGE_UPLOAD_HINT, safeImagePreviewSrc } from "@/lib/image-upload";
import { useState, useEffect, useRef } from "react";
import {
  X,
  Save,
  Loader2,
  Upload,
  ImagePlus,
  Tag,
  Layers,
  FileText,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { updateMenuItem } from "@/app/actions/menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { SafeImage } from "@/components/safe-image";

interface EditMenuItemModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: MenuItem | null;
  categories: Category[];
  onSuccess: (updatedItem: MenuItem) => void;
}

export default function EditMenuItemModal({
  isOpen,
  onClose,
  item,
  categories,
  onSuccess,
}: EditMenuItemModalProps) {
  const [name, setName] = useState(item?.name || "");
  const [categoryId, setCategoryId] = useState(item?.categoryId || "");
  const [price, setPrice] = useState(String(item?.price ?? ""));
  const [description, setDescription] = useState(item?.description || "");
  const [isAvailable, setIsAvailable] = useState(item?.isAvailable ?? true);
  const [optionGroups, setOptionGroups] = useState<MenuOptionGroup[]>(() =>
    normalizeMenuOptionGroups(item?.optionGroups)
  );

  const [imagePreview, setImagePreview] = useState<string | null>(item?.imageUrl || null);
  const [newImageFile, setNewImageFile] = useState<File | null>(null);
  const [removeImage, setRemoveImage] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);

  useEffect(() => () => {
    if (imagePreview?.startsWith("blob:")) URL.revokeObjectURL(imagePreview);
  }, [imagePreview]);

  if (!isOpen || !item) return null;

  const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const problem = imageUploadProblem(file);
    if (problem) {
      setErrorMessage(problem);
      e.target.value = "";
      return;
    }

    setNewImageFile(file);
    setImagePreview(safeImagePreviewSrc(URL.createObjectURL(file)));
    setRemoveImage(false);
    setErrorMessage(null);
  };

  const handleRemoveImage = () => {
    setNewImageFile(null);
    setImagePreview(null);
    setRemoveImage(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleResetImage = () => {
    setNewImageFile(null);
    setImagePreview(item.imageUrl || null);
    setRemoveImage(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;

    if (!name.trim()) {
      setErrorMessage("กรุณาระบุชื่อเมนู");
      return;
    }

    if (!price || isNaN(Number(price)) || Number(price) < 0) {
      setErrorMessage("กรุณาระบุราคาที่ถูกต้อง");
      return;
    }

    if (description.length > MENU_DESCRIPTION_MAX_LENGTH) {
      setErrorMessage(MENU_DESCRIPTION_LENGTH_ERROR);
      return;
    }

    try {
      submitting.current = true;
      setIsSubmitting(true);
      setErrorMessage(null);
      setSuccessMessage(null);

      const formData = new FormData();
      formData.append("name", name.trim());
      formData.append("description", description.trim());
      formData.append("price", price);
      formData.append("unitPrice", price);
      formData.append("categoryId", categoryId || "");
      formData.append("isAvailable", String(isAvailable));
      formData.append("optionGroups", JSON.stringify(optionGroups));

      if (newImageFile) {
        formData.append("image", newImageFile);
      }

      if (removeImage) {
        formData.append("removeImage", "true");
      }

      const result = await updateMenuItem(item.id, formData);

      if (result.success && result.data) {
        setSuccessMessage("บันทึกการแก้ไขเรียบร้อยแล้ว");
        onSuccess(result.data);
        onClose();
      } else {
        setErrorMessage(result.error || "เกิดข้อผิดพลาดในการบันทึกข้อมูล");
      }
    } catch (err: unknown) {
      console.error("Failed to update menu item:", err);
      const msg =
        err instanceof Error ? err.message : "เกิดข้อผิดพลาดในการบันทึกข้อมูล";
      setErrorMessage(msg);
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  const hasImageChanged = newImageFile !== null || removeImage;
  const previewSrc = safeImagePreviewSrc(imagePreview);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open && !submitting.current) onClose(); }}>
      <DialogContent showCloseButton={false} className="sm:max-w-xl max-h-[90dvh] p-0 gap-0 overflow-hidden flex flex-col">
        <div className="p-4 border-b border-border flex justify-between items-center bg-card shrink-0">
          <div className="flex items-center gap-2">
            <Tag className="size-4 text-foreground" aria-hidden="true" />
            <DialogTitle className="text-base font-bold text-foreground">
              แก้ไขเมนูอาหาร
            </DialogTitle>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="ปิดหน้าต่างแก้ไขเมนู"
            disabled={isSubmitting}
            className="size-11 shrink-0"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
        <DialogDescription className="sr-only">
          แก้ไขข้อมูลเมนูแล้วกดบันทึก การยกเลิกจะไม่บันทึกการแก้ไข
        </DialogDescription>

        <form
          onSubmit={handleSubmit}
          className="p-4 space-y-4 min-h-0 overflow-y-auto overscroll-contain flex-1"
        >
          {errorMessage && (
            <div role="alert" className="p-3 bg-destructive/10 border border-destructive/30 text-destructive rounded-lg text-sm flex items-start gap-2">
              <AlertCircle className="size-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300 rounded-lg text-sm flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              <span>{successMessage}</span>
            </div>
          )}

          <fieldset disabled={isSubmitting} className="min-w-0 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs flex items-center gap-1.5">
                  <ImagePlus className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>รูปภาพเมนู</span>
                </Label>
                {hasImageChanged && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={handleResetImage}
                    className="h-8 gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <RotateCcw className="size-3" aria-hidden="true" />
                    คืนค่ารูปเดิม
                  </Button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                {previewSrc ? (
                  <div className="relative size-20 rounded-lg overflow-hidden border border-border bg-muted shrink-0">
                    <SafeImage
                      src={previewSrc}
                      alt="ตัวอย่างรูปเมนู"
                      sizes="80px"
                      fallback={<ImagePlus className="size-5 text-muted-foreground" aria-hidden="true" />}
                    />
                    {newImageFile && (
                      <span className="absolute bottom-0 inset-x-0 bg-primary/90 text-primary-foreground text-[10px] text-center py-0.5 font-medium">
                        รูปใหม่
                      </span>
                    )}
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSubmitting}
                    onClick={() => !isSubmitting && fileInputRef.current?.click()}
                    className="size-20 rounded-lg border-2 border-dashed border-border flex flex-col items-center justify-center gap-0.5 text-muted-foreground bg-muted/40 hover:bg-muted shrink-0"
                  >
                    <Upload className="size-5" aria-hidden="true" />
                    <span className="text-[10px]">เลือกรูป</span>
                  </Button>
                )}

                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-xs text-muted-foreground">{IMAGE_UPLOAD_HINT}</p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={IMAGE_ACCEPT}
                    className="hidden"
                    onChange={handleImageFileChange}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isSubmitting}
                      onClick={() => fileInputRef.current?.click()}
                      className="h-auto min-h-9 py-2 whitespace-normal text-xs"
                    >
                      <Upload data-icon="inline-start" aria-hidden="true" />
                      <span>{imagePreview ? "เปลี่ยนรูปภาพใหม่" : "อัปโหลดรูปภาพจากอุปกรณ์"}</span>
                    </Button>
                    {previewSrc && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleRemoveImage}
                        disabled={isSubmitting}
                        aria-label="ลบรูปภาพเมนู"
                        className="h-auto min-h-9 py-2 whitespace-normal text-xs text-destructive hover:border-destructive/40"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        <span>ลบรูปภาพ</span>
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-menu-name" className="text-xs flex items-center gap-1.5">
                <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>ชื่อเมนู *</span>
              </Label>
              <Input
                id="edit-menu-name"
                required
                placeholder="เช่น มัทฉะลาเต้เย็น"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-9 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="edit-menu-category" className="text-xs flex items-center gap-1.5">
                  <Layers className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>หมวดหมู่</span>
                </Label>
                <select
                  id="edit-menu-category"
                  className="w-full h-9 px-3 rounded-lg border border-input bg-background text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 cursor-pointer"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  <option value="">ไม่ระบุหมวดหมู่</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-menu-price" className="text-xs flex items-center gap-1.5">
                  <span className="font-bold text-xs text-muted-foreground" aria-hidden="true">฿</span>
                  <span>ราคา (บาท) *</span>
                </Label>
                <Input
                  id="edit-menu-price"
                  required
                  placeholder="เช่น 85.00"
                  type="number"
                  step="0.01"
                  min="0"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-menu-description" className="text-xs flex items-center gap-1.5">
                <FileText className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>คำอธิบายเมนู</span>
              </Label>
              <textarea
                id="edit-menu-description"
                maxLength={MENU_DESCRIPTION_MAX_LENGTH}
                aria-describedby="edit-menu-description-count"
                rows={2}
                className="w-full p-2.5 rounded-lg border border-input bg-background text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 resize-none"
                placeholder="รายละเอียด ส่วนผสม หรือรสชาติ..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <p id="edit-menu-description-count" className="text-xs text-muted-foreground text-right">
                {description.length.toLocaleString("th-TH")} / 1,000 ตัวอักษร
              </p>
            </div>

            <MenuOptionGroupsEditor
              value={optionGroups}
              onChange={setOptionGroups}
              disabled={isSubmitting}
            />

            <div className="pt-2 border-t border-border flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-semibold text-foreground block">
                  สถานะการจำหน่าย
                </span>
                <span className="text-xs text-muted-foreground">
                  {isAvailable
                    ? "เมนูนี้เปิดจำหน่ายและแสดงให้ลูกค้าสั่งได้"
                    : "ระงับการสั่งชั่วคราว (สินค้าหมด)"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsAvailable(!isAvailable)}
                role="switch"
                aria-checked={isAvailable}
                aria-label="เปิดจำหน่ายเมนู"
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                  isAvailable ? "bg-emerald-700" : "bg-muted-foreground/40"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                    isAvailable ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </fieldset>

          <div className="flex justify-end gap-2 pt-3 border-t border-border shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSubmitting}
              onClick={onClose}
            >
              ยกเลิก
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="size-4" data-icon="inline-start" aria-hidden="true" />
              )}
              <span>{isSubmitting ? "กำลังบันทึก..." : "บันทึกการแก้ไข"}</span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
