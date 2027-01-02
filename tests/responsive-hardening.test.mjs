import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("RESP-01: global CSS protects against horizontal overflow, scopes coarse-pointer touch rules, and defines scrollbar-none", () => {
  const css = read("app/globals.css");
  assert.match(css, /overflow-x:\s*clip/);
  assert.match(css, /\.scrollbar-none\s*\{/);
  assert.match(css, /\[data-slot="button"\]:not\(\[data-variant="link"\]\):not\(\[data-size="icon-xs"\]\)/);
  assert.match(css, /--sidebar-width-icon:\s*3\.75rem/);
});

test("RESP-02: shared UI primitives preserve mobile gutters, safe areas, icon sizing, and single-container scrollable tables", () => {
  const dialog = read("components/ui/dialog.tsx");
  assert.match(dialog, /grid-cols-1/);
  assert.match(dialog, /w-\[calc\(100%-2rem-env\(safe-area-inset-left\)-env\(safe-area-inset-right\)\)\]/);
  assert.match(dialog, /max-h-\[calc\(100dvh-2rem-env\(safe-area-inset-top\)-env\(safe-area-inset-bottom\)\)\]/);
  assert.match(dialog, /has-\[~_\[data-slot=dialog-close\]\]:pr-12/);

  const sheet = read("components/ui/sheet.tsx");
  assert.match(sheet, /overscroll-contain/);
  assert.match(sheet, /max-h-\[85dvh\]/);
  assert.match(sheet, /has-\[~_\[data-slot=sheet-close\]\]:pr-12/);

  const sidebar = read("components/ui/sidebar.tsx");
  assert.match(sidebar, /SIDEBAR_WIDTH_ICON = "3\.5rem"/);
  assert.match(sidebar, /min-h-dvh/);
  assert.match(sidebar, /data-\[side=left\]:w-\[min\(var\(--sidebar-width\),calc\(100vw-3rem\)\)\]/);
  assert.doesNotMatch(sidebar, /\[&>button\]:hidden/);
  assert.match(sidebar, /data-slot="sidebar-inset"[\s\S]*min-w-0/);

  const table = read("components/ui/table.tsx");
  assert.match(table, /containerClassName\?: string/);
  assert.match(table, /tabIndex=\{0\}/);
  assert.match(table, /overscroll-x-contain/);
  const cellBlock = table.slice(table.indexOf("function TableCell("), table.indexOf("function TableCaption("));
  assert.doesNotMatch(cellBlock, /whitespace-nowrap/);

  const button = read("components/ui/button.tsx");
  assert.match(button, /"icon-lg": "size-11"/);
  assert.match(button, /data-variant=\{variant \?\? "default"\}/);
  assert.match(button, /data-size=\{size \?\? "default"\}/);

  const badge = read("components/ui/badge.tsx");
  assert.match(badge, /min-h-5/);
  assert.match(badge, /whitespace-normal/);

  const card = read("components/ui/card.tsx");
  assert.match(card, /grid-cols-\[minmax\(0,1fr\)_auto\]/);
});

test("RESP-03: global-error, landing, login, onboarding, and Turnstile adapt cleanly from 320px to desktop", () => {
  const globalError = read("app/global-error.tsx");
  assert.match(globalError, /name="viewport"[^>]*viewport-fit=cover/);
  assert.match(globalError, /boxSizing:\s*"border-box"/);

  const landing = read("app/page.tsx");
  assert.match(landing, /min-h-dvh/);
  assert.doesNotMatch(landing, /min-h-screen/);
  assert.match(landing, /lg:grid-cols-\[300px_1fr\]/);
  assert.match(landing, /env\(safe-area-inset-top\)/);
  assert.match(landing, /env\(safe-area-inset-bottom\)/);

  const login = read("app/owner/login/page.tsx");
  assert.match(login, /min-h-dvh/);
  assert.match(login, /min-h-12/);

  const onboarding = read("app/owner/onboarding/page.tsx");
  assert.match(onboarding, /overflow-x-clip/);
  assert.match(onboarding, /min-\[360px\]:grid-cols-2/);
  assert.match(onboarding, /min-\[375px\]:grid-cols-2/);

  const turnstile = read("components/turnstile-widget.tsx");
  assert.match(turnstile, /size:\s*"flexible"/);
});

test("RESP-04: customer QR ordering, detail dialog, cart sheet, chatbot, and session panel stay usable on narrow & landscape phones", () => {
  const customerPage = read("app/r/[storeSlug]/table/[tableNumber]/page.tsx");
  assert.match(customerPage, /min-h-dvh/);
  assert.doesNotMatch(customerPage, /min-h-screen/);
  assert.match(customerPage, /\[&::-webkit-search-cancel-button\]:hidden/);
  assert.match(customerPage, /size-16 min-\[375px\]:size-20/);
  assert.match(customerPage, /overscroll-x-contain/);

  const itemDialog = read("components/menu-item-detail-dialog.tsx");
  assert.match(itemDialog, /sm:max-w-sm/);
  assert.match(itemDialog, /showCloseButton=\{false\}/);
  assert.match(itemDialog, /max-h-40 sm:max-h-52/);

  const cartDialog = read("components/customer-cart-dialog.tsx");
  assert.match(cartDialog, /sm:w-\[calc\(100%-2rem\)\]/);
  assert.match(cartDialog, /max-h-\[92dvh\]/);

  const chatbot = read("components/customer-chatbot.tsx");
  assert.match(chatbot, /flex-col gap-2\.5[\s\S]*sm:flex-row sm:items-center/);
  assert.match(chatbot, /\[@media\(max-height:500px\)\]:hidden/);

  const sessionPanel = read("components/customer-session-panel.tsx");
  assert.match(sessionPanel, /whitespace-normal text-center/);
});

test("RESP-05: OperationsShell, FrontdeskBoard, OrderBoard, CounterPosDialog, and PrintSheet protect mobile, iPad, and print layouts", () => {
  const opsShell = read("components/operations-shell.tsx");
  assert.match(opsShell, /env\(safe-area-inset-top\)/);
  assert.match(opsShell, /lg:max-w-52/);
  assert.match(opsShell, /scrollbar-none overscroll-x-contain/);

  const frontdesk = read("components/frontdesk-board.tsx");
  assert.match(frontdesk, /@container\/floor/);
  assert.match(frontdesk, /@\[440px\]\/floor:grid-cols-3/);
  assert.match(frontdesk, /@\[620px\]\/floor:grid-cols-4/);
  assert.match(frontdesk, /ResizeObserver/);
  assert.match(frontdesk, /\[@media\(max-height:540px\)\]:overflow-y-auto/);

  const orderBoard = read("components/order-board.tsx");
  assert.match(orderBoard, /left-0 sm:left-auto sm:right-0/);
  assert.match(orderBoard, /xl:grid-cols-3 2xl:grid-cols-4/);

  const counterPos = read("components/counter-pos-dialog.tsx");
  assert.match(counterPos, /lg:grid-cols-12/);
  assert.match(counterPos, /hidden lg:flex/);
  assert.match(counterPos, /\[@media\(min-height:560px\)\]:lg:overflow-hidden/);

  const printSheet = read("components/print-sheet.tsx");
  assert.match(printSheet, /max-w-\[200px\]/);
  assert.match(printSheet, /job\.kind !== "qr"/);
});

test("RESP-06: Owner Dashboard and Platform Admin avoid 768px sidebar squeeze, nested scroll traps, and mobile header overflow", () => {
  const dashboardShell = read("components/dashboard-shell.tsx");
  assert.match(dashboardShell, /SidebarRouteCloser/);
  assert.match(dashboardShell, /typeof useSidebar !== "function"/);
  assert.match(dashboardShell, /setOpenMobile\(false\)/);

  const billingPortal = read("components/billing-portal.tsx");
  assert.match(billingPortal, /lg:grid-cols-3/);
  assert.doesNotMatch(billingPortal, /md:grid-cols-3/);
  assert.match(billingPortal, /grid-cols-1 gap-2 sm:grid-cols-3/);

  const receiptSummary = read("components/receipt-summary.tsx");
  assert.match(receiptSummary, /grid-cols-1 gap-3 lg:grid-cols-3/);
  assert.match(receiptSummary, /containerClassName=/);

  const dashboardHome = read("app/dashboard/page.tsx");
  assert.match(dashboardHome, /md:grid-cols-1 lg:grid-cols-3/);
  assert.match(dashboardHome, /containerClassName="max-h-\[340px\]/);

  const reportsPage = read("app/dashboard/reports/page.tsx");
  assert.match(reportsPage, /w-12 sm:w-16/);
  assert.match(reportsPage, /containerClassName="max-h-\[340px\]/);

  const adminConsole = read("components/admin-console.tsx");
  assert.match(adminConsole, /min-h-dvh/);
  assert.match(adminConsole, /sm:grid-cols-3 md:grid-cols-5/);
  assert.match(adminConsole, /sr-only sm:not-sr-only/);
  assert.match(adminConsole, /lg:max-h-64 lg:overflow-y-auto/);

  const adminQueue = read("components/admin-billing-queue.tsx");
  assert.match(adminQueue, /max-h-\[55dvh\]/);
  assert.match(adminQueue, /sm:w-44/);
});
