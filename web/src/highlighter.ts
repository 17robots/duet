import hljs from "highlight.js";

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

export function resolveHighlightLanguage(lang?: string): string {
  if (!lang) return "";
  const cleaned = lang.trim().toLowerCase().replace(/^\./, "");
  if (!cleaned) return "";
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
  try {
    const resolved = resolveHighlightLanguage(lang);
    if (resolved) {
      return hljs.highlight(text, { language: resolved, ignoreIllegals: true }).value;
    }
    if (text.length < 24000) {
      return hljs.highlightAuto(text).value;
    }
  } catch {
    // Fallback to plain escaped text
  }
  return "";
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
