import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers.mjs";

const nodes = t => Array.isArray(t) ? t.flatMap(nodes) : t?.props ? [t, ...nodes(t.props.children)] : [];
const text = t => typeof t === "string" || typeof t === "number" ? String(t) : Array.isArray(t) ? t.map(text).join("") : t?.props ? text(t.props.children) : "";
const ui = names => Object.fromEntries(names.map(n => [n, n]));

test("DashboardShell keeps owners on /dashboard when /api/store fails with 500 and redirects only when no store exists", async () => {
  for (const scenario of [
    { name: "500 server error", response: () => Response.json({ success: false, error: "db down" }, { status: 500 }), shouldRedirect: false },
    { name: "network error", response: () => Promise.reject(new Error("offline")), shouldRedirect: false },
    { name: "404 no store", response: () => Response.json({ success: false, error: "not found" }, { status: 404 }), shouldRedirect: true },
    { name: "200 empty data", response: () => Response.json({ success: true, data: null }), shouldRedirect: true },
  ]) {
    const pushed = [], effects = [];
    const react = { useState: i => [typeof i === "function" ? i() : i, () => {}], useEffect: fn => { effects.push(fn); } };
    const f = fixture("owner", {
      react, "next/link": { default: "Link" },
      "next/navigation": { usePathname: () => "/dashboard", useRouter: () => ({ push: p => pushed.push(p) }) },
      "@/utils/supabase/client": { createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) },
      "@/components/ui/sidebar": ui(["Sidebar", "SidebarContent", "SidebarFooter", "SidebarHeader", "SidebarInset", "SidebarMenu", "SidebarMenuItem", "SidebarMenuButton", "SidebarProvider", "SidebarTrigger", "SidebarGroup", "SidebarGroupContent", "SidebarGroupLabel"]),
      "@/components/ui/separator": ui(["Separator"]),
      "@/components/theme-toggle": ui(["ThemeToggle"]),
      "@/components/logout-button": ui(["LogoutButton"]),
    }, {
      fetch: async () => scenario.response(),
      console: { ...console, error() {} },
    });
    const Shell = f.load("components/dashboard-shell.tsx").default;
    Shell({ children: null });
    const cleanups = effects.splice(0).map(fn => fn());
    await new Promise(resolve => setTimeout(resolve, 15));
    cleanups.forEach(fn => fn?.());
    assert.deepEqual(pushed, scenario.shouldRedirect ? ["/onboarding"] : [], scenario.name);
  }
});

test("Dashboard recent orders render distinct non-emerald badges for pending and cancelled orders", async () => {
  const slots = [], effects = []; let cursor = 0;
  const react = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], v => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }]; },
    useRef(value) { return react.useState(() => ({ current: value }))[0]; },
    useCallback: fn => fn,
    useEffect(fn) { effects.push(fn); },
  };
  const f = fixture("owner", {
    react, "next/link": { default: "Link" },
    "@/components/refresh-status": ui(["RefreshStatus"]),
    "@/components/ui/button": ui(["Button"]), "@/components/ui/badge": ui(["Badge"]),
    "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent", "CardFooter"]),
    "@/components/ui/table": ui(["Table", "TableHeader", "TableBody", "TableHead", "TableRow", "TableCell"]),
    "@/components/ui/skeleton": ui(["Skeleton"]),
  }, {
    AbortController, setInterval: () => 1, clearInterval() {},
    fetch: async () => Response.json({
      success: true,
      data: {
        todaySales: 100, yesterdaySales: 50, growthPercent: 100,
        totalOrdersCount: 5, todayOrdersCount: 5, completedOrdersCount: 1,
        topMenu: { name: "ลาเต้", count: 2 },
        chartData: [{ dateStr: "2026-12-29", dayLabel: "อ.", sales: 100 }],
        recentOrders: [
          { id: "#P1", tableNumber: 1, time: "1 นาทีที่แล้ว", total: "฿50.00", status: "รอดำเนินการ", statusKey: "pending", statusClass: "", createdAt: "2026-12-29T00:00:00Z" },
          { id: "#C1", tableNumber: 2, time: "2 นาทีที่แล้ว", total: "฿60.00", status: "ยกเลิก", statusKey: "cancelled", statusClass: "", createdAt: "2026-12-29T00:00:00Z" },
          { id: "#D1", tableNumber: 3, time: "3 นาทีที่แล้ว", total: "฿70.00", status: "เสร็จสิ้น", statusKey: "completed", statusClass: "", createdAt: "2026-12-29T00:00:00Z" },
        ],
      },
    }),
  });
  const Page = f.load("app/dashboard/page.tsx").default;
  const render = () => { cursor = 0; return Page(); };
  render();
  const cleanups = effects.splice(0).map(fn => fn());
  await new Promise(resolve => setTimeout(resolve, 15));
  const tree = render();
  cleanups.forEach(fn => fn?.());
  const badges = nodes(tree).filter(n => n.type === "Badge");
  const pendingBadge = badges.find(b => text(b).includes("รอดำเนินการ"));
  const cancelledBadge = badges.find(b => text(b).includes("ยกเลิก"));
  const completedBadge = badges.find(b => text(b).includes("เสร็จสิ้น"));
  assert.ok(pendingBadge && cancelledBadge && completedBadge);
  assert.doesNotMatch(pendingBadge.props.className, /emerald/);
  assert.doesNotMatch(cancelledBadge.props.className, /emerald/);
  assert.match(cancelledBadge.props.className, /destructive/);
  assert.match(completedBadge.props.className, /emerald/);
});
