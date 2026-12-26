export type SyntaxTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "number"
  | "comment"
  | "type"
  | "func"
  | "punct"
  | "add"
  | "del"
  | "hunk";

export interface SyntaxToken {
  kind: SyntaxTokenKind;
  text: string;
}

const MAX_HIGHLIGHT_CHARS = 18_000;
const CACHE_MAX = 120;
const tokenCache = new Map<string, SyntaxToken[][]>();

const JS_TS_KEYWORDS = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue",
  "debugger", "default", "delete", "do", "else", "enum", "export", "extends",
  "false", "finally", "for", "from", "function", "if", "implements", "import",
  "in", "instanceof", "interface", "let", "new", "null", "of", "package",
  "private", "protected", "public", "readonly", "return", "static", "super",
  "switch", "this", "throw", "true", "try", "type", "typeof", "undefined",
  "var", "void", "while", "with", "yield", "as", "is", "keyof", "infer", "satisfies",
]);

const PY_KEYWORDS = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break",
  "class", "continue", "def", "del", "elif", "else", "except", "finally",
  "for", "from", "global", "if", "import", "in", "is", "lambda", "match",
  "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield",
]);

const RUST_DYN_GO_KEYWORDS = new Set([
  "as", "async", "await", "break", "case", "catch", "chan", "const", "continue",
  "crate", "default", "defer", "dyn", "else", "enum", "extern", "fallthrough",
  "false", "fn", "for", "func", "go", "goto", "if", "impl", "import", "in",
  "interface", "let", "loop", "map", "match", "mod", "move", "mut", "nil",
  "null", "package", "pub", "range", "ref", "region", "return", "select",
  "self", "Self", "static", "struct", "super", "switch", "trait", "true",
  "try", "type", "unsafe", "use", "var", "where", "while", "union", "comptime",
]);

const SHELL_KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
  "until", "case", "esac", "function", "return", "export", "local", "readonly",
  "unset", "shift", "exit", "trap", "set", "source", "true", "false",
]);

const SQL_KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "ON",
  "GROUP", "BY", "ORDER", "ASC", "DESC", "LIMIT", "OFFSET", "INSERT", "INTO",
  "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "INDEX", "ALTER",
  "DROP", "AND", "OR", "NOT", "IN", "IS", "NULL", "AS", "DISTINCT", "COUNT",
  "SUM", "AVG", "MIN", "MAX", "HAVING", "UNION", "ALL", "CASE", "WHEN", "THEN", "ELSE", "END",
]);

export function normalizeSyntaxLang(raw?: string): string {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "typescript" || s === "tsx" || s === "mts" || s === "cts") return "ts";
  if (s === "javascript" || s === "jsx" || s === "mjs" || s === "cjs") return "js";
  if (s === "python" || s === "py3") return "py";
  if (s === "rust") return "rs";
  if (s === "golang") return "go";
  if (s === "bash" || s === "zsh" || s === "shell" || s === "console" || s === "fish") return "sh";
  if (s === "jsonc" || s === "json5") return "json";
  if (s === "yml") return "yaml";
  if (s === "patch") return "diff";
  if (s === "scss" || s === "less") return "css";
  if (s === "xml" || s === "svg") return "html";
  if (s === "cpp" || s === "cc" || s === "cxx" || s === "hpp" || s === "h") return "c";
  return s;
}

export function isShellLang(raw?: string): boolean {
  return normalizeSyntaxLang(raw) === "sh";
}

function keywordsForLang(lang: string): Set<string> | null {
  switch (lang) {
    case "ts":
    case "js":
      return JS_TS_KEYWORDS;
    case "py":
      return PY_KEYWORDS;
    case "rs":
    case "go":
    case "dyn":
    case "dcf":
    case "zig":
    case "c":
      return RUST_DYN_GO_KEYWORDS;
    case "sh":
      return SHELL_KEYWORDS;
    case "sql":
      return SQL_KEYWORDS;
    default:
      return null;
  }
}

function pushToken(out: SyntaxToken[], kind: SyntaxTokenKind, text: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) {
    last.text += text;
  } else {
    out.push({ kind, text });
  }
}

function tokenizeDiffLine(line: string): SyntaxToken[] {
  if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git")) {
    return [{ kind: "comment", text: line }];
  }
  if (line.startsWith("@@")) {
    return [{ kind: "hunk", text: line }];
  }
  if (line.startsWith("+")) {
    return [{ kind: "add", text: line }];
  }
  if (line.startsWith("-")) {
    return [{ kind: "del", text: line }];
  }
  return [{ kind: "plain", text: line }];
}

function tokenizeJsonLine(line: string): SyntaxToken[] {
  const out: SyntaxToken[] = [];
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],:])/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m.index > lastIdx) pushToken(out, "plain", line.slice(lastIdx, m.index));
    if (m[1]) {
      pushToken(out, m[2] ? "type" : "string", m[1]);
      if (m[2]) pushToken(out, "punct", m[2]);
    } else if (m[3]) {
      pushToken(out, "number", m[3]);
    } else if (m[4]) {
      pushToken(out, "keyword", m[4]);
    } else if (m[5]) {
      pushToken(out, "punct", m[5]);
    }
    lastIdx = re.lastIndex;
  }
  if (lastIdx < line.length) pushToken(out, "plain", line.slice(lastIdx));
  return out;
}

function tokenizeYamlLine(line: string): SyntaxToken[] {
  const out: SyntaxToken[] = [];
  const trimmed = line.trimStart();
  if (trimmed.startsWith("#")) {
    return [{ kind: "comment", text: line }];
  }
  const kv = /^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/.exec(line);
  if (kv) {
    if (kv[1]) pushToken(out, "punct", kv[1]);
    pushToken(out, "type", kv[2]);
    pushToken(out, "punct", kv[3]);
    const val = kv[4];
    if (val) {
      if (/^(?:true|false|null|~)$/i.test(val.trim())) pushToken(out, "keyword", val);
      else if (/^-?\d+(?:\.\d+)?$/.test(val.trim())) pushToken(out, "number", val);
      else if (/^["']/.test(val.trim())) pushToken(out, "string", val);
      else pushToken(out, "plain", val);
    }
    return out;
  }
  return [{ kind: "plain", text: line }];
}

function tokenizeGenericLine(
  line: string,
  lang: string,
  keywords: Set<string> | null,
  inBlockComment: boolean,
): { tokens: SyntaxToken[]; inBlockComment: boolean } {
  const out: SyntaxToken[] = [];
  const supportsSlashComment = lang !== "py" && lang !== "sh" && lang !== "yaml" && lang !== "toml";
  const supportsHashComment = lang === "py" || lang === "sh" || lang === "yaml" || lang === "toml";
  const supportsDashComment = lang === "sql" || lang === "lua";
  const isSql = lang === "sql";

  let i = 0;
  let blockComment = inBlockComment;
  const n = line.length;

  while (i < n) {
    if (blockComment) {
      const end = line.indexOf("*/", i);
      if (end < 0) {
        pushToken(out, "comment", line.slice(i));
        return { tokens: out, inBlockComment: true };
      }
      pushToken(out, "comment", line.slice(i, end + 2));
      i = end + 2;
      blockComment = false;
      continue;
    }

    const ch = line[i];
    const next = i + 1 < n ? line[i + 1] : "";

    // Line comments
    if (supportsSlashComment && ch === "/" && next === "/") {
      pushToken(out, "comment", line.slice(i));
      break;
    }
    if (supportsSlashComment && ch === "/" && next === "*") {
      const end = line.indexOf("*/", i + 2);
      if (end < 0) {
        pushToken(out, "comment", line.slice(i));
        blockComment = true;
        break;
      }
      pushToken(out, "comment", line.slice(i, end + 2));
      i = end + 2;
      continue;
    }
    if (supportsHashComment && ch === "#") {
      pushToken(out, "comment", line.slice(i));
      break;
    }
    if (supportsDashComment && ch === "-" && next === "-") {
      pushToken(out, "comment", line.slice(i));
      break;
    }

    // Strings
    if (ch === '"' || ch === "'" || (ch === "`" && (lang === "ts" || lang === "js" || lang === "go" || lang === "dyn" || lang === "sh"))) {
      let j = i + 1;
      while (j < n) {
        if (line[j] === "\\" && j + 1 < n) {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      pushToken(out, "string", line.slice(i, j));
      i = j;
      continue;
    }

    // Shell flags & variables
    if (lang === "sh" && ch === "$" && i + 1 < n && /[A-Za-z_{0-9?]/.test(next)) {
      let j = i + 1;
      if (line[j] === "{") {
        const close = line.indexOf("}", j + 1);
        j = close >= 0 ? close + 1 : n;
      } else {
        while (j < n && /[A-Za-z0-9_?]/.test(line[j])) j++;
      }
      pushToken(out, "type", line.slice(i, j));
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < n && /[0-9a-fA-FxXoObB._]/.test(line[j])) j++;
      pushToken(out, "number", line.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers, keywords, types, functions
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (keywords && (keywords.has(word) || (isSql && keywords.has(word.toUpperCase())))) {
        pushToken(out, "keyword", word);
      } else if (j < n && line[j] === "(") {
        pushToken(out, "func", word);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
        pushToken(out, "type", word);
      } else {
        pushToken(out, "plain", word);
      }
      i = j;
      continue;
    }

    // Punctuation
    if (/[{}()[\].,:;?!=<>+\-*/%&|^~]/.test(ch)) {
      pushToken(out, "punct", ch);
      i += 1;
      continue;
    }

    pushToken(out, "plain", ch);
    i += 1;
  }

  return { tokens: out, inBlockComment: blockComment };
}

/**
 * Lightweight zero-dependency line-by-line syntax tokenizer for mobile code blocks.
 * Caches results and gracefully skips highlighting on oversized payloads (>18 KB).
 */
export function tokenizeCode(code: string, rawLang?: string): SyntaxToken[][] {
  const src = code || "";
  const lang = normalizeSyntaxLang(rawLang);
  const lines = src.split("\n");
  if (!src || src.length > MAX_HIGHLIGHT_CHARS || !lang || lang === "text" || lang === "txt" || lang === "plain") {
    return lines.map((ln) => [{ kind: "plain", text: ln }]);
  }

  const cacheKey = `${lang}:${src.length}:${src.slice(0, 64)}:${src.slice(-32)}`;
  const hit = tokenCache.get(cacheKey);
  if (hit && hit.length === lines.length) {
    // Verify exact match only on quick checksum
    let exact = true;
    for (let i = 0; i < lines.length; i++) {
      let joined = "";
      for (const tok of hit[i]) joined += tok.text;
      if (joined !== lines[i]) {
        exact = false;
        break;
      }
    }
    if (exact) {
      tokenCache.delete(cacheKey);
      tokenCache.set(cacheKey, hit);
      return hit;
    }
  }

  const result: SyntaxToken[][] = [];
  if (lang === "diff") {
    for (const ln of lines) result.push(tokenizeDiffLine(ln));
  } else if (lang === "json") {
    for (const ln of lines) result.push(tokenizeJsonLine(ln));
  } else if (lang === "yaml" || lang === "toml") {
    for (const ln of lines) result.push(tokenizeYamlLine(ln));
  } else {
    const keywords = keywordsForLang(lang);
    let inBlockComment = false;
    for (const ln of lines) {
      const r = tokenizeGenericLine(ln, lang, keywords, inBlockComment);
      inBlockComment = r.inBlockComment;
      result.push(r.tokens.length > 0 ? r.tokens : [{ kind: "plain", text: "" }]);
    }
  }

  tokenCache.set(cacheKey, result);
  if (tokenCache.size > CACHE_MAX) {
    const oldest = tokenCache.keys().next().value;
    if (oldest !== undefined) tokenCache.delete(oldest);
  }
  return result;
}
