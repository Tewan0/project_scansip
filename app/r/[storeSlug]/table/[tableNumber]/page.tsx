"use client";

import dynamic from "next/dynamic";
import { useState, useEffect, useCallback, useRef, use } from "react";
import { CustomerSessionPanel } from "@/components/customer-session-panel";
import { CustomerCartDialog, type CustomerCartLineView } from "@/components/customer-cart-dialog";
import { MenuItemDetailDialog } from "@/components/menu-item-detail-dialog";
import { SafeImage } from "@/components/safe-image";
import { useCustomerCart } from "@/hooks/use-customer-cart";
import { addCartLine, cartStorageKey, MAX_CART_LINES, MAX_CART_QUANTITY } from "@/lib/customer-cart";
import { bahtToCents } from "@/lib/money";
import {
  buildBestEffortSelectedOptions,
  hasAnyOptions,
  hasRequiredOptions,
  normalizeMenuOptionGroups,
  safeResolveSelectedOptions,
  type MenuOptionGroup,
} from "@/lib/menu-options";
import {
  Coffee,
  ShoppingBag,
  Plus,
  ChevronRight,
  X,
  FileQuestion,
  UtensilsCrossed,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonRegion } from "@/components/loading-skeletons";

import { useSearchParams } from "next/navigation";
import { notoSerifThai } from "@/app/fonts/serif-thai";

const CustomerChatbot = dynamic(
  () => import("@/components/customer-chatbot").then((m) => m.CustomerChatbot),
  { ssr: false }
);

// Customer pages use the home page's "paper menu" theme (.landing) so the brand carries from the
// landing to the table; shadcn components inside pick up the palette from .landing.

interface Category {
  id: string;
  name: string;
}

interface MenuItem {
  id: string;
  name: string;
  description: string | null;
  price: string | number;
  imageUrl: string | null;
  isAvailable: boolean;
  categoryId: string | null;
  category?: Category | null;
  optionGroups?: MenuOptionGroup[];
}

interface TablePageProps {
  params: Promise<{ storeSlug: string; tableNumber: string }>;
}

export default function TenantCustomerTableOrderingPage({ params }: TablePageProps) {
  const resolvedParams = use(params);
  const storeSlug = resolvedParams.storeSlug;
  const tableNumber = resolvedParams.tableNumber;
  const searchParams = useSearchParams();
  const sessionToken = searchParams.get("token") || "";
  const cartKey = cartStorageKey(storeSlug, tableNumber, sessionToken);
  return (
    <CustomerOrdering
      key={cartKey || JSON.stringify([storeSlug, tableNumber])}
      storeSlug={storeSlug}
      tableNumber={tableNumber}
      sessionToken={sessionToken}
      cartKey={cartKey}
    />
  );
}

function CustomerOrdering({
  storeSlug,
  tableNumber,
  sessionToken,
  cartKey,
}: {
  storeSlug: string;
  tableNumber: string;
  sessionToken: string;
  cartKey: string;
}) {
  const [sessionValidation, setSessionValidation] = useState<{
    isValid: boolean;
    isChecking: boolean;
    reason?: string;
    message?: string;
  }>({
    isValid: true,
    isChecking: true,
  });

  const [storeInfo, setStoreInfo] = useState<{
    id?: string;
    name: string;
    openingTime: string;
    closingTime: string;
    logoUrl?: string | null;
    aiEnabled: boolean;
  }>({
    name: "กำลังโหลดชื่อร้าน...",
    openingTime: "08:00",
    closingTime: "18:00",
    logoUrl: null,
    aiEnabled: false,
  });

  const [menuList, setMenuList] = useState<MenuItem[]>([]);
  const [categoriesList, setCategoriesList] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("ทั้งหมด");
  const [isLoading, setIsLoading] = useState(true);
  const [menuLoadError, setMenuLoadError] = useState("");
  const [storeInactiveMessage, setStoreInactiveMessage] = useState("");

  const { draft, ready: cartReady, persistent, updateDraft, beginCheckout, releaseCheckout } = useCustomerCart(cartKey);
  const customerNote = draft.customerNote;
  const cart: CustomerCartLineView[] = draft.items.map((line) => {
    const found = menuList.find((item) => item.id === line.menuItemId);
    if (!found) {
      return {
        lineId: line.lineId,
        menuItem: {
          id: line.menuItemId,
          name: line.name,
          price: 0,
          isAvailable: false,
        },
        unitPriceCents: 0,
        selectedOptions: [],
        unavailableReason: "เมนูนี้หมดหรือไม่มีในร้านแล้ว กรุณานำออกก่อนสั่ง",
        quantity: line.quantity,
        note: line.note,
      };
    }
    const groups = normalizeMenuOptionGroups(found.optionGroups);
    const baseCents = bahtToCents(found.price);
    if (!found.isAvailable) {
      return {
        lineId: line.lineId,
        menuItem: found,
        unitPriceCents: baseCents,
        selectedOptions: buildBestEffortSelectedOptions(groups, line.selectedOptionIds),
        unavailableReason: "เมนูนี้หมดหรือไม่มีในร้านแล้ว กรุณานำออกก่อนสั่ง",
        quantity: line.quantity,
        note: line.note,
      };
    }
    const resolved = safeResolveSelectedOptions(groups, line.selectedOptionIds);
    if (resolved.ok) {
      return {
        lineId: line.lineId,
        menuItem: found,
        unitPriceCents: baseCents + resolved.deltaCents,
        selectedOptions: resolved.selectedOptions,
        quantity: line.quantity,
        note: line.note,
      };
    }
    const matched = buildBestEffortSelectedOptions(groups, line.selectedOptionIds);
    const deltaCents = matched.reduce((sum, opt) => sum + opt.priceDeltaCents, 0);
    return {
      lineId: line.lineId,
      menuItem: { ...found, isAvailable: false },
      unitPriceCents: baseCents + deltaCents,
      selectedOptions: matched,
      unavailableReason: `${resolved.error} กรุณานำออกแล้วเลือกใหม่`,
      quantity: line.quantity,
      note: line.note,
    };
  });
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const checkoutInFlight = useRef(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [cartError, setCartError] = useState("");
  const [historyRevision, setHistoryRevision] = useState(0);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedMenuItem, setSelectedMenuItem] = useState<MenuItem | null>(null);
  const [detailQuantity, setDetailQuantity] = useState(1);
  const [detailNote, setDetailNote] = useState("");
  const [detailSelectedOptionIds, setDetailSelectedOptionIds] = useState<string[]>([]);

  const validateSession = useCallback(async () => {
    try {
      setSessionValidation((prev) => ({ ...prev, isChecking: true }));
      const res = await fetch(
        `/api/tables/validate?store=${encodeURIComponent(storeSlug)}&table=${encodeURIComponent(tableNumber)}`,
        {
          cache: "no-store",
          headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined,
        }
      );
      const json = await res.json();
      if (res.ok && json.success && json.valid) {
        setSessionValidation({ isValid: true, isChecking: false });
      } else {
        if (json.success && ["table_closed", "session_expired"].includes(json.reason)) {
          updateDraft(() => ({ items: [], customerNote: "" }));
        }
        const serverMessage =
          (typeof json.message === "string" && json.message.trim()) ||
          (typeof json.error === "string" && json.error.trim()) ||
          "โต๊ะนี้ยังไม่ได้เปิดใช้งาน กรุณาติดต่อพนักงาน";
        const inactive = res.status === 403 || json.reason === "store_inactive";
        if (inactive) {
          setStoreInactiveMessage(serverMessage);
        }
        setSessionValidation({
          isValid: false,
          isChecking: false,
          reason: inactive ? "store_inactive" : json.reason,
          message: serverMessage,
        });
      }
    } catch (err) {
      console.error("Session validation error:", err);
      setSessionValidation({
        isValid: false,
        isChecking: false,
        message: "ไม่สามารถตรวจสอบสถานะของโต๊ะได้ กรุณาติดต่อพนักงาน",
      });
    }
  }, [storeSlug, tableNumber, sessionToken, updateDraft]);

  const reloadMenu = useCallback(async () => {
    try {
      const menuRes = await fetch(`/api/menu?store=${encodeURIComponent(storeSlug)}`, {
        cache: "no-store",
      });
      const menuJson = await menuRes.json();
      if (menuRes.ok && menuJson.success && Array.isArray(menuJson.data)) {
        setMenuList(menuJson.data);
        return true;
      }
      return false;
    } catch (err) {
      console.error("Error reloading customer menu:", err);
      return false;
    }
  }, [storeSlug]);

  const loadData = useCallback(async () => {
    try {
      setIsLoading(true);
      setMenuLoadError("");
      const [storeRes, catRes, menuOk] = await Promise.all([
        fetch(`/api/store?store=${encodeURIComponent(storeSlug)}`),
        fetch(`/api/categories?store=${encodeURIComponent(storeSlug)}`),
        reloadMenu(),
      ]);

      const [storeJson, catJson] = await Promise.all([
        storeRes.json(),
        catRes.json(),
      ]);
      if (storeRes.status === 403 && typeof storeJson?.error === "string" && storeJson.error.trim()) {
        const message = storeJson.error.trim();
        setStoreInactiveMessage(message);
        setMenuLoadError(message);
        return;
      }
      if (!storeRes.ok || !catRes.ok || !menuOk || !storeJson.success || !catJson.success) {
        throw new Error("โหลดเมนูไม่สำเร็จ รายการในตะกร้ายังเก็บไว้ กรุณาลองอีกครั้ง");
      }
      setStoreInactiveMessage("");

      if (storeJson.success && storeJson.data) {
        setStoreInfo({
          id: storeJson.data.id,
          name: storeJson.data.name,
          openingTime: storeJson.data.openingTime,
          closingTime: storeJson.data.closingTime,
          logoUrl: storeJson.data.logoUrl || null,
          aiEnabled: Boolean(storeJson.data.aiEnabled),
        });
      }

      if (catJson.success && catJson.data) {
        setCategoriesList(catJson.data);
      }
    } catch (err) {
      console.error("Error loading customer menu:", err);
      setMenuLoadError("โหลดเมนูไม่สำเร็จ รายการในตะกร้ายังเก็บไว้ กรุณาลองอีกครั้ง");
    } finally {
      setIsLoading(false);
    }
  }, [storeSlug, reloadMenu]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void validateSession();
      void loadData();
    }, 0);
    return () => clearTimeout(timer);
  }, [validateSession, loadData]);

  const canCheckout =
    cartReady &&
    !sessionValidation.isChecking &&
    sessionValidation.isValid &&
    !isSubmittingOrder &&
    (Boolean(draft.requestId) || (!isLoading && !menuLoadError));
  const canEditCart = canCheckout && !draft.requestId;
  const hasUnavailableItems = cart.some((line) => !line.menuItem.isAvailable || Boolean(line.unavailableReason));

  const addToCart = (item: MenuItem, qty = 1, note = "", selectedOptionIds?: string[]) => {
    if (!item.isAvailable || !canEditCart || checkoutInFlight.current) return false;
    let added = false;
    updateDraft((previous) => {
      const next = addCartLine(previous, {
        menuItemId: item.id,
        name: item.name,
        quantity: qty,
        note,
        ...(selectedOptionIds?.length ? { selectedOptionIds } : {}),
      });
      added = next !== null;
      return next ?? previous;
    });
    setCartError(
      added
        ? ""
        : `เพิ่มรายการไม่ได้ ตะกร้ารองรับสูงสุด ${MAX_CART_LINES} รายการ และรายการละ ${MAX_CART_QUANTITY} ชิ้น กรุณาตรวจสอบจำนวนในตะกร้า`
    );
    return added;
  };

  const updateQuantity = (lineId: string, delta: number) => {
    if (!cartReady || checkoutInFlight.current || draft.requestId) return;
    updateDraft((previous) =>
      previous.requestId
        ? previous
        : {
            ...previous,
            items: previous.items
              .map((line) =>
                line.lineId === lineId
                  ? { ...line, quantity: Math.min(MAX_CART_QUANTITY, line.quantity + delta) }
                  : line
              )
              .filter((line) => line.quantity > 0),
          }
    );
    setCartError("");
  };

  const updateItemNote = (lineId: string, note: string) => {
    if (checkoutInFlight.current || draft.requestId) return;
    updateDraft((previous) =>
      previous.requestId
        ? previous
        : {
            ...previous,
            items: previous.items.map((line) =>
              line.lineId === lineId ? { ...line, note: note.slice(0, 300) } : line
            ),
          }
    );
    setCartError("");
  };

  const removeCartLine = (lineId: string) => {
    if (checkoutInFlight.current || draft.requestId) return;
    updateDraft((previous) =>
      previous.requestId
        ? previous
        : { ...previous, items: previous.items.filter((line) => line.lineId !== lineId) }
    );
    setCartError("");
  };

  const cartTotalAmount =
    cart.reduce((sum, item) => sum + (item.unitPriceCents ?? bahtToCents(item.menuItem.price)) * item.quantity, 0) / 100;
  const cartTotalItemsCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  const inCart = new Map<string, number>();
  for (const line of cart) inCart.set(line.menuItem.id, (inCart.get(line.menuItem.id) ?? 0) + line.quantity);

  const handleCheckout = async () => {
    if (!canCheckout || !cart.length || (hasUnavailableItems && !draft.requestId) || checkoutInFlight.current) return;
    checkoutInFlight.current = true;
    try {
      setIsSubmittingOrder(true);
      setCheckoutError("");
      const attempt = beginCheckout();
      const payload = {
        requestId: attempt.requestId,
        storeSlug,
        storeId: storeInfo.id,
        tableNumber: parseInt(tableNumber) || 1,
        sessionToken,
        customerNote: attempt.customerNote.trim() || null,
        items: attempt.items.map((c) => ({
          menuItemId: c.menuItemId,
          menuName: c.name,
          unitPrice: menuList.find((item) => item.id === c.menuItemId)?.price,
          quantity: c.quantity,
          specialInstruction: c.note.trim() || null,
          ...(c.selectedOptionIds?.length ? { selectedOptionIds: c.selectedOptionIds } : {}),
        })),
      };

      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (res.ok && json.success && json.data) {
        updateDraft(() => ({ items: [], customerNote: "" }));
        setHistoryRevision((previous) => previous + 1);
        setIsCartOpen(false);
      } else {
        if ([400, 403, 404].includes(res.status)) releaseCheckout();
        if (res.status === 400) void reloadMenu();
        setCheckoutError(json.error || "ส่งคำสั่งซื้อไม่สำเร็จ รายการในตะกร้ายังอยู่ กรุณาลองใหม่");
        if (json.sessionExpired) {
          validateSession();
        }
      }
    } catch (err) {
      console.error("Failed to checkout:", err);
      setCheckoutError("ยังยืนยันผลการส่งไม่ได้ กดตรวจสอบการส่งอีกครั้ง ระบบจะใช้รหัสเดิมเพื่อป้องกันออเดอร์ซ้ำ");
    } finally {
      checkoutInFlight.current = false;
      setIsSubmittingOrder(false);
    }
  };

  const openItemDetail = (item: MenuItem) => {
    if (!item.isAvailable) return;
    setCartError("");
    setSelectedMenuItem(item);
    setDetailQuantity(1);
    setDetailNote("");
    setDetailSelectedOptionIds([]);
  };

  const filteredMenu = menuList.filter((item) => {
    const matchesCategory = selectedCategory === "ทั้งหมด" || item.category?.name === selectedCategory;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q || item.name.toLowerCase().includes(q) || (item.description && item.description.toLowerCase().includes(q));
    return matchesCategory && matchesSearch;
  });

  const isStoreInactive =
    Boolean(storeInactiveMessage) || sessionValidation.reason === "store_inactive";

  if (isStoreInactive || (!sessionValidation.isChecking && !sessionValidation.isValid)) {
    const blockedHeading = isStoreInactive
      ? "ร้านยังไม่เปิดให้บริการสั่งอาหาร"
      : sessionValidation.reason === "qr_expired"
      ? "QR หมดอายุ"
      : `โต๊ะ ${tableNumber.padStart(2, "0")} ยังไม่พร้อมสั่งอาหาร`;
    const blockedMessage = isStoreInactive
      ? storeInactiveMessage || sessionValidation.message || "ร้านนี้ไม่ได้เปิดให้บริการผ่านระบบนี้"
      : sessionValidation.message ||
        "โต๊ะนี้ยังไม่ได้เปิดใช้งาน หรือเช็คบิลออกจากร้านแล้ว กรุณาสแกน QR Code ใหม่จากพนักงาน";

    return (
      <div className={`landing ${notoSerifThai.variable} min-h-dvh flex flex-col items-center justify-center p-4`}>
        <main id="main-content" className="w-full max-w-sm">
          <Card className="landing-card w-full rounded-none text-center">
            <CardHeader className="pt-8 pb-4">
              <div className="w-12 h-12 bg-amber-500/10 text-amber-700 dark:text-amber-400 rounded-xl flex items-center justify-center mx-auto mb-3">
                <UtensilsCrossed className="w-6 h-6" aria-hidden="true" />
              </div>
              <h1 className="font-display text-xl font-bold">{blockedHeading}</h1>
            </CardHeader>
            <CardContent className="space-y-4 pb-6">
              <p role="status" className="text-xs text-muted-foreground leading-relaxed">
                {blockedMessage}
              </p>

              {!isStoreInactive && (
                <div className="p-3 bg-muted/50 rounded-lg text-xs border border-border">
                  <p className="font-semibold text-foreground">วิธีใช้งาน:</p>
                  <p className="text-muted-foreground mt-0.5">
                    ติดต่อพนักงานเพื่อตรวจสอบโต๊ะ ออเดอร์ที่ส่งแล้วและบิลเดิมยังอยู่ครบ
                  </p>
                </div>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void validateSession();
                  void loadData();
                }}
                className="w-full min-h-11 text-xs"
              >
                ลองตรวจสอบสถานะอีกครั้ง
              </Button>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  return (
    <div className={`landing ${notoSerifThai.variable} min-h-dvh pb-[calc(7rem+env(safe-area-inset-bottom))]`}>
      <header className="sticky top-0 z-30 bg-background/95 backdrop-blur-md border-b border-border shadow-2xs px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
        <div className="max-w-md mx-auto flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="relative w-9 h-9 rounded-xl overflow-hidden bg-primary flex items-center justify-center text-primary-foreground shadow-2xs shrink-0">
              {storeInfo.logoUrl ? (
                <SafeImage
                  src={storeInfo.logoUrl}
                  alt={storeInfo.name}
                  sizes="36px"
                  priority
                  fallback={<Coffee className="w-5 h-5" aria-hidden="true" />}
                />
              ) : (
                <Coffee className="w-5 h-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              {isLoading ? (
                <SkeletonRegion label="กำลังโหลดข้อมูลร้าน" className="space-y-2">
                  <Skeleton className="h-4 w-full max-w-32" />
                  <Skeleton className="h-3 w-full max-w-40" />
                </SkeletonRegion>
              ) : (
                <>
                  <h1 className="font-display truncate text-base font-bold leading-tight text-foreground">
                    {storeInfo.name}
                  </h1>
                  <p className="truncate text-xs tabular-nums text-muted-foreground">
                    เวลาทำการ {storeInfo.openingTime} - {storeInfo.closingTime}
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Badge variant="outline" className="font-semibold text-xs border-primary/30 text-primary bg-primary/5">
              โต๊ะ {tableNumber.padStart(2, "0")}
            </Badge>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!cartReady}
              onClick={() => setIsCartOpen(true)}
              aria-label={`เปิดตะกร้า ${cartTotalItemsCount} รายการ`}
              className="relative flex size-11 items-center justify-center p-0 rounded-lg border-border cursor-pointer active:scale-95 transition-all shadow-2xs"
            >
              <ShoppingBag className="size-4 text-foreground" aria-hidden="true" />
              {cartTotalItemsCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold tabular-nums text-primary-foreground shadow-xs animate-popIn">
                  {cartTotalItemsCount}
                </span>
              )}
            </Button>
          </div>
        </div>
      </header>

      <main id="main-content" className="max-w-md mx-auto px-4 pt-4">
        {storeInfo.aiEnabled && (
          <CustomerChatbot
            key={JSON.stringify([storeSlug, tableNumber, sessionToken])}
            storeSlug={storeSlug}
            tableNumber={tableNumber}
            sessionToken={sessionToken}
            enabled={!!canEditCart}
            onSessionExpired={validateSession}
            onAdd={(id) => {
              const item = menuList.find((menu) => menu.id === id);
              if (!item) return false;
              if (hasRequiredOptions(item.optionGroups)) {
                openItemDetail(item);
                return false;
              }
              return addToCart(item);
            }}
            menuInfo={(id) => {
              const item = menuList.find((menu) => menu.id === id);
              return item ? { imageUrl: item.imageUrl, description: item.description } : undefined;
            }}
            inCart={(id) => inCart.get(id) ?? 0}
          />
        )}
        {cartError && !selectedMenuItem && <p role="alert" className="mb-3 text-sm text-destructive">{cartError}</p>}
        {cartReady && !persistent && (
          <p role="alert" className="mb-3 rounded-lg border border-amber-500/40 p-3 text-sm text-foreground">
            เบราว์เซอร์ไม่อนุญาตให้บันทึกตะกร้า รายการอาจหายเมื่อรีเฟรชหรือปิดหน้านี้
          </p>
        )}
        {menuLoadError && (
          <div role="alert" className="mb-3 rounded-lg border border-destructive/40 p-3 text-sm">
            <p>{menuLoadError}</p>
            <Button type="button" variant="outline" className="mt-2 min-h-11" onClick={() => void loadData()}>
              ลองโหลดเมนูอีกครั้ง
            </Button>
          </div>
        )}
        <CustomerSessionPanel
          storeSlug={storeSlug}
          tableNumber={tableNumber}
          sessionToken={sessionToken}
          enabled={!sessionValidation.isChecking && sessionValidation.isValid}
          refreshKey={historyRevision}
          onSessionExpired={validateSession}
        />

        <div className="relative mb-3">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            aria-label="ค้นหาชื่อเมนู"
            placeholder="ค้นหาชื่อเมนู เช่น กาแฟ, ชา..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-11 h-11 text-base bg-card rounded-xl border border-border shadow-2xs focus:outline-none focus:ring-1 focus:ring-primary [&::-webkit-search-cancel-button]:hidden"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-0 top-1/2 -translate-y-1/2 flex size-11 items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label="ล้างคำค้นหา"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {isLoading ? (
          <SkeletonRegion label="กำลังโหลดหมวดหมู่" className="mb-3 flex gap-2 overflow-hidden pb-2">
            {[0, 1, 2, 3].map((item) => (
              <Skeleton key={item} className="h-8 w-20 shrink-0 rounded-full" />
            ))}
          </SkeletonRegion>
        ) : (
          <div className="relative mb-3">
            <div className="flex gap-2 overflow-x-auto overscroll-x-contain pb-2 pr-8 scrollbar-none">
              <Button
                type="button"
                variant={selectedCategory === "ทั้งหมด" ? "default" : "outline"}
                onClick={() => setSelectedCategory("ทั้งหมด")}
                className="min-h-11 rounded-full px-4 text-sm cursor-pointer shadow-2xs shrink-0"
              >
                ทั้งหมด
              </Button>
              {categoriesList.map((cat) => (
                <Button
                  key={cat.id}
                  type="button"
                  variant={selectedCategory === cat.name ? "default" : "outline"}
                  onClick={() => setSelectedCategory(cat.name)}
                  className="min-h-11 rounded-full px-4 text-sm cursor-pointer shadow-2xs shrink-0"
                >
                  {cat.name}
                </Button>
              ))}
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 mb-2 w-10 bg-gradient-to-l from-background to-transparent" />
          </div>
        )}

        <section aria-labelledby="customer-menu-heading">
          <h2 id="customer-menu-heading" className="sr-only">รายการเมนูอาหารและเครื่องดื่ม</h2>

          {isLoading ? (
            <div role="status" className="space-y-2.5">
              <span className="sr-only">กำลังโหลดเมนูอาหารและเครื่องดื่ม</span>
              {[1, 2, 3, 4, 5].map((i) => (
                <Card key={i} className="p-3 flex flex-row gap-3 border-border shadow-2xs">
                  <Skeleton className="size-16 min-[375px]:size-20 rounded-lg shrink-0" />
                  <div className="flex-1 flex flex-col justify-between py-0.5 space-y-2">
                    <div className="space-y-1.5">
                      <Skeleton className="h-4 w-3/4 rounded" />
                      <Skeleton className="h-3 w-full rounded" />
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <Skeleton className="h-5 w-14 rounded" />
                      <Skeleton className="size-6 rounded-full" />
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          ) : filteredMenu.length === 0 ? (
            <Card className="p-8 text-center my-6 border-dashed border-border shadow-none">
              <UtensilsCrossed className="w-8 h-8 mx-auto text-muted-foreground mb-2" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">
                {searchQuery ? `ไม่พบเมนูที่ตรงกับ "${searchQuery}"` : "ไม่พบรายการเมนูในหมวดนี้"}
              </p>
              {searchQuery && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSearchQuery("")}
                  className="mt-3 text-xs"
                >
                  ล้างการค้นหา
                </Button>
              )}
            </Card>
          ) : (
            <div className="space-y-2.5">
              {filteredMenu.map((item) => {
                const itemHasOptions = hasAnyOptions(item.optionGroups);
                return (
                <Card
                  key={item.id}
                  className={`p-3 flex flex-row items-center gap-3 border-border shadow-2xs transition-all ${
                    !item.isAvailable ? "opacity-60" : "hover:border-primary/40"
                  }`}
                >
                  <button
                    type="button"
                    disabled={!item.isAvailable}
                    onClick={() => openItemDetail(item)}
                    aria-label={`ดูรายละเอียด ${item.name}`}
                    className="flex min-w-0 flex-1 flex-row gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed"
                  >
                    <div className="size-16 min-[375px]:size-20 rounded-lg bg-muted overflow-hidden shrink-0 relative flex items-center justify-center border border-border">
                      {item.imageUrl ? (
                        <SafeImage
                          src={item.imageUrl}
                          alt={item.name}
                          sizes="80px"
                          fallback={<FileQuestion className="w-6 h-6 text-muted-foreground" aria-hidden="true" />}
                        />
                      ) : (
                        <FileQuestion className="w-6 h-6 text-muted-foreground" aria-hidden="true" />
                      )}
                      {!item.isAvailable && (
                        <span className="absolute inset-0 bg-background/80 text-foreground text-[10px] font-bold flex items-center justify-center backdrop-blur-2xs">
                          หมด
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 flex flex-col justify-between py-0.5">
                      <div>
                        <h3 className="font-display break-words text-base font-semibold leading-snug text-foreground">
                          {item.name}
                        </h3>
                        {item.description && (
                          <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">
                            {item.description}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1">
                        <span className="font-bold text-primary text-sm">฿{Number(item.price).toFixed(2)}</span>
                        {itemHasOptions && (
                          <span className="rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                            เลือกตัวเลือก
                          </span>
                        )}
                        {(inCart.get(item.id) ?? 0) > 0 && (
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                            {inCart.get(item.id)} ในตะกร้า
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                  {item.isAvailable ? (
                    <Button
                      type="button"
                      size="icon-xs"
                      onClick={() => (itemHasOptions ? openItemDetail(item) : addToCart(item))}
                      disabled={!canEditCart}
                      aria-label={itemHasOptions ? `เลือกตัวเลือก ${item.name}` : `เพิ่ม ${item.name} ลงตะกร้า`}
                      className="size-11 shrink-0 self-end rounded-full shadow-2xs cursor-pointer active:scale-90 transition-transform"
                      title={itemHasOptions ? "เลือกตัวเลือก" : "เพิ่มลงตะกร้า"}
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    </Button>
                  ) : (
                    <Badge variant="outline" className="shrink-0 self-end text-[10px] text-muted-foreground">
                      สินค้าหมด
                    </Badge>
                  )}
                </Card>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {!isCartOpen && cart.length > 0 && (
        <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] inset-x-4 max-w-md mx-auto z-40 animate-in fade-in slide-in-from-bottom-4 duration-300">
          <Button
            type="button"
            size="lg"
            onClick={() => setIsCartOpen(true)}
            disabled={!cartReady}
            aria-label={`เปิดตะกร้า ${cartTotalItemsCount} รายการ`}
            className="w-full h-12 shadow-xl shadow-primary/15 hover:shadow-2xl flex items-center justify-between gap-2 cursor-pointer rounded-xl px-4 active:scale-[0.99] transition-all"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                key={cartTotalItemsCount}
                className="min-w-6 h-6 shrink-0 rounded-full bg-primary-foreground px-1.5 text-primary flex items-center justify-center font-bold text-xs tabular-nums animate-popIn"
              >
                {cartTotalItemsCount}
              </span>
              <span className="min-w-0 truncate font-semibold text-sm">{cart.length ? "ดูรายการในตะกร้า" : "เปิดตะกร้า"}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1 font-bold text-base tabular-nums">
              <span>฿{cartTotalAmount.toFixed(2)}</span>
              <ChevronRight className="w-4 h-4 ml-1 shrink-0" aria-hidden="true" />
            </div>
          </Button>
        </div>
      )}

      <CustomerCartDialog
        open={isCartOpen}
        onOpenChange={setIsCartOpen}
        tableNumber={tableNumber}
        cart={cart}
        persistent={persistent}
        cartReady={cartReady}
        isLoading={isLoading}
        menuLoadError={menuLoadError}
        hasUnavailableItems={hasUnavailableItems}
        draftRequestId={draft.requestId}
        customerNote={customerNote}
        onCustomerNoteChange={(next) => updateDraft((previous) => ({ ...previous, customerNote: next }))}
        onUpdateItemNote={updateItemNote}
        onRemoveCartLine={removeCartLine}
        onUpdateQuantity={updateQuantity}
        canEditCart={canEditCart}
        canCheckout={canCheckout}
        isSubmittingOrder={isSubmittingOrder}
        checkoutError={checkoutError}
        cartTotalAmount={cartTotalAmount}
        onCheckout={handleCheckout}
      />

      <MenuItemDetailDialog
        item={selectedMenuItem}
        quantity={detailQuantity}
        note={detailNote}
        selectedOptionIds={detailSelectedOptionIds}
        cartError={cartError}
        canEditCart={canEditCart}
        onClose={() => {
          setSelectedMenuItem(null);
          setDetailSelectedOptionIds([]);
        }}
        onQuantityChange={setDetailQuantity}
        onNoteChange={setDetailNote}
        onSelectedOptionIdsChange={setDetailSelectedOptionIds}
        onAdd={() => {
          if (!selectedMenuItem || !addToCart(selectedMenuItem, detailQuantity, detailNote, detailSelectedOptionIds)) return;
          setSelectedMenuItem(null);
          setDetailNote("");
          setDetailQuantity(1);
          setDetailSelectedOptionIds([]);
        }}
      />
    </div>
  );
}
