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
      const topbar = document.querySelector(".chrome-bar");
      const cols = document.querySelectorAll(".thread-col, .col-wrap, .strip-shell, .niri-strip");
      return { hasTopbar: !!topbar, cols: cols.length, title: document.title };
    `);
    record(
      "boot_and_no_errors",
      boot.hasTopbar && pageErrors.length === 0 && consoleErrors.length === 0,
      `title="${boot.title}" pageErrors=${pageErrors.length} consoleErrors=${consoleErrors.length}`,
    );

    // 4. Local machine dropdown bounds (not clipped at top/bottom)
    const popCheck = await cdp.eval(`
      const btn = document.querySelector(".machine-pill");
      if (!btn) return { found: false };
      btn.click();
      await new Promise((r) => setTimeout(r, 150));
      const pop = document.querySelector(".machine-popover");
      const rect = pop ? pop.getBoundingClientRect() : null;
      btn.click();
      await new Promise((r) => setTimeout(r, 80));
      return {
        found: !!pop,
        top: rect ? Math.round(rect.top) : -1,
        left: rect ? Math.round(rect.left) : -1,
        bottom: rect ? Math.round(rect.bottom) : -1,
        vh: window.innerHeight,
      };
    `);
    const popOk = popCheck.found && popCheck.top >= 24 && popCheck.left >= 0 && popCheck.bottom <= popCheck.vh;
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

    // 8. Open an existing thread from Vertical Tabs and verify full hydration with 0 runtime errors
    const errBefore = pageErrors.length;
    const threadHydrate = await cdp.eval(`
      const vtabBtn = [...document.querySelectorAll("header button")].find((b) => (b.textContent || "").includes("Working"));
      if (!vtabBtn) return { skipped: true };
      vtabBtn.click();
      await new Promise((r) => setTimeout(r, 250));
      const firstHit = document.querySelector(".vtab-hit");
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
      const newBtn = [...document.querySelectorAll("header button")].find((b) => (b.textContent || "").trim().includes("New"));
      for (let i = 0; i < 4; i++) { newBtn?.click(); await new Promise((r) => setTimeout(r, 100)); }
      await new Promise((r) => setTimeout(r, 250));
      // Open Overview, pick slot 0
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 220));
      const slots1 = [...document.querySelectorAll(".ov-ribbon.active .ov-window-slot")];
      slots1[0]?.click();
      await new Promise((r) => setTimeout(r, 350));
      // Open Overview again, pick the LAST off-screen slot
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 220));
      const slots2 = [...document.querySelectorAll(".ov-ribbon.active .ov-window-slot")];
      const lastIdx = slots2.length - 1;
      slots2[lastIdx]?.click();
      await new Promise((r) => setTimeout(r, 400));
      const strip = document.querySelector(".niri-strip");
      const focusedCol = document.querySelector(".niri-col.focused");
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
      if (Array.isArray(j.runs)) sampleRuns = j.runs.slice(0, 3);
    } catch {}
    const seededLayout = {
      workspaces: ["home", "dyn", "main"],
      activeWorkspace: "home",
      columnsByWs: {
        home: [{ id: "col-home-draft", runIds: ["draft-e2e-home"], activePane: 0, width: "wide" }],
        dyn: sampleRuns[0]
          ? [{ id: "col-dyn-1", runIds: [sampleRuns[0].id], activePane: 0, width: "half" }]
          : [],
      },
      focusedColByWs: {
        home: "col-home-draft",
        ...(sampleRuns[0] ? { dyn: "col-dyn-1" } : {}),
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
    };
    await cdp.eval(`
      localStorage.setItem("duet.niri.layout.v1", ${JSON.stringify(JSON.stringify(seededLayout))});
      localStorage.setItem("duet.niri.drafts.v1", ${JSON.stringify(JSON.stringify(seededDrafts))});
      localStorage.setItem("duet.ui.vtabsPinned", "1");
    `);
    await cdp.send("Page.reload", { ignoreCache: true });
    await sleep(1800);

    const savedBoot = await cdp.eval(`
      const crashFallback = !!document.querySelector('[data-crash-fallback="1"]');
      const strip = document.querySelector(".niri-strip");
      const stripRect = strip?.getBoundingClientRect();
      const filterBar = document.querySelector(".home-repo-filter-bar");
      const filterBarHeight = filterBar ? Math.round(filterBar.getBoundingClientRect().height) : 0;
      const cols = document.querySelectorAll(".niri-col").length;
      const activeRailTab = document.querySelector(".vtabs-sidebar .seg-btn.active")?.textContent?.trim() || "";
      // Also step down one workspace row (Alt+J) to verify project-row hydration after saved-layout boot
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 700));
      const stripAfterSwitch = Math.round(document.querySelector(".niri-strip")?.getBoundingClientRect()?.height ?? 0);
      return {
        crashFallback,
        stripHeight: Math.round(stripRect?.height ?? 0),
        stripAfterSwitch,
        filterBarHeight,
        cols,
        activeRailTab,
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
      savedBoot.activeRailTab.startsWith("Working");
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
      // Open Settings (Alt+,), switch to General tab, and check PermissionsPanel & Audit Log drawer
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", code: "Comma", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 450));
      const generalTab = Array.from(document.querySelectorAll(".settings-nav-item, .settings-nav button, .settings-tabs button"))
        .find((el) => (el.textContent || "").trim().startsWith("General"));
      if (generalTab) {
        generalTab.click();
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

      // Open Cheatsheet (Alt+/) and verify Mouse & Gestures section is present
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", code: "Slash", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 350));
      const cheatsheetText = document.querySelector(".shortcuts-modal")?.textContent || "";
      const hasGesturesDoc = cheatsheetText.includes("Mouse") && cheatsheetText.includes("Right-click");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 200));

      // Right-click a workspace or column header to verify context menu opens & Escape closes it
      const ctxTarget = document.querySelector(".niri-col .tp-head, .ws-dot-btn, .ws-rail-item, .vtabs-ws-row");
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
        hasGesturesDoc,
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
      powerUi.hasGesturesDoc &&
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
      // Verify Spend Guardrails box renders inside Settings -> General
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", code: "Comma", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 400));
      const genTab = Array.from(document.querySelectorAll(".settings-nav-item, .settings-nav button, .settings-tabs button"))
        .find((el) => (el.textContent || "").trim().startsWith("General"));
      if (genTab) {
        genTab.click();
        await new Promise((r) => setTimeout(r, 250));
      }
      const hasBudgetBox = !!document.querySelector(".perm-budget-box");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 200));

      // Open Diff pane (Alt+D) and toggle Branches & Stash drawer
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", code: "KeyD", altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 500));
      const branchBtn = Array.from(document.querySelectorAll(".tp-actions button"))
        .find((el) => (el.textContent || "").includes("Branch"));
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
