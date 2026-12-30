#!/usr/bin/env node
// Startup eager-chunk budget gate for Duet's Solid web bundle.
// Walks `web/dist/index.html` script + modulepreload tags so cold-boot chunk count
// and uncompressed startup JS size never silently regress.

import fs from "node:fs";
import path from "node:path";

const distDir = path.resolve(process.argv[2] || "web/dist");
const indexPath = path.join(distDir, "index.html");
const MAX_EAGER_JS_CHUNKS = 6;
const MAX_EAGER_JS_BYTES = 250 * 1024;

if (!fs.existsSync(indexPath)) {
  console.error(`[check-eager-chunks] missing ${indexPath}; run web build first`);
  process.exit(1);
}

const html = fs.readFileSync(indexPath, "utf8");
const eagerFiles = new Set();

for (const m of html.matchAll(/<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/g)) {
  eagerFiles.add(m[1].replace(/^\//, ""));
}
for (const m of html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="(\/assets\/[^"]+\.js)"/g)) {
  eagerFiles.add(m[1].replace(/^\//, ""));
}

let totalBytes = 0;
const details = [];
for (const rel of eagerFiles) {
  const full = path.join(distDir, rel);
  if (!fs.existsSync(full)) {
    console.error(`[check-eager-chunks] referenced asset missing: ${rel}`);
    process.exit(1);
  }
  const sz = fs.statSync(full).size;
  totalBytes += sz;
  details.push({ rel, sz });
}

details.sort((a, b) => b.sz - a.sz);

if (eagerFiles.size === 0) {
  console.error("[check-eager-chunks] no eager JS entry scripts found in index.html");
  process.exit(1);
}

const kb = (totalBytes / 1024).toFixed(1);
if (eagerFiles.size > MAX_EAGER_JS_CHUNKS || totalBytes > MAX_EAGER_JS_BYTES) {
  console.error(
    `[check-eager-chunks] FAIL: ${eagerFiles.size} eager JS chunks (${kb} KB) exceeds budget (${MAX_EAGER_JS_CHUNKS} chunks / ${(MAX_EAGER_JS_BYTES / 1024).toFixed(0)} KB):`,
  );
  for (const d of details) {
    console.error(`  ${(d.sz / 1024).toFixed(1).padStart(7)} KB  ${d.rel}`);
  }
  process.exit(1);
}

console.log(
  `[check-eager-chunks] OK — ${eagerFiles.size} eager JS chunks (${kb} KB / ${(MAX_EAGER_JS_BYTES / 1024).toFixed(0)} KB budget)`,
);
