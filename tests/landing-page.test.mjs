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
