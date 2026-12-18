#!/usr/bin/env node
// Atomic web build that prevents stale-chunk 404s ("Importing a module script failed")
// in already-open duet-desktop / browser windows while web/dist is rebuilt.
//
// 1. Builds into web/node_modules/.duet-dist-staging (same filesystem, gitignored).
// 2. Precompresses staging assets via scripts/gzip-web-dist.mjs.
// 3. Publishes new /assets/* BEFORE atomically swapping top-level index.html.
// 4. Retains recently built /assets/* chunks for 12h locally so open windows can
//    still lazily import modals/panes until reloaded (CI / DUET_CLEAN_DIST=1 prunes all).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const webDir = path.join(repoRoot, "web");
const distDir = path.join(webDir, "dist");
const distAssetsDir = path.join(distDir, "assets");
const stagingRel = path.join("node_modules", ".duet-dist-staging");
const stagingDir = path.join(webDir, stagingRel);
const gzipScript = path.join(__dirname, "gzip-web-dist.mjs");

const cleanOnly =
  process.env.DUET_CLEAN_DIST === "1" ||
  process.env.CI === "1" ||
  process.env.CI === "true";
const ASSET_RETENTION_MS = cleanOnly ? 0 : 12 * 60 * 60 * 1000;

function run(cmd, args, cwd) {
  const res = spawnSync(cmd, args, { cwd, stdio: "inherit", env: process.env });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function moveFileAtomic(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err && err.code === "EXDEV") {
      const tmp = `${dest}.tmp-${process.pid}`;
      fs.copyFileSync(src, tmp);
      fs.renameSync(tmp, dest);
      fs.unlinkSync(src);
    } else {
      throw err;
    }
  }
}

try {
  fs.rmSync(stagingDir, { recursive: true, force: true });

  const viteBin = path.join(webDir, "node_modules", ".bin", "vite");
  run(viteBin, ["build", "--outDir", stagingRel, "--emptyOutDir"], webDir);
  run(process.execPath, [gzipScript, stagingDir], repoRoot);

  fs.mkdirSync(distAssetsDir, { recursive: true });

  // 1. Publish all new /assets/* chunks first so nothing referenced by the new
  //    index.html can ever 404 even for a single millisecond.
  const now = new Date();
  const freshAssets = new Set();
  const stagingAssetsDir = path.join(stagingDir, "assets");
  if (fs.existsSync(stagingAssetsDir)) {
    for (const entry of fs.readdirSync(stagingAssetsDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      freshAssets.add(entry.name);
      const src = path.join(stagingAssetsDir, entry.name);
      const dest = path.join(distAssetsDir, entry.name);
      moveFileAtomic(src, dest);
      try {
        fs.utimesSync(dest, now, now);
      } catch {
        /* ignore mtime update failure */
      }
    }
  }

  // 2. Atomically replace top-level files (index.html, index.html.gz, icon.svg, etc.).
  const freshTopLevel = new Set(["assets"]);
  for (const entry of fs.readdirSync(stagingDir, { withFileTypes: true })) {
    if (entry.name === "assets") continue;
    freshTopLevel.add(entry.name);
    const src = path.join(stagingDir, entry.name);
    const dest = path.join(distDir, entry.name);
    if (entry.isFile()) {
      moveFileAtomic(src, dest);
    } else if (entry.isDirectory()) {
      fs.rmSync(dest, { recursive: true, force: true });
      fs.cpSync(src, dest, { recursive: true });
    }
  }

  // Remove obsolete top-level files from previous builds.
  for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
    if (!freshTopLevel.has(entry.name)) {
      fs.rmSync(path.join(distDir, entry.name), { recursive: true, force: true });
    }
  }

  // 3. Prune expired hashed assets while keeping recent previous builds alive
  //    for already-open desktop/browser windows.
  const cutoffMs = Date.now() - ASSET_RETENTION_MS;
  let keptStale = 0;
  let prunedStale = 0;
  for (const entry of fs.readdirSync(distAssetsDir, { withFileTypes: true })) {
    if (!entry.isFile() || freshAssets.has(entry.name)) continue;
    const full = path.join(distAssetsDir, entry.name);
    if (ASSET_RETENTION_MS <= 0) {
      fs.rmSync(full, { force: true });
      prunedStale += 1;
      continue;
    }
    try {
      const st = fs.statSync(full);
      if (st.mtimeMs < cutoffMs) {
        fs.rmSync(full, { force: true });
        prunedStale += 1;
      } else {
        keptStale += 1;
      }
    } catch {
      /* ignore race */
    }
  }
  if (keptStale > 0 || prunedStale > 0) {
    console.log(
      `[build-web] Published ${freshAssets.size} fresh assets (retained ${keptStale} recent, pruned ${prunedStale} expired)`,
    );
  }
} finally {
  fs.rmSync(stagingDir, { recursive: true, force: true });
}
