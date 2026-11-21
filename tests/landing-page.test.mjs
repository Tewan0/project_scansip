import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");

function block(selector) {
  const start = css.indexOf(selector + " {");
  assert.notEqual(start, -1, `missing CSS block ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

test("landing theme tokens are scoped to .landing with spec colors", () => {
  const light = block(".landing");
  for (const value of ["#f4ecdf", "#2b1d12", "#5a4636", "#a4532a", "#e9b98f", "#fffaf2", "#d8c6ad"]) {
    assert.ok(light.toLowerCase().includes(value), `.landing missing ${value}`);
  }
  const dark = block(".dark .landing");
  for (const value of ["#1a110a", "#f3e6d3", "#c9b49c", "#eba66d", "#2c1d12"]) {
    assert.ok(dark.toLowerCase().includes(value), `.dark .landing missing ${value}`);
  }
  assert.ok(!block(":root").toLowerCase().includes("#f4ecdf"), "global :root must stay unchanged");
  assert.match(css, /\.font-display\s*\{[^}]*var\(--font-serif-thai\)/);
});

import { fixture } from "./helpers.mjs";

const ui = names => Object.fromEntries(names.map(name => [name, name]));

// Calls local function components so the whole static tree is visible to assertions.
function expand(tree) {
  if (Array.isArray(tree)) return tree.map(expand);
  if (!tree || typeof tree !== "object" || !tree.props) return tree;
  if (typeof tree.type === "function") return expand(tree.type(tree.props));
  return { ...tree, props: { ...tree.props, children: expand(tree.props.children) } };
}
const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : tree?.props ? [tree, ...nodes(tree.props.children)] : [];
const text = tree => typeof tree === "string" || typeof tree === "number" ? String(tree) : Array.isArray(tree) ? tree.map(text).join("") : tree?.props ? text(tree.props.children) : "";

async function renderHome(role, { configured = true } = {}) {
  const previous = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };
  if (configured) {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-only";
  } else {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  }
  try {
    const f = fixture(role, {
      "next/link": { default: "Link" },
      "next/font/local": { default: () => ({ variable: "font-serif-thai", className: "" }) },
      "@/components/theme-toggle": { ThemeToggle: "ThemeToggle" },
      "@/components/ui/accordion": ui(["Accordion", "AccordionItem", "AccordionTrigger", "AccordionContent"]),
    });
    const tree = expand(await f.load("app/page.tsx").default());
    return { tree, all: nodes(tree), body: text(tree) };
  } finally {
    for (const [name, value] of [["NEXT_PUBLIC_SUPABASE_URL", previous.url], ["NEXT_PUBLIC_SUPABASE_ANON_KEY", previous.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}
const links = all => all.filter(node => node.type === "Link").map(node => ({ href: node.props.href, label: text(node) }));

test("anonymous visitor sees start CTA to owner login", async () => {
  const { all } = await renderHome("anonymous");
  assert.ok(links(all).some(link => link.href === "/owner/login" && link.label.includes("เริ่มต้นใช้งาน")));
});

test("owner with store gets dashboard CTA", async () => {
  const { all } = await renderHome("owner");
  assert.ok(links(all).some(link => link.href === "/owner/dashboard"));
  assert.ok(!links(all).some(link => link.label.includes("เริ่มต้นใช้งาน")));
});

test("page renders without Supabase env", async () => {
  const { all } = await renderHome("owner", { configured: false });
  assert.ok(links(all).some(link => link.href === "/owner/login"));
});

test("copy states real facts and no template tells", async () => {
  const { tree, all, body } = await renderHome("anonymous");
  assert.match(body, /รอบโต๊ะ/);
  assert.match(body, /PromptPay|พร้อมเพย์/);
  assert.match(body, /15 โต๊ะ/);
  assert.doesNotMatch(body, /ฟรี/);
  const header = all.find(node => node.type === "header");
  assert.ok(header, "page needs a header");
  assert.doesNotMatch(text(header), /ราคา/);
  const classes = all.map(node => node.props.className ?? "").join(" ");
  for (const tell of ["emerald", "bg-gradient", "backdrop-blur"]) assert.ok(!classes.includes(tell), `found ${tell}`);
  assert.match(tree.props.className, /\blanding\b/);
  assert.match(tree.props.className, /font-serif-thai/);
});

test("has every section anchor", async () => {
  const { all } = await renderHome("anonymous");
  const ids = all.map(node => node.props.id).filter(Boolean);
  for (const id of ["how-it-works", "features", "faq"]) assert.ok(ids.includes(id), `missing #${id}`);
});

test("steps are numbered with Arabic digits and the page has no Thai numerals", async () => {
  const { all, body } = await renderHome("anonymous");
  const steps = all.find(node => node.props.id === "how-it-works");
  assert.ok(steps, "missing #how-it-works");
  const marks = nodes(steps).filter(node => node.type === "li").map(li => text(li).trim()[0]);
  assert.deepEqual(marks, ["1", "2", "3"]);
  assert.doesNotMatch(body, /[๐-๙]/u);
});
