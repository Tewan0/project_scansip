"use client";

import { imageUploadProblem, IMAGE_ACCEPT, IMAGE_UPLOAD_HINT, MAX_STOREFRONT_PHOTOS } from "@/lib/image-upload";
import { publicStoreUrlPrefix } from "@/lib/public-origin";
import { formatStoreSlug } from "@/lib/slug";

import { useState, useTransition, useEffect, useRef } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { notoSerifThai } from "@/app/fonts/serif-thai";
import { LogoutButton } from "@/components/logout-button";
import { SafeImage } from "@/components/safe-image";
import { TurnstileWidget } from "@/components/turnstile-widget";
import { useSlugAvailability } from "@/hooks/use-slug-availability";
import { useRouter } from "next/navigation";
import { createStoreOnboarding } from "@/app/actions/owner-auth";
import { createClient } from "@/utils/supabase/client";
import {
  Store,
  Clock,
  CreditCard,
  Sparkles,
  ArrowRight,
  Loader2,
  Coffee,
  CheckCircle2,
  XCircle,
  Globe,
  Image as ImageIcon,
  AlertCircle,
  LogOut,
  Upload,
  Trash2,
  Phone,
  MapPin,
  Link2,
  Camera,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardHeader, CardDescription, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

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

interface StorefrontPhotoItem {
  path: string;
  previewUrl: string;
}

export default function OwnerOnboardingPage() {
  const router = useRouter();
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null);
  const [storeName, setStoreName] = useState("");
  const [slug, setSlug] = useState("");
  const [isSlugManuallyEdited, setIsSlugManuallyEdited] = useState(false);
  const { slugStatus, slugError, resetSlugCheck } = useSlugAvailability(slug);

  const [promptPayNumber, setPromptPayNumber] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [address, setAddress] = useState("");
  const [socialUrl, setSocialUrl] = useState("");
  const [storefrontPhotos, setStorefrontPhotos] = useState<StorefrontPhotoItem[]>([]);
  const [isUploadingStorefront, setIsUploadingStorefront] = useState(false);
  const [storefrontUploadError, setStorefrontUploadError] = useState<string | null>(null);
  const storefrontFileInputRef = useRef<HTMLInputElement>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [openingTime, setOpeningTime] = useState("08:00");
  const [closingTime, setClosingTime] = useState("18:00");
  const [logoUrl, setLogoUrl] = useState("");
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [logoUploadError, setLogoUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const problem = imageUploadProblem(file);
    if (problem) {
      setLogoUploadError(problem);
      e.target.value = "";
      return;
    }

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
      if (data.success && data.url) {
        setLogoUrl(data.url);
      } else {
        setLogoUploadError(data.error || "เกิดข้อผิดพลาดในการอัปโหลดรูปภาพ");
      }
    } catch (err) {
      console.error("Logo upload error:", err);
      setLogoUploadError("ไม่สามารถอัปโหลดรูปภาพได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setIsUploadingLogo(false);
    }
  };

  const handleRemoveLogo = async () => {
    const prevLogo = logoUrl;
    setLogoUrl("");
    setLogoUploadError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    if (prevLogo) {
      try {
        await fetch("/api/upload", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: prevLogo, bucket: "restaurant-logos" }),
        });
      } catch (err) {
        console.error("Failed to delete logo file:", err);
      }
    }
  };

  const handleStorefrontFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files ?? []);
    if (selectedFiles.length === 0) return;

    const remaining = MAX_STOREFRONT_PHOTOS - storefrontPhotos.length;
    if (remaining <= 0) {
      setStorefrontUploadError(`อัปโหลดรูปหน้าร้านได้สูงสุด ${MAX_STOREFRONT_PHOTOS} รูป`);
      e.target.value = "";
      return;
    }

    const filesToProcess = selectedFiles.slice(0, remaining);
    const overflowed = selectedFiles.length > remaining;
    const validFiles: File[] = [];
    let firstProblem: string | null = null;
    for (const file of filesToProcess) {
      const problem = imageUploadProblem(file);
      if (problem) {
        if (!firstProblem) firstProblem = problem;
      } else {
        validFiles.push(file);
      }
    }

    if (validFiles.length === 0) {
      setStorefrontUploadError(firstProblem || "ไม่สามารถอัปโหลดรูปหน้าร้านได้");
      e.target.value = "";
      return;
    }

    try {
      setIsUploadingStorefront(true);
      setStorefrontUploadError(firstProblem);
      const uploaded: StorefrontPhotoItem[] = [];
      let uploadError: string | null = firstProblem;

      for (const file of validFiles) {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("bucket", "store-verifications");

        const res = await fetch("/api/upload", {
          method: "POST",
          body: formData,
        });

        const data = await res.json();
        if (res.ok && data.success && data.path) {
          uploaded.push({
            path: data.path,
            previewUrl: safeHttpsUrl(data.signedUrl || data.url) || "",
          });
        } else {
          uploadError = data.error || "เกิดข้อผิดพลาดในการอัปโหลดรูปหน้าร้าน";
          break;
        }
      }

      if (uploaded.length > 0) {
        setStorefrontPhotos((prev) => {
          const seen = new Set(prev.map((item) => item.path));
          const next = [...prev];
          for (const item of uploaded) {
            if (seen.has(item.path) || next.length >= MAX_STOREFRONT_PHOTOS) continue;
            seen.add(item.path);
            next.push(item);
          }
          return next;
        });
      }

      if (uploadError) {
        setStorefrontUploadError(uploadError);
      } else if (overflowed) {
        setStorefrontUploadError(`อัปโหลดรูปหน้าร้านได้สูงสุด ${MAX_STOREFRONT_PHOTOS} รูป`);
      }
    } catch (err) {
      console.error("Storefront photo upload error:", err);
      setStorefrontUploadError("ไม่สามารถอัปโหลดรูปหน้าร้านได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setIsUploadingStorefront(false);
      e.target.value = "";
    }
  };

  const handleRemoveStorefrontPhoto = async (targetPath: string) => {
    setStorefrontPhotos((prev) => prev.filter((item) => item.path !== targetPath));
    setStorefrontUploadError(null);
    if (storefrontFileInputRef.current) {
      storefrontFileInputRef.current.value = "";
    }

    if (targetPath) {
      try {
        await fetch("/api/upload", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bucket: "store-verifications", path: targetPath }),
        });
      } catch (err) {
        console.error("Failed to delete storefront photo file:", err);
      }
    }
  };

  const formatSlug = formatStoreSlug;

  // Auto-generate slug as store name changes if not manually edited
  const handleStoreNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setStoreName(val);
    if (!isSlugManuallyEdited) {
      const nextSlug = formatSlug(val);
      if (nextSlug !== slug) {
        setSlug(nextSlug);
        resetSlugCheck();
      }
    }
  };

  const handleSlugChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setIsSlugManuallyEdited(true);
    const nextSlug = formatSlug(e.target.value);
    if (nextSlug !== slug) {
      setSlug(nextSlug);
      resetSlugCheck();
    }
  };

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      if (!cancelled && data?.user?.email) {
        setCurrentUserEmail(data.user.email);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (slugStatus === "checking") return;
    if (!storeName.trim() || !slug.trim()) {
      setErrorMessage("กรุณาระบุชื่อร้านค้าและลิงก์ร้าน");
      return;
    }

    if (slugStatus === "unavailable") {
      setErrorMessage("กรุณาเลือกลิงก์ร้านอื่นที่ไม่ซ้ำกับร้านที่มีอยู่");
      return;
    }

    if (socialUrl.trim() && !safeHttpsUrl(socialUrl)) {
      setErrorMessage("ลิงก์เพจร้านหรือแผนที่ต้องขึ้นต้นด้วย https://");
      return;
    }

    if (Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()) && !turnstileToken) {
      setErrorMessage("กรุณายืนยันตัวตนว่าไม่ใช่บอทก่อนสร้างร้านค้า");
      return;
    }

    setErrorMessage(null);
    startTransition(async () => {
      try {
        const storefrontPhotoPaths = storefrontPhotos.map((item) => item.path);
        const result = await createStoreOnboarding({
          name: storeName.trim(),
          slug: slug.trim(),
          promptpayNumber: promptPayNumber.trim() || null,
          contactPhone: contactPhone.trim() || null,
          address: address.trim() || null,
          socialUrl: socialUrl.trim() || null,
          storefrontPhotoPaths,
          storefrontPhotoPath: storefrontPhotoPaths[0] ?? null,
          openingTime,
          closingTime,
          logoUrl: logoUrl.trim() || null,
          turnstileToken: turnstileToken || undefined,
        });

        if (result.success) {
          router.push(result.redirectUrl || "/dashboard");
        } else {
          setErrorMessage(result.error || "เกิดข้อผิดพลาดในการสร้างร้านค้า");
          if (result.redirectUrl) {
            router.push(result.redirectUrl);
          }
        }
      } catch (err: unknown) {
        console.error("Submission error:", err);
        setErrorMessage("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง");
      }
    });
  };

  return (
    <div className={`landing ${notoSerifThai.variable} relative min-h-dvh flex flex-col items-center justify-center p-4 sm:p-8 overflow-x-clip`}>

      <main id="main-content" className="max-w-xl w-full">
        {/* Account Info & Sign Out Bar */}
        <div className="mb-3 flex justify-end"><ThemeToggle /></div>
        {currentUserEmail && (
          <div className="mb-4 px-4 py-2.5 rounded-xl bg-card border border-border flex flex-wrap items-center justify-between gap-2 text-xs shadow-2xs">
            <div className="flex items-center gap-2 text-muted-foreground min-w-0 flex-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="block text-[11px] leading-tight">เข้าสู่ระบบด้วย</span>
                <strong className="block truncate text-foreground font-semibold">{currentUserEmail}</strong>
              </div>
            </div>
            <LogoutButton
              variant="ghost"
              confirmTitle="ยืนยันการเปลี่ยนบัญชี"
              confirmDescription="คุณต้องการออกจากระบบเพื่อเปลี่ยนบัญชีใช่หรือไม่?"
              confirmLabel="เปลี่ยนบัญชี"
              className="min-h-11 shrink-0 text-destructive hover:text-destructive hover:bg-destructive/10"
            >
              <LogOut className="w-3.5 h-3.5" data-icon="inline-start" />
              เปลี่ยนบัญชี
            </LogoutButton>
          </div>
        )}

        <Card className="landing-card rounded-none animate-cardEnter">
          <CardHeader className="text-center pb-6 pt-8">
            <div className="w-12 h-12 bg-primary text-primary-foreground rounded-xl flex items-center justify-center mx-auto mb-3 shadow-2xs">
              <Coffee className="w-6 h-6" />
            </div>
            <h1 className="font-display text-2xl font-bold tracking-normal">
              เริ่มต้นตั้งค่าร้านค้าของคุณ
            </h1>
            <CardDescription className="text-xs sm:text-sm">
              กรอกรายละเอียดร้านเพื่อสร้างระบบจัดการโต๊ะ เมนูอาหาร และลิงก์สั่งอาหารผ่าน QR Code
            </CardDescription>
          </CardHeader>

          <CardContent>
            {errorMessage && (
              <div role="alert" className="mb-6 p-3.5 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-xs flex items-start gap-2.5 animate-shake">
                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" aria-hidden="true" />
                <span className="flex-1">{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Store Name */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <Label htmlFor="onboarding-store-name" className="flex items-center gap-1.5 text-xs font-semibold">
                    <Store className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    ชื่อร้านค้า <span className="text-destructive">*</span>
                  </Label>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {storeName.length}/100 ตัวอักษร
                  </span>
                </div>
                <Input
                  id="onboarding-store-name"
                  type="text"
                  required
                  maxLength={100}
                  placeholder="เช่น Slow Bar Coffee, กาแฟริมทาง"
                  value={storeName}
                  onChange={handleStoreNameChange}
                  className="h-10 text-sm"
                />
                <p className="text-[11px] text-muted-foreground">
                  จำกัดความยาวไม่เกิน 100 ตัวอักษร
                </p>
              </div>

              {/* Store Slug */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <Label htmlFor="onboarding-store-slug" className="flex items-center gap-1.5 text-xs font-semibold">
                    <Globe className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    ลิงก์ร้าน <span className="text-destructive">*</span>
                  </Label>
                  {slugStatus === "checking" && (
                    <span className="shrink-0 text-xs text-muted-foreground flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" /> กำลังตรวจสอบ...
                    </span>
                  )}
                  {slugStatus === "available" && (
                    <Badge variant="outline" className="h-auto max-w-full whitespace-normal border-emerald-500/30 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 text-[11px] py-0.5">
                      <CheckCircle2 className="w-3 h-3 mr-1 shrink-0" aria-hidden="true" /> ใช้ได้
                    </Badge>
                  )}
                  {slugStatus === "unavailable" && (
                    <Badge variant="outline" className="h-auto max-w-full whitespace-normal border-destructive/30 text-destructive bg-destructive/10 text-[11px] py-0.5">
                      <XCircle className="w-3 h-3 mr-1 shrink-0" aria-hidden="true" /> {slugError || "ลิงก์นี้มีร้านอื่นใช้แล้ว"}
                    </Badge>
                  )}
                </div>

                <div
                  className={`flex items-center w-full min-w-0 min-h-11 rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 text-sm transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 ${
                    slugStatus === "unavailable"
                      ? "border-destructive focus-within:border-destructive focus-within:ring-destructive/30"
                      : slugStatus === "available"
                      ? "border-emerald-600 focus-within:border-emerald-600 focus-within:ring-emerald-600/30"
                      : ""
                  }`}
                >
                  <span className="max-w-[55%] truncate text-xs text-muted-foreground font-mono select-none shrink-0">
                    {publicStoreUrlPrefix()}
                  </span>
                  <input
                    id="onboarding-store-slug"
                    type="text"
                    required
                    maxLength={100}
                    placeholder="my-coffee-shop"
                    value={slug}
                    onChange={handleSlugChange}
                    className="min-w-[8rem] flex-1 bg-transparent pl-1 font-mono text-sm text-foreground placeholder:text-muted-foreground outline-none"
                  />
                </div>
                {slug && (
                  <p className="break-all font-mono text-[11px] text-muted-foreground">
                    {publicStoreUrlPrefix()}{slug}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted-foreground">
                  <p>จำกัดความยาวไม่เกิน 100 ตัวอักษร</p>
                  <span className="shrink-0">{slug.length}/100 ตัวอักษร</span>
                </div>
              </div>

              {/* PromptPay Number */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <Label htmlFor="onboarding-promptpay" className="flex items-center gap-1.5 text-xs font-semibold">
                    <CreditCard className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                    เบอร์พร้อมเพย์รับเงิน (PromptPay)
                  </Label>
                </div>
                <Input
                  id="onboarding-promptpay"
                  type="text"
                  placeholder="เบอร์มือถือ หรือ เลขบัตรประชาชน 13 หลัก"
                  value={promptPayNumber}
                  onChange={(e) => setPromptPayNumber(e.target.value)}
                  className="h-10 text-sm"
                />
                <p className="text-[11px] text-muted-foreground">
                  ระบบจะสร้าง QR Code พร้อมเพย์ตามยอดสั่งซื้อให้ลูกค้าสแกนจ่ายได้ทันที
                </p>
              </div>

              {/* Contact Phone / LINE ID */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <Label htmlFor="onboarding-contact-phone" className="flex items-center gap-1.5 text-xs font-semibold">
                    <Phone className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                    เบอร์ติดต่อร้าน / LINE ID (ตัวเลือก)
                  </Label>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {contactPhone.length}/40 ตัวอักษร
                  </span>
                </div>
                <Input
                  id="onboarding-contact-phone"
                  type="text"
                  maxLength={40}
                  placeholder="เช่น 089-123-4567 หรือ LINE @mycafe"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="h-10 text-sm"
                />
                <p className="text-[11px] text-muted-foreground">
                  สำหรับให้ทีมงานติดต่อยืนยันการเปิดร้านหรือประสานงานสำคัญ
                </p>
              </div>

              {/* Opening & Closing Hours */}
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="onboarding-open-time" className="flex items-center gap-1 text-xs font-semibold">
                    <Clock className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    เวลาเปิดร้าน
                  </Label>
                  <Input
                    id="onboarding-open-time"
                    type="time"
                    value={openingTime}
                    onChange={(e) => setOpeningTime(e.target.value)}
                    className="h-10 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="onboarding-close-time" className="flex items-center gap-1 text-xs font-semibold">
                    <Clock className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    เวลาปิดร้าน
                  </Label>
                  <Input
                    id="onboarding-close-time"
                    type="time"
                    value={closingTime}
                    onChange={(e) => setClosingTime(e.target.value)}
                    className="h-10 text-sm"
                  />
                </div>
              </div>

              {/* Restaurant Logo Upload */}
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1.5 text-xs font-semibold">
                  <ImageIcon className="w-3.5 h-3.5 text-primary" />
                  โลโก้ร้านค้า (ตัวเลือก)
                </Label>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept={IMAGE_ACCEPT}
                  onChange={handleLogoFileChange}
                  className="hidden"
                />

                <p className="text-xs text-muted-foreground">{IMAGE_UPLOAD_HINT}</p>

                {logoUrl ? (
                  <div className="p-3 rounded-xl bg-muted/40 border border-border flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-[11rem] flex-1">
                      <div className="relative w-12 h-12 rounded-lg border border-border overflow-hidden bg-background shrink-0 flex items-center justify-center">
                        <SafeImage
                          src={logoUrl}
                          alt="โลโก้ร้านค้า"
                          sizes="48px"
                          fallback={<Store className="size-5 text-muted-foreground" aria-hidden="true" />}
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> อัปโหลดสำเร็จ
                        </p>
                        <p className="text-[11px] text-muted-foreground truncate">
                          พร้อมแสดงบนหัวเว็บและใบเสร็จ
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-10"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isUploadingLogo}
                      >
                        เปลี่ยนรูป
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={handleRemoveLogo}
                        disabled={isUploadingLogo}
                        className="size-10 text-destructive hover:text-destructive hover:bg-destructive/10"
                        aria-label="ลบรูปภาพโลโก้"
                        title="ลบรูปภาพ"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isUploadingLogo}
                    onClick={() => !isUploadingLogo && fileInputRef.current?.click()}
                    className={`w-full border border-dashed rounded-xl p-4 flex flex-col items-center justify-center text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                      isUploadingLogo
                        ? "bg-muted/50 border-muted"
                        : "border-border hover:border-primary/50 hover:bg-muted/30"
                    }`}
                  >
                    {isUploadingLogo ? (
                      <span className="flex flex-col items-center gap-1 py-1">
                        <Loader2 className="w-5 h-5 animate-spin text-primary" />
                        <span className="text-xs font-medium text-foreground">กำลังอัปโหลดรูปภาพโลโก้...</span>
                      </span>
                    ) : (
                      <>
                        <span className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-1.5">
                          <Upload className="w-4 h-4" />
                        </span>
                        <span className="text-xs font-semibold text-foreground">
                          คลิกเพื่อเลือกไฟล์รูปภาพโลโก้
                        </span>
                        <span className="text-[11px] text-muted-foreground mt-0.5">
                          รองรับไฟล์ JPG, PNG, WEBP แนะนำขนาดสี่เหลี่ยมจัตุรัส
                        </span>
                      </>
                    )}
                  </button>
                )}

                {logoUploadError && (
                  <p role="alert" className="text-[11px] text-destructive flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {logoUploadError}
                  </p>
                )}
              </div>

              {/* Optional Store Verification Details */}
              <div className="space-y-4 rounded-xl border border-border bg-muted/25 p-4">
                <div className="space-y-1">
                  <h2 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Lock className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                    ข้อมูลยืนยันตัวตนร้าน (ช่วยให้ผู้ดูแลระบบอนุมัติได้เร็วขึ้น)
                  </h2>
                  <p className="text-[11px] text-muted-foreground">
                    ข้อมูลในส่วนนี้เป็นตัวเลือกเสริมเพื่อประกอบการตรวจสอบร้านจริงก่อนเปิดใช้งาน
                  </p>
                </div>

                {/* Store Address */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <Label htmlFor="onboarding-address" className="flex items-center gap-1.5 text-xs font-semibold">
                      <MapPin className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                      ที่อยู่ร้าน / ย่านที่ตั้ง
                    </Label>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {address.length}/300 ตัวอักษร
                    </span>
                  </div>
                  <Input
                    id="onboarding-address"
                    type="text"
                    maxLength={300}
                    placeholder="เช่น ซอยอารีย์ 1 พญาไท กรุงเทพฯ"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="h-10 text-sm bg-background"
                  />
                </div>

                {/* Store Social / Map URL */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <Label htmlFor="onboarding-social-url" className="flex items-center gap-1.5 text-xs font-semibold">
                      <Link2 className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                      ลิงก์เพจร้าน หรือ Google Maps
                    </Label>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {socialUrl.length}/300 ตัวอักษร
                    </span>
                  </div>
                  <Input
                    id="onboarding-social-url"
                    type="url"
                    maxLength={300}
                    placeholder="https://maps.google.com/... หรือ https://facebook.com/..."
                    value={socialUrl}
                    onChange={(e) => setSocialUrl(e.target.value)}
                    className="h-10 text-sm bg-background"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    ต้องขึ้นต้นด้วย https://
                  </p>
                </div>

                {/* Private Storefront Photo Upload (up to MAX_STOREFRONT_PHOTOS) */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <Label className="flex items-center gap-1.5 text-xs font-semibold">
                      <Camera className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                      รูปหน้าร้านจริง / เคาน์เตอร์บาร์ (ส่วนตัว)
                    </Label>
                    <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                      ({storefrontPhotos.length}/{MAX_STOREFRONT_PHOTOS} รูป)
                    </span>
                  </div>

                  <input
                    ref={storefrontFileInputRef}
                    type="file"
                    multiple
                    accept={IMAGE_ACCEPT}
                    onChange={handleStorefrontFileChange}
                    className="hidden"
                  />

                  <p className="text-[11px] text-muted-foreground">
                    เก็บเป็นส่วนตัว เห็นเฉพาะเจ้าของร้านและผู้ดูแลระบบเพื่อตรวจสอบตัวตน ไม่เผยแพร่บนหน้าสาธารณะ (สูงสุด {MAX_STOREFRONT_PHOTOS} รูป · {IMAGE_UPLOAD_HINT})
                  </p>

                  {storefrontPhotos.length > 0 && (
                    <div className="grid grid-cols-1 min-[375px]:grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {storefrontPhotos.map((photo, index) => (
                        <div
                          key={photo.path}
                          className="rounded-xl border border-border bg-background overflow-hidden flex flex-col"
                        >
                          <div className="relative h-24 w-full bg-muted flex items-center justify-center overflow-hidden">
                            {photo.previewUrl ? (
                              <SafeImage
                                src={photo.previewUrl}
                                alt={`ตัวอย่างรูปหน้าร้านจริง รูปที่ ${index + 1}`}
                                sizes="180px"
                                unoptimized
                                fallback={<Camera className="size-5 text-muted-foreground" aria-hidden="true" />}
                              />
                            ) : (
                              <Camera className="size-5 text-muted-foreground" aria-hidden="true" />
                            )}
                            <span className="absolute left-1.5 top-1.5 rounded bg-background/90 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-foreground">
                              รูปที่ {index + 1}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-1 px-2 py-1.5 border-t border-border">
                            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1 truncate">
                              <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" /> อัปโหลดแล้ว
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => void handleRemoveStorefrontPhoto(photo.path)}
                              disabled={isUploadingStorefront}
                              className="size-8 shrink-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                              aria-label={`ลบรูปหน้าร้านรูปที่ ${index + 1}`}
                              title="ลบรูปนี้"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {storefrontPhotos.length < MAX_STOREFRONT_PHOTOS && (
                    storefrontPhotos.length === 0 ? (
                      <button
                        type="button"
                        disabled={isUploadingStorefront}
                        onClick={() => !isUploadingStorefront && storefrontFileInputRef.current?.click()}
                        className={`w-full border border-dashed rounded-xl p-4 flex flex-col items-center justify-center text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                          isUploadingStorefront
                            ? "bg-muted/50 border-muted"
                            : "bg-background border-border hover:border-primary/50 hover:bg-muted/30"
                        }`}
                      >
                        {isUploadingStorefront ? (
                          <span className="flex flex-col items-center gap-1 py-1">
                            <Loader2 className="w-5 h-5 animate-spin text-primary" />
                            <span className="text-xs font-medium text-foreground">กำลังอัปโหลดรูปหน้าร้าน...</span>
                          </span>
                        ) : (
                          <>
                            <span className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-1.5">
                              <Upload className="w-4 h-4" />
                            </span>
                            <span className="text-xs font-semibold text-foreground">
                              คลิกเพื่ออัปโหลดรูปหน้าร้านจริง / เคาน์เตอร์บาร์
                            </span>
                            <span className="text-[11px] text-muted-foreground mt-0.5">
                              เลือกได้สูงสุด {MAX_STOREFRONT_PHOTOS} รูป ช่วยให้ผู้ดูแลระบบตรวจสอบและอนุมัติร้านได้เร็วขึ้น
                            </span>
                          </>
                        )}
                      </button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isUploadingStorefront}
                        onClick={() => storefrontFileInputRef.current?.click()}
                        className="w-full min-h-10 text-xs"
                      >
                        {isUploadingStorefront ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            <span>กำลังอัปโหลดรูปหน้าร้าน...</span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              เพิ่มรูปหน้าร้าน (เหลืออีก {MAX_STOREFRONT_PHOTOS - storefrontPhotos.length} รูป)
                            </span>
                          </>
                        )}
                      </Button>
                    )
                  )}

                  {storefrontUploadError && (
                    <p role="alert" className="text-[11px] text-destructive flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {storefrontUploadError}
                    </p>
                  )}
                </div>
              </div>

              <TurnstileWidget
                onToken={(token) => setTurnstileToken(token)}
                onExpire={() => setTurnstileToken("")}
              />

              <p className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                หลังสร้างร้าน คุณสามารถเตรียมเมนูและตั้งค่าร้านได้ทันที ส่วนหน้า QR ลูกค้าและผู้ช่วย AI จะเปิดเมื่อผู้ดูแลระบบอนุมัติร้าน
              </p>

              {/* Submit Button */}
              <div className="pt-2">
                <Button
                  type="submit"
                  size="lg"
                  disabled={
                    isPending ||
                    isUploadingLogo ||
                    isUploadingStorefront ||
                    !storeName.trim() ||
                    !slug.trim() ||
                    slugStatus === "checking" ||
                    slugStatus === "unavailable"
                  }
                  className="w-full h-auto min-h-11 py-2.5 whitespace-normal text-center text-sm font-medium justify-center cursor-pointer shadow-xs"
                >
                  {isPending ? (
                    <>
                      <Loader2 className="w-4 h-4 shrink-0 animate-spin" data-icon="inline-start" />
                      กำลังสร้างร้านค้าและกำหนดสิทธิ์...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 shrink-0" data-icon="inline-start" />
                      สร้างร้านค้าและเข้าสู่แดชบอร์ด
                      <ArrowRight className="w-4 h-4 shrink-0" data-icon="inline-end" />
                    </>
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

