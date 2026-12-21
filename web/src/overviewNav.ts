export interface OverviewTileBox {
  key: string;
  ws: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export type OverviewNavDirection =
  | "left"
  | "right"
  | "up"
  | "down"
  | "pageUp"
  | "pageDown"
  | "rowStart"
  | "rowEnd"
  | "next"
  | "prev"
  | "home"
  | "end";

export interface OverviewNavResult {
  key: string;
  preferredX: number | null;
}

interface VisualRow {
  ws: string;
  top: number;
  centerY: number;
  height: number;
  tiles: OverviewTileBox[];
}

function centerX(b: OverviewTileBox): number {
  return (b.left + b.right) * 0.5;
}

function centerY(b: OverviewTileBox): number {
  return (b.top + b.bottom) * 0.5;
}

function horizDistToSpan(x: number, left: number, right: number): number {
  if (x < left) return left - x;
  if (x > right) return x - right;
  return 0;
}

/**
 * Group rendered overview tiles into visual rows (top-to-bottom, left-to-right),
 * never merging tiles from different workspace shelves into the same visual row.
 */
export function groupOverviewVisualRows(boxes: readonly OverviewTileBox[]): OverviewTileBox[][] {
  if (boxes.length === 0) return [];
  const sorted = [...boxes].sort((a, b) => {
    const dy = a.top - b.top;
    if (Math.abs(dy) > 8) return dy;
    return a.left - b.left;
  });

  const rows: VisualRow[] = [];
  for (const box of sorted) {
    const cy = centerY(box);
    const bh = Math.max(1, box.bottom - box.top);
    let matched: VisualRow | null = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (r.ws !== box.ws) continue;
      const tol = Math.max(12, Math.min(bh, r.height) * 0.55);
      if (Math.abs(cy - r.centerY) <= tol) {
        matched = r;
        break;
      }
    }
    if (matched) {
      matched.tiles.push(box);
      const n = matched.tiles.length;
      matched.centerY = (matched.centerY * (n - 1) + cy) / n;
      matched.top = Math.min(matched.top, box.top);
      matched.height = Math.max(matched.height, bh);
    } else {
      rows.push({
        ws: box.ws,
        top: box.top,
        centerY: cy,
        height: bh,
        tiles: [box],
      });
    }
  }

  rows.sort((a, b) => a.top - b.top);
  return rows.map((r) => r.tiles.sort((a, b) => a.left - b.left));
}

/**
 * 2D spatial keyboard navigation for the Expanded Overview matrix.
 * - Left / Right (and Prev / Next): step cleanly through visual reading order.
 * - Up / Down: move vertically between visual rows (including wrapped grid lines
 *   within a workspace AND across workspace shelves), choosing the closest horizontal
 *   tile while preserving sticky column memory (`preferredX`) across shorter rows.
 */
export function stepOverviewSelection(
  boxes: readonly OverviewTileBox[],
  currentKey: string,
  direction: OverviewNavDirection,
  preferredX: number | null,
  count = 1,
): OverviewNavResult | null {
  const vRows = groupOverviewVisualRows(boxes);
  if (vRows.length === 0) return null;
  const steps = Math.max(1, Math.floor(Number.isFinite(count) ? count : 1));

  const readingOrder: OverviewTileBox[] = [];
  let curRowIdx = -1;
  let curColIdx = -1;
  for (let r = 0; r < vRows.length; r++) {
    const row = vRows[r];
    for (let c = 0; c < row.length; c++) {
      readingOrder.push(row[c]);
      if (row[c].key === currentKey) {
        curRowIdx = r;
        curColIdx = c;
      }
    }
  }

  if (readingOrder.length === 0) return null;

  if (direction === "home") {
    return { key: readingOrder[0].key, preferredX: null };
  }
  if (direction === "end") {
    return { key: readingOrder[readingOrder.length - 1].key, preferredX: null };
  }

  if (curRowIdx < 0) {
    const fallback =
      direction === "left" || direction === "prev" || direction === "up"
        ? readingOrder[readingOrder.length - 1]
        : readingOrder[0];
    return { key: fallback.key, preferredX: null };
  }

  if (direction === "right" || direction === "next") {
    const flatIdx = readingOrder.findIndex((t) => t.key === currentKey);
    const nextIdx =
      steps > 1
        ? Math.min(readingOrder.length - 1, flatIdx + steps)
        : (flatIdx + 1) % readingOrder.length;
    return { key: readingOrder[nextIdx].key, preferredX: null };
  }

  if (direction === "left" || direction === "prev") {
    const flatIdx = readingOrder.findIndex((t) => t.key === currentKey);
    const prevIdx =
      steps > 1
        ? Math.max(0, flatIdx - steps)
        : flatIdx <= 0
          ? readingOrder.length - 1
          : flatIdx - 1;
    return { key: readingOrder[prevIdx].key, preferredX: null };
  }

  if (direction === "rowStart") {
    return { key: vRows[curRowIdx][0].key, preferredX: null };
  }

  if (direction === "rowEnd") {
    const row = vRows[curRowIdx];
    return { key: row[row.length - 1].key, preferredX: null };
  }

  // Vertical movement ("up" | "down" | "pageUp" | "pageDown")
  const curBox = vRows[curRowIdx][curColIdx];
  const targetX = preferredX ?? centerX(curBox);

  if (vRows.length === 1) {
    return { key: curBox.key, preferredX: targetX };
  }

  const nextRowIdx =
    direction === "down"
      ? steps > 1
        ? Math.min(vRows.length - 1, curRowIdx + steps)
        : (curRowIdx + 1) % vRows.length
      : direction === "up"
        ? steps > 1
          ? Math.max(0, curRowIdx - steps)
          : (curRowIdx - 1 + vRows.length) % vRows.length
        : direction === "pageDown"
          ? Math.min(vRows.length - 1, curRowIdx + 4 * steps)
          : Math.max(0, curRowIdx - 4 * steps);
  const targetRow = vRows[nextRowIdx];

  return pickClosestTileInRow(targetRow, targetX);
}

function pickClosestTileInRow(targetRow: readonly OverviewTileBox[], targetX: number): OverviewNavResult {
  let best = targetRow[0];
  let bestSpanDist = horizDistToSpan(targetX, best.left, best.right);
  let bestCenterDist = Math.abs(centerX(best) - targetX);

  for (let i = 1; i < targetRow.length; i++) {
    const cand = targetRow[i];
    const spanDist = horizDistToSpan(targetX, cand.left, cand.right);
    const cDist = Math.abs(centerX(cand) - targetX);
    if (
      spanDist < bestSpanDist - 0.5 ||
      (Math.abs(spanDist - bestSpanDist) <= 0.5 && cDist < bestCenterDist)
    ) {
      best = cand;
      bestSpanDist = spanDist;
      bestCenterDist = cDist;
    }
  }

  return { key: best.key, preferredX: targetX };
}

/**
 * Jump directly to a 1-based visual row number (Vim `<count>G` / `<count>gg`).
 */
export function jumpOverviewToVisualRow(
  boxes: readonly OverviewTileBox[],
  oneBasedRow: number,
  preferredX: number | null,
): OverviewNavResult | null {
  const vRows = groupOverviewVisualRows(boxes);
  if (vRows.length === 0) return null;
  const idx = Math.max(0, Math.min(vRows.length - 1, Math.floor(oneBasedRow) - 1));
  const targetRow = vRows[idx];
  if (preferredX !== null) {
    return pickClosestTileInRow(targetRow, preferredX);
  }
  return { key: targetRow[0].key, preferredX: null };
}

export type OverviewEscapeAction =
  | "clear_command"
  | "clear_count"
  | "clear_jump"
  | "blur_search"
  | "clear_filters"
  | "close";

export interface OverviewEscapeState {
  inCommand?: boolean;
  hasCount?: boolean;
  hasJumpRow: boolean;
  inSearch: boolean;
  hasActiveFilters: boolean;
}

/**
 * Staged Escape progression in Expanded Overview:
 * 1. Close `:` workspace command prompt
 * 2. Clear pending Vim count prefix (e.g. `5`)
 * 3. Cancel locked workspace jump row
 * 4. Exit `/` search input back to Normal mode (even when query is empty)
 * 5. Clear active search text or state/kind filters
 * 6. Close Overview
 */
export function resolveOverviewEscapeAction(state: OverviewEscapeState): OverviewEscapeAction {
  if (state.inCommand) return "clear_command";
  if (state.hasCount) return "clear_count";
  if (state.hasJumpRow) return "clear_jump";
  if (state.inSearch) return "blur_search";
  if (state.hasActiveFilters) return "clear_filters";
  return "close";
}

export interface OverviewWorkspaceCandidate {
  ws: string;
  label: string;
  rowNumber: number; // 1-based row number in Overview
  digit: number | null; // 0..9 fixed shortcut digit
  itemCount: number;
}

export interface OverviewCommandMatch {
  ws: string;
  label: string;
  rowNumber: number;
  digit: number | null;
  itemCount: number;
  score: number;
}

export type OverviewCommandIntent =
  | { kind: "close" }
  | { kind: "toggle_density" }
  | { kind: "new_chat"; query: string; matches: OverviewCommandMatch[] }
  | { kind: "goto_ws"; query: string; matches: OverviewCommandMatch[] };

function fuzzySubsequenceScore(needle: string, haystack: string): number {
  let ni = 0;
  let consecutive = 0;
  let bonus = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack[hi] === needle[ni]) {
      ni++;
      consecutive++;
      bonus += consecutive * 4;
      if (hi === 0 || haystack[hi - 1] === "-" || haystack[hi - 1] === "_" || haystack[hi - 1] === " ") {
        bonus += 12;
      }
    } else {
      consecutive = 0;
    }
  }
  if (ni < needle.length) return -1;
  return 100 + bonus - (haystack.length - needle.length);
}

export function matchOverviewWorkspaces(
  candidates: readonly OverviewWorkspaceCandidate[],
  rawQuery: string,
): OverviewCommandMatch[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return candidates.map((c, idx) => ({ ...c, score: 1000 - idx }));
  }

  const numMatch = /^(\d+)$/.exec(q);
  const numVal = numMatch ? Number(numMatch[1]) : null;
  const out: OverviewCommandMatch[] = [];

  for (const c of candidates) {
    const slug = c.ws.toLowerCase();
    const label = c.label.toLowerCase();
    let score = -1;

    if (numVal !== null) {
      if (c.rowNumber === numVal) {
        score = 2000;
      } else if (c.digit !== null && c.digit === numVal) {
        score = 1900;
      } else if (String(c.rowNumber).startsWith(q)) {
        score = 1200 - c.rowNumber;
      }
    }

    if (score < 0) {
      if (slug === q || label === q) {
        score = 1800;
      } else if (slug.startsWith(q) || label.startsWith(q)) {
        score = 1500 - Math.min(slug.length, label.length);
      } else {
        const parts = `${slug} ${label}`.split(/[\s\-_/]+/);
        if (parts.some((p) => p.startsWith(q))) {
          score = 1300 - slug.length;
        } else if (slug.includes(q) || label.includes(q)) {
          score = 1100 - slug.length;
        } else {
          const fSlug = fuzzySubsequenceScore(q, slug);
          const fLabel = fuzzySubsequenceScore(q, label);
          const bestFuzzy = Math.max(fSlug, fLabel);
          if (bestFuzzy >= 0) score = bestFuzzy;
        }
      }
    }

    if (score >= 0) {
      out.push({ ...c, score });
    }
  }

  out.sort((a, b) => b.score - a.score || a.rowNumber - b.rowNumber);
  return out;
}

/**
 * Parse the `:` Overview command prompt.
 * - `:q` / `:quit` -> close Overview (unless a workspace is literally named `q`/`quit`)
 * - `:m` -> toggle Compact/Cards density (unless a workspace is literally named `m`)
 * - `:n <ws>` / `:new <ws>` (or `:new`) -> jump & start new chat in matching workspace
 * - `:<ws>` / `:<row#>` -> fuzzy-jump directly to workspace and close Overview
 */
export function parseOverviewCommand(
  rawInput: string,
  candidates: readonly OverviewWorkspaceCandidate[],
): OverviewCommandIntent {
  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();
  const hasExactWs = (name: string) =>
    candidates.some((c) => c.ws.toLowerCase() === name || c.label.toLowerCase() === name);

  if ((lower === "q" || lower === "quit") && !hasExactWs(lower)) {
    return { kind: "close" };
  }
  if (lower === "m" && !hasExactWs("m")) {
    return { kind: "toggle_density" };
  }
  const newMatch = /^(?:new|n)(?:\s+(.*))?$/i.exec(trimmed);
  if (newMatch && (trimmed.includes(" ") || (lower === "new" && !hasExactWs("new")))) {
    const q = (newMatch[1] ?? "").trim();
    return {
      kind: "new_chat",
      query: q,
      matches: matchOverviewWorkspaces(candidates, q),
    };
  }
  return {
    kind: "goto_ws",
    query: trimmed,
    matches: matchOverviewWorkspaces(candidates, trimmed),
  };
}

export function emptyWsTileKey(ws: string): string {
  return `${ws}::__empty__`;
}

/**
 * Decide whether a workspace with 0 matching items should remain visible in Overview.
 * - When no filters are active, empty workspaces are always visible and keyboard-selectable.
 * - When the user types a `/` text query matching the workspace name (and no state/kind chip
 *   is narrowing to specific threads), keep the empty workspace visible so `/name` + `Enter`
 *   jumps directly into it.
 */
export function shouldKeepEmptyOverviewRow(
  wsLabel: string,
  query: string,
  stateFilter: string,
  kindFilter: string,
  workspaceFilters: readonly string[] = [],
): boolean {
  const q = query.trim().toLowerCase();
  const hasChipFilter = stateFilter !== "all" || kindFilter !== "all";
  const label = wsLabel.toLowerCase();
  if (workspaceFilters.length > 0) {
    if (hasChipFilter) return false;
    const wsOk = workspaceFilters.some((wf) => label.includes(wf.toLowerCase()));
    if (!wsOk) return false;
    return !q || label.includes(q);
  }
  if (!q && !hasChipFilter) return true;
  if (hasChipFilter) return false;
  return label.includes(q);
}

export type OverviewSearchTokenKey = "is" | "type" | "in";

export interface OverviewSearchToken {
  key: OverviewSearchTokenKey;
  value: string;
  raw: string;
}

export interface ParsedOverviewSearch {
  tokens: OverviewSearchToken[];
  states: string[];
  kinds: string[];
  workspaces: string[];
  text: string;
  hasStructuredFilter: boolean;
}

const STATE_ALIASES: Record<string, string> = {
  active: "active",
  input: "input",
  waiting: "input",
  working: "working",
  running: "working",
  done: "done",
  completed: "done",
  failed: "failed",
  error: "failed",
  limited: "limited",
};

const KIND_ALIASES: Record<string, string> = {
  chat: "chat",
  side: "side",
  term: "term",
  terminal: "term",
  files: "files",
  file: "files",
  diff: "diff",
  web: "web",
  preview: "web",
  screen: "screen",
  computer: "screen",
  img: "img",
  image: "img",
};

function parseSingleSearchToken(part: string): OverviewSearchToken | null {
  const m = /^([a-zA-Z]+):(.*)$/.exec(part);
  if (!m) return null;
  const rawKey = m[1].toLowerCase();
  const rawVal = m[2].toLowerCase();
  if (!rawVal) return null;
  if (rawKey === "is" || rawKey === "status" || rawKey === "state") {
    const norm = STATE_ALIASES[rawVal];
    if (norm) return { key: "is", value: norm, raw: `is:${norm}` };
  }
  if (rawKey === "type" || rawKey === "kind") {
    const norm = KIND_ALIASES[rawVal];
    if (norm) return { key: "type", value: norm, raw: `type:${norm}` };
  }
  if (rawKey === "in" || rawKey === "ws") {
    return { key: "in", value: rawVal, raw: `in:${rawVal}` };
  }
  return null;
}

function isIncompleteSearchPrefix(part: string): boolean {
  const m = /^([a-zA-Z]+):$/.exec(part);
  if (!m) return false;
  const k = m[1].toLowerCase();
  return k === "is" || k === "status" || k === "state" || k === "type" || k === "kind" || k === "in" || k === "ws";
}

function mergeSearchTokens(
  existing: readonly OverviewSearchToken[],
  incoming: readonly OverviewSearchToken[],
): OverviewSearchToken[] {
  const out = [...existing];
  const seen = new Set(out.map((t) => `${t.key}:${t.value}`));
  for (const tok of incoming) {
    const id = `${tok.key}:${tok.value}`;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(tok);
    }
  }
  return out;
}

/**
 * Extract completed `key:value` tokens that are followed by whitespace into pills,
 * leaving any in-progress trailing word and free text inside the text input.
 * Eliminates double-vision where a filter appears both as a pill and raw input text.
 */
export function extractCommittedSearchTokens(
  rawInput: string,
  existing: readonly OverviewSearchToken[] = [],
): { tokens: OverviewSearchToken[]; remainingText: string } {
  const trailingSpace = /\s$/.test(rawInput);
  const parts = rawInput.split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { tokens: [...existing], remainingText: "" };
  }
  const commitLimit = trailingSpace ? parts.length : parts.length - 1;
  const newlyCommitted: OverviewSearchToken[] = [];
  const kept: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i < commitLimit) {
      const tok = parseSingleSearchToken(part);
      if (tok) {
        newlyCommitted.push(tok);
        continue;
      }
    }
    kept.push(part);
  }

  const remainingText =
    kept.length === 0 ? "" : trailingSpace ? `${kept.join(" ")} ` : kept.join(" ");
  return {
    tokens: mergeSearchTokens(existing, newlyCommitted),
    remainingText,
  };
}

/**
 * Parse Discord-style Overview search filters (`is:active`, `type:term`, `in:duet`)
 * alongside free-text search terms and already-committed token pills.
 */
export function parseOverviewSearchQuery(
  rawQuery: string,
  committedTokens: readonly OverviewSearchToken[] = [],
): ParsedOverviewSearch {
  const tokens: OverviewSearchToken[] = [...committedTokens];
  const seen = new Set(tokens.map((t) => `${t.key}:${t.value}`));
  const states: string[] = [];
  const kinds: string[] = [];
  const workspaces: string[] = [];
  const freeParts: string[] = [];

  for (const tok of tokens) {
    if (tok.key === "is" && !states.includes(tok.value)) states.push(tok.value);
    else if (tok.key === "type" && !kinds.includes(tok.value)) kinds.push(tok.value);
    else if (tok.key === "in" && !workspaces.includes(tok.value)) workspaces.push(tok.value);
  }

  const parts = rawQuery.trim().split(/\s+/).filter(Boolean);
  for (const part of parts) {
    const tok = parseSingleSearchToken(part);
    if (tok) {
      const id = `${tok.key}:${tok.value}`;
      if (!seen.has(id)) {
        seen.add(id);
        tokens.push(tok);
      }
      if (tok.key === "is" && !states.includes(tok.value)) states.push(tok.value);
      else if (tok.key === "type" && !kinds.includes(tok.value)) kinds.push(tok.value);
      else if (tok.key === "in" && !workspaces.includes(tok.value)) workspaces.push(tok.value);
      continue;
    }
    if (isIncompleteSearchPrefix(part)) {
      continue;
    }
    freeParts.push(part);
  }

  return {
    tokens,
    states,
    kinds,
    workspaces,
    text: freeParts.join(" ").toLowerCase(),
    hasStructuredFilter: states.length > 0 || kinds.length > 0 || workspaces.length > 0,
  };
}

export interface OverviewSearchSuggestion {
  id: string;
  label: string;
  desc: string;
  insert: string; // e.g. "type:" (stays open) or "type:term " (completes token)
  count?: number;
  tone?: string;
}

export interface OverviewSearchSuggestContext {
  stateCounts: Record<string, number>;
  kindCounts: Record<string, number>;
  workspaces: readonly OverviewWorkspaceCandidate[];
}

const STATE_SUGGEST_ORDER: Array<{ value: string; desc: string; tone: string }> = [
  { value: "active", desc: "Working, waiting, failed, or unread", tone: "working" },
  { value: "input", desc: "Waiting on your input or approval", tone: "input" },
  { value: "working", desc: "Currently running", tone: "working" },
  { value: "done", desc: "Completed threads", tone: "done" },
  { value: "failed", desc: "Failed or errored", tone: "failed" },
  { value: "limited", desc: "Rate-limited threads", tone: "limited" },
];

const KIND_SUGGEST_ORDER: Array<{ value: string; desc: string }> = [
  { value: "chat", desc: "Chat threads" },
  { value: "term", desc: "Terminal panes" },
  { value: "files", desc: "File viewer panes" },
  { value: "diff", desc: "PR & Diff panes" },
  { value: "side", desc: "Side chat branches" },
  { value: "web", desc: "Dev preview panes" },
  { value: "screen", desc: "Computer Use panes" },
  { value: "img", desc: "Image panes" },
];

/**
 * Produce contextual Discord-style autocomplete suggestions for the trailing fragment of `/` search.
 */
export function getOverviewSearchSuggestions(
  rawQuery: string,
  ctx: OverviewSearchSuggestContext,
): { mode: "hint" | "values"; activeColonPrefix: boolean; items: OverviewSearchSuggestion[] } {
  const trailingSpace = /\s$/.test(rawQuery);
  const tail = trailingSpace ? "" : (rawQuery.split(/\s+/).pop() ?? "");
  const tailLower = tail.toLowerCase();

  const colonMatch = /^([a-z]+):(.*)$/.exec(tailLower);
  if (colonMatch) {
    const key = colonMatch[1];
    const val = colonMatch[2];
    if (key === "is" || key === "status" || key === "state") {
      const items: OverviewSearchSuggestion[] = [];
      for (const s of STATE_SUGGEST_ORDER) {
        const cnt = s.value === "input"
          ? (ctx.stateCounts.input ?? 0) + (ctx.stateCounts.woke ?? 0)
          : (ctx.stateCounts[s.value] ?? 0);
        if (val && !s.value.startsWith(val) && !s.value.includes(val)) continue;
        if (!val && s.value !== "active" && cnt === 0) continue;
        items.push({
          id: `is:${s.value}`,
          label: `is:${s.value}`,
          desc: s.desc,
          insert: `is:${s.value} `,
          count: cnt,
          tone: s.tone,
        });
      }
      return { mode: "values", activeColonPrefix: true, items };
    }
    if (key === "type" || key === "kind") {
      const items: OverviewSearchSuggestion[] = [];
      for (const k of KIND_SUGGEST_ORDER) {
        const cnt = ctx.kindCounts[k.value] ?? 0;
        if (val && !k.value.startsWith(val) && !k.value.includes(val)) continue;
        if (!val && cnt === 0) continue;
        items.push({
          id: `type:${k.value}`,
          label: `type:${k.value}`,
          desc: k.desc,
          insert: `type:${k.value} `,
          count: cnt,
        });
      }
      return { mode: "values", activeColonPrefix: true, items };
    }
    if (key === "in" || key === "ws") {
      const matched = matchOverviewWorkspaces(ctx.workspaces, val).slice(0, 7);
      const items: OverviewSearchSuggestion[] = matched.map((m) => ({
        id: `in:${m.ws}`,
        label: `in:${m.label}`,
        desc: m.itemCount > 0 ? `${m.itemCount} open` : "Empty workspace",
        insert: `in:${m.ws} `,
        count: m.itemCount,
      }));
      return { mode: "values", activeColonPrefix: true, items };
    }
  }

  // Empty tail or typing a key prefix (`i`, `is`, `t`, `ty`, `in`) -> single quiet inline hint strip
  const keyDefs: OverviewSearchSuggestion[] = [
    { id: "k-is", label: "is:", desc: "status", insert: "is:" },
    { id: "k-type", label: "type:", desc: "pane kind", insert: "type:" },
    { id: "k-in", label: "in:", desc: "workspace", insert: "in:" },
  ];

  if (!tailLower) {
    return { mode: "hint", activeColonPrefix: false, items: keyDefs };
  }

  const matchedKeys = keyDefs.filter((k) => k.label.startsWith(tailLower));
  return { mode: "hint", activeColonPrefix: false, items: matchedKeys };
}

export function applyOverviewSearchSuggestion(rawQuery: string, insert: string): string {
  if (!rawQuery || /\s$/.test(rawQuery)) {
    return `${rawQuery}${insert}`;
  }
  const idx = rawQuery.search(/\S+$/);
  if (idx < 0) return insert;
  return `${rawQuery.slice(0, idx)}${insert}`;
}

export function removeOverviewSearchToken(rawQuery: string, tokenRaw: string): string {
  const parts = rawQuery.trim().split(/\s+/).filter(Boolean);
  let removed = false;
  const kept = parts.filter((p) => {
    if (!removed && p === tokenRaw) {
      removed = true;
      return false;
    }
    return true;
  });
  return kept.join(" ");
}

export function toggleOverviewActiveToken(rawQuery: string): { nextQuery: string; isActive: boolean } {
  const parsed = parseOverviewSearchQuery(rawQuery);
  const existing = parsed.tokens.find((t) => t.key === "is" && t.value === "active");
  if (existing) {
    return { nextQuery: removeOverviewSearchToken(rawQuery, existing.raw), isActive: false };
  }
  const trimmed = rawQuery.trim();
  return {
    nextQuery: trimmed ? `is:active ${trimmed}` : "is:active ",
    isActive: true,
  };
}

export function toggleOverviewActivePill(
  tokens: readonly OverviewSearchToken[],
): { nextTokens: OverviewSearchToken[]; isActive: boolean } {
  const has = tokens.some((t) => t.key === "is" && t.value === "active");
  if (has) {
    return {
      nextTokens: tokens.filter((t) => !(t.key === "is" && t.value === "active")),
      isActive: false,
    };
  }
  return {
    nextTokens: [...tokens, { key: "is", value: "active", raw: "is:active" }],
    isActive: true,
  };
}
