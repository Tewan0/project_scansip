import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fixture } from "./helpers.mjs";

const nodes = (tree) =>
  !tree || typeof tree !== "object"
    ? []
    : Array.isArray(tree)
      ? tree.flatMap(nodes)
      : [tree, ...nodes(tree.props?.children)];

const text = (tree) =>
  typeof tree === "string" || typeof tree === "number"
    ? String(tree)
    : Array.isArray(tree)
      ? tree.map(text).join("")
      : tree?.props
        ? text(tree.props.children)
        : "";

const ui = (names) => Object.fromEntries(names.map((n) => [n, n]));

function createHookRuntime() {
  const slots = [];
  const effects = [];
  let cursor = 0;

  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) {
        slots[i] = typeof initial === "function" ? initial() : initial;
      }
      return [
        slots[i],
        (next) => {
          slots[i] = typeof next === "function" ? next(slots[i]) : next;
        },
      ];
    },
    useRef(value) {
      return react.useState(() => ({ current: value }))[0];
    },
    useCallback(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || !deps || deps.some((dep, idx) => dep !== old.deps[idx])) {
        slots[i] = { fn, deps };
      }
      return slots[i].fn;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || !deps || deps.some((dep, idx) => dep !== old.deps[idx])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => {
          slots[i].cleanup = fn();
        });
      }
    },
  };

  return {
    react,
    render(fn) {
      cursor = 0;
      return fn();
    },
    async flush(ms = 20) {
      effects.splice(0).forEach((fn) => fn());
      await new Promise((resolve) => setTimeout(resolve, ms));
    },
    dispose() {
      slots.forEach((slot) => slot?.cleanup?.());
    },
  };
}

function renderDashboardShell(props) {
  const mockLink = ({ href, children, ...p }) => React.createElement("a", { href, ...p }, children);
  const env = fixture("owner", {
    "next/link": { default: mockLink },
    "next/navigation": {
      usePathname: () => "/dashboard",
      useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
    },
    "@/app/fonts/serif-thai": { notoSerifThai: { variable: "--font-serif-thai" } },
  });
  const DashShell = env.load("components/dashboard-shell.tsx").default;
  const { TooltipProvider } = env.load("components/ui/tooltip.tsx");
  return renderToStaticMarkup(
    React.createElement(
      TooltipProvider,
      null,
      React.createElement(
        DashShell,
        {
          initialUser: { name: "เจ้าของร้าน", email: "owner@example.test" },
          ...props,
        },
        React.createElement("div", null, React.createElement("h1", null, "ภาพรวมร้านค้า"))
      )
    )
  );
}

test("DashboardShell renders billing nav link and distinct expiry banners for expiring_soon, grace, expired_downgraded, and none for active/free", () => {
  const now = Date.now();
  const day = 86_400_000;

  // 1. Sidebar includes แพ็กเกจและบิล (/dashboard/billing) + existing 7 links
  const activeHtml = renderDashboardShell({
    initialStore: {
      name: "Active Starter Cafe",
      logoUrl: null,
      status: "active",
      plan: "starter",
      subscriptionEndsAt: new Date(now + 20 * day).toISOString(),
    },
  });
  for (const label of [
    "แดชบอร์ด",
    "ผังโต๊ะอาหาร",
    "เมนูอาหาร",
    "ประวัติบิล",
    "จัดการพนักงาน",
    "รายงานยอดขาย",
    "แพ็กเกจและบิล",
    "ตั้งค่าร้านค้า",
  ]) {
    assert.ok(activeHtml.includes(label), `Sidebar should include "${label}"`);
  }
  assert.match(activeHtml, /href="\/dashboard\/billing"/);
  assert.doesNotMatch(activeHtml, /role="status"/);
  assert.doesNotMatch(activeHtml, /role="alert"/);

  // 2. Free plan -> no expiry banner
  const freeHtml = renderDashboardShell({
    initialStore: {
      name: "Free Cafe",
      logoUrl: null,
      status: "active",
      plan: "free",
      subscriptionEndsAt: null,
    },
  });
  assert.doesNotMatch(freeHtml, /role="status"/);
  assert.doesNotMatch(freeHtml, /role="alert"/);

  // 3. expiring_soon (<= 7 days left) -> amber role="status" banner linking to /dashboard/billing
  const expiringHtml = renderDashboardShell({
    initialStore: {
      name: "Expiring Cafe",
      logoUrl: null,
      status: "active",
      plan: "starter",
      subscriptionEndsAt: new Date(now + 4 * day).toISOString(),
    },
  });
  assert.match(expiringHtml, /role="status"/);
  assert.match(expiringHtml, /bg-amber-50/);
  assert.match(expiringHtml, /แพ็กเกจ Starter ใกล้หมดอายุ/);
  assert.match(expiringHtml, /เหลืออีก 4 วัน/);
  assert.match(expiringHtml, /ต่ออายุแพ็กเกจ/);

  // 4. grace (1-3 days overdue) -> orange role="alert" banner linking to /dashboard/billing
  const graceHtml = renderDashboardShell({
    initialStore: {
      name: "Grace Cafe",
      logoUrl: null,
      status: "active",
      plan: "pro",
      subscriptionEndsAt: new Date(now - 1.5 * day).toISOString(),
    },
  });
  assert.match(graceHtml, /role="alert"/);
  assert.match(graceHtml, /bg-orange-50/);
  assert.match(graceHtml, /แพ็กเกจ Pro หมดอายุแล้ว \(ช่วงผ่อนผัน 3 วัน\)/);
  assert.match(graceHtml, /ต่ออายุทันที/);

  // 5. expired_downgraded (> 3 days overdue) -> destructive role="alert" soft-downgrade banner
  const downgradedHtml = renderDashboardShell({
    initialStore: {
      name: "Downgraded Cafe",
      logoUrl: null,
      status: "active",
      plan: "starter",
      subscriptionEndsAt: new Date(now - 6 * day).toISOString(),
    },
  });
  assert.match(downgradedHtml, /role="alert"/);
  assert.match(downgradedHtml, /bg-destructive\/10/);
  assert.match(downgradedHtml, /ปรับลดเป็น Free ชั่วคราว/);
  assert.match(downgradedHtml, /ข้อมูลร้านและประวัติยอดขาย 12 เดือนยังปลอดภัย/);
  assert.match(downgradedHtml, /ต่ออายุแพ็กเกจ/);

  // 6. Suspended store suppresses subscription banner so suspension alert stays primary
  const suspendedDowngradedHtml = renderDashboardShell({
    initialStore: {
      name: "Suspended Downgraded",
      logoUrl: null,
      status: "suspended",
      statusReason: "ละเมิดเงื่อนไข",
      plan: "starter",
      subscriptionEndsAt: new Date(now - 6 * day).toISOString(),
    },
  });
  assert.match(suspendedDowngradedHtml, /ร้านค้าถูกระงับการใช้งานชั่วคราว/);
  assert.doesNotMatch(suspendedDowngradedHtml, /ปรับลดเป็น Free ชั่วคราว/);
});

function makeBillingOverview(overrides = {}) {
  const { PLAN_DEFINITIONS } = fixture("owner").load("lib/plans.ts");
  return {
    store: {
      id: "shop-a",
      name: "ScanSip Roasters",
      slug: "scansip-roasters",
      status: "active",
      plan: "free",
      effectivePlan: "free",
      maxTables: 5,
      dailyAiLimit: 0,
      effectiveMaxTables: 5,
      effectiveDailyAiLimit: 0,
      subscriptionEndsAt: null,
      subscription: {
        storedPlan: "free",
        effectivePlan: "free",
        state: "free",
        subscriptionEndsAt: null,
        daysRemaining: null,
        daysOverdue: 0,
        graceDaysRemaining: null,
        graceEndsAt: null,
        isDowngraded: false,
      },
    },
    subscription: {
      storedPlan: "free",
      effectivePlan: "free",
      state: "free",
      subscriptionEndsAt: null,
      daysRemaining: null,
      daysOverdue: 0,
      graceDaysRemaining: null,
      graceEndsAt: null,
      isDowngraded: false,
    },
    usage: {
      tablesUsed: 4,
      maxTables: 5,
      aiUsedToday: 0,
      dailyAiLimit: 0,
      extendedReportsAllowed: false,
    },
    plans: PLAN_DEFINITIONS,
    payment: {
      promptPayConfigured: true,
      accountName: "บจก. สแกนซิป แพลตฟอร์ม",
      promptPayDisplay: "089-123-4567",
      qrPayloads: {
        "starter:1": "000201010212-starter-1",
        "starter:3": "000201010212-starter-3",
        "starter:12": "000201010212-starter-12",
        "pro:1": "000201010212-pro-1",
        "pro:3": "000201010212-pro-3",
        "pro:12": "000201010212-pro-12",
      },
    },
    pendingRequest: null,
    requests: [],
    ...overrides,
  };
}

test("BillingPortal renders quotas, switches billing cycles, uploads slip, submits with +07:00 timezone (no amountCents), and cancels pending request", async () => {
  const rt = createHookRuntime();
  const calls = [];
  let refreshCount = 0;
  let confirmCalls = 0;

  let currentOverview = makeBillingOverview({
    store: {
      id: "shop-a",
      name: "ScanSip Roasters",
      slug: "scansip-roasters",
      status: "active",
      plan: "starter",
      effectivePlan: "starter",
      maxTables: 15,
      dailyAiLimit: 50,
      effectiveMaxTables: 15,
      effectiveDailyAiLimit: 50,
      subscriptionEndsAt: "2026-07-01T16:59:59Z",
      subscription: {
        storedPlan: "starter",
        effectivePlan: "starter",
        state: "active",
        subscriptionEndsAt: "2026-07-01T16:59:59Z",
        daysRemaining: 25,
        daysOverdue: 0,
        graceDaysRemaining: null,
        graceEndsAt: "2026-07-04T16:59:59Z",
        isDowngraded: false,
      },
    },
    subscription: {
      storedPlan: "starter",
      effectivePlan: "starter",
      state: "active",
      subscriptionEndsAt: "2026-07-01T16:59:59Z",
      daysRemaining: 25,
      daysOverdue: 0,
      graceDaysRemaining: null,
      graceEndsAt: "2026-07-04T16:59:59Z",
      isDowngraded: false,
    },
    usage: {
      tablesUsed: 13,
      maxTables: 15,
      aiUsedToday: 42,
      dailyAiLimit: 50,
      extendedReportsAllowed: true,
    },
  });

  const f = fixture(
    "owner",
    {
      react: rt.react,
      "next/navigation": { useRouter: () => ({ refresh: () => { refreshCount++; }, push() {} }) },
      "qrcode.react": { QRCodeSVG: "QRCodeSVG" },
      "@/hooks/use-confirmation": {
        useConfirmation: () => ({
          confirm: async () => {
            confirmCalls++;
            return true;
          },
          confirmationDialog: null,
        }),
      },
      "@/components/ui/badge": ui(["Badge"]),
      "@/components/ui/button": ui(["Button"]),
      "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
      "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogHeader", "DialogTitle", "DialogDescription", "DialogFooter"]),
      "@/components/ui/input": ui(["Input"]),
      "@/components/ui/label": ui(["Label"]),
      "@/components/ui/skeleton": ui(["Skeleton"]),
      "@/components/ui/table": ui(["Table", "TableHeader", "TableBody", "TableHead", "TableRow", "TableCell"]),
    },
    {
      AbortController,
      fetch: async (url, options = {}) => {
        const method = options.method || "GET";
        if (url === "/api/billing" && method === "GET") {
          calls.push({ url, method });
          return Response.json({ success: true, data: currentOverview });
        }
        if (url === "/api/upload" && method === "POST") {
          assert.equal(options.body.get("bucket"), "billing-slips");
          calls.push({ url, method, bucket: options.body.get("bucket") });
          return Response.json(
            {
              success: true,
              path: "owner/slip-1.jpg",
              signedUrl: "https://example.supabase.co/storage/v1/object/sign/billing-slips/owner/slip-1.jpg?token=sig",
              url: "https://example.supabase.co/storage/v1/object/sign/billing-slips/owner/slip-1.jpg?token=sig",
            },
            { status: 201 }
          );
        }
        if (url === "/api/billing" && method === "POST") {
          const body = JSON.parse(options.body);
          calls.push({ url, method, body });
          const created = {
            id: "req-1",
            storeId: "shop-a",
            requestedPlan: body.requestedPlan,
            months: body.months,
            amountCents: 990_000,
            provider: "manual_promptpay",
            providerRef: null,
            slipPath: body.slipPath,
            slipUrl: "https://example.supabase.co/storage/v1/object/sign/billing-slips/owner/slip-1.jpg?token=sig",
            transferRef: body.transferRef,
            transferredAt: body.transferredAt,
            note: body.note,
            status: "pending",
            reviewedAt: null,
            reviewNote: null,
            appliedStartsAt: null,
            appliedEndsAt: null,
            createdAt: "2026-06-05T10:00:00Z",
            updatedAt: "2026-06-05T10:00:00Z",
          };
          currentOverview = {
            ...currentOverview,
            pendingRequest: created,
            requests: [created],
          };
          return Response.json({ success: true, data: created }, { status: 201 });
        }
        if (url === "/api/billing/req-1" && method === "DELETE") {
          calls.push({ url, method });
          const cancelled = { ...currentOverview.pendingRequest, status: "cancelled", slipPath: null, slipUrl: null };
          currentOverview = { ...currentOverview, pendingRequest: null, requests: [cancelled] };
          return Response.json({ success: true, data: cancelled });
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      },
    }
  );

  const { BillingPortal } = f.load("components/billing-portal.tsx");
  const render = () => rt.render(() => BillingPortal());

  try {
    render();
    await rt.flush();
    let tree = render();
    let content = text(tree);

    // Current plan & usage meters (>= 80% AI warning + progressbars)
    assert.match(content, /13 \/ 15 โต๊ะ/);
    assert.match(content, /42 \/ 50 ครั้ง\/วัน/);
    assert.match(content, /ใช้โควตา AI วันนี้ไปแล้ว 84%/);
    const progressbars = nodes(tree).filter((n) => n.props?.role === "progressbar");
    assert.equal(progressbars.length, 2);
    assert.equal(progressbars[0].props["aria-valuenow"], 13);
    assert.equal(progressbars[0].props["aria-valuemax"], 15);
    assert.equal(progressbars[1].props["aria-valuenow"], 42);
    assert.equal(progressbars[1].props["aria-valuemax"], 50);

    // Plan comparison pricing for 1 -> 3 -> 12 months
    assert.match(content, /฿490/);
    assert.match(content, /฿990/);
    assert.match(content, /ต่ออายุ Starter/);
    assert.match(content, /อัปเกรดเป็น Pro/);

    // Switch to 3 months
    nodes(tree).find((n) => n.type === "Button" && text(n) === "3 เดือน").props.onClick();
    tree = render();
    content = text(tree);
    assert.match(content, /฿1,470/);
    assert.match(content, /฿2,970/);

    // Switch to 12 months
    nodes(tree)
      .find((n) => n.type === "Button" && text(n).includes("รายปี"))
      .props.onClick();
    tree = render();
    content = text(tree);
    assert.match(content, /฿4,900/);
    assert.match(content, /฿9,900/);

    // Click "อัปเกรดเป็น Pro" -> opens checkout modal preselected to pro:12
    const proUpgradeBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("อัปเกรดเป็น Pro"));
    assert.ok(proUpgradeBtn);
    proUpgradeBtn.props.onClick();
    tree = render();

    const openDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    assert.ok(openDialog, "Checkout dialog should open");
    const qr = nodes(openDialog).find((n) => n.type === "QRCodeSVG");
    assert.ok(qr, "QRCodeSVG should render inside checkout modal");
    assert.equal(qr.props.value, "000201010212-pro-12");
    assert.match(text(openDialog), /บจก\. สแกนซิป แพลตฟอร์ม/);
    assert.match(text(openDialog), /089-123-4567/);
    assert.match(text(openDialog), /฿9,900\.00/);

    // Upload slip image to POST /api/upload (bucket="billing-slips")
    const slipInput = nodes(openDialog).find((n) => n.props?.id === "billing-slip-file");
    assert.ok(slipInput);
    const mockFile = new File([new Uint8Array([1, 2, 3])], "slip.jpg", { type: "image/jpeg" });
    await slipInput.props.onChange({ target: { files: [mockFile], value: "slip.jpg" } });
    tree = render();

    // Fill optional transfer metadata including datetime-local WITHOUT timezone
    const modal = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    nodes(modal).find((n) => n.props?.id === "billing-transfer-ref").props.onChange({ target: { value: "REF-2026-001" } });
    nodes(modal).find((n) => n.props?.id === "billing-transferred-at").props.onChange({ target: { value: "2026-06-05T14:30" } });
    nodes(modal).find((n) => n.props?.id === "billing-note").props.onChange({ target: { value: "โอนจากกสิกร" } });
    tree = render();

    // Submit POST /api/billing -> verify explicit +07:00 timezone and NO amountCents
    const submitForm = nodes(tree).find((n) => n.type === "form");
    await submitForm.props.onSubmit({ preventDefault() {} });
    await rt.flush();
    tree = render();

    const postCall = calls.find((c) => c.url === "/api/billing" && c.method === "POST");
    assert.ok(postCall, "POST /api/billing should be called");
    assert.equal("amountCents" in postCall.body, false, "Client must NEVER send amountCents");
    assert.deepEqual(postCall.body, {
      requestedPlan: "pro",
      months: 12,
      slipPath: "owner/slip-1.jpg",
      transferRef: "REF-2026-001",
      transferredAt: "2026-06-05T14:30:00+07:00",
      note: "โอนจากกสิกร",
    });
    assert.equal(refreshCount, 1);

    // Pending state now disables new upgrade CTAs and displays pending note
    assert.match(text(tree), /มีคำขอรอตรวจสอบอยู่แล้ว/);
    const disabledUpgrade = nodes(tree).find((n) => n.type === "Button" && text(n).includes("อัปเกรดเป็น Pro"));
    assert.equal(disabledUpgrade.props.disabled, true);

    // Cancel pending request via DELETE /api/billing/req-1
    const cancelBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("ยกเลิกคำขอ"));
    assert.ok(cancelBtn);
    await cancelBtn.props.onClick();
    await rt.flush();
    tree = render();

    assert.equal(confirmCalls, 1);
    assert.ok(calls.some((c) => c.url === "/api/billing/req-1" && c.method === "DELETE"));
    assert.equal(refreshCount, 2);
  } finally {
    rt.dispose();
  }
});

test("BillingPortal shows Free AI disabled state, warns when PromptPay is unconfigured, and disables submit", async () => {
  const rt = createHookRuntime();
  const overview = makeBillingOverview({
    payment: {
      promptPayConfigured: false,
      accountName: null,
      promptPayDisplay: null,
      qrPayloads: {},
    },
    usage: {
      tablesUsed: 8,
      maxTables: 5,
      aiUsedToday: 0,
      dailyAiLimit: 0,
      extendedReportsAllowed: false,
    },
  });

  const f = fixture(
    "owner",
    {
      react: rt.react,
      "next/navigation": { useRouter: () => ({ refresh() {}, push() {} }) },
      "qrcode.react": { QRCodeSVG: "QRCodeSVG" },
      "@/hooks/use-confirmation": {
        useConfirmation: () => ({ confirm: async () => true, confirmationDialog: null }),
      },
      "@/components/ui/badge": ui(["Badge"]),
      "@/components/ui/button": ui(["Button"]),
      "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
      "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogHeader", "DialogTitle", "DialogDescription", "DialogFooter"]),
      "@/components/ui/input": ui(["Input"]),
      "@/components/ui/label": ui(["Label"]),
      "@/components/ui/skeleton": ui(["Skeleton"]),
      "@/components/ui/table": ui(["Table", "TableHeader", "TableBody", "TableHead", "TableRow", "TableCell"]),
    },
    {
      AbortController,
      fetch: async () => Response.json({ success: true, data: overview }),
    }
  );

  const { BillingPortal } = f.load("components/billing-portal.tsx");
  const render = () => rt.render(() => BillingPortal());

  try {
    render();
    await rt.flush();
    let tree = render();
    const content = text(tree);

    assert.match(content, /ปิดใช้งาน/);
    assert.match(content, /วันนี้และ 7 วันล่าสุด/);
    assert.match(content, /ร้านมีโต๊ะเดิม 8 โต๊ะ ซึ่งเกินโควตาแพ็กเกจปัจจุบัน \(5 โต๊ะ\)/);

    // Over-quota tables meter must clamp aria-valuenow <= aria-valuemax and expose exact aria-valuetext
    const tablesMeter = nodes(tree).find((n) => n.props?.role === "progressbar");
    assert.ok(tablesMeter);
    assert.equal(tablesMeter.props["aria-valuenow"], 5);
    assert.equal(tablesMeter.props["aria-valuemax"], 5);
    assert.equal(tablesMeter.props["aria-valuetext"], "8 จาก 5 โต๊ะ");

    // Open checkout modal -> shows unconfigured warning and disables submit
    nodes(tree).find((n) => n.type === "Button" && text(n).includes("อัปเกรดเป็น Starter")).props.onClick();
    tree = render();
    const openDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    assert.ok(openDialog);
    assert.match(text(openDialog), /ระบบยังไม่ตั้งค่าบัญชี PromptPay ของแพลตฟอร์ม/);
    assert.equal(nodes(openDialog).find((n) => n.type === "QRCodeSVG"), undefined);
    const submitBtn = nodes(openDialog).find((n) => n.type === "Button" && n.props.type === "submit");
    assert.equal(submitBtn.props.disabled, true);
  } finally {
    rt.dispose();
  }
});

test("BillingPortal handles slip deletion {success:false}/{success:true}, close & unmount orphan cleanup, refresh error retention, safeHttpsUrl, Pro->Starter CTA, and suspended cancel guard", async () => {
  const rt = createHookRuntime();
  const deleteCalls = [];
  let deleteShouldSucceed = false;
  let failRefresh = false;
  let uploadCounter = 0;

  const overview = makeBillingOverview({
    store: {
      id: "shop-a",
      name: "Pro Roasters",
      slug: "pro-roasters",
      status: "active",
      plan: "pro",
      effectivePlan: "pro",
      maxTables: 50,
      dailyAiLimit: 200,
      effectiveMaxTables: 50,
      effectiveDailyAiLimit: 200,
      subscriptionEndsAt: "2026-09-01T16:59:59Z",
      subscription: {
        storedPlan: "pro",
        effectivePlan: "pro",
        state: "active",
        subscriptionEndsAt: "2026-09-01T16:59:59Z",
        daysRemaining: 60,
        daysOverdue: 0,
        graceDaysRemaining: null,
        graceEndsAt: "2026-09-04T16:59:59Z",
        isDowngraded: false,
      },
    },
    subscription: {
      storedPlan: "pro",
      effectivePlan: "pro",
      state: "active",
      subscriptionEndsAt: "2026-09-01T16:59:59Z",
      daysRemaining: 60,
      daysOverdue: 0,
      graceDaysRemaining: null,
      graceEndsAt: "2026-09-04T16:59:59Z",
      isDowngraded: false,
    },
    usage: {
      tablesUsed: 10,
      maxTables: 50,
      aiUsedToday: 159,
      dailyAiLimit: 200,
      extendedReportsAllowed: true,
    },
    requests: [
      {
        id: "req-unsafe-1",
        storeId: "shop-a",
        requestedPlan: "starter",
        months: 1,
        amountCents: 49000,
        provider: "manual_promptpay",
        providerRef: null,
        slipPath: "owner/bad.jpg",
        slipUrl: "javascript:alert(1)",
        transferRef: null,
        transferredAt: null,
        note: null,
        status: "rejected",
        reviewedAt: "2026-06-02T10:00:00Z",
        reviewNote: "ไม่ผ่าน",
        appliedStartsAt: null,
        appliedEndsAt: null,
        createdAt: "2026-06-01T10:00:00Z",
        updatedAt: "2026-06-02T10:00:00Z",
      },
      {
        id: "req-unsafe-2",
        storeId: "shop-a",
        requestedPlan: "starter",
        months: 1,
        amountCents: 49000,
        provider: "manual_promptpay",
        providerRef: null,
        slipPath: "owner/http.jpg",
        slipUrl: "http://example.com/slip.jpg",
        transferRef: null,
        transferredAt: null,
        note: null,
        status: "cancelled",
        reviewedAt: null,
        reviewNote: null,
        appliedStartsAt: null,
        appliedEndsAt: null,
        createdAt: "2026-06-01T09:00:00Z",
        updatedAt: "2026-06-01T09:00:00Z",
      },
    ],
  });

  const f = fixture(
    "owner",
    {
      react: rt.react,
      "next/navigation": { useRouter: () => ({ refresh() {}, push() {} }) },
      "qrcode.react": { QRCodeSVG: "QRCodeSVG" },
      "@/hooks/use-confirmation": {
        useConfirmation: () => ({ confirm: async () => true, confirmationDialog: null }),
      },
      "@/components/ui/badge": ui(["Badge"]),
      "@/components/ui/button": ui(["Button"]),
      "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
      "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogHeader", "DialogTitle", "DialogDescription", "DialogFooter"]),
      "@/components/ui/input": ui(["Input"]),
      "@/components/ui/label": ui(["Label"]),
      "@/components/ui/skeleton": ui(["Skeleton"]),
      "@/components/ui/table": ui(["Table", "TableHeader", "TableBody", "TableHead", "TableRow", "TableCell"]),
    },
    {
      AbortController,
      fetch: async (url, options = {}) => {
        const method = options.method || "GET";
        if (url === "/api/billing" && method === "GET") {
          if (failRefresh) {
            return Response.json({ success: false, error: "ฐานข้อมูลช้าชั่วคราว" }, { status: 500 });
          }
          return Response.json({ success: true, data: overview });
        }
        if (url === "/api/upload" && method === "POST") {
          const n = ++uploadCounter;
          return Response.json(
            {
              success: true,
              path: `owner/slip-${n}.jpg`,
              signedUrl: `https://example.supabase.co/storage/v1/object/sign/billing-slips/owner/slip-${n}.jpg?token=t${n}`,
            },
            { status: 201 }
          );
        }
        if (url === "/api/upload" && method === "DELETE") {
          deleteCalls.push({
            body: JSON.parse(options.body),
            keepalive: Boolean(options.keepalive),
          });
          if (!deleteShouldSucceed) {
            return Response.json({ success: false, error: "ลบสลิปไม่สำเร็จ (Storage busy)" }, { status: 200 });
          }
          return Response.json({ success: true }, { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      },
    }
  );

  const { BillingPortal } = f.load("components/billing-portal.tsx");
  const render = () => rt.render(() => BillingPortal());

  try {
    render();
    await rt.flush();
    let tree = render();
    const content = text(tree);

    // Pro -> Starter CTA says "เปลี่ยนเป็น Starter", 159/200 AI stays below 0.8 threshold (no warning)
    assert.match(content, /เปลี่ยนเป็น Starter/);
    assert.doesNotMatch(content, /ใกล้ถึงขีดจำกัดรายวันแล้ว/);
    const aiMeter = nodes(tree).filter((n) => n.props?.role === "progressbar")[1];
    assert.equal(aiMeter.props["aria-valuenow"], 159);
    assert.equal(aiMeter.props["aria-valuetext"], "159 จาก 200 ครั้ง/วัน");

    // Non-HTTPS slipUrls (javascript:, http://) must NOT render ดูสลิป buttons or <img>
    assert.equal(nodes(tree).some((n) => n.type === "Button" && text(n).includes("ดูสลิป")), false);
    assert.equal(nodes(tree).some((n) => n.type === "img"), false);

    // Open checkout modal and upload slip #1
    nodes(tree).find((n) => n.type === "Button" && text(n).includes("เปลี่ยนเป็น Starter")).props.onClick();
    tree = render();
    const mockFile = new File([new Uint8Array([1, 2, 3])], "slip.jpg", { type: "image/jpeg" });
    await nodes(tree).find((n) => n.props?.id === "billing-slip-file").props.onChange({ target: { files: [mockFile], value: "slip.jpg" } });
    tree = render();

    // Clicking "เปลี่ยน/ลบสลิป" when server returns 200 { success: false } keeps slipPath & shows error
    nodes(tree).find((n) => n.type === "Button" && text(n).includes("เปลี่ยน/ลบสลิป")).props.onClick();
    await rt.flush();
    tree = render();
    assert.match(text(tree), /ลบสลิปไม่สำเร็จ \(Storage busy\)/);
    assert.ok(nodes(tree).find((n) => n.type === "Button" && text(n).includes("เปลี่ยน/ลบสลิป")), "slip should remain attached when DELETE returns success:false");

    // Clicking "เปลี่ยน/ลบสลิป" when server returns { success: true } clears slipPath
    deleteShouldSucceed = true;
    nodes(tree).find((n) => n.type === "Button" && text(n).includes("เปลี่ยน/ลบสลิป")).props.onClick();
    await rt.flush();
    tree = render();
    assert.equal(nodes(tree).find((n) => n.type === "Button" && text(n).includes("เปลี่ยน/ลบสลิป")), undefined);

    // Upload slip #2 and close modal without submitting -> fires DELETE orphan cleanup
    await nodes(tree).find((n) => n.props?.id === "billing-slip-file").props.onChange({ target: { files: [mockFile], value: "slip.jpg" } });
    tree = render();
    const openDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    openDialog.props.onOpenChange(false);
    await rt.flush();
    tree = render();
    assert.ok(
      deleteCalls.some((c) => c.body.bucket === "billing-slips" && c.body.path === "owner/slip-2.jpg"),
      "Closing modal must delete unsubmitted slip"
    );

    // Refresh failure must NOT wipe the loaded portal -> displays actionError inline while keeping data visible
    failRefresh = true;
    const refreshBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("รีเฟรช"));
    refreshBtn.props.onClick();
    await rt.flush();
    tree = render();
    assert.match(text(tree), /ฐานข้อมูลช้าชั่วคราว/);
    assert.match(text(tree), /Pro Roasters/);
    assert.match(text(tree), /เปลี่ยนเป็น Starter/);

    // Upload slip #3 then unmount -> cleanup fires DELETE with keepalive: true
    nodes(tree).find((n) => n.type === "Button" && text(n).includes("เปลี่ยนเป็น Starter")).props.onClick();
    tree = render();
    await nodes(tree).find((n) => n.props?.id === "billing-slip-file").props.onChange({ target: { files: [mockFile], value: "slip.jpg" } });
    tree = render();
    rt.dispose();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(
      deleteCalls.some((c) => c.body.path === "owner/slip-3.jpg" && c.keepalive === true),
      "Unmounting with an unsubmitted slip must fire keepalive DELETE"
    );
  } finally {
    rt.dispose();
  }

  // Suspended store disables "ยกเลิกคำขอ" button
  {
    const rt2 = createHookRuntime();
    const suspendedPending = {
      id: "req-susp-1",
      storeId: "shop-a",
      requestedPlan: "starter",
      months: 1,
      amountCents: 49000,
      provider: "manual_promptpay",
      providerRef: null,
      slipPath: "owner/s.jpg",
      slipUrl: null,
      transferRef: null,
      transferredAt: null,
      note: null,
      status: "pending",
      reviewedAt: null,
      reviewNote: null,
      appliedStartsAt: null,
      appliedEndsAt: null,
      createdAt: "2026-06-01T10:00:00Z",
      updatedAt: "2026-06-01T10:00:00Z",
    };
    const suspendedOverview = makeBillingOverview({
      store: { ...makeBillingOverview().store, status: "suspended" },
      pendingRequest: suspendedPending,
      requests: [suspendedPending],
    });
    const f2 = fixture(
      "owner",
      {
        react: rt2.react,
        "next/navigation": { useRouter: () => ({ refresh() {}, push() {} }) },
        "qrcode.react": { QRCodeSVG: "QRCodeSVG" },
        "@/hooks/use-confirmation": {
          useConfirmation: () => ({ confirm: async () => true, confirmationDialog: null }),
        },
        "@/components/ui/badge": ui(["Badge"]),
        "@/components/ui/button": ui(["Button"]),
        "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
        "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogHeader", "DialogTitle", "DialogDescription", "DialogFooter"]),
        "@/components/ui/input": ui(["Input"]),
        "@/components/ui/label": ui(["Label"]),
        "@/components/ui/skeleton": ui(["Skeleton"]),
        "@/components/ui/table": ui(["Table", "TableHeader", "TableBody", "TableHead", "TableRow", "TableCell"]),
      },
      {
        AbortController,
        fetch: async () => Response.json({ success: true, data: suspendedOverview }),
      }
    );
    const { BillingPortal: BP2 } = f2.load("components/billing-portal.tsx");
    try {
      rt2.render(() => BP2());
      await rt2.flush();
      const tree2 = rt2.render(() => BP2());
      const cancelButtons = nodes(tree2).filter((n) => n.type === "Button" && text(n).includes("ยกเลิกคำขอ"));
      assert.equal(cancelButtons.length, 2);
      assert.ok(cancelButtons.every((b) => b.props.disabled === true));
    } finally {
      rt2.dispose();
    }
  }
});

function makeReportResponse(range, extra = {}) {
  return {
    range,
    access: { effectivePlan: "starter", extendedReportsAllowed: true },
    store: { name: "Test Cafe", slug: "test-cafe" },
    period: {
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      monthly: range === "3m" || range === "12m",
      generatedAt: "2026-12-31T10:00:00Z",
    },
    summary: {
      totalRevenueCents: 150000,
      totalOrdersCount: 15,
      totalItemQty: 30,
      averageOrderCents: 10000,
      unpaidOrdersCount: 0,
      unpaidAmountCents: 0,
      cancelledOrdersCount: 0,
      cancelledAmountCents: 0,
    },
    totalRevenueCents: 150000,
    totalRevenue: 1500,
    totalOrdersCount: 15,
    dailySales: [
      { day: "ม.ค. 2026", dateStr: "มกราคม 2026", amount: "฿1,500", rawAmount: 1500, heightPct: 100, highlight: true },
    ],
    topItems: [{ name: "ลาเต้", qty: 10, revenue: "฿650.00", revenueCents: 65000 }],
    categoryBreakdown: [],
    allMenuItems: [],
    receipts: { cashCents: 50000, transferCents: 100000, totalCents: 150000, paymentCount: 15, periods: [] },
    truncated: false,
    ...extra,
  };
}

test("SalesReportsPage handles Free 403 lock state gracefully with upgrade CTA and supports Starter/Pro ym & 12m + includeOrders exports", async () => {
  // Part A: Free plan -> lock indicator, inline upgrade CTA, and clean 403 lock card on 12m/ym
  {
    const rt = createHookRuntime();
    const fetchedUrls = [];
    const f = fixture(
      "owner",
      {
        react: rt.react,
        "next/link": { default: "Link" },
        "@/components/refresh-status": ui(["RefreshStatus"]),
        "@/components/receipt-summary": ui(["ReceiptSummary"]),
        "@/components/ui/button": ui(["Button"]),
        "@/components/ui/badge": ui(["Badge"]),
        "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"]),
        "@/components/ui/table": ui(["Table", "TableHeader", "TableBody", "TableHead", "TableRow", "TableCell"]),
        "@/components/ui/skeleton": ui(["Skeleton"]),
      },
      {
        AbortController,
        fetch: async (url) => {
          fetchedUrls.push(url);
          if (url.includes("range=7d")) {
            return Response.json({
              success: true,
              data: makeReportResponse("7d", {
                access: { effectivePlan: "free", extendedReportsAllowed: false },
              }),
            });
          }
          return Response.json(
            {
              success: false,
              error: "แพ็กเกจ Free ดูและดาวน์โหลดรายงานได้เฉพาะวันนี้และ 7 วันล่าสุด กรุณาอัปเกรดเป็น Starter หรือ Pro เพื่อดูรายงานย้อนหลัง 12 เดือน",
            },
            { status: 403 }
          );
        },
      }
    );

    const ReportsPage = f.load("app/dashboard/reports/page.tsx").default;
    const render = () => rt.render(() => ReportsPage());

    try {
      render();
      await rt.flush();
      let tree = render();

      // Inline Free callout & locked options visible
      assert.match(text(tree), /ดูแพ็กเกจ \/ อัปเกรด/);
      const selectEl = nodes(tree).find((n) => n.type === "select");
      assert.ok(selectEl);
      assert.match(text(selectEl), /รวม 12 เดือนล่าสุด 🔒/);
      const ymOptions = nodes(selectEl).filter((n) => n.type === "option" && String(n.props.value).startsWith("ym:"));
      assert.equal(ymOptions.length, 12, "Month picker should list 12 rolling Bangkok months");

      // Select 12m -> 403 renders locked-feature upgrade card (NOT generic connection error)
      selectEl.props.onChange({ target: { value: "12m" } });
      render();
      await rt.flush();
      tree = render();

      assert.ok(fetchedUrls.includes("/api/reports?range=12m"));
      const lockedContent = text(tree);
      assert.match(lockedContent, /อัปเกรดเป็น Starter \/ Pro/);
      assert.match(lockedContent, /กลับไปดู 7 วันล่าสุด/);
      assert.doesNotMatch(lockedContent, /กรุณาตรวจสอบการเชื่อมต่อ/);
      const billingLink = nodes(tree).find(
        (n) => n.props?.render?.type === "Link" && n.props.render.props?.href === "/dashboard/billing"
      );
      assert.ok(billingLink, "Upgrade CTA should link to /dashboard/billing");

      // Select ym:... -> fetches ?ym=YYYY-MM and handles 403 cleanly too
      const firstYmValue = ymOptions[1].props.value;
      nodes(tree).find((n) => n.type === "select").props.onChange({ target: { value: firstYmValue } });
      render();
      await rt.flush();
      tree = render();
      assert.ok(fetchedUrls.includes(`/api/reports?ym=${encodeURIComponent(firstYmValue.slice(3))}`));
      assert.doesNotMatch(text(tree), /กรุณาตรวจสอบการเชื่อมต่อ/);
    } finally {
      rt.dispose();
    }
  }

  // Part B: Starter/Pro -> fetches ?ym=YYYY-MM and ?range=12m, displays ยอดขายรายเดือน, exports with includeOrders=1
  {
    const rt = createHookRuntime();
    const fetchedUrls = [];
    const createdLinks = [];
    class MockURL extends URL {
      static createObjectURL() {
        return "blob:mock-export";
      }
      static revokeObjectURL() {}
    }
    const f = fixture(
      "owner",
      {
        react: rt.react,
        "next/link": { default: "Link" },
        "@/components/refresh-status": ui(["RefreshStatus"]),
        "@/components/receipt-summary": ui(["ReceiptSummary"]),
        "@/components/ui/button": ui(["Button"]),
        "@/components/ui/badge": ui(["Badge"]),
        "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"]),
        "@/components/ui/table": ui(["Table", "TableHeader", "TableBody", "TableHead", "TableRow", "TableCell"]),
        "@/components/ui/skeleton": ui(["Skeleton"]),
      },
      {
        AbortController,
        Blob,
        URL: MockURL,
        document: {
          createElement: () => {
            const el = { href: "", download: "", click() {}, remove() {} };
            createdLinks.push(el);
            return el;
          },
          body: { appendChild() {} },
        },
        fetch: async (url) => {
          fetchedUrls.push(url);
          const u = new URL(url, "http://localhost");
          const ym = u.searchParams.get("ym");
          const range = ym ? `ym:${ym}` : (u.searchParams.get("range") || "7d");
          return Response.json({
            success: true,
            data: makeReportResponse(range, {
              ...(ym ? { ym } : {}),
              orderDetails: [],
            }),
          });
        },
      }
    );

    const ReportsPage = f.load("app/dashboard/reports/page.tsx").default;
    const render = () => rt.render(() => ReportsPage());

    try {
      render();
      await rt.flush();
      let tree = render();

      // Switch to 12m
      const selectEl = nodes(tree).find((n) => n.type === "select");
      const ymOptions = nodes(selectEl).filter((n) => n.type === "option" && String(n.props.value).startsWith("ym:"));
      selectEl.props.onChange({ target: { value: "12m" } });
      render();
      await rt.flush();
      tree = render();

      assert.ok(fetchedUrls.includes("/api/reports?range=12m"));
      assert.match(text(tree), /ยอดขายรายเดือน/);
      const receiptNode = nodes(tree).find((n) => n.type === "ReceiptSummary");
      assert.equal(receiptNode.props.monthly, true);

      // Export Excel on 12m -> calls /api/reports?range=12m&includeOrders=1
      const xlsxBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("ดาวน์โหลด Excel"));
      xlsxBtn.props.onClick();
      await rt.flush();
      assert.ok(fetchedUrls.includes("/api/reports?range=12m&includeOrders=1"));

      // Switch to specific month ym:YYYY-MM and export Orders CSV -> calls /api/reports?ym=YYYY-MM&includeOrders=1
      const chosenYm = ymOptions[2].props.value;
      nodes(tree).find((n) => n.type === "select").props.onChange({ target: { value: chosenYm } });
      render();
      await rt.flush();
      tree = render();

      const expectedYmParam = encodeURIComponent(chosenYm.slice(3));
      assert.ok(fetchedUrls.includes(`/api/reports?ym=${expectedYmParam}`));
      assert.match(text(tree), /ยอดขายรายวัน/);
      const ordersCsvBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("CSV รายออเดอร์"));
      ordersCsvBtn.props.onClick();
      await rt.flush();
      assert.ok(fetchedUrls.includes(`/api/reports?ym=${expectedYmParam}&includeOrders=1`));
      assert.equal(createdLinks.length, 2);
      assert.match(createdLinks[0].download, /\.xlsx$/);
      assert.match(createdLinks[1].download, /-orders\.csv$/);
    } finally {
      rt.dispose();
    }
  }

  // Part C: 403 on 7d (or today) must show regular role="alert" error, NOT the Free-plan upsell card
  {
    const rt = createHookRuntime();
    const f = fixture(
      "owner",
      {
        react: rt.react,
        "next/link": { default: "Link" },
        "@/components/refresh-status": ui(["RefreshStatus"]),
        "@/components/receipt-summary": ui(["ReceiptSummary"]),
        "@/components/ui/button": ui(["Button"]),
        "@/components/ui/badge": ui(["Badge"]),
        "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"]),
        "@/components/ui/table": ui(["Table", "TableHeader", "TableBody", "TableHead", "TableRow", "TableCell"]),
        "@/components/ui/skeleton": ui(["Skeleton"]),
      },
      {
        AbortController,
        fetch: async () =>
          Response.json({ success: false, error: "บัญชีนี้ไม่มีสิทธิ์ดูรายงานร้านค้า" }, { status: 403 }),
      }
    );

    const ReportsPage = f.load("app/dashboard/reports/page.tsx").default;
    const render = () => rt.render(() => ReportsPage());

    try {
      render();
      await rt.flush();
      const tree = render();
      const alertNode = nodes(tree).find((n) => n.props?.role === "alert");
      assert.ok(alertNode, "403 on 7d should render a regular role=alert error");
      assert.match(text(alertNode), /บัญชีนี้ไม่มีสิทธิ์ดูรายงานร้านค้า/);
      assert.doesNotMatch(text(tree), /อัปเกรดเป็น Starter \/ Pro/);
    } finally {
      rt.dispose();
    }
  }
});

test("AdminConsole shows pending billing tab badge without premature fetch, renders billing audit labels, and AdminBillingQueue approves/rejects slips", async () => {
  const sampleBillingReq = {
    id: "bill-req-1",
    storeId: "11111111-1111-4111-8111-111111111111",
    requestedPlan: "pro",
    months: 3,
    amountCents: 297000,
    provider: "manual_promptpay",
    providerRef: null,
    slipPath: "owner-1/slip.jpg",
    slipUrl: "https://example.supabase.co/storage/v1/object/sign/billing-slips/owner-1/slip.jpg?token=t1",
    transferRef: "REF-888",
    transferredAt: "2026-06-05T03:00:00Z",
    note: "ต่ออายุ 3 เดือนครับ",
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    appliedStartsAt: null,
    appliedEndsAt: null,
    createdAt: "2026-06-05T03:05:00Z",
    updatedAt: "2026-06-05T03:05:00Z",
    store: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Drip Lab Cafe",
      slug: "drip-lab",
      status: "active",
      plan: "starter",
      effectivePlan: "free",
      maxTables: 15,
      dailyAiLimit: 50,
      subscriptionEndsAt: "2026-05-25T16:59:59Z",
      subscription: {
        storedPlan: "starter",
        effectivePlan: "free",
        state: "expired_downgraded",
        subscriptionEndsAt: "2026-05-25T16:59:59Z",
        daysRemaining: 0,
        daysOverdue: 11,
        graceDaysRemaining: 0,
        graceEndsAt: "2026-05-28T16:59:59Z",
        isDowngraded: true,
      },
      ownerEmail: "driplab@example.com",
    },
  };

  // Part A: AdminConsole tab badge, lazy mount, and audit log Thai labels
  {
    const rt = createHookRuntime();
    const fetchedUrls = [];
    const billingAuditLogs = [
      {
        id: "alog-b1",
        actorUserId: "admin-1",
        actorEmail: "admin@scansip.app",
        action: "admin.billing_approve",
        targetStoreId: sampleBillingReq.storeId,
        targetStoreName: "Drip Lab Cafe",
        targetStoreSlug: "drip-lab",
        detail: JSON.stringify({
          previousPlan: "starter",
          requestedPlan: "pro",
          months: 3,
          amountCents: 297000,
          maxTables: 50,
          dailyAiLimit: 200,
          appliedEndsAt: "2026-09-05T03:10:00Z",
          reviewNote: "ตรวจสลิปตรงยอด",
        }),
        createdAt: "2026-06-05T03:10:00Z",
      },
      {
        id: "alog-b2",
        actorUserId: "admin-1",
        actorEmail: "admin@scansip.app",
        action: "admin.billing_reject",
        targetStoreId: sampleBillingReq.storeId,
        targetStoreName: "Drip Lab Cafe",
        targetStoreSlug: "drip-lab",
        detail: JSON.stringify({
          requestedPlan: "starter",
          months: 1,
          amountCents: 49000,
          reviewNote: "สลิปไม่ชัด",
        }),
        createdAt: "2026-06-05T03:12:00Z",
      },
    ];

    const f = fixture(
      "owner",
      {
        react: rt.react,
        "next/link": { default: "Link" },
        "@/app/fonts/serif-thai": { notoSerifThai: { variable: "--font-serif-thai" } },
        "@/components/admin-billing-queue": ui(["AdminBillingQueue"]),
        "@/components/theme-toggle": ui(["ThemeToggle"]),
        "@/components/logout-button": ui(["LogoutButton"]),
        "@/components/ui/badge": ui(["Badge"]),
        "@/components/ui/button": ui(["Button"]),
        "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"]),
        "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogHeader", "DialogTitle", "DialogDescription", "DialogFooter"]),
        "@/components/ui/input": ui(["Input"]),
        "@/components/ui/label": ui(["Label"]),
        "@/components/ui/skeleton": ui(["Skeleton"]),
      },
      {
        fetch: async (url) => {
          fetchedUrls.push(url);
          if (url.startsWith("/api/admin/audit-logs")) {
            return Response.json({ success: true, data: billingAuditLogs });
          }
          if (url.startsWith("/api/admin/stores")) {
            return Response.json({
              success: true,
              data: [],
              counts: { all: 0, pending_review: 0, active: 0, suspended: 0, rejected: 0 },
            });
          }
          throw new Error("Unexpected fetch: " + url);
        },
      }
    );

    const { AdminConsole } = f.load("components/admin-console.tsx");
    const render = () =>
      rt.render(() =>
        AdminConsole({
          adminEmail: "admin@scansip.app",
          adminRole: "super_admin",
          ownStoreHome: null,
          initialStores: [],
          initialCounts: { all: 0, pending_review: 0, active: 0, suspended: 0, rejected: 0 },
          initialPendingBillingCount: 3,
        })
      );

    try {
      let tree = render();
      await rt.flush();
      tree = render();

      // Billing tab badge displays initialPendingBillingCount=3 and does NOT mount AdminBillingQueue yet
      const billingTab = nodes(tree).find((n) => n.props?.id === "tab-billing");
      assert.ok(billingTab);
      assert.match(text(billingTab), /คำขอต่ออายุ \/ สลิป/);
      assert.match(text(billingTab), /3/);
      assert.equal(nodes(tree).find((n) => n.type === "AdminBillingQueue"), undefined);
      assert.equal(fetchedUrls.some((u) => u.includes("/api/admin/billing")), false);

      // Click billing tab -> mounts AdminBillingQueue and wires callbacks
      billingTab.props.onClick();
      tree = render();
      const queueNode = nodes(tree).find((n) => n.type === "AdminBillingQueue");
      assert.ok(queueNode, "AdminBillingQueue should render only after clicking billing tab");
      queueNode.props.onCountsChange({ all: 5, pending: 2, approved: 2, rejected: 1, cancelled: 0 });
      queueNode.props.onActionComplete("อนุมัติแพ็กเกจ Pro เรียบร้อยแล้ว");
      tree = render();
      assert.match(text(nodes(tree).find((n) => n.props?.id === "tab-billing")), /2/);
      assert.match(text(tree), /อนุมัติแพ็กเกจ Pro เรียบร้อยแล้ว/);

      // Switch to audit tab -> Thai labels for admin.billing_approve and admin.billing_reject
      nodes(tree).find((n) => n.props?.id === "tab-audit").props.onClick();
      render();
      await rt.flush();
      tree = render();
      const auditText = text(tree);
      assert.match(auditText, /อนุมัติคำขอต่ออายุ\/อัปเกรด/);
      assert.match(auditText, /ปฏิเสธคำขอต่ออายุ\/อัปเกรด/);
      assert.match(auditText, /ระยะเวลา 3 เดือน/);
      assert.match(auditText, /฿2,970\.00/);
      assert.match(auditText, /สลิปไม่ชัด/);
    } finally {
      rt.dispose();
    }
  }

  // Part B: AdminBillingQueue fetches pending queue, opens slip lightbox, rejects non-HTTPS slip URLs, switches filters, approves, and rejects
  {
    const rt = createHookRuntime();
    const calls = [];
    const notices = [];
    const parentErrors = [];
    const reportedCounts = [];
    const approvedRow = {
      ...sampleBillingReq,
      id: "bill-req-2",
      status: "approved",
      slipUrl: "javascript:alert(1)",
      appliedStartsAt: "2026-06-05T03:10:00Z",
      appliedEndsAt: "2026-09-05T03:10:00Z",
      reviewNote: "อนุมัติเรียบร้อย",
    };

    const f = fixture(
      "owner",
      {
        react: rt.react,
        "@/components/ui/badge": ui(["Badge"]),
        "@/components/ui/button": ui(["Button"]),
        "@/components/ui/card": ui(["Card", "CardHeader", "CardContent"]),
        "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogHeader", "DialogTitle", "DialogDescription", "DialogFooter"]),
        "@/components/ui/input": ui(["Input"]),
        "@/components/ui/label": ui(["Label"]),
        "@/components/ui/skeleton": ui(["Skeleton"]),
      },
      {
        AbortController,
        fetch: async (url, options = {}) => {
          const method = options.method || "GET";
          const body = options.body ? JSON.parse(options.body) : undefined;
          calls.push({ url, method, body });
          if (method === "PATCH") {
            return Response.json({ success: true, data: { request: { id: "bill-req-1" }, store: { id: sampleBillingReq.storeId } } });
          }
          if (url.includes("status=approved")) {
            return Response.json({
              success: true,
              counts: { all: 2, pending: 1, approved: 1, rejected: 0, cancelled: 0 },
              data: [approvedRow],
            });
          }
          return Response.json({
            success: true,
            counts: { all: 2, pending: 1, approved: 1, rejected: 0, cancelled: 0 },
            data: [sampleBillingReq],
          });
        },
      }
    );

    const { AdminBillingQueue } = f.load("components/admin-billing-queue.tsx");
    const render = () =>
      rt.render(() =>
        AdminBillingQueue({
          onCountsChange: (c) => reportedCounts.push(c),
          onActionComplete: (msg) => notices.push(msg),
          onError: (msg) => parentErrors.push(msg),
        })
      );

    try {
      render();
      await rt.flush();
      let tree = render();
      const content = text(tree);

      assert.equal(calls[0].url, "/api/admin/billing?status=pending");
      assert.equal(reportedCounts[0].pending, 1);
      assert.match(content, /Drip Lab Cafe/);
      assert.match(content, /แพ็กเกจปัจจุบัน:/);
      assert.match(content, /driplab@example\.com/);
      assert.match(content, /฿2,970\.00/);
      assert.match(content, /REF-888/);
      assert.match(content, /Soft Downgrade/);

      // Open slip full-size lightbox
      const slipBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("ดูสลิปขนาดเต็ม"));
      assert.ok(slipBtn);
      slipBtn.props.onClick();
      tree = render();
      const lightbox = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
      assert.ok(lightbox);
      assert.ok(nodes(lightbox).some((n) => n.type === "img" && n.props.src === sampleBillingReq.slipUrl));
      // Close lightbox
      nodes(lightbox).find((n) => n.type === "Button" && text(n) === "ปิดหน้าต่าง").props.onClick();
      tree = render();

      // Approve flow: opens dialog showing Pro quotas (50 โต๊ะ · AI 200/วัน) and submits PATCH approve
      const approveBtn = nodes(tree).find((n) => n.type === "Button" && text(n) === "อนุมัติ");
      assert.ok(approveBtn);
      approveBtn.props.onClick();
      tree = render();
      const approveDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
      assert.ok(approveDialog);
      assert.match(text(approveDialog), /Pro \(\+3 เดือน\)/);
      assert.match(text(approveDialog), /50 โต๊ะ · AI 200\/วัน/);
      nodes(approveDialog)
        .find((n) => n.props?.id === "admin-billing-approve-note")
        .props.onChange({ target: { value: "ยอดตรงสลิป" } });
      tree = render();
      await nodes(nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true))
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await rt.flush();
      tree = render();

      assert.deepEqual(
        calls.find((c) => c.method === "PATCH"),
        {
          url: "/api/admin/billing/bill-req-1",
          method: "PATCH",
          body: { action: "approve", reviewNote: "ยอดตรงสลิป" },
        }
      );
      assert.match(notices[0], /อนุมัติแพ็กเกจ Pro/);

      // Reject flow: blocks empty reason, then submits PATCH reject with reason
      nodes(tree).find((n) => n.type === "Button" && text(n) === "ปฏิเสธ").props.onClick();
      tree = render();
      let rejectDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
      assert.ok(rejectDialog);
      const rejectSubmitBtn = nodes(rejectDialog).find((n) => n.type === "Button" && n.props.type === "submit");
      assert.equal(rejectSubmitBtn.props.disabled, true, "Reject confirm button must be disabled when reason is empty");

      // Submitting form while empty must NOT fire PATCH and must display validation alert
      const patchCountBefore = calls.filter((c) => c.method === "PATCH").length;
      await nodes(rejectDialog).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
      tree = render();
      assert.equal(calls.filter((c) => c.method === "PATCH").length, patchCountBefore);
      assert.match(text(tree), /กรุณาระบุเหตุผลในการปฏิเสธ/);

      // Enter reject reason -> enabled & sends PATCH reject
      nodes(tree)
        .find((n) => n.props?.id === "admin-billing-reject-note")
        .props.onChange({ target: { value: "ยอดโอนไม่ตรงกับแพ็กเกจ" } });
      tree = render();
      rejectDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
      assert.equal(
        nodes(rejectDialog).find((n) => n.type === "Button" && n.props.type === "submit").props.disabled,
        false
      );
      await nodes(rejectDialog).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
      await rt.flush();
      tree = render();

      const rejectPatch = calls.filter((c) => c.method === "PATCH").at(-1);
      assert.deepEqual(rejectPatch, {
        url: "/api/admin/billing/bill-req-1",
        method: "PATCH",
        body: { action: "reject", reviewNote: "ยอดโอนไม่ตรงกับแพ็กเกจ" },
      });

      // Switch status filter from pending -> approved: fetches ?status=approved and blocks javascript: slipUrl
      const approvedFilterBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("อนุมัติแล้ว"));
      assert.ok(approvedFilterBtn);
      approvedFilterBtn.props.onClick();
      render();
      await rt.flush();
      tree = render();

      assert.ok(calls.some((c) => c.url === "/api/admin/billing?status=approved"));
      assert.match(text(tree), /อนุมัติแล้ว:/);
      assert.match(text(tree), /ไม่มีรูปสลิป/);
      assert.equal(nodes(tree).some((n) => n.type === "img"), false);
      assert.equal(nodes(tree).some((n) => n.type === "Button" && text(n).includes("ดูสลิปขนาดเต็ม")), false);
      assert.equal(parentErrors.length, 0);
    } finally {
      rt.dispose();
    }
  }
});

test("TableCountSettings respects store.maxTables for Pro (50), Free (5), over-quota downgrade reduction, and fallback (15)", async () => {
  const row = (n) => ({
    id: `t${n}`,
    tableNumber: n,
    status: "available",
    currentSessionToken: null,
    currentQrToken: null,
    qrExpiresAt: null,
    sessionStartedAt: null,
  });

  async function mountWithStore(storeObj, tableCount) {
    const rt = createHookRuntime();
    const posts = [];
    const f = fixture(
      "owner",
      {
        react: rt.react,
        "next/link": { default: "Link" },
        "@/hooks/use-confirmation": {
          useConfirmation: () => ({ confirm: async () => true, confirmationDialog: null }),
        },
        "@/components/ui/button": ui(["Button"]),
        "@/components/ui/input": ui(["Input"]),
        "@/components/ui/card": ui(["Card", "CardContent", "CardHeader", "CardTitle"]),
      },
      {
        setInterval: () => 1,
        clearInterval() {},
        fetch: async (_url, options = {}) => {
          if (options.method === "POST") {
            const body = JSON.parse(options.body);
            posts.push(body);
            return Response.json({
              success: true,
              data: Array.from({ length: body.count }, (_, i) => row(i + 1)),
            });
          }
          return Response.json({
            success: true,
            data: Array.from({ length: tableCount }, (_, i) => row(i + 1)),
            store: storeObj,
            canManageTables: true,
          });
        },
      }
    );
    const { TableCountSettings } = f.load("components/table-count-settings.tsx");
    const render = () => rt.render(() => TableCountSettings());
    render();
    await rt.flush();
    return { rt, render, posts, tree: render() };
  }

  // 1. Pro store (maxTables: 50) -> allows setting 40 tables
  {
    const ctx = await mountWithStore({ slug: "pro-cafe", name: "Pro Cafe", maxTables: 50 }, 20);
    try {
      assert.match(text(ctx.tree), /กำหนดได้ 1–50 โต๊ะ/);
      const input = nodes(ctx.tree).find((n) => n.props?.id === "table-count");
      assert.equal(input.props.max, 50);
      input.props.onChange({ target: { value: "40" } });
      const nextTree = ctx.render();
      const submitBtn = nodes(nextTree).find((n) => n.type === "Button" && n.props.type === "submit");
      assert.equal(submitBtn.props.disabled, false);
      await nodes(nextTree).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
      assert.deepEqual(ctx.posts, [{ action: "sync_tables", count: 40 }]);
    } finally {
      ctx.rt.dispose();
    }
  }

  // 2. Free store (maxTables: 5) with 8 legacy tables (soft-downgraded) -> blocks >5, allows reducing to 5, links to /dashboard/billing
  {
    const ctx = await mountWithStore({ slug: "free-cafe", name: "Free Cafe", maxTables: 5 }, 8);
    try {
      const content = text(ctx.tree);
      assert.match(content, /กำหนดได้ 1–5 โต๊ะ/);
      assert.match(content, /ร้านมีโต๊ะเดิม 8 โต๊ะ ซึ่งเกินโควตาแพ็กเกจปัจจุบัน \(5 โต๊ะ\)/);
      assert.ok(nodes(ctx.tree).some((n) => n.type === "Link" && n.props.href === "/dashboard/billing"));
      const plusBtn = nodes(ctx.tree).find((n) => n.props?.["aria-label"] === "เพิ่มจำนวนโต๊ะ");
      const minusBtn = nodes(ctx.tree).find((n) => n.props?.["aria-label"] === "ลดจำนวนโต๊ะ");
      assert.equal(plusBtn.props.disabled, true);
      assert.equal(minusBtn.props.disabled, false, "Soft-downgraded store must be able to step down from 8 to 5");
      minusBtn.props.onClick();
      const nextTree = ctx.render();
      assert.equal(nodes(nextTree).find((n) => n.props?.id === "table-count").props.value, "5");
      await nodes(nextTree).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
      assert.deepEqual(ctx.posts, [{ action: "sync_tables", count: 5 }]);
    } finally {
      ctx.rt.dispose();
    }
  }

  // 3. Legacy mock without store.maxTables -> falls back to 15
  {
    const ctx = await mountWithStore({ slug: "legacy-cafe", name: "Legacy Cafe" }, 10);
    try {
      assert.match(text(ctx.tree), /กำหนดได้ 1–15 โต๊ะ/);
      assert.equal(nodes(ctx.tree).find((n) => n.props?.id === "table-count").props.max, 15);
    } finally {
      ctx.rt.dispose();
    }
  }
});

test("SettingsPage displays effective plan/quotas and links to /dashboard/billing", async () => {
  const rt = createHookRuntime();
  const f = fixture(
    "owner",
    {
      react: {
        ...rt.react,
        useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
      },
      "next/link": { default: "Link" },
      "next/navigation": { useRouter: () => ({ refresh() {}, push() {} }) },
      "@/app/actions/owner-auth": { checkSlugAvailability: async () => ({ available: true }) },
      "@/components/table-count-settings": ui(["TableCountSettings"]),
      "@/components/ui/button": ui(["Button"]),
      "@/components/ui/badge": ui(["Badge"]),
      "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
      "@/components/ui/input": ui(["Input"]),
      "@/components/ui/label": ui(["Label"]),
      "@/components/ui/skeleton": ui(["Skeleton"]),
      "@/components/ui/avatar": ui(["Avatar", "AvatarImage", "AvatarFallback"]),
    },
    {
      fetch: async () =>
        Response.json({
          success: true,
          data: {
            name: "Quota Cafe",
            slug: "quota-cafe",
            status: "active",
            plan: "starter",
            effectivePlan: "free",
            maxTables: 15,
            effectiveMaxTables: 5,
            dailyAiLimit: 50,
            effectiveDailyAiLimit: 0,
            openingTime: "08:00",
            closingTime: "18:00",
            currency: "THB",
          },
        }),
    }
  );

  const SettingsPage = f.load("app/dashboard/settings/page.tsx").default;
  const render = () => rt.render(() => SettingsPage());

  try {
    render();
    await rt.flush();
    const tree = render();
    const content = text(tree);
    assert.match(content, /แพ็กเกจ Free/);
    assert.match(content, /สูงสุด 5 โต๊ะ/);
    assert.match(content, /ผู้ช่วย AI 0 ครั้ง\/วัน/);
    assert.match(content, /จัดการแพ็กเกจ \/ อัปเกรด/);
    const billingBtn = nodes(tree).find(
      (n) => n.props?.render?.type === "Link" && n.props.render.props?.href === "/dashboard/billing"
    );
    assert.ok(billingBtn, "SettingsPage should include a link button to /dashboard/billing");
  } finally {
    rt.dispose();
  }
});

test("FrontdeskBoard and CounterPosDialog enforce drain-only soft lock on empty over-quota tables while keeping occupied ones active", async () => {
  const rt = createHookRuntime();
  const sampleTables = [
    { id: "t1", tableNumber: 1, status: "available", currentSessionToken: null, currentQrToken: null, qrExpiresAt: null, sessionStartedAt: null },
    { id: "t6", tableNumber: 6, status: "available", currentSessionToken: null, currentQrToken: null, qrExpiresAt: null, sessionStartedAt: null },
    { id: "t7", tableNumber: 7, status: "occupied", currentSessionToken: "tk_7", currentQrToken: "qr_7", qrExpiresAt: new Date(Date.now() + 3600_000).toISOString(), sessionStartedAt: new Date().toISOString() },
  ];
  let postedOpenCount = 0;
  const f = fixture(
    "owner",
    {
      react: {
        ...rt.react,
        useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
      },
      "next/link": { default: "Link" },
      "next/navigation": { useRouter: () => ({ replace() {}, push() {}, refresh() {} }) },
      "qrcode.react": { QRCodeSVG: "QRCodeSVG" },
      "@/components/ui/button": ui(["Button"]),
      "@/components/ui/badge": ui(["Badge"]),
      "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogDescription", "DialogHeader", "DialogTitle"]),
      "@/components/ui/input": ui(["Input"]),
      "@/components/counter-pos-dialog": { CounterPosDialog: "CounterPosDialog" },
      "@/components/menu-availability-drawer": { MenuAvailabilityDrawer: "MenuAvailabilityDrawer" },
      "@/components/print-sheet": { PrintSheetDialog: "PrintSheetDialog" },
      "@/hooks/use-confirmation": { useConfirmation: () => ({ confirm: async () => true, confirmationDialog: null }) },
      "@/hooks/use-online-status": { useOnlineStatus: () => true },
      "@/hooks/use-wake-lock": { useWakeLock: () => undefined },
    },
    {
      setInterval: () => 1,
      clearInterval() {},
      fetch: async (url, init) => {
        if (String(url).startsWith("/api/bills")) {
          return Response.json({ success: true, data: [], currentCount: 0, historyCount: 0, pageCount: 1, page: 1 });
        }
        if (String(url) === "/api/service-requests") {
          return Response.json({ success: true, data: [] });
        }
        if (init?.method === "POST") {
          postedOpenCount++;
          return Response.json({ success: false, error: "blocked" }, { status: 403 });
        }
        return Response.json({
          success: true,
          data: sampleTables,
          canManageTables: true,
          store: { id: "shop-a", name: "Cafe", slug: "cafe", maxTables: 5, effectivePlan: "free" },
        });
      },
    }
  );

  const { FrontdeskBoard } = f.load("components/frontdesk-board.tsx");
  const render = () => rt.render(() => FrontdeskBoard());

  try {
    render();
    await rt.flush();
    let tree = render();
    const initialText = text(tree);

    assert.match(initialText, /มี 1 โต๊ะ \(หมายเลขเกิน 5\) ถูกล็อกการเปิดรอบใหม่ตามแพ็กเกจปัจจุบัน/);
    const tile6 = nodes(tree).find((n) => n.props?.["data-table"] === 6);
    const tile7 = nodes(tree).find((n) => n.props?.["data-table"] === 7);
    assert.ok(tile6 && tile7);
    assert.equal(tile6.props["data-plan-locked"], "true");
    assert.match(text(tile6), /ล็อกตามแพ็กเกจ/);
    assert.equal(tile7.props["data-plan-locked"], undefined);

    // Table 7 (occupied > 5) stays fully operational: has QR, add order, close table
    tile7.props.onClick();
    tree = render();
    const panel7Text = text(tree);
    assert.match(panel7Text, /สั่งเพิ่มให้โต๊ะ 7/);
    assert.match(panel7Text, /ปิดโต๊ะ/);

    // Table 6 (available > 5) shows locked panel with disabled CTA and upgrade link, never posts open_session
    tile6.props.onClick();
    tree = render();
    const panel6Text = text(tree);
    assert.match(panel6Text, /โต๊ะนี้ถูกล็อกตามโควตาแพ็กเกจ/);
    const lockedBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("ล็อกตามแพ็กเกจ (เกิน 5 โต๊ะ)"));
    assert.ok(lockedBtn);
    assert.equal(lockedBtn.props.disabled, true);
    assert.equal(nodes(tree).find((n) => n.type === "Button" && text(n).includes("เปิดโต๊ะและสร้าง QR")), undefined);
    assert.equal(postedOpenCount, 0);

    // CounterPosDialog passes maxTables=5
    const posNode = nodes(tree).find((n) => n.type === "CounterPosDialog");
    assert.equal(posNode?.props.maxTables, 5);
  } finally {
    rt.dispose();
  }

  // CounterPosDialog unit check: disables empty table 6 (>5), keeps occupied table 7 & empty table 1 selectable
  const rtPos = createHookRuntime();
  const fPos = fixture(
    "owner",
    {
      react: rtPos.react,
      "@/components/ui/badge": ui(["Badge"]),
      "@/components/ui/button": ui(["Button"]),
      "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogDescription", "DialogHeader", "DialogTitle"]),
      "@/components/ui/input": ui(["Input"]),
      "@/components/menu-item-detail-dialog": { MenuItemDetailDialog: "MenuItemDetailDialog" },
    },
    {
      fetch: async (url) => {
        if (String(url).startsWith("/api/menu")) {
          return Response.json({ success: true, data: [{ id: "m1", name: "ชา", price: "40.00", isAvailable: true, optionGroups: [] }] });
        }
        return Response.json({ success: true, data: [] });
      },
    }
  );
  const { CounterPosDialog } = fPos.load("components/counter-pos-dialog.tsx");
  const posTables = [
    { id: "t6", tableNumber: 6, status: "available", currentSessionToken: null, currentQrToken: null, qrExpiresAt: null, sessionStartedAt: null },
    { id: "t7", tableNumber: 7, status: "occupied", currentSessionToken: "tk_7", currentQrToken: "qr_7", qrExpiresAt: null, sessionStartedAt: null },
    { id: "t1", tableNumber: 1, status: "available", currentSessionToken: null, currentQrToken: null, qrExpiresAt: null, sessionStartedAt: null },
  ];
  const renderPos = () =>
    rtPos.render(() =>
      CounterPosDialog({
        open: true,
        onOpenChange: () => {},
        tables: posTables,
        maxTables: 5,
        initialChannel: "dine_in",
      })
    );

  try {
    renderPos();
    await rtPos.flush();
    const posTree = renderPos();
    const select = nodes(posTree).find((n) => n.props?.id === "counter-pos-table");
    assert.ok(select);
    assert.equal(select.props.value, 1, "should default to first non-locked table (table 1)");
    const options = nodes(select).filter((n) => n.type === "option");
    const opt1 = options.find((o) => o.props.value === 1);
    const opt6 = options.find((o) => o.props.value === 6);
    const opt7 = options.find((o) => o.props.value === 7);
    assert.equal(opt1.props.disabled, false);
    assert.equal(opt6.props.disabled, true);
    assert.match(text(opt6), /ล็อกตามแพ็กเกจ/);
    assert.equal(opt7.props.disabled, false);
    assert.match(text(opt7), /เปิดอยู่/);
  } finally {
    rtPos.dispose();
  }
});
