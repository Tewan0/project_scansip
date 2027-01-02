import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fixture } from "./helpers.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const nodes = (tree) =>
  Array.isArray(tree)
    ? tree.flatMap(nodes)
    : tree?.props
      ? [tree, ...nodes(tree.props.children)]
      : [];

const text = (tree) =>
  typeof tree === "string" || typeof tree === "number"
    ? String(tree)
    : Array.isArray(tree)
      ? tree.map(text).join("")
      : tree?.props
        ? text(tree.props.children)
        : "";

const ui = (names) => Object.fromEntries(names.map((n) => [n, n]));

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

test("DashboardShell renders status banners for pending_review, suspended, rejected, none for active, and /admin link only for platform admins", () => {
  // 1. pending_review -> amber role="status" banner, no /admin link
  const pendingHtml = renderDashboardShell({
    initialStore: { name: "Pending Cafe", logoUrl: null, status: "pending_review" },
    isPlatformAdmin: false,
  });
  assert.match(pendingHtml, /role="status"/);
  assert.match(pendingHtml, /ร้านค้าอยู่ระหว่างรอการตรวจสอบจากผู้ดูแลระบบ/);
  assert.doesNotMatch(pendingHtml, /href="\/admin"/);
  assert.doesNotMatch(pendingHtml, /ผู้ดูแลแพลตฟอร์ม/);
  assert.equal([...pendingHtml.matchAll(/<main\b[^>]*>/g)].length, 1);
  assert.equal([...pendingHtml.matchAll(/<h1\b/g)].length, 1);

  // 2. suspended with reason -> destructive role="alert" banner with reason
  const suspendedHtml = renderDashboardShell({
    initialStore: {
      name: "Suspended Cafe",
      logoUrl: null,
      status: "suspended",
      statusReason: "ค้างชำระค่าบริการรอบเดือนนี้",
    },
  });
  assert.match(suspendedHtml, /role="alert"/);
  assert.match(suspendedHtml, /ร้านค้าถูกระงับการใช้งานชั่วคราว/);
  assert.match(suspendedHtml, /ค้างชำระค่าบริการรอบเดือนนี้/);
  assert.match(suspendedHtml, /การแก้ไขข้อมูลและรับออเดอร์ถูกปิดชั่วคราว/);

  // 3. rejected with reason -> destructive role="alert" banner with reason and slug release note
  const rejectedHtml = renderDashboardShell({
    initialStore: {
      name: "Rejected Cafe",
      logoUrl: null,
      status: "rejected",
      statusReason: "ข้อมูลติดต่อร้านไม่ครบถ้วน",
    },
  });
  assert.match(rejectedHtml, /role="alert"/);
  assert.match(rejectedHtml, /คำขอเปิดร้านยังไม่ผ่านการอนุมัติ/);
  assert.match(rejectedHtml, /ข้อมูลติดต่อร้านไม่ครบถ้วน/);
  assert.match(rejectedHtml, /ลิงก์ร้านเดิมถูกคืนกลับสู่ระบบแล้ว/);

  // 4. active -> NO status banner
  const activeHtml = renderDashboardShell({
    initialStore: { name: "Active Cafe", logoUrl: null, status: "active" },
    isPlatformAdmin: false,
  });
  assert.doesNotMatch(activeHtml, /role="status"/);
  assert.doesNotMatch(activeHtml, /role="alert"/);
  assert.doesNotMatch(activeHtml, /ร้านค้าอยู่ระหว่างรอการตรวจสอบ/);
  assert.doesNotMatch(activeHtml, /ร้านค้าถูกระงับการใช้งานชั่วคราว/);
  assert.doesNotMatch(activeHtml, /คำขอเปิดร้านยังไม่ผ่านการอนุมัติ/);

  // 5. isPlatformAdmin={true} -> renders /admin sidebar link
  const adminHtml = renderDashboardShell({
    initialStore: { name: "Owner Admin Cafe", logoUrl: null, status: "active" },
    isPlatformAdmin: true,
  });
  assert.match(adminHtml, /href="\/admin"/);
  assert.match(adminHtml, /ผู้ดูแลแพลตฟอร์ม/);
});

test("TurnstileWidget renders null immediately when NEXT_PUBLIC_TURNSTILE_SITE_KEY is unset or blank", () => {
  for (const env of [{}, { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "   " }]) {
    const f = fixture("anonymous", {}, { process: { env } });
    const { TurnstileWidget } = f.load("components/turnstile-widget.tsx");
    const direct = TurnstileWidget({ onToken() {}, onExpire() {} });
    assert.equal(direct, null);
    const html = renderToStaticMarkup(React.createElement(TurnstileWidget, { onToken() {}, onExpire() {} }));
    assert.equal(html, "");
  }
});

const SAMPLE_STORES = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Pending Roasters",
    slug: "pending-roasters",
    logoUrl: null,
    openingTime: "08:00",
    closingTime: "18:00",
    currency: "THB",
    status: "pending_review",
    plan: "free",
    maxTables: 15,
    dailyAiLimit: 100,
    contactPhone: "081-111-1111",
    address: "ซอยอารีย์ 1 พญาไท กรุงเทพฯ",
    socialUrl: "https://maps.google.com/?q=PendingRoasters",
    storefrontPhotoCount: 3,
    hasStorefrontPhoto: true,
    hasAdminNotes: true,
    statusReason: null,
    reviewedBy: null,
    reviewedAt: null,
    subscriptionEndsAt: null,
    createdAt: "2026-06-04T09:00:00Z",
    updatedAt: "2026-06-04T09:00:00Z",
    ownerEmail: "pending@example.com",
    tableCount: 4,
    menuCount: 12,
    orderCount: 0,
    billPaymentCount: 0,
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Active Drip Bar",
    slug: "active-drip",
    logoUrl: null,
    openingTime: "07:30",
    closingTime: "19:00",
    currency: "THB",
    status: "active",
    plan: "starter",
    maxTables: 25,
    dailyAiLimit: 200,
    contactPhone: "LINE @activedrip",
    address: "ทองหล่อ ซอย 13 กรุงเทพฯ",
    socialUrl: "https://facebook.com/activedrip",
    hasStorefrontPhoto: false,
    hasAdminNotes: false,
    statusReason: null,
    reviewedBy: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    reviewedAt: "2026-06-02T10:00:00Z",
    subscriptionEndsAt: "2026-12-31T16:59:59Z",
    createdAt: "2026-06-01T08:00:00Z",
    updatedAt: "2026-06-02T10:00:00Z",
    ownerEmail: "active@example.com",
    tableCount: 10,
    menuCount: 28,
    orderCount: 145,
    billPaymentCount: 64,
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Suspended Tea House",
    slug: "suspended-tea",
    logoUrl: null,
    openingTime: "09:00",
    closingTime: "20:00",
    currency: "THB",
    status: "suspended",
    plan: "free",
    maxTables: 15,
    dailyAiLimit: 0,
    contactPhone: null,
    address: null,
    socialUrl: null,
    hasStorefrontPhoto: false,
    hasAdminNotes: false,
    statusReason: "ค้างชำระค่าแพ็กเกจ",
    reviewedBy: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    reviewedAt: "2026-06-03T10:00:00Z",
    subscriptionEndsAt: null,
    createdAt: "2026-05-20T08:00:00Z",
    updatedAt: "2026-06-03T10:00:00Z",
    ownerEmail: "tea@example.com",
    tableCount: 6,
    menuCount: 9,
    orderCount: 22,
    billPaymentCount: 10,
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    name: "Rejected Shop",
    slug: "rejected-44444444-old-slug",
    logoUrl: null,
    openingTime: "08:00",
    closingTime: "18:00",
    currency: "THB",
    status: "rejected",
    plan: "free",
    maxTables: 15,
    dailyAiLimit: 100,
    contactPhone: null,
    address: null,
    socialUrl: null,
    hasStorefrontPhoto: false,
    hasAdminNotes: false,
    statusReason: "ไม่พบข้อมูลร้านจริง",
    reviewedBy: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    reviewedAt: "2026-05-25T10:00:00Z",
    subscriptionEndsAt: null,
    createdAt: "2026-05-24T08:00:00Z",
    updatedAt: "2026-05-25T10:00:00Z",
    ownerEmail: "reject@example.com",
    tableCount: 0,
    menuCount: 0,
    orderCount: 0,
    billPaymentCount: 0,
  },
];

const SAMPLE_COUNTS = { all: 4, pending_review: 1, active: 1, suspended: 1, rejected: 1 };

const SAMPLE_LOGS = [
  {
    id: "log-1",
    actorUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actorEmail: "admin@scansip.app",
    action: "admin.approve",
    targetStoreId: SAMPLE_STORES[1].id,
    targetStoreName: "Active Drip Bar",
    targetStoreSlug: "active-drip",
    detail: JSON.stringify({ previousStatus: "pending_review", nextStatus: "active" }),
    createdAt: "2026-06-02T10:00:00Z",
  },
  {
    id: "log-2",
    actorUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actorEmail: "admin@scansip.app",
    action: "admin.update_quota",
    targetStoreId: SAMPLE_STORES[1].id,
    targetStoreName: "Active Drip Bar",
    targetStoreSlug: "active-drip",
    detail: JSON.stringify({
      previousPlan: "free",
      plan: "starter",
      maxTables: 25,
      dailyAiLimit: 200,
    }),
    createdAt: "2026-06-02T10:05:00Z",
  },
  {
    id: "log-3",
    actorUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actorEmail: "admin@scansip.app",
    action: "admin.update_notes",
    targetStoreId: SAMPLE_STORES[0].id,
    targetStoreName: "Pending Roasters",
    targetStoreSlug: "pending-roasters",
    detail: JSON.stringify({ hasNotes: true, length: 24 }),
    createdAt: "2026-06-04T09:30:00Z",
  },
  {
    id: "log-4",
    actorUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actorEmail: "admin@scansip.app",
    action: "admin.delete_store",
    targetStoreId: null,
    targetStoreName: null,
    targetStoreSlug: null,
    detail: JSON.stringify({
      deletedStoreId: "55555555-5555-4555-8555-555555555555",
      name: "Spam Bot Coffee",
      slug: "spam-bot",
      previousStatus: "pending_review",
      orderCount: 0,
      billPaymentCount: 0,
      reason: "ร้านสแปมจากบอท",
    }),
    createdAt: "2026-06-04T10:00:00Z",
  },
];

test("AdminConsole SSR renders valid WCAG landmarks and optional ownStoreHome quick link", () => {
  const mockLink = ({ href, children, ...p }) => React.createElement("a", { href, ...p }, children);
  const env = fixture("owner", {
    "next/link": { default: mockLink },
    "next/navigation": { usePathname: () => "/admin", useRouter: () => ({ push() {}, refresh() {} }) },
    "@/app/fonts/serif-thai": { notoSerifThai: { variable: "--font-serif-thai" } },
  });
  const { AdminConsole } = env.load("components/admin-console.tsx");

  const withHomeHtml = renderToStaticMarkup(
    React.createElement(AdminConsole, {
      adminEmail: "admin@scansip.app",
      adminRole: "super_admin",
      ownStoreHome: "/dashboard",
      initialStores: SAMPLE_STORES,
      initialCounts: SAMPLE_COUNTS,
    })
  );
  assert.equal([...withHomeHtml.matchAll(/<main\b[^>]*id="main-content"/g)].length, 1);
  assert.equal([...withHomeHtml.matchAll(/<h1\b/g)].length, 1);
  assert.match(withHomeHtml, /href="\/dashboard"/);
  assert.match(withHomeHtml, /ไปหน้าร้านของฉัน/);
  assert.match(withHomeHtml, /Pending Roasters/);
  assert.match(withHomeHtml, /Active Drip Bar/);

  const noHomeHtml = renderToStaticMarkup(
    React.createElement(AdminConsole, {
      adminEmail: "ops@scansip.app",
      adminRole: "ops_reviewer",
      ownStoreHome: null,
      initialStores: SAMPLE_STORES,
      initialCounts: SAMPLE_COUNTS,
    })
  );
  assert.doesNotMatch(noHomeHtml, /ไปหน้าร้านของฉัน/);
  assert.match(noHomeHtml, /ผู้ตรวจสอบร้านค้า/);
});

test("AdminConsole supports KPI summary, store actions (approve/reject/suspend/reactivate/quota), and audit log tab", async () => {
  const slots = [];
  const effects = [];
  const patches = [];
  const fetchedUrls = [];
  let cursor = 0;

  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (value) => {
          slots[i] = typeof value === "function" ? value(slots[i]) : value;
        },
      ];
    },
    useRef(value) {
      return react.useState(() => ({ current: value }))[0];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || !deps || deps.some((dep, n) => dep !== old.deps[n])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => {
          slots[i].cleanup = fn();
        });
      }
    },
  };

  const f = fixture(
    "owner",
    {
      react,
      "next/link": { default: "Link" },
      "@/app/fonts/serif-thai": { notoSerifThai: { variable: "--font-serif-thai" } },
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
      fetch: async (url, options = {}) => {
        fetchedUrls.push({ url, method: options.method || "GET" });
        if (options.method === "PATCH") {
          patches.push({ url, body: JSON.parse(options.body) });
          return Response.json({ success: true, data: { id: "updated" } });
        }
        if (url.startsWith("/api/admin/audit-logs")) {
          return Response.json({ success: true, data: SAMPLE_LOGS });
        }
        if (url.startsWith("/api/admin/stores")) {
          return Response.json({ success: true, data: SAMPLE_STORES, counts: SAMPLE_COUNTS });
        }
        throw new Error("Unexpected fetch: " + url);
      },
    }
  );

  const { AdminConsole } = f.load("components/admin-console.tsx");
  const render = () => {
    cursor = 0;
    return AdminConsole({
      adminEmail: "admin@scansip.app",
      adminRole: "super_admin",
      ownStoreHome: "/dashboard",
    });
  };
  const flush = async () => {
    effects.splice(0).forEach((fn) => fn());
    await new Promise((resolve) => setTimeout(resolve, 15));
    return render();
  };

  try {
    render();
    let tree = await flush();
    const content = text(tree);

    // KPI Strip & Store details
    for (const expected of [
      "รอตรวจสอบ",
      "เปิดใช้งาน",
      "ถูกระงับชั่วคราว",
      "ไม่ผ่านการอนุมัติ",
      "ร้านทั้งหมด",
      "Pending Roasters",
      "/r/pending-roasters",
      "pending@example.com",
      "081-111-1111",
      "4 / 15 โต๊ะ",
      "12 เมนู",
      "0 ออเดอร์",
      "AI 100/วัน",
      "Active Drip Bar",
      "แพ็กเกจ Starter",
      "10 / 25 โต๊ะ",
      "145 ออเดอร์",
      "Suspended Tea House",
      "ค้างชำระค่าแพ็กเกจ",
      "Rejected Shop",
      "ไม่พบข้อมูลร้านจริง",
    ]) {
      assert.ok(content.includes(expected), `Expected AdminConsole to contain "${expected}"`);
    }

    // 1. Approve pending store
    const approveBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("อนุมัติเปิดร้าน"));
    assert.ok(approveBtn);
    await approveBtn.props.onClick();
    tree = await flush();
    assert.deepEqual(patches[0], {
      url: `/api/admin/stores/${SAMPLE_STORES[0].id}`,
      body: { action: "approve" },
    });

    // 2. Reject pending store via dialog with slug release warning & required reason
    const rejectBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("ปฏิเสธ & คืนลิงก์"));
    assert.ok(rejectBtn);
    rejectBtn.props.onClick();
    tree = render();
    assert.match(text(tree), /จะถูกคืนกลับสู่ระบบ/);
    const reasonTextarea = nodes(tree).find((n) => n.props.id === "admin-action-reason");
    assert.ok(reasonTextarea);
    reasonTextarea.props.onChange({ target: { value: "ข้อมูลร้านยังไม่ครบถ้วน" } });
    tree = render();
    const dialogs = nodes(tree).filter((n) => n.type === "Dialog");
    const reasonDialogNode = dialogs.find((d) => d.props.open === true);
    assert.ok(reasonDialogNode);
    await nodes(reasonDialogNode).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    tree = await flush();
    assert.deepEqual(patches[1], {
      url: `/api/admin/stores/${SAMPLE_STORES[0].id}`,
      body: { action: "reject", reason: "ข้อมูลร้านยังไม่ครบถ้วน" },
    });

    // 3. Suspend active store via dialog
    const suspendBtn = nodes(tree).find((n) => n.type === "Button" && text(n) === "ระงับชั่วคราว");
    assert.ok(suspendBtn);
    suspendBtn.props.onClick();
    tree = render();
    assert.match(text(tree), /หน้าสั่งอาหาร QR สำหรับลูกค้า และผู้ช่วย AI/);
    nodes(tree).find((n) => n.props.id === "admin-action-reason").props.onChange({ target: { value: "ผิดเงื่อนไข" } });
    tree = render();
    const suspendDialogNode = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    await nodes(suspendDialogNode).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    tree = await flush();
    assert.deepEqual(patches[2], {
      url: `/api/admin/stores/${SAMPLE_STORES[1].id}`,
      body: { action: "suspend", reason: "ผิดเงื่อนไข" },
    });

    // 4. Reactivate suspended store
    const reactivateBtn = nodes(tree).find((n) => n.type === "Button" && text(n) === "เปิดใช้งานอีกครั้ง");
    assert.ok(reactivateBtn);
    await reactivateBtn.props.onClick();
    tree = await flush();
    assert.deepEqual(patches[3], {
      url: `/api/admin/stores/${SAMPLE_STORES[2].id}`,
      body: { action: "reactivate" },
    });

    // 5. Quota dialog: select Pro preset, set dailyAiLimit=0, set subscriptionEndsAt
    const quotaBtn = nodes(tree).find((n) => n.type === "Button" && text(n) === "แพ็กเกจ / โควตา");
    assert.ok(quotaBtn);
    quotaBtn.props.onClick();
    tree = render();
    assert.match(text(tree), /ใส่ 0 เพื่อปิดผู้ช่วย AI ของร้านนี้/);
    const proBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("Pro") && text(n).includes("50 โต๊ะ"));
    assert.ok(proBtn);
    proBtn.props.onClick();
    tree = render();
    assert.equal(nodes(tree).find((n) => n.props.id === "admin-quota-max-tables").props.value, "50");
    assert.equal(nodes(tree).find((n) => n.props.id === "admin-quota-ai-limit").props.value, "200");
    nodes(tree).find((n) => n.props.id === "admin-quota-ai-limit").props.onChange({ target: { value: "0" } });
    nodes(tree).find((n) => n.props.id === "admin-quota-sub-end").props.onChange({ target: { value: "2027-01-31" } });
    tree = render();
    const quotaDialogNode = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    await nodes(quotaDialogNode).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    tree = await flush();
    assert.deepEqual(patches[4], {
      url: `/api/admin/stores/${SAMPLE_STORES[0].id}`,
      body: {
        action: "update_quota",
        plan: "pro",
        maxTables: 50,
        dailyAiLimit: 0,
        subscriptionEndsAt: "2027-01-31T23:59:59+07:00",
      },
    });

    // 6. Audit logs tab fetches /api/admin/audit-logs and renders Thai action + details
    const auditTabBtn = nodes(tree).find((n) => n.type === "Button" && n.props.role === "tab" && text(n).includes("ประวัติการดำเนินการ"));
    assert.ok(auditTabBtn);
    auditTabBtn.props.onClick();
    render();
    tree = await flush();
    assert.ok(fetchedUrls.some((entry) => entry.url === "/api/admin/audit-logs"));
    const auditText = text(tree);
    assert.match(auditText, /อนุมัติเปิดร้าน/);
    assert.match(auditText, /ปรับแพ็กเกจ \/ โควตา/);
    assert.match(auditText, /บันทึกโน้ตแอดมิน/);
    assert.match(auditText, /ลบร้านค้าถาวร/);
    assert.match(auditText, /Spam Bot Coffee/);
    assert.match(auditText, /Active Drip Bar/);
    assert.match(auditText, /admin@scansip\.app/);
    assert.match(auditText, /โต๊ะสูงสุด 25/);
  } finally {
    slots.forEach((slot) => slot?.cleanup?.());
  }
});

test("AdminConsole Inspector modal fetches store detail, renders storefront photo, social link, masked PromptPay, menus, and saves adminNotes", async () => {
  const slots = [];
  const effects = [];
  const requests = [];
  let cursor = 0;

  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (value) => {
          slots[i] = typeof value === "function" ? value(slots[i]) : value;
        },
      ];
    },
    useRef(value) {
      return react.useState(() => ({ current: value }))[0];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || !deps || deps.some((dep, n) => dep !== old.deps[n])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => {
          slots[i].cleanup = fn();
        });
      }
    },
  };

  let currentAdminNotes = "โทรเช็กเบอร์ร้านแล้ว";
  const storefrontSignedUrls = [
    "https://example.supabase.co/storage/v1/object/sign/store-verifications/owner-1/front-1.jpg?token=sig1",
    "https://example.supabase.co/storage/v1/object/sign/store-verifications/owner-1/front-2.jpg?token=sig2",
    "https://example.supabase.co/storage/v1/object/sign/store-verifications/owner-1/front-3.jpg?token=sig3",
  ];
  const detailUrl = `/api/admin/stores/${SAMPLE_STORES[0].id}`;

  const f = fixture(
    "owner",
    {
      react,
      "next/link": { default: "Link" },
      "@/app/fonts/serif-thai": { notoSerifThai: { variable: "--font-serif-thai" } },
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
      fetch: async (url, options = {}) => {
        const method = options.method || "GET";
        requests.push({ url, method, body: options.body ? JSON.parse(options.body) : undefined });
        if (url === detailUrl && method === "GET") {
          return Response.json({
            success: true,
            data: {
              store: {
                ...SAMPLE_STORES[0],
                storefrontPhotoPaths: ["owner-1/front-1.jpg", "owner-1/front-2.jpg", "owner-1/front-3.jpg"],
                storefrontPhotoUrls: storefrontSignedUrls,
                storefrontPhotoPath: "owner-1/front-1.jpg",
                storefrontPhotoUrl: storefrontSignedUrls[0],
                storefrontPhotoCount: 3,
                adminNotes: currentAdminNotes,
                hasPromptPay: true,
                maskedPromptPay: "081***1111",
              },
              counts: { tableCount: 4, menuCount: 12, orderCount: 0, billPaymentCount: 0 },
              staff: [
                {
                  id: "staff-1",
                  name: "คุณต้น เจ้าของร้าน",
                  email: "pending@example.com",
                  role: "owner",
                  accepted: true,
                  createdAt: "2026-06-04T09:00:00Z",
                },
                {
                  id: "staff-2",
                  name: "บาริสต้าเอ",
                  email: "barista@example.com",
                  role: "kitchen",
                  accepted: false,
                  createdAt: "2026-06-04T09:10:00Z",
                },
              ],
              sampleMenuItems: [
                {
                  id: "menu-1",
                  name: "Dirty Matcha Latte",
                  price: "115",
                  imageUrl: "https://example.supabase.co/storage/v1/object/public/menu-photos/m1.jpg",
                  isAvailable: true,
                  createdAt: "2026-06-04T09:05:00Z",
                },
                {
                  id: "menu-2",
                  name: "Cold Brew Yuzu",
                  price: "95",
                  imageUrl: null,
                  isAvailable: false,
                  createdAt: "2026-06-04T09:06:00Z",
                },
              ],
              recentAuditLogs: [
                {
                  id: "alog-1",
                  actorUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                  actorEmail: "admin@scansip.app",
                  action: "admin.update_notes",
                  targetStoreId: SAMPLE_STORES[0].id,
                  detail: JSON.stringify({ hasNotes: true, length: 19 }),
                  createdAt: "2026-06-04T09:30:00Z",
                },
              ],
            },
          });
        }
        if (url === detailUrl && method === "PATCH") {
          const body = JSON.parse(options.body);
          if (body.action === "update_notes") {
            currentAdminNotes = body.notes?.trim() || null;
            return Response.json({
              success: true,
              data: { id: SAMPLE_STORES[0].id, adminNotes: currentAdminNotes },
            });
          }
          return Response.json({ success: true, data: { id: SAMPLE_STORES[0].id } });
        }
        if (url.startsWith("/api/admin/stores")) {
          return Response.json({ success: true, data: SAMPLE_STORES, counts: SAMPLE_COUNTS });
        }
        throw new Error("Unexpected fetch: " + method + " " + url);
      },
    }
  );

  const { AdminConsole } = f.load("components/admin-console.tsx");
  const render = () => {
    cursor = 0;
    return AdminConsole({
      adminEmail: "admin@scansip.app",
      adminRole: "super_admin",
      ownStoreHome: null,
      initialStores: SAMPLE_STORES,
      initialCounts: SAMPLE_COUNTS,
    });
  };
  const flush = async () => {
    effects.splice(0).forEach((fn) => fn());
    await new Promise((resolve) => setTimeout(resolve, 15));
    return render();
  };

  try {
    let tree = render();
    // Card indicators visible on store cards
    const cardText = text(tree);
    assert.match(cardText, /มีรูปหน้าร้าน \(3 รูป\)/);
    assert.match(cardText, /มีลิงก์เพจ\/แผนที่/);
    assert.match(cardText, /มีโน้ตแอดมิน/);
    assert.match(cardText, /64 บิลชำระ/);

    // Click "ตรวจสอบรายละเอียด" on first store
    const inspectBtn = nodes(tree).find((n) => n.type === "Button" && text(n) === "ตรวจสอบรายละเอียด");
    assert.ok(inspectBtn);
    inspectBtn.props.onClick();
    render();
    tree = await flush();

    assert.ok(requests.some((r) => r.method === "GET" && r.url === detailUrl));

    const openDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    assert.ok(openDialog, "Inspector dialog should be open");
    const inspectorText = text(openDialog);
    for (const expected of [
      "ข้อมูลยืนยันตัวตนร้าน",
      "เปิดรูปเต็ม",
      "https://maps.google.com/?q=PendingRoasters",
      "ซอยอารีย์ 1 พญาไท กรุงเทพฯ",
      "081***1111",
      "Dirty Matcha Latte",
      "Cold Brew Yuzu",
      "พร้อมขาย",
      "หมดชั่วคราว",
      "คุณต้น เจ้าของร้าน",
      "บาริสต้าเอ",
      "รอรับคำเชิญ",
      "บันทึกโน้ตแอดมิน",
    ]) {
      assert.ok(inspectorText.includes(expected), `Inspector should display "${expected}"`);
    }

    for (const [idx, expectedUrl] of storefrontSignedUrls.entries()) {
      assert.ok(inspectorText.includes(`รูปที่ ${idx + 1}/3`), `Inspector should show badge รูปที่ ${idx + 1}/3`);
      const storefrontImg = nodes(openDialog).find(
        (n) => n.type === "img" && n.props.src === expectedUrl
      );
      assert.ok(storefrontImg, `Storefront signed preview <img> #${idx + 1} should render`);
      const fullImgLink = nodes(openDialog).find(
        (n) => n.type === "a" && n.props.href === expectedUrl && n.props.target === "_blank"
      );
      assert.ok(fullImgLink, `Full storefront image external link #${idx + 1} should render`);
    }
    const socialLink = nodes(openDialog).find(
      (n) => n.type === "a" && n.props.href === "https://maps.google.com/?q=PendingRoasters" && n.props.target === "_blank"
    );
    assert.ok(socialLink, "Social external https:// link should render");

    // Edit admin notes and save via PATCH update_notes
    const notesTextarea = nodes(openDialog).find((n) => n.props.id === "admin-inspector-notes");
    assert.ok(notesTextarea);
    assert.equal(notesTextarea.props.value, "โทรเช็กเบอร์ร้านแล้ว");
    notesTextarea.props.onChange({ target: { value: "ตรวจหน้าร้านจริงผ่านแล้ว พร้อมอนุมัติ" } });
    tree = render();
    const saveNotesBtn = nodes(tree).find((n) => n.type === "Button" && text(n) === "บันทึกโน้ต");
    assert.ok(saveNotesBtn);
    await saveNotesBtn.props.onClick();
    tree = await flush();

    const patchReq = requests.find((r) => r.method === "PATCH" && r.url === detailUrl);
    assert.deepEqual(patchReq, {
      url: detailUrl,
      method: "PATCH",
      body: { action: "update_notes", notes: "ตรวจหน้าร้านจริงผ่านแล้ว พร้อมอนุมัติ" },
    });
    assert.match(text(tree), /บันทึกโน้ตภายในแอดมินเรียบร้อยแล้ว/);
  } finally {
    slots.forEach((slot) => slot?.cleanup?.());
  }
});

test("AdminConsole Safe Hard-Delete dialog blocks active stores with orders/payments and requires reason + exact slug match", async () => {
  const slots = [];
  const effects = [];
  const deleteCalls = [];
  let cursor = 0;

  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (value) => {
          slots[i] = typeof value === "function" ? value(slots[i]) : value;
        },
      ];
    },
    useRef(value) {
      return react.useState(() => ({ current: value }))[0];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || !deps || deps.some((dep, n) => dep !== old.deps[n])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => {
          slots[i].cleanup = fn();
        });
      }
    },
  };

  let remainingStores = [...SAMPLE_STORES];
  const f = fixture(
    "owner",
    {
      react,
      "next/link": { default: "Link" },
      "@/app/fonts/serif-thai": { notoSerifThai: { variable: "--font-serif-thai" } },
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
      fetch: async (url, options = {}) => {
        const method = options.method || "GET";
        if (method === "DELETE") {
          const body = JSON.parse(options.body);
          deleteCalls.push({ url, body });
          remainingStores = remainingStores.filter((s) => `/api/admin/stores/${s.id}` !== url);
          return Response.json({
            success: true,
            data: {
              deletedStoreId: SAMPLE_STORES[0].id,
              name: SAMPLE_STORES[0].name,
              slug: SAMPLE_STORES[0].slug,
              orderCount: 0,
              billPaymentCount: 0,
              storageRemovedCount: 3,
              storageCleanupFailed: true,
            },
          });
        }
        if (url.startsWith("/api/admin/stores")) {
          return Response.json({
            success: true,
            data: remainingStores,
            counts: { ...SAMPLE_COUNTS, all: remainingStores.length, pending_review: 0 },
          });
        }
        if (url.startsWith("/api/admin/audit-logs")) {
          return Response.json({ success: true, data: SAMPLE_LOGS });
        }
        throw new Error("Unexpected fetch: " + method + " " + url);
      },
    }
  );

  const { AdminConsole } = f.load("components/admin-console.tsx");
  const render = () => {
    cursor = 0;
    return AdminConsole({
      adminEmail: "admin@scansip.app",
      adminRole: "super_admin",
      ownStoreHome: null,
      initialStores: SAMPLE_STORES,
      initialCounts: SAMPLE_COUNTS,
    });
  };
  const flush = async () => {
    effects.splice(0).forEach((fn) => fn());
    await new Promise((resolve) => setTimeout(resolve, 15));
    return render();
  };

  try {
    let tree = render();
    const deleteBtns = nodes(tree).filter((n) => n.type === "Button" && text(n) === "ลบร้านถาวร");
    assert.equal(deleteBtns.length, 4);

    // 1. Active store with orders/payments (index 1: Active Drip Bar) -> guardrail blocks delete
    deleteBtns[1].props.onClick();
    tree = render();
    let openDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    assert.ok(openDialog);
    assert.match(text(openDialog), /ร้านนี้มีประวัติออเดอร์\/การรับเงินแล้ว กรุณากด “ระงับชั่วคราว” ก่อนจึงจะลบถาวรได้/);
    assert.match(text(openDialog), /145 ออเดอร์/);
    assert.match(text(openDialog), /64 บิลชำระ/);
    let confirmBtn = nodes(openDialog).find((n) => n.type === "Button" && text(n) === "ยืนยันลบร้านถาวร");
    assert.equal(confirmBtn.props.disabled, true, "Confirm delete must be disabled when store needs suspend first");
    // Close dialog via Cancel
    nodes(openDialog).find((n) => n.type === "Button" && text(n) === "ยกเลิก").props.onClick();
    tree = render();

    // 2. Zero-order pending store (index 0: Pending Roasters) -> requires reason + exact slug match
    nodes(tree).filter((n) => n.type === "Button" && text(n) === "ลบร้านถาวร")[0].props.onClick();
    tree = render();
    openDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    assert.ok(openDialog);
    assert.doesNotMatch(text(openDialog), /กรุณากด “ระงับชั่วคราว” ก่อน/);
    confirmBtn = nodes(openDialog).find((n) => n.type === "Button" && text(n) === "ยืนยันลบร้านถาวร");
    assert.equal(confirmBtn.props.disabled, true);

    // Type reason + mismatched slug -> still disabled
    nodes(openDialog).find((n) => n.props.id === "admin-delete-reason").props.onChange({ target: { value: "ร้านทดสอบซ้ำซ้อน" } });
    nodes(openDialog).find((n) => n.props.id === "admin-delete-confirm-slug").props.onChange({ target: { value: "wrong-slug" } });
    tree = render();
    openDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    assert.equal(nodes(openDialog).find((n) => n.type === "Button" && text(n) === "ยืนยันลบร้านถาวร").props.disabled, true);

    // Type exact slug -> enabled and submits DELETE
    nodes(openDialog).find((n) => n.props.id === "admin-delete-confirm-slug").props.onChange({ target: { value: "pending-roasters" } });
    tree = render();
    openDialog = nodes(tree).find((n) => n.type === "Dialog" && n.props.open === true);
    assert.equal(nodes(openDialog).find((n) => n.type === "Button" && text(n) === "ยืนยันลบร้านถาวร").props.disabled, false);

    await nodes(openDialog).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    tree = await flush();

    assert.deepEqual(deleteCalls, [
      {
        url: `/api/admin/stores/${SAMPLE_STORES[0].id}`,
        body: { reason: "ร้านทดสอบซ้ำซ้อน", confirmSlug: "pending-roasters" },
      },
    ]);
    const finalContent = text(tree);
    assert.match(finalContent, /ลบไฟล์รูปภาพใน Storage 3 ไฟล์/);
    assert.match(finalContent, /ลบไฟล์รูปภาพบางส่วนใน Storage ไม่สำเร็จ/);
    assert.equal(nodes(tree).some((n) => n.type === "Dialog" && n.props.open === true), false, "Delete dialog should close after success");
  } finally {
    slots.forEach((slot) => slot?.cleanup?.());
  }
});

test("OwnerOnboardingPage renders onboarding-address, onboarding-social-url, and private storefront upload section", () => {
  const env = fixture("owner", {
    "next/navigation": { useRouter: () => ({ push() {}, replace() {}, refresh() {} }) },
    "@/app/fonts/serif-thai": { notoSerifThai: { variable: "--font-serif-thai" } },
    "@/app/actions/owner-auth": {
      checkSlugAvailability: async () => ({ available: true }),
      createStoreOnboarding: async () => ({ success: true, redirectUrl: "/dashboard" }),
    },
    "@/utils/supabase/client": {
      createClient: () => ({ auth: { getUser: async () => ({ data: { user: { email: "owner@example.com" } } }) } }),
    },
  });
  const OwnerOnboardingPage = env.load("app/owner/onboarding/page.tsx").default;
  const html = renderToStaticMarkup(React.createElement(OwnerOnboardingPage));
  assert.match(html, /id="onboarding-address"/);
  assert.match(html, /maxlength="300"/i);
  assert.match(html, /id="onboarding-social-url"/);
  assert.match(html, /type="url"/);
  assert.match(html, /ต้องขึ้นต้นด้วย https:\/\//);
  assert.match(html, /รูปหน้าร้านจริง \/ เคาน์เตอร์บาร์ \(ส่วนตัว\)/);
  assert.match(html, /\(0\/5 รูป\)/);
  assert.match(html, /multiple/);
  assert.match(html, /เก็บเป็นส่วนตัว เห็นเฉพาะเจ้าของร้านและผู้ดูแลระบบเพื่อตรวจสอบตัวตน ไม่เผยแพร่บนหน้าสาธารณะ/);
});

test("SettingsPage loads, edits, uploads/removes multiple private storefrontPhotoPaths without premature DELETE, and submits updated verification fields", async () => {
  const slots = [];
  const effects = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (value) => {
          slots[i] = typeof value === "function" ? value(slots[i]) : value;
        },
      ];
    },
    useRef(value) {
      return react.useState(() => ({ current: value }))[0];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((dep, n) => dep !== old.deps[n])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => {
          slots[i].cleanup = fn();
        });
      }
    },
  };

  const calls = [];
  const signedInitialUrl = "https://example.supabase.co/storage/v1/object/sign/store-verifications/owner/old.jpg?token=t1";
  const signedNewUrl = "https://example.supabase.co/storage/v1/object/sign/store-verifications/owner/new.jpg?token=t2";
  const signedByPath = {
    "owner/old.jpg": signedInitialUrl,
    "owner/new.jpg": signedNewUrl,
  };

  const f = fixture(
    "owner",
    {
      react,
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
      fetch: async (url, options = {}) => {
        const method = options.method || "GET";
        calls.push({ url, method, body: options.body });
        if (url === "/api/store" && method === "GET") {
          return Response.json({
            success: true,
            data: {
              name: "Cafe Verify",
              slug: "cafe-verify",
              logoUrl: "https://example.supabase.co/storage/v1/object/public/restaurant-logos/owner/logo.png",
              openingTime: "08:00",
              closingTime: "18:00",
              currency: "THB",
              address: "ซอยอารีย์ 1",
              socialUrl: "https://maps.google.com/?q=ari",
              storefrontPhotoPaths: ["owner/old.jpg"],
              storefrontPhotoUrls: [signedInitialUrl],
              storefrontPhotoPath: "owner/old.jpg",
              storefrontPhotoUrl: signedInitialUrl,
            },
          });
        }
        if (url === "/api/upload" && method === "POST") {
          assert.equal(options.body.get("bucket"), "store-verifications");
          return Response.json(
            { success: true, path: "owner/new.jpg", signedUrl: signedNewUrl, url: signedNewUrl },
            { status: 201 }
          );
        }
        if (url === "/api/store" && method === "PUT") {
          const parsed = JSON.parse(options.body);
          const nextPaths = Array.isArray(parsed.storefrontPhotoPaths) ? parsed.storefrontPhotoPaths : [];
          const nextUrls = nextPaths.map((p) => signedByPath[p]).filter(Boolean);
          return Response.json({
            success: true,
            data: {
              ...parsed,
              storefrontPhotoPaths: nextPaths,
              storefrontPhotoUrls: nextUrls,
              storefrontPhotoPath: nextPaths[0] ?? null,
              storefrontPhotoUrl: nextUrls[0] ?? null,
            },
          });
        }
        throw new Error("Unexpected fetch: " + method + " " + url);
      },
    }
  );

  const SettingsPage = f.load("app/dashboard/settings/page.tsx").default;
  const render = () => {
    cursor = 0;
    return SettingsPage();
  };

  try {
    render();
    effects.splice(0).forEach((fn) => fn());
    await new Promise((resolve) => setTimeout(resolve, 10));
    let tree = render();

    // Verify loaded values & initial preview
    assert.equal(nodes(tree).find((n) => n.props.id === "store-address").props.value, "ซอยอารีย์ 1");
    assert.equal(nodes(tree).find((n) => n.props.id === "store-social-url").props.value, "https://maps.google.com/?q=ari");
    assert.ok(nodes(tree).some((n) => n.type === "img" && n.props.src === signedInitialUrl));
    assert.match(text(tree), /\(1\/5 รูป\)/);

    // Edit address and socialUrl
    nodes(tree).find((n) => n.props.id === "store-address").props.onChange({ target: { value: "ซอยอารีย์ 2 กรุงเทพฯ" } });
    nodes(tree).find((n) => n.props.id === "store-social-url").props.onChange({ target: { value: "https://facebook.com/cafeverify" } });
    tree = render();

    // Upload additional storefront photo via file input (second file input after logo) -> appends to 2/5
    const fileInputs = nodes(tree).filter((n) => n.type === "input" && n.props.type === "file");
    assert.equal(fileInputs.length, 2);
    assert.equal(fileInputs[1].props.multiple, true);
    const mockFile = new File([new Uint8Array([1, 2, 3])], "front.jpg", { type: "image/jpeg" });
    await fileInputs[1].props.onChange({ target: { files: [mockFile], value: "front.jpg" } });
    tree = render();
    assert.ok(nodes(tree).some((n) => n.type === "img" && n.props.src === signedInitialUrl));
    assert.ok(nodes(tree).some((n) => n.type === "img" && n.props.src === signedNewUrl));
    assert.match(text(tree), /\(2\/5 รูป\)/);

    // Submit form -> sends updated address, socialUrl, storefrontPhotoPaths (both) & storefrontPhotoPath (first)
    await nodes(tree).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    tree = render();
    const putCall1 = calls.find((c) => c.url === "/api/store" && c.method === "PUT");
    assert.ok(putCall1);
    const putBody1 = JSON.parse(putCall1.body);
    assert.equal(putBody1.address, "ซอยอารีย์ 2 กรุงเทพฯ");
    assert.equal(putBody1.socialUrl, "https://facebook.com/cafeverify");
    assert.deepEqual(putBody1.storefrontPhotoPaths, ["owner/old.jpg", "owner/new.jpg"]);
    assert.equal(putBody1.storefrontPhotoPath, "owner/old.jpg");

    // Removing the first photo makes NO DELETE /api/upload request, and saving sends only ["owner/new.jpg"]
    const removeBtn1 = nodes(tree).find((n) => n.type === "Button" && n.props["aria-label"] === "ลบรูปหน้าร้านรูปที่ 1");
    assert.ok(removeBtn1);
    removeBtn1.props.onClick();
    assert.equal(calls.some((c) => c.method === "DELETE"), false, "Removing storefront photo must not call DELETE /api/upload before save");
    tree = render();
    assert.match(text(tree), /\(1\/5 รูป\)/);
    await nodes(tree).find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    const putCalls = calls.filter((c) => c.url === "/api/store" && c.method === "PUT");
    assert.equal(putCalls.length, 2);
    const putBody2 = JSON.parse(putCalls[1].body);
    assert.deepEqual(putBody2.storefrontPhotoPaths, ["owner/new.jpg"]);
    assert.equal(putBody2.storefrontPhotoPath, "owner/new.jpg");
  } finally {
    slots.forEach((slot) => slot?.cleanup?.());
  }
});

test("Customer table page displays server 403 Thai error cleanly when store is pending_review or suspended", async () => {
  const slots = [];
  const effects = [];
  let cursor = 0;
  const react = {
    use: (value) => value,
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (value) => {
          slots[i] = typeof value === "function" ? value(slots[i]) : value;
        },
      ];
    },
    useRef(value) {
      return react.useState(() => ({ current: value }))[0];
    },
    useCallback(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((dep, idx) => dep !== old.deps[idx])) slots[i] = { fn, deps };
      return slots[i].fn;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((dep, idx) => dep !== old.deps[idx])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => {
          slots[i].cleanup = fn();
        });
      }
    },
    useSyncExternalStore: (_s, get) => get(),
  };

  const pendingMsg = "ร้านนี้กำลังอยู่ระหว่างการตรวจสอบจากทีมงาน ยังไม่เปิดให้ลูกค้าสั่งอาหาร";
  const storage = new Map();
  const browser = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
      removeItem: (k) => storage.delete(k),
    },
  });

  const f = fixture(
    "anonymous",
    {
      react,
      "next/dynamic": { default: () => "CustomerChatbot" },
      "next/navigation": { useSearchParams: () => new URLSearchParams("token=qr-1") },
      "@/components/customer-session-panel": ui(["CustomerSessionPanel"]),
      "@/components/customer-chatbot": ui(["CustomerChatbot"]),
      "@/components/ui/button": ui(["Button"]),
      "@/components/ui/badge": ui(["Badge"]),
      "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardContent", "CardFooter"]),
      "@/components/ui/skeleton": ui(["Skeleton"]),
      "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogDescription", "DialogTitle"]),
    },
    {
      window: browser,
      console: { ...console, error() {} },
      fetch: async (url) => {
        if (url.startsWith("/api/tables/validate")) {
          return Response.json(
            { success: false, valid: false, reason: "store_inactive", error: pendingMsg },
            { status: 403 }
          );
        }
        if (url.startsWith("/api/store") || url.startsWith("/api/categories") || url.startsWith("/api/menu")) {
          return Response.json({ success: false, error: pendingMsg }, { status: 403 });
        }
        throw new Error("Unexpected fetch: " + url);
      },
    }
  );

  const Page = f.load("app/r/[storeSlug]/table/[tableNumber]/page.tsx").default;
  const render = () => {
    cursor = 0;
    const rootEl = Page({ params: { storeSlug: "pending-cafe", tableNumber: "1" } });
    return rootEl.type(rootEl.props);
  };

  try {
    render();
    effects.splice(0).forEach((fn) => fn());
    await new Promise((resolve) => setTimeout(resolve, 20));
    const tree = render();
    const rendered = text(tree);
    assert.match(rendered, /ร้านยังไม่เปิดให้บริการสั่งอาหาร/);
    assert.ok(rendered.includes(pendingMsg));
    assert.doesNotMatch(rendered, /โหลดเมนูไม่สำเร็จ/);
  } finally {
    slots.forEach((slot) => slot?.cleanup?.());
  }
});

test("Onboarding, Settings UI additions and docs/platform-admin-guide.md are in place", () => {
  const onboarding = read("app/owner/onboarding/page.tsx");
  assert.match(onboarding, /htmlFor="onboarding-contact-phone"/);
  assert.match(onboarding, /id="onboarding-contact-phone"/);
  assert.match(onboarding, /htmlFor="onboarding-address"/);
  assert.match(onboarding, /id="onboarding-address"/);
  assert.match(onboarding, /htmlFor="onboarding-social-url"/);
  assert.match(onboarding, /id="onboarding-social-url"/);
  assert.match(onboarding, /store-verifications/);
  assert.match(onboarding, /maxLength=\{40\}/);
  assert.match(onboarding, /<TurnstileWidget/);
  assert.match(onboarding, /หลังสร้างร้าน คุณสามารถเตรียมเมนูและตั้งค่าร้านได้ทันที/);

  const settings = read("app/dashboard/settings/page.tsx");
  assert.match(settings, /htmlFor="contact-phone"/);
  assert.match(settings, /id="contact-phone"/);
  assert.match(settings, /htmlFor="store-address"/);
  assert.match(settings, /id="store-address"/);
  assert.match(settings, /htmlFor="store-social-url"/);
  assert.match(settings, /id="store-social-url"/);
  assert.match(settings, /store-verifications/);
  assert.match(settings, /สถานะร้านและโควตาแพ็กเกจ/);

  const guidePath = path.join(root, "docs/platform-admin-guide.md");
  assert.equal(fs.existsSync(guidePath), true, "docs/platform-admin-guide.md must exist");
  const guide = fs.readFileSync(guidePath, "utf8");
  for (const token of [
    "PLATFORM_ADMIN_EMAILS",
    "platform_admins",
    "STORE_SIGNUP_MODE",
    "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    "TURNSTILE_SECRET_KEY",
    "ADMIN_NOTIFY_WEBHOOK_URL",
    "store-verifications",
    "0018_store_verification_and_admin_notes.sql",
    "0019_multiple_storefront_photos.sql",
    "MAX_STOREFRONT_PHOTOS",
    "adminNotes",
    "admin.update_notes",
    "admin.delete_store",
  ]) {
    assert.ok(guide.includes(token), `docs/platform-admin-guide.md should document ${token}`);
  }
});
