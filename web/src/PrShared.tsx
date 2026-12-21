import { For, Show, type Accessor, type Setter } from "solid-js";
import { parsePrUrl, prChecksSummary, type PrReference } from "@duet/core/pr";
import { api } from "./api";
import type { PrCheckItem, PrInspectResponse, PrSummary } from "./types";
import { safeHttpUrl } from "./urlSafety";

export interface DiffFileChunk {
  file: string;
  diff: string;
  lineCount: number;
  additions: number;
  deletions: number;
  isTest: boolean;
  isGenerated: boolean;
}

export const HUGE_DIFF_LINE_LIMIT = 500;

const GENERATED_EXTS = [
  ".lock", ".min.js", ".min.css", ".map", ".svg", ".pb.go",
  "package-lock.json", "bun.lock", "yarn.lock", "Cargo.lock",
];

export function isGeneratedFile(filePath: string): boolean {
  const fp = filePath || "";
  if (GENERATED_EXTS.some((e) => fp.endsWith(e))) return true;
  return fp.includes("/dist/") || fp.includes("/generated/") || fp.startsWith("dist/");
}

export function isTestFile(filePath: string): boolean {
  const fp = (filePath || "").toLowerCase();
  const base = fp.split("/").pop() || "";
  if (
    fp.includes("/__tests__/") ||
    fp.includes("/tests/") ||
    fp.startsWith("tests/") ||
    fp.includes("/test/") ||
    fp.startsWith("test/")
  ) {
    return true;
  }
  return /\.(test|spec)\.[a-z0-9]+$/.test(base) || /_test\.[a-z0-9]+$/.test(base) || /^test_/.test(base);
}

export function isLowPriorityFile(filePath: string): boolean {
  const p = filePath.toLowerCase();
  return (
    isTestFile(p) ||
    p.endsWith(".lock") ||
    p.endsWith(".md") ||
    p.endsWith(".json")
  );
}

export function isAutoCollapsedChunk(chunk: DiffFileChunk): boolean {
  return chunk.isGenerated || chunk.lineCount > HUGE_DIFF_LINE_LIMIT;
}

export function splitDiffByFile(rawDiff: string): DiffFileChunk[] {
  if (!rawDiff.trim()) return [];
  const lines = rawDiff.replace(/\r\n/g, "\n").split("\n");
  const out: DiffFileChunk[] = [];
  let curFile = "";
  let buf: string[] = [];
  let adds = 0;
  let dels = 0;
  const flush = () => {
    if (buf.length > 0) {
      const f = curFile || "diff";
      out.push({
        file: f,
        diff: buf.join("\n"),
        lineCount: buf.length,
        additions: adds,
        deletions: dels,
        isTest: isTestFile(f),
        isGenerated: isGeneratedFile(f),
      });
      buf = [];
      adds = 0;
      dels = 0;
    }
  };
  for (const ln of lines) {
    if (ln.startsWith("diff --git ")) {
      flush();
      const m = ln.match(/b\/(.+)$/);
      curFile = m ? m[1] : ln;
      buf.push(ln);
    } else {
      if (ln.startsWith("+++ b/")) curFile = ln.slice(6).trim();
      else if (ln.startsWith("+") && !ln.startsWith("+++")) adds++;
      else if (ln.startsWith("-") && !ln.startsWith("---")) dels++;
      buf.push(ln);
    }
  }
  flush();
  return out;
}

export function classifyDiffLineKind(line: string): "file" | "hunk" | "add" | "del" | "ctx" {
  if (line.startsWith("diff --git") || line.startsWith("+++") || line.startsWith("---")) return "file";
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "ctx";
}

export function windowDiffRows<T>(
  all: T[],
  wrapLines: boolean,
  wrapRenderLimit: number,
  scrollTop: number,
  viewportH: number,
  rowPx = 20,
  threshold = 300,
  overscan = 60,
): { items: T[]; topPad: number; bottomPad: number; truncatedCount: number } {
  if (wrapLines) {
    return {
      items: all.length > wrapRenderLimit ? all.slice(0, wrapRenderLimit) : all,
      topPad: 0,
      bottomPad: 0,
      truncatedCount: Math.max(0, all.length - wrapRenderLimit),
    };
  }
  if (all.length <= threshold) {
    return { items: all, topPad: 0, bottomPad: 0, truncatedCount: 0 };
  }
  const top = Math.max(0, scrollTop);
  const vh = Math.max(400, viewportH);
  const startIdx = Math.max(0, Math.floor(top / rowPx) - overscan);
  const endIdx = Math.min(all.length, Math.ceil((top + vh) / rowPx) + overscan);
  return {
    items: all.slice(startIdx, endIdx),
    topPad: startIdx * rowPx,
    bottomPad: Math.max(0, (all.length - endIdx) * rowPx),
    truncatedCount: 0,
  };
}

export function prRefFromSummary(pr: PrSummary): PrReference {
  const parsed = pr.url ? parsePrUrl(pr.url) : null;
  if (parsed) {
    return { ...parsed, titleHint: pr.title, draftHint: pr.is_draft };
  }
  return {
    url: pr.url || "",
    repo: "",
    number: String(pr.number),
    titleHint: pr.title,
    draftHint: pr.is_draft,
  };
}

export function prCheckBucketCls(bucket: string): "ok" | "err" | "warn" {
  return bucket === "pass" ? "ok" : bucket === "fail" ? "err" : "warn";
}

export function prCheckBucketGlyph(bucket: string, pendingChar = "⋯"): string {
  if (bucket === "pass") return "✓";
  if (bucket === "fail") return "✕";
  if (bucket === "skipping") return "○";
  return pendingChar;
}

export function sortPrChecks(checks: PrCheckItem[]): PrCheckItem[] {
  const rank = (b: string) => (b === "fail" ? 0 : b === "pending" ? 1 : b === "pass" ? 2 : 3);
  return [...checks].sort((a, b) => rank(a.bucket) - rank(b.bucket) || a.name.localeCompare(b.name));
}

export function prInboxChecksTone(
  info: PrInspectResponse | null | undefined,
): "failing" | "running" | "passing" | "none" {
  const { tone } = prChecksSummary(info);
  if (tone === "fail") return "failing";
  if (tone === "pending") return "running";
  if (tone === "pass") return "passing";
  return "none";
}

export async function togglePrFileViewedOptimistic(
  prNum: string,
  dir: string,
  filePath: string,
  getSet: Accessor<Set<string>>,
  setSet: Setter<Set<string>>,
): Promise<void> {
  const next = !getSet().has(filePath);
  setSet((prev) => {
    const s = new Set(prev);
    if (next) s.add(filePath);
    else s.delete(filePath);
    return s;
  });
  try {
    const res = await api.prViewedSet(prNum, dir, filePath, next);
    setSet(new Set(res.files));
  } catch {
    // Keep optimistic state
  }
}

export async function runPrGuardedAction(
  busy: Accessor<boolean>,
  setBusy: Setter<boolean>,
  setFeedback: Setter<{ ok: boolean; text: string } | null>,
  fn: () => Promise<boolean>,
  fallbackErr: string,
): Promise<boolean> {
  if (busy()) return false;
  setBusy(true);
  setFeedback(null);
  try {
    return await fn();
  } catch (e) {
    setFeedback({ ok: false, text: e instanceof Error ? e.message : fallbackErr });
    return false;
  } finally {
    setBusy(false);
  }
}

export function computeLocBreakdown(chunks: DiffFileChunk[]) {
  let codeAdd = 0, codeDel = 0, genAdd = 0, genDel = 0;
  for (const c of chunks) {
    if (c.isGenerated) { genAdd += c.additions; genDel += c.deletions; }
    else { codeAdd += c.additions; codeDel += c.deletions; }
  }
  return { codeAdd, codeDel, genAdd, genDel };
}

export function extractNamedStrings(raw: unknown, ...keys: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        for (const k of keys) {
          const v = (item as Record<string, unknown>)[k];
          if (typeof v === "string" && v) return v;
        }
      }
      return "";
    })
    .filter(Boolean);
}

export function PrFilterPillGroup<T extends string>(props: {
  label: string;
  value: T;
  options: ReadonlyArray<{ id: T; label: string }>;
  onChange: (id: T) => void;
}) {
  return (
    <div style="display:inline-flex;align-items:center;gap:3px;">
      <span style="color:var(--text-dim);margin-right:2px;">{props.label}</span>
      <For each={props.options}>
        {(opt) => (
          <button
            type="button"
            class={`mini-btn ${props.value === opt.id ? "active-pill" : ""}`}
            onClick={() => props.onChange(opt.id)}
          >
            {opt.label}
          </button>
        )}
      </For>
    </div>
  );
}

export function PrDiffCodeLines(props: { lines: string[]; style?: string }) {
  return (
    <div class="pr-peek-diff-code" style={props.style}>
      <For each={props.lines}>
        {(line) => <div class={`pr-diff-line ${classifyDiffLineKind(line)}`}>{line || " "}</div>}
      </For>
    </div>
  );
}

export function PrDiffStat(props: { additions: number; deletions: number }) {
  return (
    <span style="font-family:var(--mono);font-size:10.5px;display:inline-flex;gap:4px;">
      <span style="color:#86efac;">+{props.additions}</span>
      <span style="color:#fda4af;">-{props.deletions}</span>
    </span>
  );
}

export function AutoCollapsedDiffNotice(props: {
  chunk: DiffFileChunk;
  onExpand: () => void;
}) {
  return (
    <div style="padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--text-muted);background:var(--surface-2);">
      <span>
        {props.chunk.isGenerated
          ? `Generated file hidden by default (${props.chunk.lineCount} lines)`
          : `Large diff hidden by default (${props.chunk.lineCount} lines)`}
      </span>
      <button type="button" class="mini-btn" onClick={() => props.onExpand()}>
        Expand diff ({props.chunk.lineCount} lines)
      </button>
    </div>
  );
}

export function DiffInlineCommentForm(props: {
  value: string;
  placeholder: string;
  rangeBadge?: string;
  showQueue?: boolean;
  showSendNow?: boolean;
  onInput: (val: string) => void;
  onCancel: () => void;
  onQueue: () => void;
  onSendNow: () => void;
}) {
  return (
    <form
      class="diff-inline-comment"
      onSubmit={(e) => {
        e.preventDefault();
        props.onQueue();
      }}
    >
      <Show when={props.rangeBadge}>
        <span class="tp-tag" title="Multi-line range selected (Shift+click)">
          {props.rangeBadge}
        </span>
      </Show>
      <input
        class="settings-path-input slim"
        type="text"
        autofocus
        placeholder={props.placeholder}
        value={props.value}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") props.onCancel();
        }}
      />
      <button type="button" class="mini-btn" onClick={() => props.onCancel()}>
        Cancel
      </button>
      <Show when={props.showQueue !== false}>
        <button type="submit" class="primary-btn" disabled={!props.value.trim()}>
          + Queue
        </button>
      </Show>
      <Show when={props.showSendNow !== false}>
        <button
          type="button"
          class={props.showQueue !== false ? "mini-btn" : "primary-btn"}
          disabled={!props.value.trim()}
          onClick={() => props.onSendNow()}
        >
          Send now
        </button>
      </Show>
    </form>
  );
}

export function PrCheckPill(props: { check: PrCheckItem }) {
  const cls = () => prCheckBucketCls(props.check.bucket);
  const glyph = () => prCheckBucketGlyph(props.check.bucket, "•");
  const safeLink = () => safeHttpUrl(props.check.link);
  const title = () => `${props.check.name}: ${props.check.state}`;
  return (
    <Show
      when={safeLink()}
      fallback={
        <span class={`pr-check-pill ${cls()}`} title={title()}>
          <span>{glyph()}</span>
          <span>{props.check.name}</span>
        </span>
      }
    >
      {(url) => (
        <a
          class={`pr-check-pill ${cls()}`}
          href={url()}
          target="_blank"
          rel="noopener noreferrer"
          title={title()}
        >
          <span>{glyph()}</span>
          <span>{props.check.name}</span>
        </a>
      )}
    </Show>
  );
}

export function PrMetadataTagEditor(props: {
  label: string;
  items: string[];
  prefix?: string;
  removeVerb: string;
  placeholder: string;
  inputWidth?: string;
  value: string;
  onInput: (val: string) => void;
  onAdd: (val: string) => void;
  onRemove: (item: string) => void;
}) {
  return (
    <div style="display:flex;flex-direction:column;gap:4px;">
      <span style="font-size:11px;color:var(--text-dim);">{props.label}</span>
      <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
        <For each={props.items}>
          {(item) => (
            <span class="tp-tag" style="display:inline-flex;align-items:center;gap:4px;">
              <span>
                {props.prefix || ""}
                {item}
              </span>
              <button
                type="button"
                style="background:none;border:none;color:inherit;cursor:pointer;padding:0 2px;"
                title={`Remove ${props.removeVerb} ${item}`}
                onClick={() => props.onRemove(item)}
              >
                ×
              </button>
            </span>
          )}
        </For>
        <form
          style="display:inline-flex;gap:4px;"
          onSubmit={(e) => {
            e.preventDefault();
            const raw = props.value.trim();
            const cleaned = props.prefix === "@" ? raw.replace(/^@/, "") : raw;
            if (!cleaned) return;
            props.onAdd(cleaned);
          }}
        >
          <input
            class="settings-path-input slim"
            style={`width:${props.inputWidth || "120px"};height:22px;font-size:11px;`}
            placeholder={props.placeholder}
            value={props.value}
            onInput={(e) => props.onInput(e.currentTarget.value)}
          />
        </form>
      </div>
    </div>
  );
}

export function PrConfirmAction(props: {
  confirming: boolean;
  disabled?: boolean;
  triggerLabel: string;
  triggerClass?: string;
  triggerStyle?: string;
  triggerTitle?: string;
  confirmLabel: string;
  confirmClass?: string;
  confirmStyle?: string;
  onRequest: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Show
      when={props.confirming}
      fallback={
        <button
          type="button"
          class={props.triggerClass || "mini-btn danger-text"}
          style={props.triggerStyle}
          title={props.triggerTitle}
          disabled={props.disabled}
          onClick={() => props.onRequest()}
        >
          {props.triggerLabel}
        </button>
      }
    >
      <span style="display:inline-flex;align-items:center;gap:4px;">
        <button
          type="button"
          class={props.confirmClass || "mini-btn"}
          style={
            props.confirmStyle ||
            "background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
          }
          disabled={props.disabled}
          onClick={() => props.onConfirm()}
        >
          {props.confirmLabel}
        </button>
        <button
          type="button"
          class="mini-btn"
          disabled={props.disabled}
          onClick={() => props.onCancel()}
        >
          Cancel
        </button>
      </span>
    </Show>
  );
}
