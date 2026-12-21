export interface NumberedDiffLine {
  raw: string;
  kind: "file" | "hunk" | "add" | "del" | "ctx";
  oldLine: number | null;
  newLine: number | null;
  commentLine: number | null;
  commentSide: "LEFT" | "RIGHT" | null;
}

export interface ParsedDiffFile {
  path: string;
  adds: number;
  dels: number;
  lines: string[];
}

export function classifyDiffLineKind(line: string): "file" | "hunk" | "add" | "del" | "ctx" {
  if (line.startsWith("diff --git") || line.startsWith("+++") || line.startsWith("---")) return "file";
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "ctx";
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

function isUnifiedDiffHeaderLine(line: string): boolean {
  return (
    line.startsWith("diff --git ") ||
    line.startsWith("--- ") ||
    line.startsWith("+++ ") ||
    line.startsWith("index ") ||
    line.startsWith("old mode ") ||
    line.startsWith("new mode ") ||
    line.startsWith("deleted file mode ") ||
    line.startsWith("new file mode ") ||
    line.startsWith("similarity index ") ||
    line.startsWith("rename from ") ||
    line.startsWith("rename to ") ||
    line.startsWith("Binary files ")
  );
}

/**
 * Parse a single-file unified diff (array of lines) into numbered lines with
 * old/new line numbers and GitHub PR review comment coordinates.
 */
export function parseNumberedDiffLines(rawLines: readonly string[]): NumberedDiffLine[] {
  const out: NumberedDiffLine[] = [];
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;

  for (const raw of rawLines) {
    const hunkMatch = raw.match(HUNK_HEADER_RE);
    if (hunkMatch) {
      inHunk = true;
      oldLine = Number.parseInt(hunkMatch[1], 10);
      newLine = Number.parseInt(hunkMatch[2], 10);
      out.push({
        raw,
        kind: "hunk",
        oldLine: null,
        newLine: null,
        commentLine: null,
        commentSide: null,
      });
      continue;
    }

    if (!inHunk || isUnifiedDiffHeaderLine(raw)) {
      if (isUnifiedDiffHeaderLine(raw)) inHunk = false;
      out.push({
        raw,
        kind: isUnifiedDiffHeaderLine(raw) ? "file" : classifyDiffLineKind(raw),
        oldLine: null,
        newLine: null,
        commentLine: null,
        commentSide: null,
      });
      continue;
    }

    if (raw.startsWith("\\ No newline")) {
      out.push({
        raw,
        kind: "ctx",
        oldLine: null,
        newLine: null,
        commentLine: null,
        commentSide: null,
      });
      continue;
    }

    if (raw.startsWith("+")) {
      const ln = newLine++;
      out.push({
        raw,
        kind: "add",
        oldLine: null,
        newLine: ln,
        commentLine: ln,
        commentSide: "RIGHT",
      });
    } else if (raw.startsWith("-")) {
      const ln = oldLine++;
      out.push({
        raw,
        kind: "del",
        oldLine: ln,
        newLine: null,
        commentLine: ln,
        commentSide: "LEFT",
      });
    } else {
      const o = oldLine++;
      const n = newLine++;
      out.push({
        raw,
        kind: "ctx",
        oldLine: o,
        newLine: n,
        commentLine: n,
        commentSide: "RIGHT",
      });
    }
  }

  return out;
}

/**
 * Parse a single-file unified diff string into numbered lines with exact old/new line numbers
 * and GitHub PR review comment coordinates (`LEFT` for `-` lines, `RIGHT` for `+`/context).
 */
export function parseUnifiedDiffLineNumbers(diff: string): NumberedDiffLine[] {
  if (!diff) return [];
  return parseNumberedDiffLines(diff.replace(/\r\n/g, "\n").split("\n"));
}

export function parseUnifiedDiffFiles(diff: string): ParsedDiffFile[] {
  const lines = diff.split("\n");
  const files: ParsedDiffFile[] = [];
  let current: ParsedDiffFile | null = null;

  const ensureCurrent = (path: string): ParsedDiffFile => {
    const clean = path.replace(/^[ab]\//, "").trim() || "changes";
    if (!current || current.path !== clean) {
      current = { path: clean, adds: 0, dels: 0, lines: [] };
      files.push(current);
    }
    return current;
  };

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/diff --git a\/.+ b\/(.+)$/);
      const cur = ensureCurrent(m ? m[1] : "changes");
      cur.lines.push(line);
      continue;
    }
    if (
      line.startsWith("Modified regular file ") ||
      line.startsWith("Added regular file ") ||
      line.startsWith("Removed regular file ")
    ) {
      const m = line.match(/(?:Modified|Added|Removed) regular file ([^:]+):/);
      const cur = ensureCurrent(m ? m[1] : "changes");
      cur.lines.push(line);
      continue;
    }
    if (line.startsWith("+++ ")) {
      const p = line.slice(4).trim();
      const cur = current ?? ensureCurrent(p !== "/dev/null" ? p : "changes");
      if (p !== "/dev/null" && cur.path === "changes") {
        cur.path = p.replace(/^[ab]\//, "");
      }
      cur.lines.push(line);
      continue;
    }
    const cur = current ?? ensureCurrent("changes");
    cur.lines.push(line);
    if (line.startsWith("+") && !line.startsWith("+++")) cur.adds += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) cur.dels += 1;
  }
  return files;
}
