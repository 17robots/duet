// Shared xterm chunk loader, synchronous module cache, cell-metric cache, and
// initial PTY size handoff so App.tsx can preload xterm in parallel with TerminalPane
// (eliminating the 2-hop lazy waterfall) and new terminals open at exact target cols/rows
// without a forced reflow + redundant SIGWINCH resize on mount.

export interface XtermRuntimeModules {
  Terminal: typeof import("@xterm/xterm").Terminal;
  FitAddon: typeof import("@xterm/addon-fit").FitAddon;
  WebLinksAddon: typeof import("@xterm/addon-web-links").WebLinksAddon;
  WebglAddon: typeof import("@xterm/addon-webgl").WebglAddon | null;
}

let xtermLoader: Promise<XtermRuntimeModules> | null = null;
let loadedXtermSync: XtermRuntimeModules | null = null;

export function getLoadedXterm(): XtermRuntimeModules | null {
  return loadedXtermSync;
}

export function loadXterm(): Promise<XtermRuntimeModules> {
  if (loadedXtermSync) return Promise.resolve(loadedXtermSync);
  if (!xtermLoader) {
    xtermLoader = Promise.all([
      import("@xterm/xterm"),
      import("@xterm/addon-fit"),
      import("@xterm/addon-web-links"),
      import("@xterm/addon-webgl").catch(() => null),
      import("@xterm/xterm/css/xterm.css"),
    ])
      .then(([xt, fit, webLinks, webgl]) => {
        const mods: XtermRuntimeModules = {
          Terminal: xt.Terminal,
          FitAddon: fit.FitAddon,
          WebLinksAddon: webLinks.WebLinksAddon,
          WebglAddon: webgl?.WebglAddon ?? null,
        };
        loadedXtermSync = mods;
        return mods;
      })
      .catch((err) => {
        xtermLoader = null;
        throw err;
      });
  }
  return xtermLoader;
}

export function preloadXtermRuntime(): Promise<void> {
  return loadXterm().then(
    () => undefined,
    () => undefined,
  );
}

let searchAddonLoader: Promise<typeof import("@xterm/addon-search").SearchAddon> | null = null;

export function loadSearchAddon() {
  if (!searchAddonLoader) {
    searchAddonLoader = import("@xterm/addon-search")
      .then((m) => m.SearchAddon)
      .catch((err) => {
        searchAddonLoader = null;
        throw err;
      });
  }
  return searchAddonLoader;
}

// Cached measured xterm character cell dimensions keyed by `${fontFamily}|${fontSize}|${dpr}`.
// Persisted in localStorage so even a cold page reload opens terminals at exact target cols/rows
// without a post-mount fit.fit() reflow or redundant SIGWINCH resize.
export interface CellMetrics {
  width: number;
  height: number;
}

const CELL_METRICS_STORAGE_KEY = "duet.xterm.cellMetrics.v1";
const cellMetricsCache = new Map<string, CellMetrics>();
let cellMetricsHydrated = false;

function isValidCellMetrics(width: number, height: number): boolean {
  return (
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width >= 3 &&
    width <= 40 &&
    height >= 6 &&
    height <= 60
  );
}

function hydrateCellMetricsFromStorage(): void {
  if (cellMetricsHydrated) return;
  cellMetricsHydrated = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(CELL_METRICS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, { width?: number; height?: number }>;
    if (!parsed || typeof parsed !== "object") return;
    for (const [k, v] of Object.entries(parsed)) {
      if (k && v && typeof v.width === "number" && typeof v.height === "number" && isValidCellMetrics(v.width, v.height)) {
        cellMetricsCache.set(k, { width: v.width, height: v.height });
      }
    }
  } catch {}
}

function persistCellMetricsToStorage(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const out: Record<string, CellMetrics> = {};
    for (const [k, v] of cellMetricsCache.entries()) {
      out[k] = v;
    }
    localStorage.setItem(CELL_METRICS_STORAGE_KEY, JSON.stringify(out));
  } catch {}
}

export function setCachedCellMetrics(fontKey: string, width: number, height: number): void {
  hydrateCellMetricsFromStorage();
  if (!fontKey || !isValidCellMetrics(width, height)) {
    return;
  }
  const prev = cellMetricsCache.get(fontKey);
  if (prev && Math.abs(prev.width - width) < 0.05 && Math.abs(prev.height - height) < 0.05) {
    return;
  }
  if (cellMetricsCache.size >= 16) cellMetricsCache.clear();
  cellMetricsCache.set(fontKey, { width, height });
  persistCellMetricsToStorage();
}

export function getCachedCellMetrics(fontKey: string): CellMetrics | null {
  hydrateCellMetricsFromStorage();
  return cellMetricsCache.get(fontKey) ?? null;
}

export function getAnyCachedCellMetrics(): CellMetrics | null {
  hydrateCellMetricsFromStorage();
  const first = cellMetricsCache.values().next();
  return first.done ? null : first.value;
}

// Track the { cols, rows } sent in POST /api/terminals so TerminalSlot initializes
// lastSentCols/lastSentRows to match the backend PTY and avoids firing a redundant
// POST /api/terminals/:id/resize (and SIGWINCH prompt redraw) on mount.
const initialPtySizes = new Map<string, { cols: number; rows: number }>();

export function recordInitialPtySize(termId: string, cols: number, rows: number): void {
  if (!termId || cols <= 0 || rows <= 0) return;
  if (initialPtySizes.size > 64) {
    const firstKey = initialPtySizes.keys().next().value;
    if (firstKey !== undefined) initialPtySizes.delete(firstKey);
  }
  initialPtySizes.set(termId, { cols, rows });
}

export function peekInitialPtySize(termId: string): { cols: number; rows: number } | null {
  return initialPtySizes.get(termId) ?? null;
}

export function clearInitialPtySize(termId: string): void {
  initialPtySizes.delete(termId);
}

// Bounded LRU cache of detached live XTerm instances so closing/reopening a Board side-peek
// companion terminal (or moving a terminal between Board peek and Strip) reattaches the live DOM
// in <1ms with zero XTerm re-initialization, zero layout thrash, and zero 64KB scrollback replay.
export interface DetachedTerminalInstance {
  term: import("@xterm/xterm").Terminal;
  fit: import("@xterm/addon-fit").FitAddon;
  containerEl: HTMLDivElement;
  lastByteCursor: string;
  lastSentCols: number;
  lastSentRows: number;
  themeKey?: string;
  lastHostW?: number;
  lastHostH?: number;
  dispose: () => void;
}

const MAX_DETACHED_TERMINALS = 6;
const detachedTerminals = new Map<string, DetachedTerminalInstance>();

export function stashDetachedTerminal(termId: string, entry: DetachedTerminalInstance): void {
  if (!termId) {
    entry.dispose();
    return;
  }
  const existing = detachedTerminals.get(termId);
  if (existing && existing !== entry) {
    try {
      existing.dispose();
    } catch {}
    detachedTerminals.delete(termId);
  }
  if (detachedTerminals.size >= MAX_DETACHED_TERMINALS) {
    const oldestKey = detachedTerminals.keys().next().value;
    if (oldestKey !== undefined) {
      const oldest = detachedTerminals.get(oldestKey);
      detachedTerminals.delete(oldestKey);
      try {
        oldest?.dispose();
      } catch {}
    }
  }
  // Remove from DOM while preserving all internal xterm nodes & buffer
  if (entry.containerEl.parentNode) {
    entry.containerEl.parentNode.removeChild(entry.containerEl);
  }
  detachedTerminals.set(termId, entry);
}

export function takeDetachedTerminal(termId: string): DetachedTerminalInstance | null {
  const entry = detachedTerminals.get(termId);
  if (!entry) return null;
  detachedTerminals.delete(termId);
  return entry;
}

export function disposeDetachedTerminal(termId: string): void {
  const entry = detachedTerminals.get(termId);
  if (!entry) return;
  detachedTerminals.delete(termId);
  try {
    entry.dispose();
  } catch {}
}

export function disposeAllDetachedTerminals(): void {
  for (const entry of detachedTerminals.values()) {
    try {
      entry.dispose();
    } catch {}
  }
  detachedTerminals.clear();
}

// Bounded LRU pool of active WebGL2 xterm renderers (max 4 simultaneous contexts) so Chromium
// and WebKitGTK never hit browser WebGL context limits; evicted or context-lost terminals fall
// back transparently to xterm's DOM renderer without losing scrollback or cursor state.
export interface ActiveWebglEntry {
  dispose: () => void;
  clearTextureAtlas?: () => void;
}

const MAX_ACTIVE_WEBGL_RENDERERS = 4;
const activeWebglRenderers = new Map<string, ActiveWebglEntry>();
let webglEnvironmentDisabled = false;

export function isWebglRendererAvailable(): boolean {
  if (webglEnvironmentDisabled) return false;
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  return typeof window.WebGL2RenderingContext !== "undefined";
}

export function detachWebglRenderer(termId: string): void {
  const existing = activeWebglRenderers.get(termId);
  if (!existing) return;
  activeWebglRenderers.delete(termId);
  try {
    existing.dispose();
  } catch {}
}

export function clearWebglRendererAtlas(termId: string): void {
  const existing = activeWebglRenderers.get(termId);
  if (!existing) return;
  try {
    existing.clearTextureAtlas?.();
  } catch {}
}

export function touchWebglRenderer(termId: string): void {
  const existing = activeWebglRenderers.get(termId);
  if (!existing) return;
  activeWebglRenderers.delete(termId);
  activeWebglRenderers.set(termId, existing);
}

export function hasWebglRenderer(termId: string): boolean {
  return activeWebglRenderers.has(termId);
}

export function attachWebglRenderer(
  termId: string,
  term: import("@xterm/xterm").Terminal,
  WebglAddonCtor: typeof import("@xterm/addon-webgl").WebglAddon | null,
): boolean {
  if (!termId || !WebglAddonCtor || !isWebglRendererAvailable()) return false;
  if (activeWebglRenderers.has(termId)) {
    touchWebglRenderer(termId);
    return true;
  }
  while (activeWebglRenderers.size >= MAX_ACTIVE_WEBGL_RENDERERS) {
    const oldestKey = activeWebglRenderers.keys().next().value;
    if (oldestKey === undefined) break;
    detachWebglRenderer(oldestKey);
  }
  try {
    const addon = new WebglAddonCtor();
    const lossDisp = addon.onContextLoss(() => {
      detachWebglRenderer(termId);
    });
    term.loadAddon(addon);
    const entry: ActiveWebglEntry = {
      dispose: () => {
        try {
          lossDisp.dispose();
        } catch {}
        try {
          addon.dispose();
        } catch {}
      },
      clearTextureAtlas: () => {
        try {
          addon.clearTextureAtlas();
        } catch {}
      },
    };
    activeWebglRenderers.set(termId, entry);
    return true;
  } catch {
    // WebGL2 context creation failed (e.g. headless/no-GPU); stick with DOM renderer cleanly.
    if (activeWebglRenderers.size === 0) {
      webglEnvironmentDisabled = true;
    }
    return false;
  }
}

export function activeWebglRendererCount(): number {
  return activeWebglRenderers.size;
}

export function resetWebglRendererStateForTest(): void {
  for (const id of Array.from(activeWebglRenderers.keys())) {
    detachWebglRenderer(id);
  }
  webglEnvironmentDisabled = false;
}
