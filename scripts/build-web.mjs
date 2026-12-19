#!/usr/bin/env node
// Atomic web build that prevents stale-chunk 404s ("Importing a module script failed")
// in already-open duet-desktop / browser windows while web/dist is rebuilt.
//
// 1. Builds into web/node_modules/.duet-dist-staging (same filesystem, gitignored).
// 2. Precompresses staging assets (.br + .gz) via scripts/gzip-web-dist.mjs.
// 3. Publishes new /assets/* BEFORE atomically swapping top-level files and index.html.
// 4. Unlinks old compressed siblings (.br/.gz) before renaming index.html, then publishes
//    the new compressed siblings so compressed/uncompressed responses never mismatch.
// 5. Retains at most 1 previous generation of hashed /assets/* chunks locally
//    (CI / DUET_CLEAN_DIST=1 prunes all previous generations).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const webDir = path.join(repoRoot, "web");
const distDir = path.join(webDir, "dist");
const distAssetsDir = path.join(distDir, "assets");
const stagingRel = path.join("node_modules", `.duet-dist-staging-${process.pid}`);
const stagingDir = path.join(webDir, stagingRel);
const prevGenManifestPath = path.join(webDir, "node_modules", ".duet-last-assets.json");
const gzipScript = path.join(__dirname, "gzip-web-dist.mjs");

const cleanOnly =
  process.env.DUET_CLEAN_DIST === "1" ||
  process.env.CI === "1" ||
  process.env.CI === "true";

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

function swapDirAtomic(src, dest) {
  const parent = path.dirname(dest);
  fs.mkdirSync(parent, { recursive: true });
  const newTmp = `${dest}.new-${process.pid}`;
  const oldTmp = `${dest}.old-${process.pid}`;
  fs.rmSync(newTmp, { recursive: true, force: true });
  fs.rmSync(oldTmp, { recursive: true, force: true });
  try {
    fs.renameSync(src, newTmp);
  } catch (err) {
    if (err && err.code === "EXDEV") {
      fs.cpSync(src, newTmp, { recursive: true });
      fs.rmSync(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
  const hadDest = fs.existsSync(dest);
  if (hadDest) {
    fs.renameSync(dest, oldTmp);
  }
  try {
    fs.renameSync(newTmp, dest);
  } catch (err) {
    if (hadDest && !fs.existsSync(dest) && fs.existsSync(oldTmp)) {
      try {
        fs.renameSync(oldTmp, dest);
      } catch {
        /* ignore rollback failure */
      }
    }
    throw err;
  }
  if (hadDest) {
    fs.rmSync(oldTmp, { recursive: true, force: true });
  }
}

function loadPreviousGenerationAssets() {
  if (cleanOnly) return new Set();
  try {
    const raw = fs.readFileSync(prevGenManifestPath, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item) => typeof item === "string" && item.length > 0));
    }
  } catch {
    /* no previous manifest yet */
  }
  return new Set();
}

function saveCurrentGenerationAssets(assetNames) {
  const tmp = `${prevGenManifestPath}.tmp-${process.pid}`;
  fs.mkdirSync(path.dirname(prevGenManifestPath), { recursive: true });
  fs.writeFileSync(tmp, `${JSON.stringify(Array.from(assetNames).sort())}\n`);
  fs.renameSync(tmp, prevGenManifestPath);
}

function publishBaseFileWithCompressed(baseName, stagingSet) {
  const brName = `${baseName}.br`;
  const gzName = `${baseName}.gz`;
  // 1. Remove stale compressed variants first so readers fall back to uncompressed
  //    during the swap rather than serving mismatched compressed vs uncompressed content.
  fs.rmSync(path.join(distDir, brName), { force: true });
  fs.rmSync(path.join(distDir, gzName), { force: true });
  // 2. Atomically publish the base file.
  if (stagingSet.has(baseName)) {
    moveFileAtomic(path.join(stagingDir, baseName), path.join(distDir, baseName));
  }
  // 3. Publish the matching compressed siblings.
  if (stagingSet.has(gzName)) {
    moveFileAtomic(path.join(stagingDir, gzName), path.join(distDir, gzName));
  }
  if (stagingSet.has(brName)) {
    moveFileAtomic(path.join(stagingDir, brName), path.join(distDir, brName));
  }
}

try {
  fs.rmSync(stagingDir, { recursive: true, force: true });

  const viteBin = path.join(webDir, "node_modules", ".bin", "vite");
  run(viteBin, ["build", "--outDir", stagingRel, "--emptyOutDir"], webDir);
  run(process.execPath, [gzipScript, stagingDir], repoRoot);

  const prevGenAssets = loadPreviousGenerationAssets();
  fs.mkdirSync(distAssetsDir, { recursive: true });

  // 1. Publish all new /assets/* chunks first so nothing referenced by the new
  //    index.html can ever 404 even for a single millisecond.
  const freshAssets = new Set();
  const stagingAssetsDir = path.join(stagingDir, "assets");
  if (fs.existsSync(stagingAssetsDir)) {
    for (const entry of fs.readdirSync(stagingAssetsDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      freshAssets.add(entry.name);
      const src = path.join(stagingAssetsDir, entry.name);
      const dest = path.join(distAssetsDir, entry.name);
      moveFileAtomic(src, dest);
    }
  }

  // 2. Publish top-level directories and files, saving index.html (+ .gz/.br) for last
  //    so no client sees the new HTML before all supporting top-level files are live.
  const stagingTopEntries = fs.readdirSync(stagingDir, { withFileTypes: true });
  const freshTopLevel = new Set(["assets"]);
  const stagingFileNames = new Set();
  const stagingDirNames = [];
  for (const entry of stagingTopEntries) {
    if (entry.name === "assets") continue;
    freshTopLevel.add(entry.name);
    if (entry.isFile()) {
      stagingFileNames.add(entry.name);
    } else if (entry.isDirectory()) {
      stagingDirNames.push(entry.name);
    }
  }

  for (const dirName of stagingDirNames) {
    swapDirAtomic(path.join(stagingDir, dirName), path.join(distDir, dirName));
  }

  const handledTopFiles = new Set(["index.html", "index.html.gz", "index.html.br"]);
  for (const fileName of stagingFileNames) {
    if (handledTopFiles.has(fileName)) continue;
    if (fileName.endsWith(".gz") || fileName.endsWith(".br")) {
      const base = fileName.slice(0, -3);
      if (stagingFileNames.has(base)) continue;
    }
    publishBaseFileWithCompressed(fileName, stagingFileNames);
  }

  if (stagingFileNames.has("index.html")) {
    publishBaseFileWithCompressed("index.html", stagingFileNames);
  }

  // Remove obsolete top-level files/dirs from previous builds.
  for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
    if (!freshTopLevel.has(entry.name)) {
      fs.rmSync(path.join(distDir, entry.name), { recursive: true, force: true });
    }
  }

  // 3. Retain at most 1 previous generation of hashed assets (or 0 in clean/CI mode)
  //    so already-open desktop/browser windows can still lazy-import previous chunks
  //    without unbounded disk growth.
  let keptPrev = 0;
  let prunedStale = 0;
  for (const entry of fs.readdirSync(distAssetsDir, { withFileTypes: true })) {
    if (!entry.isFile() || freshAssets.has(entry.name)) continue;
    if (!cleanOnly && prevGenAssets.has(entry.name)) {
      keptPrev += 1;
      continue;
    }
    fs.rmSync(path.join(distAssetsDir, entry.name), { force: true });
    prunedStale += 1;
  }

  saveCurrentGenerationAssets(freshAssets);

  if (keptPrev > 0 || prunedStale > 0) {
    console.log(
      `[build-web] Published ${freshAssets.size} fresh assets (retained ${keptPrev} from 1 previous generation, pruned ${prunedStale} older)`,
    );
  }
} finally {
  fs.rmSync(stagingDir, { recursive: true, force: true });
}
