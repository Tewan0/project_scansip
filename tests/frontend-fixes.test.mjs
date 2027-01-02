import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fixture } from "./helpers.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("FFND-01: SSR landmarks and heading hierarchy are valid without nested <main>, stray sections, or duplicate <h1>", async () => {
  const mockLink = ({ href, children, ...p }) => React.createElement("a", { href, ...p }, children);
  const baseOverrides = {
    "next/link": { default: mockLink },
    "next/navigation": { usePathname: () => "/dashboard", useRouter: () => ({ push() {}, replace() {}, refresh() {} }), useSearchParams: () => new URLSearchParams() },
    "next/font/local": { default: () => ({ variable: "--font-serif-thai", className: "serif" }) },
    "@/app/fonts/serif-thai": { notoSerifThai: { variable: "--font-serif-thai" } },
  };
  const env = fixture("anonymous", baseOverrides);
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  try {
    const homeHtml = renderToStaticMarkup(await env.load("app/page.tsx").default());
    assert.equal([...homeHtml.matchAll(/<main\b[^>]*>/g)].length, 1);
    assert.match(homeHtml, /<main[^>]*id="main-content"/);
    const outsideMain = homeHtml.replace(/<main\b[^>]*>[\s\S]*?<\/main>/g, "");
    assert.equal([...outsideMain.matchAll(/<section\b/g)].length, 0, "all landing sections must live inside <main>");
    assert.equal([...homeHtml.matchAll(/<h1\b/g)].length, 1);

    const accessHtml = renderToStaticMarkup(React.createElement(env.load("app/access-denied/page.tsx").default));
    assert.equal([...accessHtml.matchAll(/<main\b[^>]*>/g)].length, 1);
    assert.equal([...accessHtml.matchAll(/<h1\b/g)].length, 1);

    const DashMod = env.load("components/dashboard-shell.tsx").default;
    const { TooltipProvider } = env.load("components/ui/tooltip.tsx");
    const dashHtml = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(
          DashMod,
          { initialStore: { name: "ร้านตัวอย่าง", logoUrl: null }, initialUser: { name: "เจ้าของ", email: "o@example.test" } },
          React.createElement("div", null, React.createElement("h1", null, "ภาพรวมร้านค้า"))
        )
      )
    );
    assert.equal([...dashHtml.matchAll(/<main\b[^>]*>/g)].length, 1, "DashboardShell must not nest <main>");
    assert.equal([...dashHtml.matchAll(/<h1\b/g)].length, 1, "DashboardShell must not render duplicate <h1>");
    assert.match(dashHtml, /id="main-content"/);

    const notFoundHtml = renderToStaticMarkup(React.createElement(env.load("app/not-found.tsx").default));
    assert.equal([...notFoundHtml.matchAll(/<main\b[^>]*id="main-content"/g)].length, 1);
    assert.equal([...notFoundHtml.matchAll(/<h1\b/g)].length, 1);

    assert.match(read("app/layout.tsx"), /href="#main-content"/);
    assert.match(read("components/frontdesk-board.tsx"), /<h1 className="sr-only">/);
    assert.match(read("app/owner/onboarding/page.tsx"), /<main id="main-content"/);
  } finally {
    if (prevUrl !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey !== undefined) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
  }
});

test("FFND-02: updated theme tokens and operational button colors satisfy WCAG 2.2 AA contrast", () => {
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const hexToRgb = (h) => { const s = h.replace("#", ""); return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255); };
  const oklchToRgb = (L, C, Hdeg) => {
    const H = (Hdeg * Math.PI) / 180, a = C * Math.cos(H), b = C * Math.sin(H);
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b, m_ = L - 0.1055613458 * a - 0.0638541728 * b, s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
    const toSrgb = (c) => { const v = clamp01(c); return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; };
    return [toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)];
  };
  const comp = (fg, bg, a) => fg.map((v, i) => v * a + bg[i] * (1 - a));
  const lum = (rgb) => { const f = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)); return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
  const cr = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };

  const css = read("app/globals.css");
  const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
  const mutedFgMatch = rootBlock.match(/--muted-foreground:\s*oklch\(([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\)/);
  const destrMatch = rootBlock.match(/--destructive:\s*oklch\(([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\)/);
  assert.ok(mutedFgMatch && destrMatch);
  const mutedFg = oklchToRgb(+mutedFgMatch[1], +mutedFgMatch[2], +mutedFgMatch[3]);
  const destr = oklchToRgb(+destrMatch[1], +destrMatch[2], +destrMatch[3]);
  const muted = oklchToRgb(0.97, 0, 0);
  const lCard = hexToRgb("#fffaf2");
  assert.ok(cr(mutedFg, muted) >= 4.5, "root muted-foreground on muted must pass 4.5:1");
  assert.ok(cr(destr, comp(destr, [1, 1, 1], 0.1)) >= 4.5, "destructive on destructive/10 white must pass 4.5:1");
  assert.ok(cr(destr, comp(destr, lCard, 0.1)) >= 4.5, "destructive on destructive/10 landing card must pass 4.5:1");

  assert.doesNotMatch(read("components/order-board.tsx"), /bg-emerald-600|text-amber-600/);
  assert.doesNotMatch(read("components/frontdesk-board.tsx"), /bg-orange-600|bg-amber-600/);
  assert.doesNotMatch(read("app/dashboard/page.tsx"), /text-emerald-600/);
  assert.doesNotMatch(read("app/dashboard/settings/page.tsx"), /text-emerald-600/);
  assert.doesNotMatch(read("app/owner/onboarding/page.tsx"), /text-emerald-600/);
});

test("FFND-03 & FFND-04: keyboard focus, form label bindings, DialogTitle, live regions, and accessible chart labels exist", () => {
  const customerPage = read("app/r/[storeSlug]/table/[tableNumber]/page.tsx");
  assert.doesNotMatch(customerPage, /<Card\s+key=\{item\.id\}\s+onClick=/);
  assert.match(customerPage, /aria-label="ค้นหาชื่อเมนู"/);
  const itemDialog = read("components/menu-item-detail-dialog.tsx");
  assert.match(itemDialog, /<DialogTitle\b/);
  assert.match(itemDialog, /<DialogDescription\b/);

  const onboarding = read("app/owner/onboarding/page.tsx");
  for (const id of ["onboarding-store-name", "onboarding-store-slug", "onboarding-promptpay", "onboarding-open-time", "onboarding-close-time"]) {
    assert.ok(onboarding.includes(`htmlFor="${id}"`) && onboarding.includes(`id="${id}"`), `missing label/input binding for ${id}`);
  }
  assert.match(onboarding, /role="alert"/);
  assert.match(onboarding, /aria-label="ลบรูปภาพโลโก้"/);

  const settings = read("app/dashboard/settings/page.tsx");
  assert.match(settings, /focus-within:ring-3/);
  assert.match(settings, /role="status"/);
  assert.match(settings, /role="alert"/);

  const dashboard = read("app/dashboard/page.tsx");
  assert.match(dashboard, /role="img"/);
  assert.match(dashboard, /vectorEffect="non-scaling-stroke"/);
});

test("FFND-05, FFND-10 & FFND-12: FrontdeskBoard uses container queries + overflow-y-auto + Escape, OperationsShell compacts on lg", () => {
  const fb = read("components/frontdesk-board.tsx");
  assert.match(fb, /@container/);
  assert.match(fb, /@\[900px\]:flex-row/);
  assert.match(fb, /@\[900px\]:overflow-y-auto/);
  assert.match(fb, /event\.key === "Escape"/);
  assert.match(fb, /role=\{panelVisible && isOverlay \? "dialog" : undefined\}/);
  assert.match(fb, /aria-modal=\{panelVisible && isOverlay \? true : undefined\}/);

  const ops = read("components/operations-shell.tsx");
  assert.match(ops, /lg:flex-nowrap/);
  assert.match(ops, /lg:\[--shell-header:3\.75rem\]/);

  const ob = read("components/order-board.tsx");
  assert.match(ob, /event\.key === "Escape"/);
  assert.match(ob, /pointerdown/);
});

test("FFND-06 & FFND-11: error boundaries, custom 404, robots, sitemap, and per-route metadata are configured", () => {
  const env = fixture("anonymous", {
    react: { useEffect() {} },
    "next/link": { default: "Link" },
    "@/components/ui/button": { Button: "Button" },
    "@/app/fonts/serif-thai": { notoSerifThai: { variable: "--font-serif-thai" } },
  });
  let retried = 0;
  const AppError = env.load("app/error.tsx").default;
  const tree = AppError({ error: new Error("boom"), retry: () => { retried++; } });
  const findNodes = (n) => !n || typeof n !== "object" ? [] : Array.isArray(n) ? n.flatMap(findNodes) : [n, ...findNodes(n.props?.children)];
  const retryBtn = findNodes(tree).find((n) => n.type === "Button" && typeof n.props?.onClick === "function");
  assert.ok(retryBtn);
  retryBtn.props.onClick();
  assert.equal(retried, 1);

  const robots = env.load("app/robots.ts").default();
  assert.ok(Array.isArray(robots.rules.disallow) && robots.rules.disallow.includes("/dashboard/") && robots.rules.disallow.includes("/r/"));
  const sitemap = env.load("app/sitemap.ts").default();
  assert.equal(sitemap.length, 1);

  for (const rel of [
    "app/dashboard/layout.tsx",
    "app/frontdesk/layout.tsx",
    "app/kitchen/layout.tsx",
    "app/owner/login/layout.tsx",
    "app/owner/onboarding/layout.tsx",
    "app/r/[storeSlug]/table/[tableNumber]/layout.tsx",
    "app/access-denied/page.tsx",
    "app/workspace/page.tsx",
    "app/table/[tableNumber]/page.tsx",
  ]) {
    const src = read(rel);
    assert.match(src, /export const metadata/, `${rel} missing metadata`);
    assert.match(src, /index:\s*false/, `${rel} missing robots noindex`);
  }
});

test("FFND-07 & FFND-08: local fonts are lossless WOFF2 under 450 KB, next/image remotePatterns includes supabase, and public boilerplate SVGs are removed", () => {
  const fontFiles = [
    ...fs.readdirSync(path.join(root, "app/fonts/prompt")).map((f) => `app/fonts/prompt/${f}`),
    ...fs.readdirSync(path.join(root, "app/fonts/noto-serif-thai")).map((f) => `app/fonts/noto-serif-thai/${f}`),
  ];
  assert.equal(fontFiles.filter((f) => f.endsWith(".ttf")).length, 0, "no raw .ttf files should remain");
  const woff2 = fontFiles.filter((f) => f.endsWith(".woff2"));
  assert.equal(woff2.length, 6);
  let totalBytes = 0;
  for (const f of woff2) {
    const buf = fs.readFileSync(path.join(root, f));
    assert.equal(buf.subarray(0, 4).toString("ascii"), "wOF2", `${f} must have valid wOF2 magic`);
    totalBytes += buf.length;
  }
  assert.ok(totalBytes < 450 * 1024, `expected <450 KB WOFF2 total, got ${totalBytes}`);

  const cfg = fixture().load("next.config.ts").default;
  assert.ok(cfg.images.remotePatterns.some((p) => p.hostname === "**.supabase.co"));
  for (const pub of ["file.svg", "globe.svg", "next.svg", "vercel.svg", "window.svg"]) {
    assert.equal(fs.existsSync(path.join(root, "public", pub)), false, `public/${pub} should be removed`);
  }
  for (const rel of [
    "app/dashboard/menu/page.tsx",
    "app/dashboard/menu/EditMenuItemModal.tsx",
    "app/owner/onboarding/page.tsx",
    "app/r/[storeSlug]/table/[tableNumber]/page.tsx",
    "components/customer-chatbot.tsx",
    "components/dashboard-shell.tsx",
  ]) {
    assert.doesNotMatch(read(rel), /@next\/next\/no-img-element/, `${rel} should use SafeImage/next/image`);
  }
});

test("FFND-09: Web Audio reuses a single AudioContext and toggling sound does not restart polling", async () => {
  let created = 0;
  class FakeAudioContext {
    constructor() { created++; this.state = "running"; this.currentTime = 0; this.destination = {}; }
    resume() { return Promise.resolve(); }
    createOscillator() { return { type: "sine", frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  }
  const f = fixture("kitchen", {}, { window: { AudioContext: FakeAudioContext } });
  const sound = f.load("lib/sound-effects.ts");
  sound.resetSharedAudioContextForTest();
  for (let i = 0; i < 10; i++) {
    sound.playWebAudioNotes([{ freq: 440, offset: 0, duration: 0.1 }]);
  }
  assert.equal(created, 1, "AudioContext must be reused across repeated alerts");

  const slots = [], effects = []; let cursor = 0, fetches = 0;
  const react = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], (n) => { slots[i] = typeof n === "function" ? n(slots[i]) : n; }]; },
    useRef(value) { return react.useState(() => ({ current: value }))[0]; },
    useSyncExternalStore(_s, get) { return get(); },
    useCallback(fn, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((d, k) => d !== old.deps[k])) slots[i] = { fn, deps }; return slots[i].fn; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((d, k) => d !== old.deps[k])) { old?.cleanup?.(); slots[i] = { deps }; effects.push(() => { slots[i].cleanup = fn(); }); } },
  };
  const storage = new Map();
  const sf = fixture("cashier", { react }, {
    window: {
      AudioContext: FakeAudioContext,
      localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
      addEventListener() {}, removeEventListener() {},
    },
    setInterval: () => 1, clearInterval() {},
    fetch: async () => { fetches++; return Response.json({ success: true, data: [] }); },
  });
  const { useServiceRequests: runServiceRequests } = sf.load("hooks/use-service-requests.ts");
  const run = () => { cursor = 0; return runServiceRequests(); };
  let state = run();
  effects.splice(0).forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(fetches, 1);
  state.toggleSound();
  state = run();
  effects.splice(0).forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(fetches, 1, "toggling sound must not trigger a polling restart or extra fetch");
  slots.forEach((s) => s?.cleanup?.());
});

test("FFND-13, FFND-15, FFND-16, FFND-17, FFND-18 & FFND-20: Stitch debt, dead UI, English SR labels, and demo price mismatch are eliminated", () => {
  assert.equal(fs.existsSync(path.join(root, "components/ui/tabs.tsx")), false);
  assert.doesNotMatch(read("components/loading-skeletons.tsx"), /TableCardsSkeleton/);
  assert.doesNotMatch(read("app/dashboard/menu/EditMenuItemModal.tsx"), /p-stack-|bg-surface-|text-status-success|border-border-subtle/);
  const css = read("app/globals.css");
  assert.doesNotMatch(css, /--color-on-surface|--spacing-stack-|\.step-container|\.skeleton-shimmer|\.animate-floatSlow/);
  assert.doesNotMatch(read("components/ui/sheet.tsx"), />Close</);
  assert.doesNotMatch(read("components/ui/sidebar.tsx"), /Toggle Sidebar|Displays the mobile sidebar|document\.cookie/);
  assert.match(read("app/page.tsx"), /name: "ชาไทยเย็น", note: "ไม่ใส่น้ำแข็ง", qty: 1, price: 65/);
  assert.match(read("app/owner/onboarding/page.tsx"), /useSlugAvailability/);
  assert.match(read("app/owner/onboarding/page.tsx"), /slugStatus === "checking"/);
  assert.match(read("components/dashboard-shell.tsx"), /initialStore\?\.name \?\? fetchedStore\?\.name/);
});
