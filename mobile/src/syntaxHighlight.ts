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

const CF_DIGIT = 1;
const CF_IDENT_START = 2;
const CF_IDENT_CONT = 4;
const CF_NUM_CONT = 8;
const CF_PUNCT = 16;
const CF_SHELL_START = 32;
const CF_SHELL_CONT = 64;

const CHAR_FLAGS = new Uint8Array(128);
(() => {
  for (let c = 48; c <= 57; c++) {
    CHAR_FLAGS[c] |= CF_DIGIT | CF_IDENT_CONT | CF_NUM_CONT | CF_SHELL_START | CF_SHELL_CONT;
  }
  for (let c = 65; c <= 90; c++) {
    CHAR_FLAGS[c] |= CF_IDENT_START | CF_IDENT_CONT | CF_SHELL_START | CF_SHELL_CONT;
  }
  for (let c = 97; c <= 122; c++) {
    CHAR_FLAGS[c] |= CF_IDENT_START | CF_IDENT_CONT | CF_SHELL_START | CF_SHELL_CONT;
  }
  // Hex / radix / numeric separators: a-f, A-F, x, X, o, O, b, B, ., _
  for (const ch of "abcdefABCDEFxXoObB._") {
    CHAR_FLAGS[ch.charCodeAt(0)] |= CF_NUM_CONT;
  }
  CHAR_FLAGS[95] |= CF_IDENT_START | CF_IDENT_CONT | CF_SHELL_START | CF_SHELL_CONT; // _
  CHAR_FLAGS[36] |= CF_IDENT_START | CF_IDENT_CONT; // $
  CHAR_FLAGS[123] |= CF_SHELL_START; // {
  CHAR_FLAGS[63] |= CF_SHELL_START | CF_SHELL_CONT; // ?
  for (const ch of "{}()[].,:;?!=<>+-*/%&|^~") {
    CHAR_FLAGS[ch.charCodeAt(0)] |= CF_PUNCT;
  }
})();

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
  const supportsBacktick = lang === "ts" || lang === "js" || lang === "go" || lang === "dyn" || lang === "sh";
  const isSql = lang === "sql";
  const isSh = lang === "sh";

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

    const c = line.charCodeAt(i);

    // Fast whitespace skip
    if (c === 32 || c === 9) {
      let j = i + 1;
      while (j < n) {
        const wc = line.charCodeAt(j);
        if (wc !== 32 && wc !== 9) break;
        j++;
      }
      pushToken(out, "plain", line.slice(i, j));
      i = j;
      continue;
    }

    const nextC = i + 1 < n ? line.charCodeAt(i + 1) : 0;

    // Line & block comments
    if (supportsSlashComment && c === 47) {
      if (nextC === 47) {
        pushToken(out, "comment", line.slice(i));
        break;
      }
      if (nextC === 42) {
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
    }
    if (supportsHashComment && c === 35) {
      pushToken(out, "comment", line.slice(i));
      break;
    }
    if (supportsDashComment && c === 45 && nextC === 45) {
      pushToken(out, "comment", line.slice(i));
      break;
    }

    // Strings: " (34), ' (39), ` (96)
    if (c === 34 || c === 39 || (c === 96 && supportsBacktick)) {
      let j = i + 1;
      while (j < n) {
        const sc = line.charCodeAt(j);
        if (sc === 92 && j + 1 < n) {
          j += 2;
          continue;
        }
        if (sc === c) {
          j += 1;
          break;
        }
        j += 1;
      }
      pushToken(out, "string", line.slice(i, j));
      i = j;
      continue;
    }

    // Shell flags & variables ($ = 36, { = 123)
    if (isSh && c === 36 && nextC < 128 && (CHAR_FLAGS[nextC] & CF_SHELL_START) !== 0) {
      let j = i + 1;
      if (nextC === 123) {
        const close = line.indexOf("}", j + 1);
        j = close >= 0 ? close + 1 : n;
      } else {
        while (j < n) {
          const vc = line.charCodeAt(j);
          if (vc >= 128 || (CHAR_FLAGS[vc] & CF_SHELL_CONT) === 0) break;
          j++;
        }
      }
      pushToken(out, "type", line.slice(i, j));
      i = j;
      continue;
    }

    const flags = c < 128 ? CHAR_FLAGS[c] : 0;

    // Numbers
    if ((flags & CF_DIGIT) !== 0) {
      const prevC = i > 0 ? line.charCodeAt(i - 1) : 0;
      if (i === 0 || prevC >= 128 || (CHAR_FLAGS[prevC] & CF_IDENT_CONT) === 0) {
        let j = i + 1;
        while (j < n) {
          const nc = line.charCodeAt(j);
          if (nc >= 128 || (CHAR_FLAGS[nc] & CF_NUM_CONT) === 0) break;
          j++;
        }
        pushToken(out, "number", line.slice(i, j));
        i = j;
        continue;
      }
    }

    // Identifiers, keywords, types, functions
    if ((flags & CF_IDENT_START) !== 0) {
      let j = i + 1;
      while (j < n) {
        const ic = line.charCodeAt(j);
        if (ic >= 128 || (CHAR_FLAGS[ic] & CF_IDENT_CONT) === 0) break;
        j++;
      }
      const word = line.slice(i, j);
      if (keywords && (keywords.has(word) || (isSql && keywords.has(word.toUpperCase())))) {
        pushToken(out, "keyword", word);
      } else if (j < n && line.charCodeAt(j) === 40) {
        pushToken(out, "func", word);
      } else if (c >= 65 && c <= 90 && word.length > 1 && word.indexOf("$") === -1) {
        pushToken(out, "type", word);
      } else {
        pushToken(out, "plain", word);
      }
      i = j;
      continue;
    }

    // Punctuation
    if ((flags & CF_PUNCT) !== 0) {
      pushToken(out, "punct", line[i]);
      i += 1;
      continue;
    }

    pushToken(out, "plain", line[i]);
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
  if (!src || src.length > MAX_HIGHLIGHT_CHARS || !lang || lang === "text" || lang === "txt" || lang === "plain") {
    return src.split("\n").map((ln) => [{ kind: "plain", text: ln }]);
  }

  const cacheKey = `${lang}\0${src}`;
  const hit = tokenCache.get(cacheKey);
  if (hit) {
    tokenCache.delete(cacheKey);
    tokenCache.set(cacheKey, hit);
    return hit;
  }

  const lines = src.split("\n");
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
