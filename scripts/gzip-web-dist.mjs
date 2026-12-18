#!/usr/bin/env node
// Precompress built web/dist assets with gzip level 9 so server.dyn can serve
// .gz files directly on Accept-Encoding: gzip with zero runtime CPU overhead.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(__dirname, "../web/dist");
const COMPRESSIBLE_EXTS = new Set([".js", ".css", ".html", ".svg", ".json", ".webmanifest"]);
const MIN_BYTES = 1024;

let filesCompressed = 0;
let rawTotal = 0;
let gzTotal = 0;

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!COMPRESSIBLE_EXTS.has(ext)) continue;
      const raw = fs.readFileSync(full);
      if (raw.length < MIN_BYTES) continue;
      const gz = zlib.gzipSync(raw, { level: 9 });
      if (gz.length < raw.length) {
        fs.writeFileSync(`${full}.gz`, gz);
        filesCompressed += 1;
        rawTotal += raw.length;
        gzTotal += gz.length;
      }
    }
  }
}

walk(distDir);
const pct = rawTotal > 0 ? ((1 - gzTotal / rawTotal) * 100).toFixed(1) : "0.0";
console.log(
  `[gzip-web-dist] Compressed ${filesCompressed} files: ${(rawTotal / 1024).toFixed(0)} KB -> ${(gzTotal / 1024).toFixed(0)} KB (-${pct}%)`,
);
