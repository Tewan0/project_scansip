"use client";

import { imageUploadProblem, IMAGE_ACCEPT, IMAGE_UPLOAD_HINT } from "@/lib/image-upload";
import { publicStoreUrlPrefix } from "@/lib/public-origin";
import { formatStoreSlug } from "@/lib/slug";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

// Shadcn UI Components
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

// Lucide Icons
import {
  CheckCircle2,
  Store,
  CreditCard,
  Clock,
  Upload,
  Trash2,
  Globe,
  AlertCircle,
  RotateCw,
  Coffee,
  Save,
  Check,
  Phone,
  ShieldCheck,
  Armchair,
  Sparkles,
  MapPin,
  Link2,
  Camera,
  Lock,
} from "lucide-react";
import { useSlugAvailability } from "@/hooks/use-slug-availability";
import { TableCountSettings } from "@/components/table-count-settings";
import {
  STORE_PLAN_LABELS,
  STORE_STATUS_LABELS,
  type StorePlan,
  type StoreStatus,
} from "@/lib/store-governance";

function safeHttpsUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || !trimmed.startsWith("https://")) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname ? parsed.href : null;
  } catch {
    return null;
  }
}

export default function SettingsPage() {
  const router = useRouter();
  const [storeName, setStoreName] = useState("");
  const [promptPayNumber, setPromptPayNumber] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [address, setAddress] = useState("");
  const [socialUrl, setSocialUrl] = useState("");
  const [openingTime, setOpeningTime] = useState("08:00");
  const [closingTime, setClosingTime] = useState("18:00");
  const [currency, setCurrency] = useState("THB");
  const [logoUrl, setLogoUrl] = useState("");
  const [storefrontPhotoPath, setStorefrontPhotoPath] = useState("");
  const [storefrontPhotoUrl, setStorefrontPhotoUrl] = useState("");
  const [storeMeta, setStoreMeta] = useState<{
    status?: StoreStatus;
    plan?: StorePlan;
    maxTables?: number;
    dailyAiLimit?: number;
  } | null>(null);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [logoUploadError, setLogoUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingStorefront, setIsUploadingStorefront] = useState(false);
  const [storefrontUploadError, setStorefrontUploadError] = useState<string | null>(null);
  const storefrontFileInputRef = useRef<HTMLInputElement>(null);

  // Slug states
  const [slug, setSlug] = useState("");
  const [originalSlug, setOriginalSlug] = useState("");
  const { slugStatus, slugError, resetSlugCheck } = useSlugAvailability(slug, originalSlug);

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const busy = useRef(false);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
  }, []);

  const formatSlug = formatStoreSlug;

  useEffect(() => {
    const fetchStore = async () => {
      try {
        setIsLoading(true);
        setLoadError(false);
        const res = await fetch("/api/store");
        const json = await res.json();
        if (res.ok && json.success && json.data) {
          setStoreName(json.data.name || "");
          setPromptPayNumber(json.data.promptPayNumber || "");
          setContactPhone(json.data.contactPhone || "");
          setAddress(json.data.address || "");
          setSocialUrl(json.data.socialUrl || "");
          setOpeningTime(json.data.openingTime || "08:00");
          setClosingTime(json.data.closingTime || "18:00");
          setCurrency(json.data.currency || "THB");
          setLogoUrl(json.data.logoUrl || "");
          setStorefrontPhotoPath(json.data.storefrontPhotoPath || "");
          setStorefrontPhotoUrl(safeHttpsUrl(json.data.storefrontPhotoUrl) || "");
          const initialSlug = json.data.slug || "";
          setSlug(initialSlug);
          setOriginalSlug(initialSlug);
          if (
            json.data.status !== undefined ||
            json.data.plan !== undefined ||
            json.data.maxTables !== undefined ||
            json.data.dailyAiLimit !== undefined
          ) {
            setStoreMeta({
              status: json.data.status,
              plan: json.data.plan,
              maxTables: json.data.maxTables,
              dailyAiLimit: json.data.dailyAiLimit,
            });
          } else {
            setStoreMeta(null);
          }
        } else throw new Error("โหลดข้อมูลร้านไม่สำเร็จ");
      } catch (err) {
        console.error("Failed to load store settings:", err);
        setLoadError(true);
      } finally {
        setIsLoading(false);
      }
    };

    fetchStore();
  }, [loadAttempt]);

  const handleSlugChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextSlug = formatSlug(e.target.value);
    if (nextSlug === slug) return;
    setSlug(nextSlug);
    resetSlugCheck();
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (busy.current || loadError || isLoading) return;
    const file = e.target.files?.[0];
    if (!file) return;

    const problem = imageUploadProblem(file);
    if (problem) {
      setLogoUploadError(problem);
      e.target.value = "";
      return;
    }

    busy.current = true;
    try {
      setIsUploadingLogo(true);
      setLogoUploadError(null);

      const formData = new FormData();
      formData.append("file", file);
      formData.append("bucket", "restaurant-logos");

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.success && data.url) {
        setLogoUrl(data.url);
      } else {
        setLogoUploadError(data.error || "เกิดข้อผิดพลาดในการอัปโหลดรูปภาพ");
      }
    } catch (err) {
      console.error("Logo upload error:", err);
      setLogoUploadError("ไม่สามารถอัปโหลดรูปภาพได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      busy.current = false;
      setIsUploadingLogo(false);
    }
  };

  const handleRemoveLogo = () => {
    if (busy.current || loadError || isLoading) return;
    setLogoUrl("");
    setLogoUploadError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

  };

  const handleStorefrontFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (busy.current || loadError || isLoading) return;
    const file = e.target.files?.[0];
    if (!file) return;

    const problem = imageUploadProblem(file);
    if (problem) {
      setStorefrontUploadError(problem);
      e.target.value = "";
      return;
    }

    busy.current = true;
    try {
      setIsUploadingStorefront(true);
      setStorefrontUploadError(null);

      const formData = new FormData();
      formData.append("file", file);
      formData.append("bucket", "store-verifications");

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.success && data.path) {
        setStorefrontPhotoPath(data.path);
        setStorefrontPhotoUrl(safeHttpsUrl(data.signedUrl || data.url) || "");
      } else {
        setStorefrontUploadError(data.error || "เกิดข้อผิดพลาดในการอัปโหลดรูปหน้าร้าน");
      }
    } catch (err) {
      console.error("Storefront photo upload error:", err);
      setStorefrontUploadError("ไม่สามารถอัปโหลดรูปหน้าร้านได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      busy.current = false;
      setIsUploadingStorefront(false);
      e.target.value = "";
    }
  };

  const handleRemoveStorefrontPhoto = () => {
    if (busy.current || loadError || isLoading) return;
    setStorefrontPhotoPath("");
    setStorefrontPhotoUrl("");
    setStorefrontUploadError(null);
    if (storefrontFileInputRef.current) {
      storefrontFileInputRef.current.value = "";
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy.current || isLoading || loadError || slugStatus === "checking") return;
    if (slugStatus === "unavailable") {
      setErrorMessage("กรุณาเปลี่ยนลิงก์ร้านให้ไม่ซ้ำกับร้านอื่นก่อนบันทึก");
      return;
    }
    if (socialUrl.trim() && !safeHttpsUrl(socialUrl)) {
      setErrorMessage("ลิงก์เพจร้านหรือแผนที่ต้องขึ้นต้นด้วย https://");
      return;
    }

    busy.current = true;
    try {
      setIsSaving(true);
      setSaved(false);
      setErrorMessage(null);
      const res = await fetch("/api/store", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: storeName.trim(),
          promptPayNumber: promptPayNumber.trim(),
          contactPhone: contactPhone.trim() || null,
          address: address.trim() || null,
          socialUrl: socialUrl.trim() || null,
          openingTime,
          closingTime,
          currency,
          logoUrl: logoUrl.trim() || null,
          storefrontPhotoPath: storefrontPhotoPath.trim() || null,
          slug: slug.trim(),
        }),
      });

      const json = await res.json();
      if (res.ok && json.success) {
        setSaved(true);
        if (json.data?.slug) {
          setOriginalSlug(json.data.slug);
          setSlug(json.data.slug);
          resetSlugCheck();
        }
        if (json.data?.contactPhone !== undefined) {
          setContactPhone(json.data.contactPhone || "");
        }
        if (json.data?.address !== undefined) {
          setAddress(json.data.address || "");
        }
        if (json.data?.socialUrl !== undefined) {
          setSocialUrl(json.data.socialUrl || "");
        }
        if (json.data?.storefrontPhotoPath !== undefined) {
          setStorefrontPhotoPath(json.data.storefrontPhotoPath || "");
        }
        if (json.data?.storefrontPhotoUrl !== undefined) {
          setStorefrontPhotoUrl(safeHttpsUrl(json.data.storefrontPhotoUrl) || "");
        }
        router.refresh();
        if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
        savedTimerRef.current = setTimeout(() => setSaved(false), 3500);
      } else {
        setErrorMessage(json.error || "เกิดข้อผิดพลาดในการบันทึกข้อมูล");
      }
    } catch (err) {
      console.error("Failed to save store settings:", err);
      setErrorMessage("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      busy.current = false;
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div role="status" className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-4xl mx-auto font-sans">
        <span className="sr-only">กำลังโหลดการตั้งค่าร้าน</span>
        <Skeleton className="h-8 w-44 rounded-lg" />
        <Card className="p-6 space-y-6">
          <Skeleton className="h-24 w-full rounded-xl" />
          <div className="space-y-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
          </div>
        </Card>
      </div>
    );
  }

  if (loadError) return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <p role="alert" className="text-destructive">โหลดข้อมูลร้านไม่สำเร็จ กรุณาลองใหม่ก่อนแก้ไขการตั้งค่า</p>
      <Button onClick={() => setLoadAttempt((value) => value + 1)}>ลองโหลดอีกครั้ง</Button>
    </div>
  );

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-4xl mx-auto font-sans">
      {/* Top Header */}
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            ตั้งค่าข้อมูลร้านค้า
          </h1>
        </div>
        <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
          จัดการชื่อร้าน โลโก้ ลิงก์หน้าร้าน เวลาเปิด-ปิด และเบอร์พร้อมเพย์รับชำระเงิน
        </p>
      </div>

      {/* Success Notification Banner */}
      {saved && (
        <div role="status" className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs flex items-center gap-2 animate-fadeIn">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
          <span>บันทึกการตั้งค่าร้านค้าเรียบร้อยแล้ว</span>
        </div>
      )}

      {/* Error Banner */}
      {errorMessage && (
        <div role="alert" className="p-3 rounded-lg border border-destructive/30 bg-destructive/10 text-destructive text-xs flex items-center gap-2 animate-fadeIn">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Read-only Store Status & Quota Summary */}
      {storeMeta && (
        <Card className="border-border">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>สถานะร้านและโควตาแพ็กเกจ</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2 text-xs">
            {storeMeta.status && (
              <Badge
                variant="outline"
                className={
                  storeMeta.status === "active"
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : storeMeta.status === "pending_review"
                    ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
                    : "border-destructive/40 bg-destructive/10 text-destructive"
                }
              >
                {STORE_STATUS_LABELS[storeMeta.status] ?? storeMeta.status}
              </Badge>
            )}
            {storeMeta.plan && (
              <Badge variant="secondary">
                แพ็กเกจ {STORE_PLAN_LABELS[storeMeta.plan] ?? storeMeta.plan}
              </Badge>
            )}
            {typeof storeMeta.maxTables === "number" && (
              <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2.5 py-1 tabular-nums text-foreground">
                <Armchair className="size-3.5 text-muted-foreground" aria-hidden="true" />
                สูงสุด {storeMeta.maxTables} โต๊ะ
              </span>
            )}
            {typeof storeMeta.dailyAiLimit === "number" && (
              <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2.5 py-1 tabular-nums text-foreground">
                <Sparkles className="size-3.5 text-muted-foreground" aria-hidden="true" />
                ผู้ช่วย AI {storeMeta.dailyAiLimit.toLocaleString("th-TH")} ครั้ง/วัน
                {storeMeta.dailyAiLimit === 0 ? " (ปิดใช้งาน)" : ""}
              </span>
            )}
          </CardContent>
        </Card>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <fieldset disabled={isSaving || isUploadingLogo || isUploadingStorefront} className="min-w-0 space-y-6">
        {/* Section 1: Logo & Visual Identity */}
        <Card className="border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-bold">โลโก้และเอกลักษณ์ร้านค้า</CardTitle>
            <CardDescription className="text-xs">
              รูปภาพโลโก้จะแสดงบนหน้าแดชบอร์ด เมนูลูกค้า และป้าย QR Code
            </CardDescription>
          </CardHeader>

          <CardContent>
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <Avatar size="lg" className="size-20 rounded-xl border border-border shrink-0">
                {logoUrl ? (
                  <AvatarImage src={logoUrl} alt="โลโก้ร้านค้า" className="object-cover" />
                ) : null}
                <AvatarFallback className="rounded-xl bg-muted text-foreground">
                  <Coffee className="size-8 opacity-40" />
                </AvatarFallback>
              </Avatar>

              <div className="space-y-2 flex-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={IMAGE_ACCEPT}
                  className="hidden"
                  onChange={handleLogoFileChange}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploadingLogo}
                    variant="outline"
                    className="h-10 text-sm"
                  >
                    {isUploadingLogo ? (
                      <RotateCw className="size-3.5 animate-spin" />
                    ) : (
                      <Upload data-icon="inline-start" />
                    )}
                    <span>{logoUrl ? "เปลี่ยนรูปภาพโลโก้" : "อัปโหลดรูปภาพ"}</span>
                  </Button>

                  {logoUrl && (
                    <Button
                      type="button"
                      onClick={handleRemoveLogo}
                      disabled={isUploadingLogo}
                      variant="outline"
                      className="h-10 text-sm text-destructive hover:border-destructive/40"
                    >
                      <Trash2 data-icon="inline-start" />
                      <span>ลบรูปภาพ</span>
                    </Button>
                  )}
                </div>

                <p className="text-[11px] text-muted-foreground">
                  {IMAGE_UPLOAD_HINT} (แนะนำอัตราส่วน 1:1)
                </p>
                <p className="text-xs text-muted-foreground">การเปลี่ยนหรือลบโลโก้จะมีผลเมื่อกดบันทึกการตั้งค่า</p>

                {logoUploadError && (
                  <p role="alert" className="text-xs text-destructive flex items-center gap-1">
                    <AlertCircle className="size-3" aria-hidden="true" />
                    <span>{logoUploadError}</span>
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Section 2: Store Information & URL */}
        <Card className="border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-bold">ข้อมูลร้านค้าและการเข้าถึง</CardTitle>
            <CardDescription className="text-xs">
              กำหนดชื่อร้านค้าและที่อยู่ URL เว็บไซต์สำหรับลูกค้าสแกนสั่ง
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {/* Store Name */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="store-name" className="text-xs flex items-center gap-1.5">
                  <Store className="size-3.5 text-muted-foreground" />
                  <span>ชื่อร้านค้า *</span>
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {storeName.length}/100 ตัวอักษร
                </span>
              </div>
              <Input
                id="store-name"
                required
                maxLength={100}
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="เช่น ScanSip Cafe & Roastery"
                className="h-9 text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                จำกัดความยาวไม่เกิน 100 ตัวอักษร
              </p>
            </div>

            {/* Store URL Slug */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="store-slug" className="text-xs flex items-center gap-1.5">
                  <Globe className="size-3.5 text-muted-foreground" />
                  <span>ลิงก์ร้าน *</span>
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {slug.length}/100 ตัวอักษร
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex flex-wrap items-center gap-y-2 w-full min-w-0 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
                  <span className="text-muted-foreground select-none">{publicStoreUrlPrefix()}</span>
                  <input
                    id="store-slug"
                    type="text"
                    required
                    maxLength={100}
                    value={slug}
                    onChange={handleSlugChange}
                    className="min-w-24 w-24 flex-1 bg-transparent font-mono text-foreground outline-none font-semibold pl-1"
                    placeholder="my-cafe"
                  />
                  {slugStatus === "checking" && (
                    <RotateCw className="size-3.5 animate-spin text-muted-foreground shrink-0" aria-hidden="true" />
                  )}
                  {slugStatus === "available" && (
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-0.5 shrink-0">
                      <Check className="size-3" aria-hidden="true" /> ว่าง
                    </span>
                  )}
                  {slugStatus === "unavailable" && (
                    <span className="text-[11px] text-destructive font-semibold shrink-0">
                      ไม่ว่าง
                    </span>
                  )}
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                จำกัดความยาวไม่เกิน 100 ตัวอักษร
              </p>
              {slugError && (
                <p role="alert" className="text-xs text-destructive">{slugError}</p>
              )}
            </div>

            {/* Contact Phone / LINE ID */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="contact-phone" className="text-xs flex items-center gap-1.5">
                  <Phone className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>เบอร์ติดต่อร้าน / LINE ID</span>
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {contactPhone.length}/40 ตัวอักษร
                </span>
              </div>
              <Input
                id="contact-phone"
                maxLength={40}
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="เช่น 089-123-4567 หรือ LINE @mycafe"
                className="h-9 text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                ข้อมูลติดต่อสำหรับผู้ดูแลระบบในการประสานงาน (ไม่แสดงบนหน้าสั่งอาหารลูกค้า)
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Section 2.5: Store Verification Details (Private) */}
        <Card className="border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-bold flex items-center gap-2">
              <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>ข้อมูลยืนยันตัวตนร้าน (ส่วนตัว)</span>
            </CardTitle>
            <CardDescription className="text-xs">
              เก็บเป็นส่วนตัว เห็นเฉพาะเจ้าของร้านและผู้ดูแลระบบเพื่อตรวจสอบตัวตน ไม่เผยแพร่บนหน้าสาธารณะ
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {/* Store Address */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="store-address" className="text-xs flex items-center gap-1.5">
                  <MapPin className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>ที่อยู่ร้าน / ย่านที่ตั้ง</span>
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {address.length}/300 ตัวอักษร
                </span>
              </div>
              <Input
                id="store-address"
                maxLength={300}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="เช่น ซอยอารีย์ 1 พญาไท กรุงเทพฯ"
                className="h-9 text-xs"
              />
            </div>

            {/* Store Social / Google Maps URL */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="store-social-url" className="text-xs flex items-center gap-1.5">
                  <Link2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>ลิงก์เพจร้าน หรือ Google Maps</span>
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {socialUrl.length}/300 ตัวอักษร
                </span>
              </div>
              <Input
                id="store-social-url"
                type="url"
                maxLength={300}
                value={socialUrl}
                onChange={(e) => setSocialUrl(e.target.value)}
                placeholder="https://maps.google.com/... หรือ https://facebook.com/..."
                className="h-9 text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                ต้องขึ้นต้นด้วย https://
              </p>
            </div>

            {/* Private Storefront Photo */}
            <div className="space-y-2">
              <Label className="text-xs flex items-center gap-1.5">
                <Camera className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>รูปหน้าร้านจริง / เคาน์เตอร์บาร์ (ส่วนตัว)</span>
              </Label>

              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div className="w-36 h-24 rounded-xl border border-border bg-muted/40 overflow-hidden shrink-0 flex items-center justify-center">
                  {storefrontPhotoUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={storefrontPhotoUrl}
                      alt="รูปหน้าร้านจริงสำหรับยืนยันตัวตน"
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-muted-foreground px-2 text-center">
                      <Camera className="size-6 opacity-50" aria-hidden="true" />
                      <span className="text-[11px]">
                        {storefrontPhotoPath ? "อัปโหลดแล้ว" : "ยังไม่มีรูปหน้าร้าน"}
                      </span>
                    </div>
                  )}
                </div>

                <div className="space-y-2 flex-1">
                  <input
                    ref={storefrontFileInputRef}
                    type="file"
                    accept={IMAGE_ACCEPT}
                    className="hidden"
                    onChange={handleStorefrontFileChange}
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      onClick={() => storefrontFileInputRef.current?.click()}
                      disabled={isUploadingStorefront}
                      variant="outline"
                      className="h-10 text-sm"
                    >
                      {isUploadingStorefront ? (
                        <RotateCw className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload data-icon="inline-start" />
                      )}
                      <span>{storefrontPhotoPath ? "เปลี่ยนรูปหน้าร้าน" : "อัปโหลดรูปหน้าร้าน"}</span>
                    </Button>

                    {storefrontPhotoPath && (
                      <Button
                        type="button"
                        onClick={handleRemoveStorefrontPhoto}
                        disabled={isUploadingStorefront}
                        variant="outline"
                        className="h-10 text-sm text-destructive hover:border-destructive/40"
                      >
                        <Trash2 data-icon="inline-start" />
                        <span>ลบรูปหน้าร้าน</span>
                      </Button>
                    )}
                  </div>

                  <p className="text-[11px] text-muted-foreground">
                    {IMAGE_UPLOAD_HINT} · เก็บเป็นส่วนตัว เห็นเฉพาะเจ้าของร้านและผู้ดูแลระบบ
                  </p>
                  <p className="text-xs text-muted-foreground">
                    การเปลี่ยนหรือลบรูปหน้าร้านจะมีผลเมื่อกดบันทึกการตั้งค่า
                  </p>

                  {storefrontUploadError && (
                    <p role="alert" className="text-xs text-destructive flex items-center gap-1">
                      <AlertCircle className="size-3" aria-hidden="true" />
                      <span>{storefrontUploadError}</span>
                    </p>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Section 3: Operating Hours & PromptPay */}
        <Card className="border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-bold">เวลาทำการและการรับชำระเงิน</CardTitle>
            <CardDescription className="text-xs">
              ตั้งค่าช่วงเวลาเปิด-ปิดร้าน และเบอร์พร้อมเพย์รับเงินจากลูกค้า
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {/* Opening & Closing Times */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="open-time" className="text-xs flex items-center gap-1.5">
                  <Clock className="size-3.5 text-muted-foreground" />
                  <span>เวลาเปิดร้าน</span>
                </Label>
                <Input
                  id="open-time"
                  type="time"
                  value={openingTime}
                  onChange={(e) => setOpeningTime(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="close-time" className="text-xs flex items-center gap-1.5">
                  <Clock className="size-3.5 text-muted-foreground" />
                  <span>เวลาปิดร้าน</span>
                </Label>
                <Input
                  id="close-time"
                  type="time"
                  value={closingTime}
                  onChange={(e) => setClosingTime(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            {/* PromptPay Number */}
            <div className="space-y-1.5">
              <Label htmlFor="promptpay-no" className="text-xs flex items-center gap-1.5">
                <CreditCard className="size-3.5 text-muted-foreground" />
                <span>เบอร์พร้อมเพย์รับเงิน (PromptPay)</span>
              </Label>
              <Input
                id="promptpay-no"
                placeholder="เช่น 0891234567 หรือ เลขบัตรประชาชน 13 หลัก"
                value={promptPayNumber}
                onChange={(e) => setPromptPayNumber(e.target.value)}
                className="h-9 text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                ระบบจะสร้าง QR Code พร้อมเพย์ให้ลูกค้าสแกนจ่ายเงินตรงเข้าบัญชีคุณทันทีเมื่อเช็กบิล
              </p>
            </div>
          </CardContent>

          <CardFooter className="p-4 border-t border-border flex justify-end">
            <Button
              type="submit"
              disabled={
                isSaving ||
                isUploadingLogo ||
                isUploadingStorefront ||
                slugStatus === "checking" ||
                slugStatus === "unavailable"
              }
              className="min-h-11 px-5 text-sm font-semibold"
            >
              {isSaving ? (
                <>
                  <RotateCw className="size-3.5 animate-spin" />
                  <span>กำลังบันทึก...</span>
                </>
              ) : (
                <>
                  <Save data-icon="inline-start" />
                  <span>บันทึกการตั้งค่าร้านค้า</span>
                </>
              )}
            </Button>
          </CardFooter>
        </Card>
        </fieldset>
      </form>
      <TableCountSettings />
    </div>
  );
}
