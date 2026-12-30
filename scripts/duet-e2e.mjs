#!/usr/bin/env node
// Zero-dependency headless Chrome CDP regression test suite for Duet.
// Run via: deck run e2e   (or: node scripts/duet-e2e.mjs)

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const DUET_URL = process.env.DUET_URL || "http://127.0.0.1:4321";
const CDP_PORT = Number(process.env.DUET_E2E_PORT || "9237");
const CHROME_CANDIDATES = [
  process.env.DUET_CHROME,
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "google-chrome-stable",
  "chromium",
].filter(Boolean);

function findChrome() {
  for (const c of CHROME_CANDIDATES) {
    if (c.startsWith("/") && fs.existsSync(c)) return c;
  }
  return CHROME_CANDIDATES[0] || "google-chrome-stable";
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForCdp(port, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {}
    await sleep(120);
  }
  throw new Error(`Headless Chrome CDP did not come up on port ${port}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (e) => reject(e));
      this.ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        } else if (msg.method) {
          const fns = this.listeners.get(msg.method) || [];
          for (const fn of fns) fn(msg.params);
        }
      });
    });
  }
  on(method, fn) {
    const arr = this.listeners.get(method) || [];
    arr.push(fn);
    this.listeners.set(method, arr);
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const res = await this.send("Runtime.evaluate", {
      expression: `(async () => { ${expr} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Eval error");
    }
    return res.result?.value;
  }
  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

function checkCssGuardrails() {
  const srcRoot = path.resolve(process.cwd(), "web/src");
  const cssFiles = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith(".css")) cssFiles.push(p);
    }
  };
  walk(srcRoot);
  const violations = [];
  for (const f of cssFiles) {
    const text = fs.readFileSync(f, "utf8");
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("/*") || trimmed.startsWith("*")) return;
      if (/\bbackdrop-filter\s*:/.test(line)) violations.push(`${path.relative(process.cwd(), f)}:${i + 1}: backdrop-filter`);
      if (/:has\(/.test(line)) violations.push(`${path.relative(process.cwd(), f)}:${i + 1}: :has()`);
      if (/transition\s*:\s*all\b/.test(line)) violations.push(`${path.relative(process.cwd(), f)}:${i + 1}: transition: all`);
    });
  }
  return { count: cssFiles.length, violations };
}

async function run() {
  const results = [];
  const record = (name, ok, detail = "") => {
    results.push({ name, ok, detail });
    const tag = ok ? "PASS" : "FAIL";
    console.log(`${tag}  ${name}${detail ? ` — ${detail}` : ""}`);
  };

  // 1. Static CSS guardrails
  const cssCheck = checkCssGuardrails();
  record(
    "css_guardrails",
    cssCheck.violations.length === 0,
    cssCheck.violations.length === 0
      ? `${cssCheck.count} CSS file(s), 0 violations`
      : cssCheck.violations.slice(0, 5).join("; "),
  );

  // 2. Live API health check
  let healthOk = false;
  let healthDetail = "";
  try {
    const r = await fetch(`${DUET_URL}/api/health`);
    const j = await r.json();
    healthOk = r.ok && j.service === "duet";
    healthDetail = `status=${r.status} service=${j.service || "?"}`;
  } catch (e) {
    healthDetail = String(e.message || e);
  }
  record("api_health", healthOk, healthDetail);
  if (!healthOk) {
    console.error(`Duet server is not reachable at ${DUET_URL}. Start duet.service first.`);
    process.exit(1);
  }

  // Launch isolated headless Chrome
  const userDataDir = `/tmp/duet-e2e-chrome-${process.pid}`;
  const chrome = spawn(
    findChrome(),
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      "--window-size=1440,900",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let cdp = null;
  try {
    const target = await waitForCdp(CDP_PORT);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const pageErrors = [];
    const consoleErrors = [];
    cdp.on("Runtime.exceptionThrown", (p) => {
      pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "exception");
    });
    cdp.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error") {
        consoleErrors.push((p.args || []).map((a) => a.value ?? a.description ?? "").join(" "));
      }
    });

    await cdp.send("Page.navigate", { url: DUET_URL });
    await sleep(1600);

    // 3. Initial mount & zero page errors
    const boot = await cdp.eval(`
      const nav = document.querySelector(".nav-surface, .chrome-bar");
      const stage = document.querySelector(".strip-stage, .ws-strip");
      const cols = document.querySelectorAll(".thread-col, .col-wrap, .strip-shell, .ws-strip");
      return { hasNav: !!nav, hasStage: !!stage, cols: cols.length, title: document.title };
    `);
    record(
      "boot_and_no_errors",
      boot.hasNav && boot.hasStage && pageErrors.length === 0 && consoleErrors.length === 0,
      `title="${boot.title}" pageErrors=${pageErrors.length} consoleErrors=${consoleErrors.length}`,
    );

    // 4. Local machine dropdown bounds (not clipped at top/bottom; skips when no remote hosts paired)
    const popCheck = await cdp.eval(`
      const btn = document.querySelector(".machine-pill");
      if (!btn) return { skipped: true, found: false };
      btn.click();
      await new Promise((r) => setTimeout(r, 150));
      const pop = document.querySelector(".machine-popover");
      const rect = pop ? pop.getBoundingClientRect() : null;
      btn.click();
      await new Promise((r) => setTimeout(r, 80));
      return {
        skipped: false,
        found: !!pop,
        top: rect ? Math.round(rect.top) : -1,
        left: rect ? Math.round(rect.left) : -1,
        bottom: rect ? Math.round(rect.bottom) : -1,
        vh: window.innerHeight,
      };
    `);
    const popOk = popCheck.skipped || (popCheck.found && popCheck.top >= 24 && popCheck.left >= 0 && popCheck.bottom <= popCheck.vh);
    record("machine_popover_bounds", popOk, JSON.stringify(popCheck));

    // 5. Command Palette (Ctrl+K) and Open Thread (Ctrl+O)
    const paletteCheck = await cdp.eval(`
      const fire = (key, ctrlKey = true) =>
        window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }));
      fire("k", true);
      await new Promise((r) => setTimeout(r, 140));
      const paletteOpen = !!document.querySelector(".palette-backdrop, .cmd-palette, .palette-input");
      fire("Escape", false);
      await new Promise((r) => setTimeout(r, 100));
      fire("o", true);
      await new Promise((r) => setTimeout(r, 140));
      const openThreadVisible = !!document.querySelector(".open-thread-modal, .palette-backdrop, .modal-backdrop");
      fire("Escape", false);
      await new Promise((r) => setTimeout(r, 100));
      return { paletteOpen, openThreadVisible };
    `);
    record("keyboard_palettes", paletteCheck.paletteOpen && paletteCheck.openThreadVisible, JSON.stringify(paletteCheck));

    // 6. Daylight Paper theme switch & light background check
    const themeCheck = await cdp.eval(`
      const root = document.documentElement;
      const orig = root.getAttribute("data-theme") || "";
      root.setAttribute("data-theme", "paper");
      await new Promise((r) => setTimeout(r, 100));
      const bg = getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/\\d+/g) || [0, 0, 0];
      const lum = (Number(m[0]) * 0.299 + Number(m[1]) * 0.587 + Number(m[2]) * 0.114) / 255;
      if (orig) root.setAttribute("data-theme", orig);
      else root.removeAttribute("data-theme");
      return { bg, lum: Number(lum.toFixed(2)) };
    `);
    record("daylight_paper_theme", themeCheck.lum > 0.7, JSON.stringify(themeCheck));

    // 7. HTML render iframe stability across live sync bursts (0 remounts / 0 scroll jumps)
    const htmlStability = await cdp.eval(`
      const iframes = Array.from(document.querySelectorAll(".html-render-frame"));
      if (iframes.length === 0) return { skipped: true, count: 0, removals: 0, srcdocChanges: 0 };
      let removals = 0;
      let srcdocChanges = 0;
      const mo = new MutationObserver((muts) => {
        for (const m of muts) {
          for (const n of m.removedNodes) {
            if (n instanceof Element && (n.matches?.(".html-render-frame") || n.querySelector?.(".html-render-frame"))) {
              removals++;
            }
          }
          if (m.type === "attributes" && m.attributeName === "srcdoc" && m.target instanceof Element && m.target.matches(".html-render-frame")) {
            srcdocChanges++;
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["srcdoc"] });
      await new Promise((r) => setTimeout(r, 1800));
      mo.disconnect();
      return { skipped: false, count: iframes.length, removals, srcdocChanges };
    `);
    record(
      "html_render_stability",
      htmlStability.removals === 0 && htmlStability.srcdocChanges === 0,
      JSON.stringify(htmlStability),
    );

    // 8. Open an existing thread from the Unified Navigator and verify full hydration with 0 runtime errors
    const errBefore = pageErrors.length;
    const threadHydrate = await cdp.eval(`
      if (!document.querySelector(".nav-surface.mode-pinned, .nav-surface.mode-peek")) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", code: "KeyB", ctrlKey: true, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 250));
      }
      const isRealThreadNavItem = (el) => {
        if (el.querySelector(".nav-kind-pill")) return false;
        const key = el.getAttribute("data-nav-item-key") || "";
        const paneId = key.includes("::") ? key.split("::").slice(1).join("::") : "";
        if (/^(draft|term|diff|files|preview|cu|pr|img)-/.test(paneId)) return false;
        const txt = (el.textContent || "").trim().toLowerCase();
        return txt.length > 0 && !txt.startsWith("new chat");
      };
      const firstHit = [...document.querySelectorAll(".nav-surface .nav-item")].find(isRealThreadNavItem);
      if (!firstHit) return { skipped: true };
      firstHit.click();
      await new Promise((r) => setTimeout(r, 1400));
      const hydratedPanes = [...document.querySelectorAll(".thread-pane")].filter((p) => !p.classList.contains("virtual-shell") && !p.classList.contains("draft-pane"));
      const turns = document.querySelectorAll(".turn-block, .turn-user-bubble, .turn-answer, .turn-group").length;
      return { skipped: false, hydratedCount: hydratedPanes.length, turns };
    `);
    const newErrs = pageErrors.length - errBefore;
    record(
      "thread_open_and_hydrate",
      newErrs === 0 && (threadHydrate.skipped || (threadHydrate.hydratedCount > 0 && threadHydrate.turns > 0)),
      JSON.stringify({ ...threadHydrate, newPageErrors: newErrs }),
    );

    // 9. Overview selection switches & scrolls to off-screen column + updates bottom minimap
    const ovSwitch = await cdp.eval(`
      for (let i = 0; i < 4; i++) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", code: "KeyN", altKey: true, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 120));
      }
      await new Promise((r) => setTimeout(r, 250));
      // Open Overview (Alt+O), pick slot 0
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", code: "KeyO", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 240));
      const slots1 = [...document.querySelectorAll(".nav-ov-row.is-active-ws .nav-ov-tile[data-ov-drop-col], .ov-ribbon.active .ov-window-slot")];
      slots1[0]?.click();
      await new Promise((r) => setTimeout(r, 350));
      // Open Overview again, pick the LAST off-screen slot
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", code: "KeyO", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 240));
      const slots2 = [...document.querySelectorAll(".nav-ov-row.is-active-ws .nav-ov-tile[data-ov-drop-col], .ov-ribbon.active .ov-window-slot")];
      const lastIdx = slots2.length - 1;
      slots2[lastIdx]?.click();
      await new Promise((r) => setTimeout(r, 400));
      const strip = document.querySelector(".ws-strip");
      const focusedCol = document.querySelector(".strip-col.focused");
      const sRect = strip?.getBoundingClientRect();
      const fRect = focusedCol?.getBoundingClientRect();
      const inView = !!(sRect && fRect && fRect.right > sRect.left + 80 && fRect.left < sRect.right - 80);
      const miniFocused = [...document.querySelectorAll(".floating-minimap .mini-bar")].findIndex((b) => b.classList.contains("focused"));
      return { lastIdx, stripScrollLeft: Math.round(strip?.scrollLeft ?? -1), inView, miniFocused };
    `);
    record(
      "overview_select_scrolls_and_updates_minimap",
      ovSwitch.inView && ovSwitch.miniFocused === ovSwitch.lastIdx && ovSwitch.stripScrollLeft > 0,
      JSON.stringify(ovSwitch),
    );

    // 10. Returning-user boot with populated localStorage (saved Home draft, project columns,
    //     parked thread, pinned Mission Rail) — catches TDZ init-order bugs & grid-height regressions
    const savedBootPageErrBefore = pageErrors.length;
    const savedBootConsoleErrBefore = consoleErrors.length;
    let sampleRuns = [];
    try {
      const r = await fetch(`${DUET_URL}/api/runs`);
      const j = await r.json();
      const runArr = Array.isArray(j) ? j : Array.isArray(j?.runs) ? j.runs : [];
      if (runArr.length > 0) sampleRuns = runArr.slice(0, 3);
    } catch {}
    const seededLayout = {
      workspaces: ["home", "dyn", "main"],
      activeWorkspace: "home",
      columnsByWs: {
        home: [{ id: "col-home-draft", runIds: ["draft-e2e-home"], activePane: 0, width: "wide" }],
        dyn: [
          {
            id: "col-dyn-1",
            runIds: [sampleRuns[0] ? sampleRuns[0].id : "draft-e2e-dyn"],
            activePane: 0,
            width: "half",
          },
        ],
        main: [
          {
            id: "col-main-1",
            runIds: ["draft-e2e-main"],
            activePane: 0,
            width: "half",
          },
        ],
      },
      focusedColByWs: {
        home: "col-home-draft",
        dyn: "col-dyn-1",
        main: "col-main-1",
      },
      minimizedThreadIds: sampleRuns[1] ? [sampleRuns[1].id] : [],
    };
    const seededDrafts = {
      "draft-e2e-home": {
        workflow: "quick",
        provider: "",
        model: "",
        effort: "",
        mode: "default",
        useWorktree: false,
        prompt: "",
        tags: [],
        cwd: "",
        launching: false,
      },
      "draft-e2e-dyn": {
        workflow: "quick",
        provider: "",
        model: "",
        effort: "",
        mode: "default",
        useWorktree: false,
        prompt: "",
        tags: [],
        cwd: "",
        launching: false,
      },
      "draft-e2e-main": {
        workflow: "quick",
        provider: "",
        model: "",
        effort: "",
        mode: "default",
        useWorktree: false,
        prompt: "",
        tags: [],
        cwd: "",
        launching: false,
      },
    };
    await cdp.eval(`
      localStorage.setItem("duet.strip.layout.v1", ${JSON.stringify(JSON.stringify(seededLayout))});
      localStorage.setItem("duet.strip.drafts.v1", ${JSON.stringify(JSON.stringify(seededDrafts))});
      localStorage.setItem("duet.ui.navPinned", "1");
      localStorage.setItem("duet.ui.vtabsPinned", "1");
    `);
    await cdp.send("Page.reload", { ignoreCache: true });
    await sleep(1800);

    const savedBoot = await cdp.eval(`
      const crashFallback = !!document.querySelector('[data-crash-fallback="1"]');
      const strip = document.querySelector(".ws-strip");
      const stripRect = strip?.getBoundingClientRect();
      const filterBar = document.querySelector(".home-repo-filter-bar");
      const filterBarHeight = filterBar ? Math.round(filterBar.getBoundingClientRect().height) : 0;
      const cols = document.querySelectorAll(".strip-col").length;
      const navPinnedMounted = Boolean(document.querySelector(".nav-surface.mode-pinned"));
      // Also step down one workspace row (Alt+J) to verify project-row hydration after saved-layout boot
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 700));
      const stripAfterSwitch = Math.round(document.querySelector(".ws-strip")?.getBoundingClientRect()?.height ?? 0);
      return {
        crashFallback,
        stripHeight: Math.round(stripRect?.height ?? 0),
        stripAfterSwitch,
        filterBarHeight,
        cols,
        navPinnedMounted,
      };
    `);
    const savedBootPageErrs = pageErrors.slice(savedBootPageErrBefore);
    const savedBootConsoleErrs = consoleErrors.slice(savedBootConsoleErrBefore);
    const savedBootOk =
      savedBootPageErrs.length === 0 &&
      savedBootConsoleErrs.length === 0 &&
      !savedBoot.crashFallback &&
      savedBoot.stripHeight >= 400 &&
      savedBoot.stripAfterSwitch >= 400 &&
      savedBoot.filterBarHeight <= 48 &&
      savedBoot.cols >= 1 &&
      savedBoot.navPinnedMounted;
    record(
      "saved_layout_boot",
      savedBootOk,
      JSON.stringify({
        ...savedBoot,
        newPageErrors: savedBootPageErrs.length,
        newConsoleErrors: savedBootConsoleErrs.length,
        ...(savedBootPageErrs.length > 0 ? { firstErr: savedBootPageErrs[0] } : {}),
      }),
    );

    // 11. Power-user UI + Permissions & Audit API coverage
    const powerPageErrBefore = pageErrors.length;
    const powerConsoleErrBefore = consoleErrors.length;
    let settingsHasPerms = false;
    let auditApiOk = false;
    try {
      const sRes = await fetch(`${DUET_URL}/api/settings`);
      const sJson = await sRes.json();
      settingsHasPerms =
        sRes.ok &&
        typeof sJson.permission_policy === "string" &&
        typeof sJson.dangerous_cmd_guard === "boolean";
      const aRes = await fetch(`${DUET_URL}/api/permissions/audit`);
      const aJson = await aRes.json();
      auditApiOk = aRes.ok && Array.isArray(aJson.entries) && Array.isArray(aJson.allowlists);
    } catch {}

    const powerUi = await cdp.eval(`
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      // Open Settings (Alt+,), switch to General -> Safety & Approvals sub-tab, and check PermissionsPanel & Audit Log drawer
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", code: "Comma", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 450));
      const generalTab = Array.from(document.querySelectorAll(".settings-nav-item, .settings-nav button, .settings-tabs button"))
        .find((el) => (el.textContent || "").trim().startsWith("General"));
      if (generalTab) {
        generalTab.click();
        await new Promise((r) => setTimeout(r, 200));
      }
      const safetySubTab = Array.from(document.querySelectorAll(".settings-scroll button"))
        .find((el) => (el.textContent || "").trim().includes("Safety"));
      if (safetySubTab) {
        safetySubTab.click();
        await new Promise((r) => setTimeout(r, 250));
      }
      const permProvCount = document.querySelectorAll(".perm-prov-row").length;
      const auditWrap = document.querySelector(".perm-audit-wrap .perm-prov-toggle");
      let auditDrawerOpened = false;
      if (auditWrap) {
        auditWrap.click();
        await new Promise((r) => setTimeout(r, 250));
        auditDrawerOpened = !!document.querySelector(".perm-audit-body");
      }
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 200));

      // Open Keyboard Shortcuts (Alt+/) — unified into Settings -> Keys tab
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", code: "Slash", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 350));
      const hasShortcutsView = Boolean(
        document.querySelector(".keybind-toolbar") && document.querySelectorAll(".keybind-group").length >= 1,
      );
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 200));

      // Right-click a workspace or column header to verify context menu opens & Escape closes it
      const ctxTarget = document.querySelector(".nav-ws-row, .strip-col .tp-head, .ws-dot-btn, .ws-rail-item, .vtabs-ws-row");
      let ctxOpened = false;
      let ctxClosed = false;
      if (ctxTarget) {
        const rect = ctxTarget.getBoundingClientRect();
        ctxTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: rect.left + 12, clientY: rect.top + 8 }));
        await new Promise((r) => setTimeout(r, 150));
        ctxOpened = !!document.querySelector(".duet-ctx-menu");
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 150));
        ctxClosed = !document.querySelector(".duet-ctx-menu");
      }

      // Check drag-resize handle presence on columns
      const hasResizeHandle = !!document.querySelector(".col-resize-handle");

      return {
        permProvCount,
        auditDrawerOpened,
        hasShortcutsView,
        ctxOpened,
        ctxClosed,
        hasResizeHandle,
      };
    `);
    const powerPageErrs = pageErrors.slice(powerPageErrBefore);
    const powerConsoleErrs = consoleErrors.slice(powerConsoleErrBefore);
    const powerOk =
      settingsHasPerms &&
      auditApiOk &&
      powerUi.permProvCount >= 1 &&
      powerUi.auditDrawerOpened &&
      powerUi.hasShortcutsView &&
      powerUi.ctxOpened &&
      powerUi.ctxClosed &&
      powerUi.hasResizeHandle &&
      powerPageErrs.length === 0 &&
      powerConsoleErrs.length === 0;
    record(
      "power_user_permissions_and_modals",
      powerOk,
      JSON.stringify({
        settingsHasPerms,
        auditApiOk,
        ...powerUi,
        newPageErrors: powerPageErrs.length,
        newConsoleErrors: powerConsoleErrs.length,
      }),
    );

    // 12. Git branches/stash API, spend budget, .duet.dcf config & DiffPane Branch drawer
    const v2ErrBefore = pageErrors.length;
    const v2ConsoleBefore = consoleErrors.length;
    let branchesApiOk = false;
    let budgetApiOk = false;
    let repoCfgApiOk = false;
    try {
      const bRes = await fetch(`${DUET_URL}/api/git/branches?dir=.`);
      const bJson = await bRes.json();
      branchesApiOk = bRes.ok && typeof bJson.current === "string" && Array.isArray(bJson.branches);
      const budRes = await fetch(`${DUET_URL}/api/budget/status`);
      const budJson = await budRes.json();
      budgetApiOk = budRes.ok && typeof budJson.today_usd === "string" && typeof budJson.over_daily === "boolean";
      const cfgRes = await fetch(`${DUET_URL}/api/projects/config?dir=.`);
      const cfgJson = await cfgRes.json();
      repoCfgApiOk = cfgRes.ok && typeof cfgJson.found === "boolean";
    } catch {}

    const v2Ui = await cdp.eval(`
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      // Verify Spend Guardrails box renders inside Settings -> General -> Safety & Approvals
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", code: "Comma", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 400));
      const genTab = Array.from(document.querySelectorAll(".settings-nav-item, .settings-nav button, .settings-tabs button"))
        .find((el) => (el.textContent || "").trim().startsWith("General"));
      if (genTab) {
        genTab.click();
        await new Promise((r) => setTimeout(r, 200));
      }
      const safetySubTab = Array.from(document.querySelectorAll(".settings-scroll button"))
        .find((el) => (el.textContent || "").trim().includes("Safety"));
      if (safetySubTab) {
        safetySubTab.click();
        await new Promise((r) => setTimeout(r, 250));
      }
      const hasBudgetBox = !!document.querySelector(".perm-budget-box");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 200));

      // Open Diff pane (Alt+D) and toggle Branches & Stash drawer via deduplicated header branch selector
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", code: "KeyD", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 500));
      const branchBtn =
        document.querySelector('.diff-pane .tp-header-left button[title*="Git branch"]') ||
        Array.from(document.querySelectorAll(".tp-actions button")).find((el) => (el.textContent || "").includes("Branch"));
      let branchDrawerOpened = false;
      if (branchBtn) {
        branchBtn.click();
        await new Promise((r) => setTimeout(r, 300));
        branchDrawerOpened = !!document.querySelector(".branch-drawer");
      }
      return { hasBudgetBox, branchDrawerOpened };
    `);
    const v2PageErrs = pageErrors.slice(v2ErrBefore);
    const v2ConsoleErrs = consoleErrors.slice(v2ConsoleBefore);
    const v2Ok =
      branchesApiOk &&
      budgetApiOk &&
      repoCfgApiOk &&
      v2Ui.hasBudgetBox &&
      v2Ui.branchDrawerOpened &&
      v2PageErrs.length === 0 &&
      v2ConsoleErrs.length === 0;
    record(
      "git_branches_budget_and_repo_config",
      v2Ok,
      JSON.stringify({
        branchesApiOk,
        budgetApiOk,
        repoCfgApiOk,
        ...v2Ui,
        newPageErrors: v2PageErrs.length,
        newConsoleErrors: v2ConsoleErrs.length,
      }),
    );

    // 13. Desktop pointer drag-and-drop in Workspace Overview (Wayland/WebKitGTK-safe pointer engine)
    const dndErrBefore = pageErrors.length;
    const dndConsoleBefore = consoleErrors.length;
    const dndResult = await cdp.eval(`
      // Open Workspace Overview (Alt+O)
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", code: "KeyO", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 350));

      // Prefer the seeded draft column so we never mutate real DB runs
      const srcSlot =
        document.querySelector('[data-ov-drop-col="col-home-draft"]') ||
        document.querySelector("[data-ov-drop-col]");
      const colId = srcSlot?.getAttribute("data-ov-drop-col") || "";
      const fromWs = srcSlot?.getAttribute("data-ov-drop-col-ws") || "";
      const ribbons = [...document.querySelectorAll("[data-ov-drop-ws]")];
      const dstRibbon = ribbons.find((el) => {
        const ws = el.getAttribute("data-ov-drop-ws") || "";
        return ws && ws !== fromWs;
      });
      const toWs = dstRibbon?.getAttribute("data-ov-drop-ws") || "";
      if (!srcSlot || !dstRibbon || !colId || !fromWs || !toWs) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        return { found: false, colId, fromWs, toWs };
      }

      srcSlot.scrollIntoView({ block: "center", inline: "center" });
      dstRibbon.scrollIntoView({ block: "center", inline: "center" });
      await new Promise((r) => setTimeout(r, 150));

      const sRect = srcSlot.getBoundingClientRect();
      const dRect = dstRibbon.getBoundingClientRect();
      const sx = Math.round(sRect.left + sRect.width / 2);
      const sy = Math.round(sRect.top + sRect.height / 2);
      const dx = Math.round(dRect.left + Math.min(180, dRect.width / 2));
      const dy = Math.round(dRect.top + dRect.height / 2);

      srcSlot.dispatchEvent(new PointerEvent("pointerdown", {
        pointerId: 1,
        button: 0,
        buttons: 1,
        clientX: sx,
        clientY: sy,
        bubbles: true,
        cancelable: true,
      }));
      window.dispatchEvent(new PointerEvent("pointermove", {
        pointerId: 1,
        button: 0,
        buttons: 1,
        clientX: sx + 12,
        clientY: sy + 12,
        bubbles: true,
        cancelable: true,
      }));
      window.dispatchEvent(new PointerEvent("pointermove", {
        pointerId: 1,
        button: 0,
        buttons: 1,
        clientX: dx,
        clientY: dy,
        bubbles: true,
        cancelable: true,
      }));
      await new Promise((r) => setTimeout(r, 150));

      const bodyDragging = document.body.classList.contains("is-pointer-dragging");
      const ghostEl = document.querySelector(".ptr-drag-ghost");
      const targetText = ghostEl?.querySelector(".ptr-drag-target")?.textContent?.trim() || "";

      window.dispatchEvent(new PointerEvent("pointerup", {
        pointerId: 1,
        button: 0,
        buttons: 0,
        clientX: dx,
        clientY: dy,
        bubbles: true,
        cancelable: true,
      }));
      await new Promise((r) => setTimeout(r, 250));

      const ghostCleared = !document.querySelector(".ptr-drag-ghost");
      const movedSlot = document.querySelector(\`[data-ov-drop-col="\${colId}"]\`);
      const afterWs = movedSlot?.getAttribute("data-ov-drop-col-ws") || "";

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 150));
      return {
        found: true,
        colId,
        fromWs,
        toWs,
        bodyDragging,
        hasGhost: !!ghostEl,
        targetText,
        ghostCleared,
        afterWs,
      };
    `);
    const dndPageErrs = pageErrors.slice(dndErrBefore);
    const dndConsoleErrs = consoleErrors.slice(dndConsoleBefore);
    const dndOk =
      dndResult.found &&
      dndResult.bodyDragging &&
      dndResult.hasGhost &&
      dndResult.targetText.length > 0 &&
      dndResult.ghostCleared &&
      dndResult.afterWs === dndResult.toWs &&
      dndPageErrs.length === 0 &&
      dndConsoleErrs.length === 0;
    record(
      "overview_pointer_drag_and_drop",
      dndOk,
      JSON.stringify({
        ...dndResult,
        newPageErrors: dndPageErrs.length,
        newConsoleErrors: dndConsoleErrs.length,
      }),
    );

    // 14. Live Terminal API: spawn, list, input, delta cursor read & clean shutdown
    // Run inside the authenticated browser page so the loopback HttpOnly duet_ui_session cookie is sent.
    const termApiRes = await cdp.eval(`
      let termId = "";
      let termListed = false;
      let termMatched = false;
      let termCursor = 0;
      let termIdleDeltaEmpty = false;
      let termErr = "";
      const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
      try {
        const createRes = await fetch("/api/terminals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cwd: ".", cols: 80, rows: 24 }),
        });
        const created = await createRes.json().catch(() => null);
        if (!createRes.ok || !created?.id) {
          termErr = "create status=" + createRes.status;
        } else {
          termId = created.id;
          const listRes = await fetch("/api/terminals");
          const listJson = await listRes.json();
          termListed = listRes.ok && Array.isArray(listJson) && listJson.some((t) => t.id === termId);

          const inRes = await fetch("/api/terminals/" + encodeURIComponent(termId) + "/input", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ data: "echo DUET_E2E_TERM_OK\\n" }),
          });
          if (!inRes.ok) {
            termErr = "input status=" + inRes.status;
          } else {
            let combined = "";
            let cursor = 0;
            const deadline = Date.now() + 4500;
            while (Date.now() < deadline) {
              const rd = await fetch("/api/terminals/" + encodeURIComponent(termId) + "/read?after=" + cursor + "&wait=800");
              if (!rd.ok) {
                termErr = "read status=" + rd.status;
                break;
              }
              const chunk = await rd.json();
              if (typeof chunk.cursor === "number" && chunk.cursor >= cursor) {
                cursor = chunk.cursor;
              }
              if (typeof chunk.data === "string" && chunk.data.length > 0) {
                combined += chunk.data;
              }
              if (combined.includes("DUET_E2E_TERM_OK")) {
                termMatched = true;
                break;
              }
            }
            termCursor = cursor;
            if (termMatched) {
              await waitMs(150);
              const drainRes = await fetch("/api/terminals/" + encodeURIComponent(termId) + "/read?after=" + cursor + "&wait=50");
              if (drainRes.ok) {
                const drainJson = await drainRes.json();
                if (typeof drainJson.cursor === "number" && drainJson.cursor >= cursor) {
                  cursor = drainJson.cursor;
                  termCursor = cursor;
                }
              }
              const rdIdle = await fetch("/api/terminals/" + encodeURIComponent(termId) + "/read?after=" + cursor + "&wait=80");
              if (rdIdle.ok) {
                const idleJson = await rdIdle.json();
                termIdleDeltaEmpty = idleJson.data === "" && idleJson.cursor === cursor;
              }
            }
          }
        }
      } catch (e) {
        termErr = String(e?.message || e);
      } finally {
        if (termId) {
          try {
            await fetch("/api/terminals/" + encodeURIComponent(termId), { method: "DELETE" });
          } catch {}
        }
      }
      return { termId, termListed, termMatched, termCursor, termIdleDeltaEmpty, termErr };
    `);
    record(
      "terminal_api_delta_cursor_streaming",
      Boolean(
        termApiRes?.termListed &&
          termApiRes?.termMatched &&
          termApiRes?.termCursor > 0 &&
          termApiRes?.termIdleDeltaEmpty &&
          !termApiRes?.termErr,
      ),
      JSON.stringify({
        termId: termApiRes?.termId || "",
        termListed: Boolean(termApiRes?.termListed),
        termMatched: Boolean(termApiRes?.termMatched),
        termCursor: termApiRes?.termCursor || 0,
        termIdleDeltaEmpty: Boolean(termApiRes?.termIdleDeltaEmpty),
        ...(termApiRes?.termErr ? { termErr: termApiRes.termErr } : {}),
      }),
    );

    // 14b. TerminalPane layout & resize stability: opening a terminal via Alt+T must fill its
    // flex slot (>= 300px wide, never collapsing to 16px / cols=2) and avoid ResizeObserver storms.
    let termUiWidth = 0;
    let termUiResizeCount = 0;
    let termUiErr = "";
    const termUiCreated = [];
    try {
      const beforeList = await fetch(`${DUET_URL}/api/terminals`).then((r) => r.json());
      await cdp.send("Network.enable");
      cdp.on("Network.requestWillBeSent", (p) => {
        if (p?.request?.url?.includes("/api/terminals/") && p.request.url.includes("/resize")) {
          termUiResizeCount++;
        }
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        modifiers: 1,
        key: "t",
        code: "KeyT",
        windowsVirtualKeyCode: 84,
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        modifiers: 1,
        key: "t",
        code: "KeyT",
        windowsVirtualKeyCode: 84,
      });
      await sleep(1400);
      termUiWidth = await cdp.eval(`
        const h = document.querySelector(".term-host");
        return h ? Math.round(h.getBoundingClientRect().width) : 0;
      `);
      const afterList = await fetch(`${DUET_URL}/api/terminals`).then((r) => r.json());
      for (const t of afterList) {
        if (!beforeList.some((b) => b.id === t.id)) termUiCreated.push(t.id);
      }
    } catch (e) {
      termUiErr = String(e?.message || e);
    } finally {
      for (const id of termUiCreated) {
        try {
          await cdp.eval(`await fetch("/api/terminals/" + encodeURIComponent(${JSON.stringify(id)}), { method: "DELETE" });`);
        } catch {}
      }
    }
    record(
      "terminal_pane_no_resize_collapse_storm",
      termUiWidth >= 300 && termUiResizeCount >= 1 && termUiResizeCount <= 3 && !termUiErr,
      JSON.stringify({ termUiWidth, termUiResizeCount, ...(termUiErr ? { termUiErr } : {}) }),
    );

    // 15. Upload API returns a real existing absolute path (no stale systemd $PWD bug)
    let uploadAbsOk = false;
    let uploadExistsOk = false;
    let uploadServeOk = false;
    let uploadPath = "";
    let uploadUrl = "";
    let uploadErr = "";
    try {
      const tinyPngB64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
      const upRes = await fetch(`${DUET_URL}/api/uploads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "e2e-upload-check.png", data_base64: tinyPngB64 }),
      });
      const upJson = await upRes.json();
      uploadPath = upJson?.path || "";
      uploadUrl = upJson?.url || "";
      uploadAbsOk = upRes.ok && uploadPath.startsWith("/") && uploadUrl.startsWith("/api/uploads/");
      uploadExistsOk = uploadAbsOk && fs.existsSync(uploadPath);
      if (uploadUrl) {
        const getRes = await fetch(`${DUET_URL}${uploadUrl}`);
        uploadServeOk = getRes.ok;
      }
    } catch (e) {
      uploadErr = String(e?.message || e);
    } finally {
      if (uploadPath && uploadPath.includes(".duet/uploads/") && fs.existsSync(uploadPath)) {
        try {
          fs.unlinkSync(uploadPath);
        } catch {}
      }
    }
    record(
      "upload_api_returns_existing_abs_path",
      uploadAbsOk && uploadExistsOk && uploadServeOk && !uploadErr,
      JSON.stringify({ uploadAbsOk, uploadExistsOk, uploadServeOk, uploadPath, ...(uploadErr ? { uploadErr } : {}) }),
    );

    // 16. Thread Info drawer (Alt+I + active header Info pill + Escape) and Unified Navigator rows
    const tiErrsBefore = pageErrors.length;
    const tiConsBefore = consoleErrors.length;
    const tiState = await cdp.eval(`
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (document.querySelector('.nav-surface.mode-overview')) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 200));
      }
      const findRealThreadPane = () =>
        document.querySelector('.ws-strip .thread-pane:not(.draft-pane):not(.terminal-pane):not(.diff-pane):not(.files-pane):not(.preview-pane):not(.cu-pane)');
      let activePane = findRealThreadPane();
      if (!activePane) {
        const navChat = [...document.querySelectorAll('.nav-item')].find((el) => {
          if (el.querySelector('.nav-kind-pill')) return false;
          const key = el.getAttribute('data-nav-item-key') || '';
          const paneId = key.includes('::') ? key.split('::').slice(1).join('::') : '';
          if (/^(draft|term|diff|files|preview|cu|pr|img)-/.test(paneId)) return false;
          const txt = (el.textContent || '').trim().toLowerCase();
          return txt.length > 0 && !txt.startsWith('new chat');
        });
        if (navChat) {
          navChat.click();
          await new Promise((r) => setTimeout(r, 500));
          activePane = findRealThreadPane();
        }
      }
      const noLegacyPrPill = !document.querySelector('.pr-header-pill');
      const navItems = document.querySelectorAll('.nav-surface .nav-item').length;
      if (!activePane) {
        return { skipped: true, noLegacyPrPill, navItems };
      }
      activePane.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      activePane.click();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      await new Promise((r) => setTimeout(r, 150));

      // Open Thread Info via Alt+I (idle threads intentionally hide .tp-info-pill until opened or pending action/subagent)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', code: 'KeyI', altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 350));
      const drawerAfterHotkey = document.querySelector('.thread-info-drawer');
      const openedViaHotkey = Boolean(drawerAfterHotkey);
      const headerInfoPill = document.querySelector('.ws-strip .tp-info-pill');
      const hasHeaderInfoPill = Boolean(headerInfoPill && (headerInfoPill.textContent || '').trim().startsWith('Info'));
      const drawerText = drawerAfterHotkey ? (drawerAfterHotkey.textContent || '') : '';
      const hasSections =
        drawerText.includes('Pull Requests') &&
        drawerText.includes('Side Chats') &&
        drawerText.includes('Subagents');
      const hasHotkeyKbd = Boolean(drawerAfterHotkey?.querySelector('.tinfo-kbd')?.textContent?.includes('Alt+I'));

      // Close via Escape
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 180));
      const closedAfterEsc = !document.querySelector('.thread-info-drawer');

      // Reopen via Alt+I and if a PR/subagent/side-chat row exists, verify clicking opens a column to the right
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', code: 'KeyI', altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 250));
      const colsBefore = document.querySelectorAll('.ws-strip .strip-col').length;
      const firstRow = document.querySelector('.thread-info-drawer .tinfo-row');
      let openedRight = null;
      if (firstRow) {
        firstRow.click();
        await new Promise((r) => setTimeout(r, 350));
        const colsAfter = document.querySelectorAll('.ws-strip .strip-col').length;
        openedRight = colsAfter >= colsBefore && !document.querySelector('.thread-info-drawer');
      } else {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 150));
      }

      return { skipped: false, hasHeaderInfoPill, noLegacyPrPill, hasSections, hasHotkeyKbd, closedAfterEsc, openedViaHotkey, openedRight, navItems };
    `);
    const tiNewPageErrs = pageErrors.length - tiErrsBefore;
    const tiNewConsErrs = consoleErrors.length - tiConsBefore;
    record(
      "thread_info_drawer_and_sidebar_children",
      Boolean(
        tiNewPageErrs === 0 &&
          tiNewConsErrs === 0 &&
          tiState?.noLegacyPrPill &&
          tiState?.navItems > 0 &&
          (tiState?.skipped ||
            (tiState?.hasHeaderInfoPill &&
              tiState?.hasSections &&
              tiState?.hasHotkeyKbd &&
              tiState?.closedAfterEsc &&
              tiState?.openedViaHotkey &&
              (tiState?.openedRight === null || tiState?.openedRight === true))),
      ),
      JSON.stringify({ ...tiState, newPageErrors: tiNewPageErrs, newConsoleErrors: tiNewConsErrs }),
    );

    // 18. Multi-workspace cycling keeps 3+ workspaces warm with zero DOM rebuild on return
    const wsErrBefore = pageErrors.length;
    const wsWarmCheck = await cdp.eval(`
      // Unpin/close sidebar if open from previous test
      if (document.querySelector(".nav-surface.mode-peek")) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 120));
      }
      // Step down 3 workspaces to warm them
      for (let i = 0; i < 3; i++) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", altKey: true, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 220));
      }
      const warmStrips = document.querySelectorAll(".ws-strip, .ws-strip-warm").length;
      const addedCounts = [];
      let maxFrameMs = 0;
      // Now step back up 3 workspaces and assert zero DOM remount storm
      for (let i = 0; i < 3; i++) {
        let added = 0;
        const mo = new MutationObserver((list) => {
          for (const m of list) added += m.addedNodes.length;
        });
        mo.observe(document.body, { childList: true, subtree: true });
        let lastT = performance.now();
        let rafId = 0;
        const tick = (t) => {
          const dt = t - lastT;
          if (dt > maxFrameMs) maxFrameMs = dt;
          lastT = t;
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", altKey: true, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 220));
        cancelAnimationFrame(rafId);
        mo.disconnect();
        addedCounts.push(added);
      }
      const maxAdded = Math.max(0, ...addedCounts);
      return { warmStrips, addedCounts, maxAdded, maxFrameMs: Number(maxFrameMs.toFixed(1)) };
    `);
    const wsNewErrs = pageErrors.length - wsErrBefore;
    record(
      "workspace_switch_warm_lru_no_remount_storm",
      Boolean(
        wsWarmCheck.warmStrips >= 3 &&
          wsWarmCheck.maxAdded <= 40 &&
          wsWarmCheck.maxFrameMs < 60 &&
          wsNewErrs === 0,
      ),
      JSON.stringify({ ...wsWarmCheck, newPageErrors: wsNewErrs }),
    );

    // 19. Motion regressions: 0 animations ticking in hidden warm strips, Overview keeps ThreadPane toolbars mounted, Zen Focus keeps .ws-strip-shell mounted
    const motionErrBefore = pageErrors.length;
    const motionCheck = await cdp.eval(`
      // Blur any terminal textarea so KB-3 readline pass-through does not eat Alt+F
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      const warmAnims = document.getAnimations().filter((a) => {
        const t = a.effect?.target;
        return a.playState === "running" && Boolean(t?.closest?.(".ws-strip-warm"));
      });
      const animsInWarm = warmAnims.length;
      const animNames = warmAnims.slice(0, 8).map((a) => (a.animationName || a.transitionProperty || a.constructor?.name) + ":" + (a.effect?.target?.className || a.effect?.target?.tagName));
      const actionsBeforeOv = document.querySelectorAll(".thread-pane .tp-actions").length;
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", code: "KeyO", altKey: true, bubbles: true, cancelable: true }));
      // Wait past overviewSettleTimer (225ms)
      await new Promise((r) => setTimeout(r, 320));
      const actionsDuringOv = document.querySelectorAll(".thread-pane .tp-actions").length;
      const stripSettledHidden = Boolean(document.querySelector(".strip-main-view.overview-settled"));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", code: "KeyO", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 300));

      // Ensure active workspace has a focused column before testing Alt+F Zen Focus
      if (!document.querySelector(".ws-strip .strip-col")) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", altKey: true, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 200));
      }
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      const shellEl = document.querySelector(".ws-strip-shell");
      const actionsBeforeZen = document.querySelectorAll(".thread-pane .tp-actions").length;
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", code: "KeyF", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 200));
      const shellKeptDuringZen = Boolean(shellEl && shellEl.isConnected && document.querySelector(".ws-strip-shell") === shellEl);
      const hasZenCol = Boolean(document.querySelector(".ws-strip-shell.zen-active .strip-col.zen-column"));
      const actionsDuringZen = document.querySelectorAll(".thread-pane .tp-actions").length;
      const zenInPlaceNoDup =
        !document.querySelector(".zen-stage") &&
        hasZenCol &&
        actionsDuringZen === actionsBeforeZen;
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", code: "KeyF", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 200));
      const shellSameAfterZen = Boolean(shellEl && shellEl.isConnected && document.querySelector(".ws-strip-shell") === shellEl);
      return { animsInWarm, animNames, actionsBeforeOv, actionsDuringOv, stripSettledHidden, shellKeptDuringZen, hasZenCol, actionsBeforeZen, actionsDuringZen, zenInPlaceNoDup, shellSameAfterZen };
    `);
    const motionNewErrs = pageErrors.length - motionErrBefore;
    record(
      "motion_warm_anim_pause_and_zero_teardown_overview_zen",
      Boolean(
        motionCheck.animsInWarm === 0 &&
          motionCheck.actionsBeforeOv === motionCheck.actionsDuringOv &&
          motionCheck.stripSettledHidden &&
          motionCheck.shellKeptDuringZen &&
          motionCheck.zenInPlaceNoDup &&
          motionCheck.shellSameAfterZen &&
          motionNewErrs === 0,
      ),
      JSON.stringify({ ...motionCheck, newPageErrors: motionNewErrs }),
    );

    // 20. Sending a half-width draft or side chat never duplicates the column to the right when SSE/refresh races ahead of POST /api/runs
    const dupErrBefore = pageErrors.length;
    const dupCheck = await cdp.eval(`
      // Pick active workspace with at least 1 real thread, or spawn a draft directly via Alt+N
      const origFetch = window.fetch.bind(window);
      const fakeRunId = "run-e2e-nodup-" + Date.now();
      let createCalled = false;
      let capturedWs = "main";
      let fakeRun = null;

      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : (input?.url || "");
        const method = (init?.method || (typeof input !== "string" ? input?.method : "GET") || "GET").toUpperCase();
        if (method === "POST" && url.includes("/api/runs") && !url.includes("/steer")) {
          createCalled = true;
          const body = JSON.parse(String(init?.body || "{}"));
          capturedWs = body.workspace || "main";
          const now = Date.now();
          fakeRun = {
            id: fakeRunId,
            workspace: capturedWs,
            workflow_name: body.workflow || "quick",
            title: "No-Dup E2E Thread",
            prompt: body.prompt || "hello",
            cwd: body.cwd || ".",
            status: "running",
            parent_run_id: body.parent_run_id || "",
            thread_kind: body.thread_kind || "main",
            archived: false,
            pinned: false,
            created_at: now,
            updated_at: now,
            started_at: now,
            finished_at: 0,
          };
          // Simulate backend broadcasting/syncing the new run BEFORE POST /api/runs resolves!
          window.dispatchEvent(new Event("focus"));
          await new Promise((r) => setTimeout(r, 80));
          return new Response(
            JSON.stringify({ run: fakeRun, steps: [], events: [], children: [], prompts: [] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (method === "GET" && /\\/api\\/runs(\\?|$)/.test(url) && fakeRun) {
          const resp = await origFetch(input, init);
          const data = await resp.json();
          const list = Array.isArray(data) ? [fakeRun, ...data] : data;
          return new Response(JSON.stringify(list), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (method === "GET" && url.includes("/api/runs/" + fakeRunId)) {
          return new Response(
            JSON.stringify({ run: fakeRun, steps: [], events: [], children: [], prompts: [] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return origFetch(input, init);
      };

      try {
        // Spawn a new draft column (Alt+N)
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", code: "KeyN", altKey: true, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 220));
        const draftPane = document.querySelector('.ws-strip .draft-pane');
        const draftTa = draftPane?.querySelector('textarea[data-draft-input]');
        const colsBefore = document.querySelectorAll('.ws-strip .strip-col').length;
        let colsAfter = -1;
        let matchingCols = -1;
        let btnDisabled = null;
        if (draftTa) {
          draftTa.focus();
          draftTa.value = "Verify no duplicate column on send";
          draftTa.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: "Verify no duplicate column on send", inputType: "insertText" }));
          await new Promise((r) => setTimeout(r, 100));
          const submitBtn = draftPane?.querySelector('button[type="submit"]');
          btnDisabled = submitBtn ? submitBtn.disabled : null;
          if (submitBtn && !submitBtn.disabled) {
            submitBtn.click();
          } else {
            draftTa.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
          }
          await new Promise((r) => setTimeout(r, 550));
          colsAfter = document.querySelectorAll('.ws-strip .strip-col').length;
          const saved = JSON.parse(localStorage.getItem("duet.strip.layout.v1") || "{}");
          const wsCols = saved?.columnsByWs?.[capturedWs] || [];
          matchingCols = wsCols.filter((c) => Array.isArray(c.runIds) && c.runIds.includes(fakeRunId)).length;
        }
        return { createCalled, hasDraftTa: Boolean(draftTa), btnDisabled, colsBefore, colsAfter, matchingCols };
      } finally {
        window.fetch = origFetch;
      }
    `);
    const dupNewErrs = pageErrors.length - dupErrBefore;
    record(
      "draft_and_side_chat_send_no_duplicate_column",
      Boolean(
        dupCheck.hasDraftTa &&
          dupCheck.createCalled &&
          dupCheck.colsAfter === dupCheck.colsBefore &&
          dupCheck.matchingCols === 1 &&
          dupNewErrs === 0,
      ),
      JSON.stringify({ ...dupCheck, newPageErrors: dupNewErrs }),
    );

    // 21. Unified Navigator: Ctrl+B pin toggle, All/Active/Waiting scope tabs + Alt+A, Footer buckets (Done) & Tools popover
    const navErrBefore = pageErrors.length;
    const navCheck = await cdp.eval(`
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      const ensurePinned = async () => {
        if (!document.querySelector(".nav-surface.mode-pinned")) {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", code: "KeyB", ctrlKey: true, bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 200));
        }
      };
      await ensurePinned();
      const pinned = Boolean(document.querySelector(".nav-surface.mode-pinned"));
      const scopeBtns = [...document.querySelectorAll(".nav-scope-btn")];
      const hasScopes = scopeBtns.length >= 2;

      // Toggle Active scope via Alt+A
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 150));
      const activeScopeOn = Boolean(document.querySelector(".nav-scope-btn.active")?.textContent?.includes("Active"));

      // Toggle back to All
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 150));
      const allScopeRestored = Boolean(document.querySelector(".nav-scope-btn.active")?.textContent?.includes("All"));

      // Open Done bucket then return to Workspaces
      const doneBtn = [...document.querySelectorAll(".nav-foot-btn")].find((b) => {
        const t = (b.textContent || "").trim();
        return t.includes("Done") || t.includes("Settled");
      });
      let bucketOpened = false;
      if (doneBtn) {
        doneBtn.click();
        await new Promise((r) => setTimeout(r, 150));
        bucketOpened = Boolean(document.querySelector(".nav-bucket-view"));
        document.querySelector(".nav-bucket-back")?.click();
        await new Promise((r) => setTimeout(r, 120));
      }

      // Open Tools popover and close via Escape
      const toolsBtn = [...document.querySelectorAll(".nav-foot-btn")].find((b) => (b.textContent || "").includes("Tools"));
      let toolsOpened = false;
      let toolsClosedOnEsc = false;
      if (toolsBtn) {
        toolsBtn.click();
        await new Promise((r) => setTimeout(r, 150));
        toolsOpened = Boolean(document.querySelector(".nav-tools-popover"));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 150));
        toolsClosedOnEsc = !document.querySelector(".nav-tools-popover");
      }

      return { pinned, hasScopes, activeScopeOn, allScopeRestored, bucketOpened, toolsOpened, toolsClosedOnEsc };
    `);
    const navNewErrs = pageErrors.length - navErrBefore;
    record(
      "nav_pin_scope_and_footer_buckets",
      Boolean(
        navCheck.pinned &&
          navCheck.hasScopes &&
          navCheck.activeScopeOn &&
          navCheck.allScopeRestored &&
          navCheck.bucketOpened &&
          navCheck.toolsOpened &&
          navCheck.toolsClosedOnEsc &&
          navNewErrs === 0,
      ),
      JSON.stringify({ ...navCheck, newPageErrors: navNewErrs }),
    );

    // 22. Expanded Spatial Overview: / search focus, Alt+M density toggle, + Add workspace, and Esc stack
    const ovPowErrBefore = pageErrors.length;
    const ovPowCheck = await cdp.eval(`
      if (!document.querySelector(".nav-surface.mode-overview")) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", code: "KeyO", altKey: true, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 250));
      }
      const inOv = Boolean(document.querySelector(".nav-surface.mode-overview"));
      const hasAddWs = Boolean(document.querySelector(".nav-ov-add-ws"));

      // Toggle density with Alt+M
      const beforeCompact = Boolean(document.querySelector(".nav-ov-tiles.is-compact"));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", code: "KeyM", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 150));
      const afterCompact = Boolean(document.querySelector(".nav-ov-tiles.is-compact"));
      const densityToggled = beforeCompact !== afterCompact;
      // Restore density
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", code: "KeyM", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 120));

      // Press '/' to focus Overview search input
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", code: "Slash", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 120));
      const searchFocused = document.activeElement?.classList?.contains("nav-ov-search-input") || false;

      // Staged Esc: 1st Escape exits '/' search back to Overview Normal mode; 2nd Escape closes Overview
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 160));
      const searchBlurredOnEsc =
        !document.activeElement?.classList?.contains("nav-ov-search-input") &&
        Boolean(document.querySelector(".nav-surface.mode-overview"));

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 200));
      const closedOnEsc = !document.querySelector(".nav-surface.mode-overview");

      return { inOv, hasAddWs, densityToggled, searchFocused, searchBlurredOnEsc, closedOnEsc };
    `);
    const ovPowNewErrs = pageErrors.length - ovPowErrBefore;
    record(
      "overview_search_density_and_add_ws",
      Boolean(
        ovPowCheck.inOv &&
          ovPowCheck.hasAddWs &&
          ovPowCheck.densityToggled &&
          ovPowCheck.searchFocused &&
          ovPowCheck.searchBlurredOnEsc &&
          ovPowCheck.closedOnEsc &&
          ovPowNewErrs === 0,
      ),
      JSON.stringify({ ...ovPowCheck, newPageErrors: ovPowNewErrs }),
    );

    // 23. Verify shimmer-text & shimmer-text-soft are visible (never transparent/invisible) with active shimmer animation
    const shimmerCheck = await cdp.eval(`
      const probe = document.createElement("div");
      probe.style.position = "fixed";
      probe.style.top = "8px";
      probe.style.left = "8px";
      probe.innerHTML = '<span class="shimmer-text">Thinking…</span><span class="shimmer-text-soft">Reading files…</span>';
      document.body.appendChild(probe);
      const primary = getComputedStyle(probe.children[0]);
      const soft = getComputedStyle(probe.children[1]);
      const isVisibleStyle = (cs) => {
        const hasGrad = cs.backgroundImage?.startsWith("linear-gradient(");
        const fill = cs.webkitTextFillColor || cs.color || "";
        const fillTransparent = fill === "rgba(0, 0, 0, 0)" || fill === "transparent";
        const op = Number.parseFloat(cs.opacity || "1");
        return op > 0 && (!fillTransparent || hasGrad);
      };
      const res = {
        primaryVisible: isVisibleStyle(primary),
        primaryColor: primary.color,
        primaryBgImg: primary.backgroundImage,
        primaryAnim: primary.animationName,
        primaryDur: primary.animationDuration,
        softVisible: isVisibleStyle(soft),
        softColor: soft.color,
        softBgImg: soft.backgroundImage,
        softAnim: soft.animationName,
        softDur: soft.animationDuration,
      };
      probe.remove();
      return res;
    `);
    record(
      "shimmer_text_gradient_visible",
      Boolean(
        shimmerCheck.primaryVisible &&
          shimmerCheck.softVisible &&
          (shimmerCheck.primaryAnim === "thinkShimmer" || shimmerCheck.primaryAnim === "t3TextSweep") &&
          (shimmerCheck.softAnim === "thinkShimmer" || shimmerCheck.softAnim === "t3TextSweep"),
      ),
      JSON.stringify(shimmerCheck),
    );

    // 24. Desktop thread inline rename: header dblclick + Escape cancel + F2 rename + Enter commit + restore
    const renameErrBefore = pageErrors.length;
    const renameCheck = await cdp.eval(`
      // Ensure Overview is closed (up to 2 Escapes in case Overview search input was focused)
      for (let i = 0; i < 3 && document.querySelector(".nav-surface.mode-overview"); i++) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 150));
      }
      const findRealThreadPane = () =>
        [...document.querySelectorAll(".ws-strip .thread-pane.focused"), ...document.querySelectorAll(".ws-strip .thread-pane")].find(
          (el) => el.querySelector(".tp-title")?.getAttribute("title")?.includes("rename"),
        ) || null;
      let pane = findRealThreadPane();
      if (!pane) {
        const navRow = [...document.querySelectorAll(".nav-item")].find((el) => {
          if (el.querySelector(".nav-kind-pill")) return false;
          const key = el.getAttribute("data-nav-item-key") || "";
          const paneId = key.includes("::") ? key.split("::").slice(1).join("::") : "";
          if (/^(draft|term|diff|files|preview|cu|pr|img)-/.test(paneId)) return false;
          const txt = (el.textContent || "").trim().toLowerCase();
          return txt.length > 0 && !txt.startsWith("new chat");
        });
        if (navRow) {
          navRow.click();
          await new Promise((r) => setTimeout(r, 400));
          pane = findRealThreadPane();
        }
      }
      if (!pane) return { skipped: true };
      // Ensure this thread pane is the focused column
      if (!pane.classList.contains("focused")) {
        pane.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        pane.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      const titleEl = pane.querySelector(".tp-title");
      if (!titleEl) return { skipped: true };

      const origTitle = (titleEl.textContent || "").trim();

      // 1) Double-click header title -> input appears & focuses -> Escape cancels without committing
      titleEl.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 120));
      const input1 = pane.querySelector(".tp-title-input");
      const focusedOnDbl = Boolean(input1 && document.activeElement === input1);
      if (input1) {
        input1.value = origTitle + " CANCELLED";
        input1.dispatchEvent(new Event("input", { bubbles: true }));
        input1.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 120));
      }
      const closedOnEsc = !pane.querySelector(".tp-title-input");
      const titleAfterEsc = (pane.querySelector(".tp-title")?.textContent || "").trim();
      const escPreserved = titleAfterEsc === origTitle;

      // 2) Blur active element, press F2 -> input appears & focuses -> Enter commits -> then restore original
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", code: "F2", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 150));
      const input2 = pane.querySelector(".tp-title-input");
      const focusedOnF2 = Boolean(input2 && document.activeElement === input2);
      const renamedVal = origTitle + " [e2e]";
      if (input2) {
        input2.value = renamedVal;
        input2.dispatchEvent(new Event("input", { bubbles: true }));
        input2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 260));
      }
      const titleAfterCommit = (pane.querySelector(".tp-title")?.textContent || "").trim();
      const committed = titleAfterCommit === renamedVal;

      // Restore original title cleanly so we leave user data untouched
      if (committed) {
        const restoreEl = pane.querySelector(".tp-title");
        restoreEl?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 120));
        const input3 = pane.querySelector(".tp-title-input");
        if (input3) {
          input3.value = origTitle;
          input3.dispatchEvent(new Event("input", { bubbles: true }));
          input3.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 200));
        }
      }

      return { skipped: false, focusedOnDbl, closedOnEsc, escPreserved, focusedOnF2, committed };
    `);
    const renameNewErrs = pageErrors.length - renameErrBefore;
    record(
      "desktop_thread_inline_rename",
      Boolean(
        renameNewErrs === 0 &&
          (renameCheck.skipped ||
            (renameCheck.focusedOnDbl &&
              renameCheck.closedOnEsc &&
              renameCheck.escPreserved &&
              renameCheck.focusedOnF2 &&
              renameCheck.committed)),
      ),
      JSON.stringify({ ...renameCheck, newPageErrors: renameNewErrs }),
    );

    // 25. Board Mode live Kanban card reactivity & side-peek terminal open/reopen
    const boardErrBefore = pageErrors.length;
    const boardCheck = await cdp.eval(`
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      for (let i = 0; i < 3 && document.querySelector(".nav-surface.mode-overview"); i++) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 150));
      }
      // Navigate to Home (Alt+0)
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "0", code: "Digit0", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 300));
      if (!document.querySelector(".kb-root")) {
        const modePill = [...document.querySelectorAll(".nav-home-scope-pill")].find(
          (b) => (b.textContent || "").trim() === "Strip",
        );
        if (modePill) {
          modePill.click();
          await new Promise((r) => setTimeout(r, 300));
        } else {
          // Open Command Palette to toggle Home View Mode if nav drawer is unpinned
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 200));
          const palItem = [...document.querySelectorAll(".palette-item")].find((el) =>
            (el.textContent || "").toLowerCase().includes("board"),
          );
          if (palItem) {
            palItem.click();
            await new Promise((r) => setTimeout(r, 300));
          } else {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          }
        }
      }
      const board = document.querySelector(".kb-root");
      if (!board) return { skipped: true };

      // Pick a real run card on the board and verify in-place title reactivity via SSE/API
      const card = [...board.querySelectorAll(".kb-card[data-kb-card-id]")].find((el) => {
        const id = el.getAttribute("data-kb-card-id") || "";
        return id && !id.startsWith("draft:") && !id.startsWith("pr:");
      });
      let liveRenameOk = true;
      let updatedTitleSeen = "";
      if (card) {
        const runId = card.getAttribute("data-kb-card-id");
        const titleEl = card.querySelector(".kb-card-title");
        const origTitle = (titleEl?.textContent || "").trim();
        const probeTitle = origTitle + " [kb-live]";
        const r1 = await fetch(\`/api/runs/\${encodeURIComponent(runId)}/meta\`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: probeTitle, set_title: true }),
        });
        await new Promise((r) => setTimeout(r, 450));
        const updatedEl = board.querySelector(\`.kb-card[data-kb-card-id="\${CSS.escape(runId)}"] .kb-card-title\`);
        updatedTitleSeen = (updatedEl?.textContent || "").trim();
        liveRenameOk = r1.ok && updatedTitleSeen === probeTitle;
        // Restore original title
        await fetch(\`/api/runs/\${encodeURIComponent(runId)}/meta\`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: origTitle, set_title: true }),
        });
        await new Promise((r) => setTimeout(r, 250));
        // Open side-peek on this card
        card.click();
        await new Promise((r) => setTimeout(r, 300));
      }

      // Open side-peek terminal via Alt+T, verify xterm mounts, close and reopen cleanly
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", code: "KeyT", altKey: true, bubbles: true, cancelable: true }));
      let termMounted1 = false;
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 150));
        if (document.querySelector(".kb-peek-drawer.is-open .xterm-screen")) {
          termMounted1 = true;
          break;
        }
      }
      const closePeekBtn = document.querySelector('.kb-peek-drawer button[title="Close peek (Esc)"]');
      if (closePeekBtn) closePeekBtn.click();
      await new Promise((r) => setTimeout(r, 350));
      if (card) {
        card.click();
        await new Promise((r) => setTimeout(r, 300));
      }
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", code: "KeyT", altKey: true, bubbles: true, cancelable: true }));
      let termMounted2 = false;
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 150));
        if (document.querySelector(".kb-peek-drawer.is-open .xterm-screen")) {
          termMounted2 = true;
          break;
        }
      }
      const closePeekBtn2 = document.querySelector('.kb-peek-drawer button[title="Close peek (Esc)"]');
      if (closePeekBtn2) closePeekBtn2.click();
      await new Promise((r) => setTimeout(r, 200));
      return { skipped: false, hasCard: Boolean(card), liveRenameOk, updatedTitleSeen, termMounted1, termMounted2 };
    `);
    const boardNewErrs = pageErrors.length - boardErrBefore;
    record(
      "board_live_card_reactivity_and_side_terminal",
      Boolean(
        boardNewErrs === 0 &&
          (boardCheck.skipped || (boardCheck.liveRenameOk && boardCheck.termMounted1 && boardCheck.termMounted2)),
      ),
      JSON.stringify({ ...boardCheck, newPageErrors: boardNewErrs }),
    );
  } finally {
    cdp?.close();
    try {
      chrome.kill("SIGKILL");
    } catch {}
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nE2E summary: ${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error("E2E runner failed:", err);
  process.exit(1);
});
