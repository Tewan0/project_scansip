import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fixture } from "./helpers.mjs";

const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : tree?.props ? [tree, ...nodes(tree.props.children)] : [];

function renderToggle({ theme = "light", id = ":r1:", globals = {} } = {}) {
  const react = {
    useSyncExternalStore: () => theme,
    useId: () => id,
    useState: initial => [typeof initial === "function" ? initial() : initial, () => {}],
    useEffect: () => {},
  };
  const f = fixture("anonymous", { react }, globals);
  const tree = f.load("components/theme-toggle.tsx").ThemeToggle({});
  return { tree, all: nodes(tree) };
}

test("toggle is a round 44px button with theme-aware label", () => {
  const light = renderToggle({ theme: "light" }).tree;
  assert.equal(light.type, "button");
  assert.equal(light.props.type, "button");
  for (const cls of ["theme-toggle", "size-11", "rounded-full", "shrink-0"]) assert.match(light.props.className, new RegExp(`(^|\\s)${cls}(\\s|$)`));
  assert.equal(light.props["aria-label"], "เปลี่ยนเป็นโหมดมืด");
  assert.equal(light.props["aria-pressed"], false);
  assert.equal(light.props.title, light.props["aria-label"]);

  const dark = renderToggle({ theme: "dark" }).tree;
  assert.equal(dark.props["aria-label"], "เปลี่ยนเป็นโหมดสว่าง");
  assert.equal(dark.props["aria-pressed"], true);
  assert.equal(dark.props.title, dark.props["aria-label"]);
});

test("icon draws sun core, bite mask and rays", () => {
  const { all } = renderToggle();
  const svg = all.find(n => n.type === "svg");
  assert.ok(svg, "missing svg");
  assert.equal(String(svg.props["aria-hidden"]), "true");
  const mask = all.find(n => n.type === "mask");
  assert.ok(mask?.props.id, "missing mask id");
  const core = all.find(n => n.type === "circle" && n.props.className === "theme-toggle-core");
  assert.ok(core, "missing core");
  assert.equal(core.props.mask, `url(#${mask.props.id})`);
  assert.ok(nodes(mask).some(n => n.type === "circle" && n.props.className === "theme-toggle-bite"), "bite must be inside mask");
  assert.ok(all.some(n => n.type === "g" && n.props.className === "theme-toggle-rays"), "missing rays");
});

test("mask id is unique per instance", () => {
  const a = renderToggle({ id: ":r1:" }).all.find(n => n.type === "mask").props.id;
  const b = renderToggle({ id: ":r2:" }).all.find(n => n.type === "mask").props.id;
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z][\w-]*$/, "id must be safe inside url(#...)");
});

test("click persists and applies the opposite theme", () => {
  const classes = new Set();
  const store = {};
  const events = [];
  const document = { documentElement: {
    style: {},
    classList: {
      contains: c => classes.has(c),
      toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); return on; },
    },
  } };
  const globals = {
    document,
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    window: { dispatchEvent: e => events.push(e.type) },
    Event: class { constructor(type) { this.type = type; } },
  };
  const { tree } = renderToggle({ theme: "light", globals });
  tree.props.onClick();
  assert.equal(store["scansip-theme"], "dark");
  assert.ok(classes.has("dark"));
  assert.equal(document.documentElement.style.colorScheme, "dark");
  assert.deepEqual(events, ["scansip-theme-change"]);
});

function stripBlocks(css, opener) {
  let out = css;
  for (let i = out.indexOf(opener); i !== -1; i = out.indexOf(opener)) {
    let depth = 0, j = out.indexOf("{", i);
    for (; j < out.length; j++) {
      if (out[j] === "{") depth++;
      else if (out[j] === "}" && --depth === 0) break;
    }
    out = out.slice(0, i) + out.slice(j + 1);
  }
  return out;
}

test("styles respect reduced motion and fall back outside landing", () => {
  const css = fs.readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.theme-toggle\s*\{[^}]*var\(--l-card,\s*var\(--background\)\)/);
  assert.match(css, /\.theme-toggle\s*\{[^}]*var\(--l-card-rule,\s*var\(--border\)\)/);
  assert.match(css, /var\(--l-accent,\s*var\(--primary\)\)/);
  assert.match(css, /\.dark \.theme-toggle/);
  assert.match(css, /\.theme-toggle\[data-ready="true"\][^{]*\{[^}]*transition/);

  const outside = stripBlocks(css, "@media (prefers-reduced-motion: no-preference)");
  const rules = [...outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel]) => sel.includes("theme-toggle"));
  assert.ok(rules.length > 0, "expected base .theme-toggle rules");
  for (const [, sel, body] of rules) assert.doesNotMatch(body, /\b(transition|animation)\s*:/, `motion outside reduced-motion guard: ${sel.trim()}`);
});
