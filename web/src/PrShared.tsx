import { For, Show, type Accessor, type Setter } from "solid-js";
import { parsePrUrl, prChecksSummary, type PrReference } from "@duet/core/pr";
import { api } from "./api";
import type { PrCheckItem, PrInspectResponse, PrSummary } from "./types";
import { safeHttpUrl } from "./urlSafety";
import { isSpellCheckEnabled } from "./spellcheck";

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

import {
  classifyDiffLineKind,
  parseNumberedDiffLines,
  parseUnifiedDiffLineNumbers,
  type NumberedDiffLine,
} from "./diffParse";
export {
  classifyDiffLineKind,
  parseNumberedDiffLines,
  parseUnifiedDiffLineNumbers,
  type NumberedDiffLine,
};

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

export function Spinner(props: {
  size?: number;
  strokeWidth?: number;
  class?: string;
  label?: string;
}) {
  const size = () => props.size ?? 12;
  const bw = () => props.strokeWidth ?? (size() <= 11 ? 1.5 : 1.75);
  return (
    <span
      class={`duet-spinner ${props.class ?? ""}`}
      style={`width:${size()}px;height:${size()}px;border-width:${bw()}px;`}
      role={props.label ? "status" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    />
  );
}

export function prInboxChecksTone(
  info: PrInspectResponse | null | undefined,
  summary?: PrSummary | null,
): "failing" | "running" | "passing" | "none" {
  const { tone } = prChecksSummary(info);
  if (tone === "fail") return "failing";
  if (tone === "pending") return "running";
  if (tone === "pass") return "passing";
  if (summary) {
    const failed = summary.checks_failed ?? 0;
    const pending = summary.checks_pending ?? 0;
    const passed = summary.checks_passed ?? 0;
    const total = summary.checks_total ?? failed + pending + passed;
    if (failed > 0) return "failing";
    if (pending > 0) return "running";
    if (total > 0 && passed > 0) return "passing";
  }
  return "none";
}

export function prSummaryChecksCounts(
  info: PrInspectResponse | null | undefined,
  summary?: PrSummary | null,
): { passed: number; failed: number; pending: number; total: number } {
  if (info && info.checks && info.checks.length > 0) {
    return {
      passed: info.checks_pass,
      failed: info.checks_fail,
      pending: info.checks_pending,
      total: info.checks.length,
    };
  }
  if (summary) {
    const passed = summary.checks_passed ?? 0;
    const failed = summary.checks_failed ?? 0;
    const pending = summary.checks_pending ?? 0;
    const total = summary.checks_total ?? passed + failed + pending;
    return { passed, failed, pending, total };
  }
  return { passed: 0, failed: 0, pending: 0, total: 0 };
}

export async function togglePrFileViewedOptimistic(
  prNum: string,
  dir: string,
  filePath: string,
  getSet: Accessor<Set<string>>,
  setSet: Setter<Set<string>>,
  headSha?: string,
): Promise<void> {
  const next = !getSet().has(filePath);
  setSet((prev) => {
    const s = new Set(prev);
    if (next) s.add(filePath);
    else s.delete(filePath);
    return s;
  });
  try {
    const res = await api.prViewedSet(prNum, dir, filePath, next, headSha);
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
        spellcheck={isSpellCheckEnabled()}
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
  const isPending = () => props.check.bucket === "pending";
  const glyph = () => prCheckBucketGlyph(props.check.bucket, "•");
  const safeLink = () => safeHttpUrl(props.check.link);
  const title = () => `${props.check.name}: ${props.check.state}`;
  const icon = () => (
    <Show when={isPending()} fallback={<span>{glyph()}</span>}>
      <Spinner size={10} />
    </Show>
  );
  return (
    <Show
      when={safeLink()}
      fallback={
        <span class={`pr-check-pill ${cls()}`} title={title()}>
          {icon()}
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
          {icon()}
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
  busy?: boolean;
  removingItem?: string;
  onInput: (val: string) => void;
  onAdd: (val: string) => void;
  onRemove: (item: string) => void;
}) {
  return (
    <div style="display:flex;flex-direction:column;gap:4px;">
      <span style="font-size:11px;color:var(--text-dim);display:inline-flex;align-items:center;gap:5px;">
        <span>{props.label}</span>
        <Show when={props.busy && !props.removingItem}>
          <Spinner size={10} />
        </Show>
      </span>
      <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
        <For each={props.items}>
          {(item) => {
            const isRemoving = () => Boolean(props.removingItem && props.removingItem === item);
            return (
              <span class="tp-tag" style="display:inline-flex;align-items:center;gap:4px;">
                <span>
                  {props.prefix || ""}
                  {item}
                </span>
                <button
                  type="button"
                  style="background:none;border:none;color:inherit;cursor:pointer;padding:0 2px;display:inline-flex;align-items:center;"
                  title={`Remove ${props.removeVerb} ${item}`}
                  disabled={props.busy}
                  onClick={() => props.onRemove(item)}
                >
                  <Show when={isRemoving()} fallback="×">
                    <Spinner size={9} />
                  </Show>
                </button>
              </span>
            );
          }}
        </For>
        <form
          style="display:inline-flex;gap:4px;align-items:center;"
          onSubmit={(e) => {
            e.preventDefault();
            if (props.busy) return;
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
            disabled={props.busy}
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
  busy?: boolean;
  busyLabel?: string;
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
          class={`${props.triggerClass || "mini-btn danger-text"} pr-inline-spinner-btn`}
          style={props.triggerStyle}
          title={props.triggerTitle}
          disabled={props.disabled || props.busy}
          onClick={() => props.onRequest()}
        >
          <Show when={props.busy}>
            <Spinner size={11} />
          </Show>
          <span>{props.busy && props.busyLabel ? props.busyLabel : props.triggerLabel}</span>
        </button>
      }
    >
      <span style="display:inline-flex;align-items:center;gap:4px;">
        <button
          type="button"
          class={`${props.confirmClass || "mini-btn"} pr-inline-spinner-btn`}
          style={
            props.confirmStyle ||
            "background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
          }
          disabled={props.disabled || props.busy}
          onClick={() => props.onConfirm()}
        >
          <Show when={props.busy}>
            <Spinner size={11} />
          </Show>
          <span>{props.busy && props.busyLabel ? props.busyLabel : props.confirmLabel}</span>
        </button>
        <button
          type="button"
          class="mini-btn"
          disabled={props.disabled || props.busy}
          onClick={() => props.onCancel()}
        >
          Cancel
        </button>
      </span>
    </Show>
  );
}
