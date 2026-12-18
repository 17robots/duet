import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import clojure from "highlight.js/lib/languages/clojure";
import cmake from "highlight.js/lib/languages/cmake";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import dart from "highlight.js/lib/languages/dart";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import elixir from "highlight.js/lib/languages/elixir";
import fsharp from "highlight.js/lib/languages/fsharp";
import glsl from "highlight.js/lib/languages/glsl";
import go from "highlight.js/lib/languages/go";
import graphql from "highlight.js/lib/languages/graphql";
import groovy from "highlight.js/lib/languages/groovy";
import haskell from "highlight.js/lib/languages/haskell";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import julia from "highlight.js/lib/languages/julia";
import kotlin from "highlight.js/lib/languages/kotlin";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import nginx from "highlight.js/lib/languages/nginx";
import nix from "highlight.js/lib/languages/nix";
import objectivec from "highlight.js/lib/languages/objectivec";
import perl from "highlight.js/lib/languages/perl";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import protobuf from "highlight.js/lib/languages/protobuf";
import python from "highlight.js/lib/languages/python";
import r from "highlight.js/lib/languages/r";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scala from "highlight.js/lib/languages/scala";
import scss from "highlight.js/lib/languages/scss";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import wasm from "highlight.js/lib/languages/wasm";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("c", c);
hljs.registerLanguage("clojure", clojure);
hljs.registerLanguage("cmake", cmake);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("dart", dart);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("dockerfile", dockerfile);
hljs.registerLanguage("elixir", elixir);
hljs.registerLanguage("fsharp", fsharp);
hljs.registerLanguage("glsl", glsl);
hljs.registerLanguage("go", go);
hljs.registerLanguage("graphql", graphql);
hljs.registerLanguage("groovy", groovy);
hljs.registerLanguage("haskell", haskell);
hljs.registerLanguage("ini", ini);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("julia", julia);
hljs.registerLanguage("kotlin", kotlin);
hljs.registerLanguage("lua", lua);
hljs.registerLanguage("makefile", makefile);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("nginx", nginx);
hljs.registerLanguage("nix", nix);
hljs.registerLanguage("objectivec", objectivec);
hljs.registerLanguage("perl", perl);
hljs.registerLanguage("php", php);
hljs.registerLanguage("powershell", powershell);
hljs.registerLanguage("protobuf", protobuf);
hljs.registerLanguage("python", python);
hljs.registerLanguage("r", r);
hljs.registerLanguage("ruby", ruby);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("scala", scala);
hljs.registerLanguage("scss", scss);
hljs.registerLanguage("shell", shell);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("swift", swift);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("wasm", wasm);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("yaml", yaml);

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
  erl: "erlang",
  hs: "haskell",
  ml: "ocaml",
  mli: "ocaml",
  clj: "clojure",
  cljs: "clojure",
  fs: "fsharp",
  fsx: "fsharp",
  jl: "julia",
  pl: "perl",
  pm: "perl",
  tex: "latex",
  zig: "rust",
  sol: "javascript",
  solidity: "javascript",
  wat: "lisp",
  wasm: "lisp",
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
  less: "less",
  md: "markdown",
  mdx: "markdown",
  diff: "diff",
  patch: "diff",
  lua: "lua",
  ex: "elixir",
  exs: "elixir",
  erl: "erlang",
  hs: "haskell",
  ml: "ocaml",
  scala: "scala",
  dart: "dart",
  r: "r",
  pl: "perl",
  nix: "nix",
  proto: "protobuf",
  vim: "vim",
  tex: "latex",
  glsl: "glsl",
  cmake: "cmake",
  groovy: "groovy",
  m: "objectivec",
  clj: "clojure",
  fs: "fsharp",
  jl: "julia",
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
  "c",
  "cpp",
  "markdown",
  "ini",
];

const MAX_HIGHLIGHT_CACHE = 500;
const highlightCache = new Map<string, string>();

export function resolveHighlightLanguage(lang?: string): string {
  if (!lang) return "";
  const cleaned = lang.trim().toLowerCase().replace(/^\./, "");
  if (!cleaned || PLAIN_TEXT_LANGS.has(cleaned)) return "";
  if (hljs.getLanguage(cleaned)) return cleaned;
  const mapped = LANG_ALIASES[cleaned];
  if (mapped && hljs.getLanguage(mapped)) return mapped;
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
  if (!text) return "";
  const cleanedLang = (lang || "").trim().toLowerCase().replace(/^\./, "");
  if (cleanedLang && PLAIN_TEXT_LANGS.has(cleanedLang)) return "";
  const resolved = resolveHighlightLanguage(cleanedLang);
  if (!resolved && (text.length < 16 || text.length > 8000)) return "";
  const cacheKey = `${resolved || "auto"}:${text.length}:${text}`;
  const cached = highlightCache.get(cacheKey);
  if (cached !== undefined) {
    highlightCache.delete(cacheKey);
    highlightCache.set(cacheKey, cached);
    return cached;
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
  if (highlightCache.size >= MAX_HIGHLIGHT_CACHE) {
    const oldest = highlightCache.keys().next().value;
    if (oldest !== undefined) highlightCache.delete(oldest);
  }
  highlightCache.set(cacheKey, result);
  return result;
}

/** Highlights a single line (e.g. inside DiffPane) using an explicit language or filename. */
export function highlightLine(line: string, lang?: string): string {
  if (!line) return "";
  try {
    const resolved =
      resolveHighlightLanguage(lang) || (lang && lang.includes(".") ? languageFromPath(lang) : "");
    if (resolved) {
      return hljs.highlight(line, { language: resolved, ignoreIllegals: true }).value;
    }
  } catch {
    // Fallback to plain text
  }
  return "";
}
