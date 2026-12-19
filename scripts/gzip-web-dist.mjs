#!/usr/bin/env node
// Precompress built web/dist assets with Brotli (quality 11) and gzip (level 9)
// so server.dyn can serve .br / .gz files directly on Accept-Encoding with zero runtime CPU overhead.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(__dirname, "../web/dist");
const COMPRESSIBLE_EXTS = new Set([".js", ".mjs", ".css", ".html", ".svg", ".json", ".webmanifest"]);
const MIN_BYTES = 1024;

let gzFiles = 0;
let brFiles = 0;
let rawGzTotal = 0;
let gzTotal = 0;
let rawBrTotal = 0;
let brTotal = 0;

function isFresh(targetPath, srcMtimeMs) {
  try {
    const st = fs.statSync(targetPath);
    return st.isFile() && st.size > 0 && st.mtimeMs >= srcMtimeMs;
  } catch {
    return false;
  }
}

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!COMPRESSIBLE_EXTS.has(ext)) continue;
      const srcStat = fs.statSync(full);
      if (srcStat.size < MIN_BYTES) continue;

      const gzPath = `${full}.gz`;
      const brPath = `${full}.br`;
      const needGz = !isFresh(gzPath, srcStat.mtimeMs);
      const needBr = !isFresh(brPath, srcStat.mtimeMs);
      if (!needGz && !needBr) continue;

      const raw = fs.readFileSync(full);
      if (needGz) {
        const gz = zlib.gzipSync(raw, { level: 9 });
        if (gz.length < raw.length) {
          fs.writeFileSync(gzPath, gz);
          gzFiles += 1;
          rawGzTotal += raw.length;
          gzTotal += gz.length;
        } else {
          fs.rmSync(gzPath, { force: true });
        }
      }
      if (needBr) {
        const br = zlib.brotliCompressSync(raw, {
          params: {
            [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
            [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
            [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
          },
        });
        if (br.length < raw.length) {
          fs.writeFileSync(brPath, br);
          brFiles += 1;
          rawBrTotal += raw.length;
          brTotal += br.length;
        } else {
          fs.rmSync(brPath, { force: true });
        }
      }
    }
  }
}

walk(distDir);
const gzPct = rawGzTotal > 0 ? ((1 - gzTotal / rawGzTotal) * 100).toFixed(1) : "0.0";
const brPct = rawBrTotal > 0 ? ((1 - brTotal / rawBrTotal) * 100).toFixed(1) : "0.0";
console.log(
  `[gzip-web-dist] gzip: ${gzFiles} files (${(rawGzTotal / 1024).toFixed(0)} KB -> ${(gzTotal / 1024).toFixed(0)} KB, -${gzPct}%) | br: ${brFiles} files (${(rawBrTotal / 1024).toFixed(0)} KB -> ${(brTotal / 1024).toFixed(0)} KB, -${brPct}%)`,
);
