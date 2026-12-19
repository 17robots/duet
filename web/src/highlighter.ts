import { createSignal } from "solid-js";
import hljs from "highlight.js/lib/core";
import type { LanguageFn } from "highlight.js";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

// Top 12 languages registered eagerly; remaining grammars are lazy-loaded on demand.
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("css", css);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("go", go);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("python", python);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("yaml", yaml);

const LAZY_LANG_LOADERS: Record<string, () => Promise<{ default: LanguageFn }>> = {
  c: () => import("highlight.js/lib/languages/c"),
  clojure: () => import("highlight.js/lib/languages/clojure"),
  cmake: () => import("highlight.js/lib/languages/cmake"),
  cpp: () => import("highlight.js/lib/languages/cpp"),
  csharp: () => import("highlight.js/lib/languages/csharp"),
  dart: () => import("highlight.js/lib/languages/dart"),
  dockerfile: () => import("highlight.js/lib/languages/dockerfile"),
  elixir: () => import("highlight.js/lib/languages/elixir"),
  fsharp: () => import("highlight.js/lib/languages/fsharp"),
  glsl: () => import("highlight.js/lib/languages/glsl"),
  graphql: () => import("highlight.js/lib/languages/graphql"),
  groovy: () => import("highlight.js/lib/languages/groovy"),
  haskell: () => import("highlight.js/lib/languages/haskell"),
  ini: () => import("highlight.js/lib/languages/ini"),
  java: () => import("highlight.js/lib/languages/java"),
  julia: () => import("highlight.js/lib/languages/julia"),
  kotlin: () => import("highlight.js/lib/languages/kotlin"),
  lua: () => import("highlight.js/lib/languages/lua"),
  makefile: () => import("highlight.js/lib/languages/makefile"),
  markdown: () => import("highlight.js/lib/languages/markdown"),
  nginx: () => import("highlight.js/lib/languages/nginx"),
  nix: () => import("highlight.js/lib/languages/nix"),
  objectivec: () => import("highlight.js/lib/languages/objectivec"),
  perl: () => import("highlight.js/lib/languages/perl"),
  php: () => import("highlight.js/lib/languages/php"),
  powershell: () => import("highlight.js/lib/languages/powershell"),
  protobuf: () => import("highlight.js/lib/languages/protobuf"),
  r: () => import("highlight.js/lib/languages/r"),
  ruby: () => import("highlight.js/lib/languages/ruby"),
  scala: () => import("highlight.js/lib/languages/scala"),
  scss: () => import("highlight.js/lib/languages/scss"),
  shell: () => import("highlight.js/lib/languages/shell"),
  swift: () => import("highlight.js/lib/languages/swift"),
  wasm: () => import("highlight.js/lib/languages/wasm"),
};

const loadingLazyLangs = new Set<string>();
const [highlighterGrammarVersion, setHighlighterGrammarVersion] = createSignal(0);
export { highlighterGrammarVersion };

function triggerLazyLanguage(name: string): void {
  if (hljs.getLanguage(name) || loadingLazyLangs.has(name)) return;
  const loader = LAZY_LANG_LOADERS[name];
  if (!loader) return;
  loadingLazyLangs.add(name);
  void loader()
    .then((mod) => {
      if (!hljs.getLanguage(name)) {
        hljs.registerLanguage(name, mod.default);
        setHighlighterGrammarVersion((v) => v + 1);
      }
    })
    .catch(() => {
      loadingLazyLangs.delete(name);
    });
}

// Helpful aliases for languages or extensions that highlight.js doesn't map directly by default
const LANG_ALIASES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  pyw: "python",
  rs: "rust",
  rb: "ruby",
  sh: "bash",
  zsh: "bash",
  fish: "bash",
  shell: "bash",
  console: "bash",
  ps1: "powershell",
  pwsh: "powershell",
  yml: "yaml",
  md: "markdown",
  mdx: "markdown",
  htm: "xml",
  html: "xml",
  svg: "xml",
  vue: "xml",
  svelte: "xml",
  cs: "csharp",
  "c#": "csharp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  h: "c",
  kt: "kotlin",
  kts: "kotlin",
  objc: "objectivec",
  mm: "objectivec",
  tf: "ini",
  hcl: "ini",
  terraform: "ini",
  toml: "ini",
  env: "ini",
  dotenv: "ini",
  conf: "nginx",
  docker: "dockerfile",
  make: "makefile",
  mk: "makefile",
  gql: "graphql",
  proto: "protobuf",
  prisma: "graphql",
  ex: "elixir",
  exs: "elixir",
  erl: "elixir",
  hs: "haskell",
  ml: "fsharp",
  mli: "fsharp",
  clj: "clojure",
  cljs: "clojure",
  fs: "fsharp",
  fsx: "fsharp",
  jl: "julia",
  pl: "perl",
  pm: "perl",
  less: "scss",
  zig: "rust",
  sol: "javascript",
  solidity: "javascript",
  wat: "wasm",
  dyn: "rust",
  dcf: "ini",
  jsonl: "json",
  jsonc: "json",
  json5: "json",
  patch: "diff",
};

const EXT_TO_LANG: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  rs: "rust",
  go: "go",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  cs: "csharp",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  rb: "ruby",
  php: "php",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  ps1: "powershell",
  dockerfile: "dockerfile",
  makefile: "makefile",
  sql: "sql",
  graphql: "graphql",
  gql: "graphql",
  json: "json",
  jsonc: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  ini: "ini",
  cfg: "ini",
  xml: "xml",
  html: "xml",
  htm: "xml",
  svg: "xml",
  css: "css",
  scss: "scss",
  less: "scss",
  md: "markdown",
  mdx: "markdown",
  diff: "diff",
  patch: "diff",
  lua: "lua",
  ex: "elixir",
  exs: "elixir",
  erl: "elixir",
  hs: "haskell",
  ml: "fsharp",
  mli: "fsharp",
  scala: "scala",
  dart: "dart",
  r: "r",
  pl: "perl",
  nix: "nix",
  proto: "protobuf",
  glsl: "glsl",
  cmake: "cmake",
  groovy: "groovy",
  m: "objectivec",
  clj: "clojure",
  fs: "fsharp",
  jl: "julia",
  wat: "wasm",
  wasm: "wasm",
  zig: "rust",
  sol: "javascript",
  dyn: "rust",
  dcf: "ini",
};

// Plain-text fence labels that should never run language auto-detection.
const PLAIN_TEXT_LANGS = new Set([
  "text",
  "txt",
  "plain",
  "plaintext",
  "log",
  "logs",
  "output",
  "ascii",
  "none",
  "nohighlight",
]);

// Restrict auto-detection to common languages instead of scanning all ~190 grammars
// in full highlight.js (12x faster on unlabeled fences and fewer false positives).
const AUTO_DETECT_SUBSET = [
  "typescript",
  "javascript",
  "python",
  "rust",
  "go",
  "bash",
  "json",
  "yaml",
  "css",
  "xml",
  "sql",
  "diff",
];

const MAX_HIGHLIGHT_CACHE = 500;
const MAX_HIGHLIGHT_CHARS = 65_536;
const MAX_HIGHLIGHT_CACHE_BYTES = 32_768;
const highlightCache = new Map<string, string>();

/** Fast deterministic 64-bit string hash (dual 32-bit FNV/Murmur-style lanes) to avoid storing raw source text in Map keys. */
function fastHash64(str: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

function makeHighlightCacheKey(prefix: string, text: string): string {
  return `${prefix}:${text.length}:${fastHash64(text)}:${text.slice(0, 12)}:${text.slice(-12)}`;
}

export function resolveHighlightLanguage(lang?: string): string {
  if (!lang) return "";
  const cleaned = lang.trim().toLowerCase().replace(/^\./, "");
  if (!cleaned || PLAIN_TEXT_LANGS.has(cleaned)) return "";
  if (hljs.getLanguage(cleaned)) return cleaned;
  if (LAZY_LANG_LOADERS[cleaned]) {
    triggerLazyLanguage(cleaned);
    return "";
  }
  const mapped = LANG_ALIASES[cleaned];
  if (mapped) {
    if (hljs.getLanguage(mapped)) return mapped;
    if (LAZY_LANG_LOADERS[mapped]) {
      triggerLazyLanguage(mapped);
    }
  }
  return "";
}

export function languageFromPath(filePath: string): string {
  if (!filePath) return "";
  const base = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile";
  if (base === "makefile" || base === "gnumakefile") return "makefile";
  if (base === "cmakelists.txt") return "cmake";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx < 0) return "";
  const ext = base.slice(dotIdx + 1);
  return resolveHighlightLanguage(EXT_TO_LANG[ext] ?? ext);
}

export function highlightCode(text: string, lang?: string): string {
  if (!text || text.length > MAX_HIGHLIGHT_CHARS) return "";
  const cleanedLang = (lang || "").trim().toLowerCase().replace(/^\./, "");
  if (cleanedLang && PLAIN_TEXT_LANGS.has(cleanedLang)) return "";
  const resolved = resolveHighlightLanguage(cleanedLang);
  if (!resolved && (text.length < 16 || text.length > 8000)) return "";
  const cacheable = text.length <= MAX_HIGHLIGHT_CACHE_BYTES;
  const cacheKey = cacheable ? makeHighlightCacheKey(resolved || "auto", text) : "";
  if (cacheable) {
    const cached = highlightCache.get(cacheKey);
    if (cached !== undefined) {
      highlightCache.delete(cacheKey);
      highlightCache.set(cacheKey, cached);
      return cached;
    }
  }
  let result = "";
  try {
    if (resolved) {
      result = hljs.highlight(text, { language: resolved, ignoreIllegals: true }).value;
    } else {
      result = hljs.highlightAuto(text, AUTO_DETECT_SUBSET).value;
    }
  } catch {
    // Fallback to plain escaped text
    result = "";
  }
  if (cacheable) {
    if (highlightCache.size >= MAX_HIGHLIGHT_CACHE) {
      const oldest = highlightCache.keys().next().value;
      if (oldest !== undefined) highlightCache.delete(oldest);
    }
    highlightCache.set(cacheKey, result);
  }
  return result;
}

const MAX_LINE_HIGHLIGHT_CACHE = 1024;
const MAX_LINE_CACHE_LEN = 4096;
const lineHighlightCache = new Map<string, string>();

/** Highlights a single line (e.g. inside DiffPane or virtualized FilesPane) using an explicit language or filename. */
export function highlightLine(line: string, lang?: string): string {
  if (!line) return "";
  const resolved =
    resolveHighlightLanguage(lang) || (lang && lang.includes(".") ? languageFromPath(lang) : "");
  if (!resolved) return "";
  const cacheable = line.length <= MAX_LINE_CACHE_LEN;
  const cacheKey = cacheable
    ? line.length > 128
      ? makeHighlightCacheKey(resolved, line)
      : `${resolved}:${line}`
    : "";
  if (cacheable) {
    const cached = lineHighlightCache.get(cacheKey);
    if (cached !== undefined) {
      lineHighlightCache.delete(cacheKey);
      lineHighlightCache.set(cacheKey, cached);
      return cached;
    }
  }
  let result = "";
  try {
    result = hljs.highlight(line, { language: resolved, ignoreIllegals: true }).value;
  } catch {
    // Fallback to plain text
    result = "";
  }
  if (cacheable) {
    if (lineHighlightCache.size >= MAX_LINE_HIGHLIGHT_CACHE) {
      const oldest = lineHighlightCache.keys().next().value;
      if (oldest !== undefined) lineHighlightCache.delete(oldest);
    }
    lineHighlightCache.set(cacheKey, result);
  }
  return result;
}
