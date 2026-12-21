export interface TerminalFileLinkMatch {
  text: string;
  path: string;
  line?: number;
  column?: number;
  startIndex: number;
  endIndex: number;
}

const KNOWN_EXTENSIONS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts",
  "dyn", "dcf", "rs", "go", "py", "rb", "php", "java", "kt", "swift",
  "c", "h", "cc", "cpp", "hpp", "cs", "zig", "nim", "lua", "sh", "bash", "zsh", "fish",
  "json", "jsonc", "yaml", "yml", "toml", "ini", "env", "conf", "cfg",
  "md", "mdx", "txt", "rst", "html", "htm", "css", "scss", "less", "svg", "xml",
  "sql", "graphql", "gql", "proto", "prisma", "dockerfile", "makefile", "lock",
]);

const KNOWN_BASENAMES = new Set([
  "Makefile", "Dockerfile", "README", "LICENSE", "Cargo.toml", "package.json",
  "tsconfig.json", "VERSION", "PKGBUILD", "Justfile",
]);

// Matches paths like:
// - web/src/App.tsx:120:5
// - ./src/foo.ts:42
// - /abs/path/file.dyn:10
// - mobile/src/ThreadScreen.tsx(330,12)
// - package.json
const FILE_LINK_RE =
  /(^|[\s([{"'`=,])((?:(?:\.\.?\/|\/|~\/)?(?:[A-Za-z0-9_.@-]+\/)+[A-Za-z0-9_.@-]+|[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,10})(?::(\d+)(?::(\d+))?|\((\d+)(?:,(\d+))?\))?)/g;

const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const VERSION_OR_IP_RE = /^(?:v?\d+(?:\.\d+)+(?::\d+)?)$/;

function isLikelyFilePath(rawPath: string): boolean {
  if (!rawPath || rawPath.length < 2) return false;
  if (URL_SCHEME_RE.test(rawPath)) return false;
  if (VERSION_OR_IP_RE.test(rawPath)) return false;
  if (rawPath.startsWith("http:") || rawPath.startsWith("https:") || rawPath.startsWith("mailto:")) {
    return false;
  }
  const clean = rawPath.replace(/\/+$/, "");
  const parts = clean.split("/");
  const base = parts[parts.length - 1] || "";
  if (!base || base === "." || base === "..") return false;
  if (KNOWN_BASENAMES.has(base)) return true;

  const dotIdx = base.lastIndexOf(".");
  if (dotIdx > 0 && dotIdx < base.length - 1) {
    const ext = base.slice(dotIdx + 1).toLowerCase();
    if (KNOWN_EXTENSIONS.has(ext)) return true;
  }

  // Require an explicit path separator for extensionless/unknown-extension paths, and avoid bare /flags or /tmp-like noise unless multi-segment
  if (clean.includes("/")) {
    const nonEmpty = parts.filter((p) => p && p !== "." && p !== "..");
    if (nonEmpty.length >= 2 && /[A-Za-z]/.test(base) && dotIdx > 0) {
      return true;
    }
  }
  return false;
}

export function findTerminalFileLinks(lineText: string): TerminalFileLinkMatch[] {
  if (!lineText) return [];
  const matches: TerminalFileLinkMatch[] = [];
  FILE_LINK_RE.lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = FILE_LINK_RE.exec(lineText)) !== null) {
    const prefix = m[1] || "";
    const full = m[2] || "";
    if (!full) continue;

    const startIndex = m.index + prefix.length;
    // Skip paths inside URLs like https://github.com/org/repo/blob/main/file.ts
    const before = lineText.slice(Math.max(0, startIndex - 12), startIndex);
    if (/(?:https?|wss?|file|git|ssh):\/\/$/i.test(before)) continue;

    const lineStr = m[3] || m[5];
    const colStr = m[4] || m[6];

    // Strip :line(:col) or (line,col) suffix to inspect base path
    let rawPath = full;
    if (m[3]) {
      rawPath = full.slice(0, full.length - (`:${m[3]}${m[4] ? `:${m[4]}` : ""}`).length);
    } else if (m[5]) {
      rawPath = full.slice(0, full.length - (`(${m[5]}${m[6] ? `,${m[6]}` : ""})`).length);
    }

    if (!isLikelyFilePath(rawPath)) continue;

    const line = lineStr ? Number.parseInt(lineStr, 10) : undefined;
    const column = colStr ? Number.parseInt(colStr, 10) : undefined;

    matches.push({
      text: full,
      path: rawPath,
      line: Number.isFinite(line) && (line as number) > 0 ? line : undefined,
      column: Number.isFinite(column) && (column as number) > 0 ? column : undefined,
      startIndex,
      endIndex: startIndex + full.length,
    });
  }

  return matches;
}

export function resolveTerminalFilePath(rawPath: string, terminalCwd: string): string {
  const cleanPath = rawPath.trim();
  if (!cleanPath) return cleanPath;
  if (cleanPath.startsWith("/") || cleanPath.startsWith("~/")) {
    return cleanPath;
  }
  const base = (terminalCwd || "").trim().replace(/\/+$/, "");
  if (!base || base === ".") {
    return cleanPath.replace(/^\.\//, "");
  }
  const isAbs = base.startsWith("/");
  const segs = base.split("/").filter(Boolean);
  for (const part of cleanPath.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (segs.length > 0) segs.pop();
    } else {
      segs.push(part);
    }
  }
  return isAbs ? `/${segs.join("/")}` : segs.join("/");
}
