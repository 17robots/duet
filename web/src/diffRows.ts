export interface WordDiffSeg {
  text: string;
  changed: boolean;
}

export interface WordDiffResult {
  oldSegs: WordDiffSeg[];
  newSegs: WordDiffSeg[];
}

export interface LazyWordDiffPair {
  oldLine: string;
  newLine: string;
  result?: WordDiffResult;
}

export interface ParsedUnifiedRow {
  idx: number;
  text: string;
  cls: string;
  file: string;
  oldNum: number;
  newNum: number;
  commentable: boolean;
  wordDiffPair?: LazyWordDiffPair;
}

export interface SplitDiffCell {
  text: string;
  cls: string;
  num: number;
}

export interface SplitDiffRow {
  idx: number;
  kind: "meta" | "hunk" | "pair";
  file: string;
  metaText?: string;
  metaCls?: string;
  wordDiffPair?: LazyWordDiffPair;
  left?: SplitDiffCell;
  right?: SplitDiffCell;
}

export const WORD_DIFF_MAX_LINES = 1500;
export const WORD_DIFF_MAX_BLOCK_PAIRS = 120;
export const WORD_DIFF_MAX_LINE_LENGTH = 400;

function tokenizeWords(s: string): string[] {
  return s.match(/[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_]+/g) || [];
}

function mergeSegs(segs: WordDiffSeg[]): WordDiffSeg[] {
  const out: WordDiffSeg[] = [];
  for (const s of segs) {
    if (!s.text) continue;
    const last = out[out.length - 1];
    if (last && last.changed === s.changed) {
      last.text += s.text;
    } else {
      out.push({ text: s.text, changed: s.changed });
    }
  }
  return out;
}

export function computeWordDiff(oldBody: string, newBody: string): WordDiffResult {
  if (oldBody === newBody) {
    return {
      oldSegs: [{ text: oldBody, changed: false }],
      newSegs: [{ text: newBody, changed: false }],
    };
  }
  const a = tokenizeWords(oldBody);
  const b = tokenizeWords(newBody);

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  const prefixText = a.slice(0, prefix).join("");
  const suffixText = suffix > 0 ? a.slice(a.length - suffix).join("") : "";

  const oldSegs: WordDiffSeg[] = [];
  const newSegs: WordDiffSeg[] = [];
  if (prefixText) {
    oldSegs.push({ text: prefixText, changed: false });
    newSegs.push({ text: prefixText, changed: false });
  }

  if (aMid.length === 0 || bMid.length === 0 || aMid.length > 120 || bMid.length > 120) {
    if (aMid.length > 0) oldSegs.push({ text: aMid.join(""), changed: true });
    if (bMid.length > 0) newSegs.push({ text: bMid.join(""), changed: true });
  } else {
    // Compact LCS over remaining mid tokens
    const m = aMid.length;
    const n = bMid.length;
    const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let r = m - 1; r >= 0; r--) {
      for (let c = n - 1; c >= 0; c--) {
        if (aMid[r] === bMid[c]) dp[r][c] = dp[r + 1][c + 1] + 1;
        else dp[r][c] = dp[r + 1][c] >= dp[r][c + 1] ? dp[r + 1][c] : dp[r][c + 1];
      }
    }
    let ai = 0;
    let bi = 0;
    while (ai < m && bi < n) {
      if (aMid[ai] === bMid[bi]) {
        oldSegs.push({ text: aMid[ai], changed: false });
        newSegs.push({ text: bMid[bi], changed: false });
        ai++;
        bi++;
      } else if (dp[ai + 1][bi] >= dp[ai][bi + 1]) {
        oldSegs.push({ text: aMid[ai], changed: true });
        ai++;
      } else {
        newSegs.push({ text: bMid[bi], changed: true });
        bi++;
      }
    }
    while (ai < m) oldSegs.push({ text: aMid[ai++], changed: true });
    while (bi < n) newSegs.push({ text: bMid[bi++], changed: true });
  }

  if (suffixText) {
    oldSegs.push({ text: suffixText, changed: false });
    newSegs.push({ text: suffixText, changed: false });
  }

  return { oldSegs: mergeSegs(oldSegs), newSegs: mergeSegs(newSegs) };
}

/** Resolve and cache word-diff segments lazily on first render of either side of a pair. */
export function resolveWordDiffPair(pair: LazyWordDiffPair): WordDiffResult {
  if (!pair.result) {
    pair.result = computeWordDiff(pair.oldLine.slice(1), pair.newLine.slice(1));
  }
  return pair.result;
}

export function getUnifiedRowWordSegs(row: ParsedUnifiedRow): WordDiffSeg[] | undefined {
  if (!row.wordDiffPair) return undefined;
  const resolved = resolveWordDiffPair(row.wordDiffPair);
  return row.cls === "dl-del" ? resolved.oldSegs : resolved.newSegs;
}

export function getSplitRowWordSegs(row: SplitDiffRow, side: "left" | "right"): WordDiffSeg[] | undefined {
  if (!row.wordDiffPair) return undefined;
  const resolved = resolveWordDiffPair(row.wordDiffPair);
  return side === "left" ? resolved.oldSegs : resolved.newSegs;
}

export function classifyDiffLine(line: string): string {
  if (line.startsWith("diff --git") || line.startsWith("index ") || line.startsWith("commit ")) {
    return "dl-meta";
  }
  if (line.startsWith("+++") || line.startsWith("---")) return "dl-file";
  if (line.startsWith("@@")) return "dl-hunk";
  if (line.startsWith("+")) return "dl-add";
  if (line.startsWith("-")) return "dl-del";
  return "dl-ctx";
}

export function buildUnifiedRows(raw: string[]): ParsedUnifiedRow[] {
  let currentFile = "";
  let oldLn = 0;
  let newLn = 0;
  const rows: ParsedUnifiedRow[] = raw.map((text, idx) => {
    if (text.startsWith("+++ b/")) currentFile = text.slice(6).trim();
    else if (text.startsWith("+++ ")) currentFile = text.slice(4).trim();
    const cls = classifyDiffLine(text);
    let oldNum = 0;
    let newNum = 0;
    if (cls === "dl-hunk") {
      const m = text.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) {
        oldLn = Number(m[1]);
        newLn = Number(m[2]);
      }
    } else if (cls === "dl-del") {
      oldNum = oldLn++;
    } else if (cls === "dl-add") {
      newNum = newLn++;
    } else if (cls === "dl-ctx") {
      oldNum = oldLn++;
      newNum = newLn++;
    }
    const commentable = cls === "dl-add" || cls === "dl-del" || cls === "dl-ctx";
    return { idx, text, cls, file: currentFile, oldNum, newNum, commentable };
  });

  // Link paired contiguous - / + blocks for lazy on-demand word-diff computation at render time.
  // Skip pairing on huge diffs or very long minified lines so large diffs stay fast.
  if (rows.length <= WORD_DIFF_MAX_LINES) {
    let i = 0;
    while (i < rows.length) {
      if (rows[i].cls === "dl-del") {
        const delStart = i;
        while (i < rows.length && rows[i].cls === "dl-del") i++;
        const addStart = i;
        while (i < rows.length && rows[i].cls === "dl-add") i++;
        const delCount = addStart - delStart;
        const addCount = i - addStart;
        const pairCount = Math.min(delCount, addCount);
        if (pairCount <= WORD_DIFF_MAX_BLOCK_PAIRS) {
          for (let p = 0; p < pairCount; p++) {
            const dRow = rows[delStart + p];
            const aRow = rows[addStart + p];
            if (dRow.text.length > WORD_DIFF_MAX_LINE_LENGTH || aRow.text.length > WORD_DIFF_MAX_LINE_LENGTH) {
              continue;
            }
            const pair: LazyWordDiffPair = { oldLine: dRow.text, newLine: aRow.text };
            dRow.wordDiffPair = pair;
            aRow.wordDiffPair = pair;
          }
        }
      } else {
        i++;
      }
    }
  }
  return rows;
}

export function buildSplitRows(diff: string): SplitDiffRow[] {
  const raw = diff ? diff.replace(/\r\n/g, "\n").split("\n") : [];
  const rows: SplitDiffRow[] = [];
  let currentFile = "";
  let oldLn = 0;
  let newLn = 0;
  let i = 0;
  let seq = 0;

  while (i < raw.length) {
    const line = raw[i];
    if (line.startsWith("+++ b/")) currentFile = line.slice(6).trim();
    else if (line.startsWith("+++ ")) currentFile = line.slice(4).trim();
    const cls = classifyDiffLine(line);

    if (cls === "dl-hunk") {
      const m = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) {
        oldLn = Number(m[1]);
        newLn = Number(m[2]);
      }
      rows.push({ idx: seq++, kind: "hunk", file: currentFile, metaText: line, metaCls: cls });
      i += 1;
      continue;
    }

    if (cls === "dl-meta" || cls === "dl-file") {
      rows.push({ idx: seq++, kind: "meta", file: currentFile, metaText: line, metaCls: cls });
      i += 1;
      continue;
    }

    if (cls === "dl-del" || cls === "dl-add") {
      const dels: Array<{ text: string; num: number }> = [];
      const adds: Array<{ text: string; num: number }> = [];
      while (i < raw.length && classifyDiffLine(raw[i]) === "dl-del") {
        dels.push({ text: raw[i], num: oldLn++ });
        i += 1;
      }
      while (i < raw.length && classifyDiffLine(raw[i]) === "dl-add") {
        adds.push({ text: raw[i], num: newLn++ });
        i += 1;
      }
      const pairs = Math.max(dels.length, adds.length);
      const allowWordDiff = raw.length <= WORD_DIFF_MAX_LINES && pairs <= WORD_DIFF_MAX_BLOCK_PAIRS;
      for (let p = 0; p < pairs; p++) {
        let wordDiffPair: LazyWordDiffPair | undefined;
        if (
          allowWordDiff &&
          dels[p] &&
          adds[p] &&
          dels[p].text.length <= WORD_DIFF_MAX_LINE_LENGTH &&
          adds[p].text.length <= WORD_DIFF_MAX_LINE_LENGTH
        ) {
          wordDiffPair = { oldLine: dels[p].text, newLine: adds[p].text };
        }
        rows.push({
          idx: seq++,
          kind: "pair",
          file: currentFile,
          wordDiffPair,
          left: dels[p] ? { text: dels[p].text, cls: "dl-del", num: dels[p].num } : undefined,
          right: adds[p] ? { text: adds[p].text, cls: "dl-add", num: adds[p].num } : undefined,
        });
      }
      continue;
    }

    rows.push({
      idx: seq++,
      kind: "pair",
      file: currentFile,
      left: { text: line, cls: "dl-ctx", num: oldLn++ },
      right: { text: line, cls: "dl-ctx", num: newLn++ },
    });
    i += 1;
  }
  return rows;
}

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function parseHunkCounts(line: string): { oldCount: number; newCount: number } | null {
  const m = HUNK_HEADER_RE.exec(line);
  if (!m) return null;
  const oldCount = m[2] !== undefined ? Number.parseInt(m[2], 10) : 1;
  const newCount = m[4] !== undefined ? Number.parseInt(m[4], 10) : 1;
  return { oldCount, newCount };
}

export function extractSingleHunkPatch(rawLines: string[], hunkIdx: number): string {
  if (hunkIdx < 0 || hunkIdx >= rawLines.length) return "";
  const targetHunkLine = rawLines[hunkIdx];
  if (!targetHunkLine.startsWith("@@")) return "";

  let scanStart = 0;
  for (let i = hunkIdx - 1; i >= 0; i--) {
    if (rawLines[i].startsWith("diff --git ")) {
      scanStart = i;
      break;
    }
  }

  let minusLine = "";
  let plusLine = "";
  let inHunk = false;
  let oldRem = 0;
  let newRem = 0;

  for (let i = scanStart; i < hunkIdx; i++) {
    const l = rawLines[i];
    if (inHunk) {
      if (oldRem <= 0 && newRem <= 0) {
        if (l.startsWith("\\")) continue;
        inHunk = false;
      } else {
        if (l.startsWith("\\")) continue;
        if (l.startsWith("-")) {
          oldRem -= 1;
        } else if (l.startsWith("+")) {
          newRem -= 1;
        } else {
          oldRem -= 1;
          newRem -= 1;
        }
        continue;
      }
    }

    if (l.startsWith("diff --git ")) {
      minusLine = "";
      plusLine = "";
    } else if (l.startsWith("--- ")) {
      minusLine = l;
    } else if (l.startsWith("+++ ")) {
      plusLine = l;
    } else if (l.startsWith("@@")) {
      const counts = parseHunkCounts(l);
      if (counts) {
        oldRem = counts.oldCount;
        newRem = counts.newCount;
        inHunk = oldRem > 0 || newRem > 0;
      }
    }
  }

  if (!minusLine || !plusLine) return "";

  const out: string[] = [minusLine, plusLine, targetHunkLine];
  const targetCounts = parseHunkCounts(targetHunkLine);
  if (targetCounts) {
    let remOld = targetCounts.oldCount;
    let remNew = targetCounts.newCount;
    for (let i = hunkIdx + 1; i < rawLines.length; i++) {
      const l = rawLines[i];
      if (remOld <= 0 && remNew <= 0) {
        if (l.startsWith("\\")) {
          out.push(l);
          continue;
        }
        break;
      }
      if (l.startsWith("\\")) {
        out.push(l);
        continue;
      }
      if (l.startsWith("-")) {
        remOld -= 1;
      } else if (l.startsWith("+")) {
        remNew -= 1;
      } else {
        remOld -= 1;
        remNew -= 1;
      }
      out.push(l);
    }
  } else {
    for (let i = hunkIdx + 1; i < rawLines.length; i++) {
      const l = rawLines[i];
      if (l.startsWith("@@") || l.startsWith("diff --git ")) {
        break;
      }
      out.push(l);
    }
  }

  return `${out.join("\n")}\n`;
}
