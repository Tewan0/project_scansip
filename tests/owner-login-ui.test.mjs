import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers.mjs";

function expand(tree) {
  if (Array.isArray(tree)) return tree.map(expand);
  if (!tree || typeof tree !== "object" || !tree.props) return tree;
  if (typeof tree.type === "function") return expand(tree.type(tree.props));
  return { ...tree, props: { ...tree.props, children: expand(tree.props.children) } };
}
const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : tree?.props ? [tree, ...nodes(tree.props.children)] : [];
const text = tree => typeof tree === "string" || typeof tree === "number" ? String(tree) : Array.isArray(tree) ? tree.map(text).join("") : tree?.props ? text(tree.props.children) : "";

function renderLogin(params = {}, signIn = async () => ({ success: true })) {
  const calls = [];
  const react = {
    use: value => value,
    useState: initial => [typeof initial === "function" ? initial() : initial, () => {}],
    useTransition: () => [false, fn => { calls.push(fn()); }],
  };
  const f = fixture("anonymous", {
    react,
    "next/link": { default: "Link" },
    "next/font/local": { default: () => ({ variable: "font-serif-thai", className: "" }) },
    "@/components/theme-toggle": { ThemeToggle: "ThemeToggle" },
    "@/app/actions/owner-auth": { signInWithGoogleOwner: (...args) => signIn(...args) },
  });
  const tree = expand(f.load("app/owner/login/page.tsx").default({ searchParams: params }));
  return { tree, all: nodes(tree), body: text(tree), calls };
}

test("login keeps the back link and Google sign-in", async () => {
  let signIns = 0;
  const { all, calls } = renderLogin({}, async () => { signIns++; return { success: true }; });
  assert.ok(all.some(node => node.type === "Link" && node.props.href === "/" && text(node).includes("กลับหน้าหลัก")));
  const google = all.find(node => node.type === "button" && text(node).includes("ดำเนินการต่อด้วย Google"));
  assert.ok(google, "missing Google button");
  assert.equal(google.props.type, "button");
  google.props.onClick();
  await Promise.all(calls);
  assert.equal(signIns, 1);
  assert.ok(all.some(node => node.type === "ThemeToggle"));
});

test("login shows the error from the URL as an alert", () => {
  const { all } = renderLogin({ error: "บัญชีนี้ไม่มีสิทธิ์" });
  const alert = all.find(node => node.props.role === "alert");
  assert.ok(alert, "missing alert");
  assert.match(text(alert), /เข้าสู่ระบบไม่สำเร็จ/);
  assert.match(text(alert), /บัญชีนี้ไม่มีสิทธิ์/);
});

test("login has no alert without an error", () => {
  const { all } = renderLogin({});
  assert.ok(!all.some(node => node.props.role === "alert"));
});

test("login uses the landing paper theme and serif title", () => {
  const { tree, all, body } = renderLogin({});
  assert.match(tree.props.className, /\blanding\b/);
  assert.match(tree.props.className, /font-serif-thai/);
  const title = all.find(node => node.type === "h1");
  assert.ok(title, "missing h1");
  assert.equal(text(title).trim(), "เข้าสู่ ScanSip");
  assert.match(title.props.className, /font-display/);
  const classes = all.map(node => node.props.className ?? "").join(" ");
  for (const tell of ["emerald", "bg-gradient", "backdrop-blur", "animate-shake"]) assert.ok(!classes.includes(tell), `found ${tell}`);
  assert.doesNotMatch(body, /Supabase/);
  assert.doesNotMatch(body, /[๐-๙]/u);
});
