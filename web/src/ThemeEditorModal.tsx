import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { t } from "./i18n";
import { attachModalFocusTrap } from "./modalFocus";
import {
  type AppearanceMode,
  type AppearancePrefs,
  THREAD_FONT_PRESETS,
  type ThreadLineHeightMode,
  isLightThemeId,
  sanitizeCustomCss,
  sanitizeCustomVars,
  sanitizeFontFamily,
} from "./themes";

export interface ThemeEditorModalProps {
  open: boolean;
  onClose: () => void;
  prefs: AppearancePrefs;
  onUpdatePrefs: (patch: Partial<AppearancePrefs>) => void;
  onToast?: (msg: string) => void;
}

type StudioTab = "palette" | "presets" | "typography" | "css";

interface SemanticField {
  varName: string;
  label: string;
  fallback: string;
}

const SEMANTIC_FIELDS: SemanticField[] = [
  { varName: "--canvas", label: "Canvas", fallback: "#0c0c0d" },
  { varName: "--surface", label: "Surface", fallback: "#141519" },
  { varName: "--text", label: "Text", fallback: "#f0f1f4" },
  { varName: "--text-muted", label: "Muted Text", fallback: "#767a84" },
  { varName: "--border", label: "Border", fallback: "#2a2d36" },
  { varName: "--accent", label: "Accent", fallback: "#7dd3fc" },
  { varName: "--ok", label: "Success", fallback: "#34d399" },
  { varName: "--warn", label: "Warning", fallback: "#fbbf24" },
  { varName: "--err", label: "Danger", fallback: "#fb7185" },
];

interface CommunityPreset {
  id: string;
  name: string;
  mode: "dark" | "light";
  vars: Record<string, string>;
}

const COMMUNITY_PRESETS: CommunityPreset[] = [
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    mode: "dark",
    vars: {
      "--canvas": "#11111b",
      "--surface": "#1e1e2e",
      "--surface-elevated": "#252538",
      "--text": "#cdd6f4",
      "--text-soft": "#bac2de",
      "--text-muted": "#7f849c",
      "--border": "#313244",
      "--border-strong": "#45475a",
      "--accent": "#cba6f7",
      "--ok": "#a6e3a1",
      "--warn": "#f9e2af",
      "--err": "#f38ba8",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    mode: "dark",
    vars: {
      "--canvas": "#16161e",
      "--surface": "#1a1b26",
      "--surface-elevated": "#222436",
      "--text": "#c0caf5",
      "--text-soft": "#a9b1d6",
      "--text-muted": "#565f89",
      "--border": "#292e42",
      "--border-strong": "#3b4261",
      "--accent": "#7aa2f7",
      "--ok": "#9ece6a",
      "--warn": "#e0af68",
      "--err": "#f7768e",
    },
  },
  {
    id: "nord",
    name: "Nord",
    mode: "dark",
    vars: {
      "--canvas": "#242933",
      "--surface": "#2e3440",
      "--surface-elevated": "#3b4252",
      "--text": "#eceff4",
      "--text-soft": "#d8dee9",
      "--text-muted": "#8892a8",
      "--border": "#434c5e",
      "--border-strong": "#4c566a",
      "--accent": "#88c0d0",
      "--ok": "#a3be8c",
      "--warn": "#ebcb8b",
      "--err": "#bf616a",
    },
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    mode: "dark",
    vars: {
      "--canvas": "#1d2021",
      "--surface": "#282828",
      "--surface-elevated": "#32302f",
      "--text": "#ebdbb2",
      "--text-soft": "#d5c4a1",
      "--text-muted": "#928374",
      "--border": "#3c3836",
      "--border-strong": "#504945",
      "--accent": "#fe8019",
      "--ok": "#b8bb26",
      "--warn": "#fabd2f",
      "--err": "#fb4934",
    },
  },
  {
    id: "solarized-light",
    name: "Solarized Light",
    mode: "light",
    vars: {
      "--canvas": "#fdf6e3",
      "--surface": "#eee8d5",
      "--surface-elevated": "#f6f0de",
      "--text": "#073642",
      "--text-soft": "#586e75",
      "--text-muted": "#657b83",
      "--border": "#d6ceb6",
      "--border-strong": "#c2b89b",
      "--accent": "#268bd2",
      "--ok": "#859900",
      "--warn": "#b58900",
      "--err": "#dc322f",
    },
  },
  {
    id: "rose-pine",
    name: "Rosé Pine",
    mode: "dark",
    vars: {
      "--canvas": "#191724",
      "--surface": "#1f1d2e",
      "--surface-elevated": "#26233a",
      "--text": "#e0def4",
      "--text-soft": "#c4a7e7",
      "--text-muted": "#908caa",
      "--border": "#2a273f",
      "--border-strong": "#403d52",
      "--accent": "#ebbcba",
      "--ok": "#9ccfd8",
      "--warn": "#f6c177",
      "--err": "#eb6f92",
    },
  },
  {
    id: "dracula",
    name: "Dracula",
    mode: "dark",
    vars: {
      "--canvas": "#1e1f29",
      "--surface": "#282a36",
      "--surface-elevated": "#313444",
      "--text": "#f8f8f2",
      "--text-soft": "#d6d8e8",
      "--text-muted": "#6272a4",
      "--border": "#3b3e52",
      "--border-strong": "#4d526b",
      "--accent": "#bd93f9",
      "--ok": "#50fa7b",
      "--warn": "#f1fa8c",
      "--err": "#ff5555",
    },
  },
  {
    id: "kanagawa",
    name: "Kanagawa",
    mode: "dark",
    vars: {
      "--canvas": "#16161d",
      "--surface": "#1f1f28",
      "--surface-elevated": "#2a2a37",
      "--text": "#dcd7ba",
      "--text-soft": "#c8c093",
      "--text-muted": "#727169",
      "--border": "#363646",
      "--border-strong": "#54546d",
      "--accent": "#7e9cd8",
      "--ok": "#98bb6c",
      "--warn": "#e6c384",
      "--err": "#e82424",
    },
  },
];

const FALLBACK_FONTS: Array<{ family: string; mono: boolean }> = [
  { family: "Inter", mono: false },
  { family: "Geist", mono: false },
  { family: "IBM Plex Sans", mono: false },
  { family: "SF Pro Text", mono: false },
  { family: "Segoe UI", mono: false },
  { family: "Roboto", mono: false },
  { family: "system-ui", mono: false },
  { family: "JetBrains Mono", mono: true },
  { family: "Fira Code", mono: true },
  { family: "Geist Mono", mono: true },
  { family: "Cascadia Code", mono: true },
  { family: "IBM Plex Mono", mono: true },
  { family: "Source Code Pro", mono: true },
  { family: "Menlo", mono: true },
  { family: "Consolas", mono: true },
  { family: "ui-monospace", mono: true },
];

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hexToRgb(hex: string): [number, number, number] | null {
  const c = hex.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(c)) {
    return [
      parseInt(c[0] + c[0], 16),
      parseInt(c[1] + c[1], 16),
      parseInt(c[2] + c[2], 16),
    ];
  }
  if (/^[0-9a-f]{6}$/i.test(c) || /^[0-9a-f]{8}$/i.test(c)) {
    return [
      parseInt(c.slice(0, 2), 16),
      parseInt(c.slice(2, 4), 16),
      parseInt(c.slice(4, 6), 16),
    ];
  }
  return null;
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    "#" +
    [r, g, b]
      .map((x) => clamp255(x).toString(16).padStart(2, "0"))
      .join("")
  );
}

function cssColorToHex(color: string): string | null {
  if (!color) return null;
  const trimmed = color.trim();
  if (trimmed.startsWith("#")) {
    const rgb = hexToRgb(trimmed);
    return rgb ? rgbToHex(rgb[0], rgb[1], rgb[2]) : null;
  }
  const m = trimmed.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!m) return null;
  const alpha = m[4] !== undefined ? Number(m[4]) : 1;
  if (alpha < 0.05) return null;
  return rgbToHex(Number(m[1]), Number(m[2]), Number(m[3]));
}

function mixHex(a: string, b: string, weightB: number): string {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  if (!ra || !rb) return a;
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex(
    ra[0] * (1 - w) + rb[0] * w,
    ra[1] * (1 - w) + rb[1] * w,
    ra[2] * (1 - w) + rb[2] * w,
  );
}

function relativeLum(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const toLin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLin(rgb[0]) + 0.7152 * toLin(rgb[1]) + 0.0722 * toLin(rgb[2]);
}

function deriveTwoColorPalette(bgHex: string, accentHex: string): {
  mode: "dark" | "light";
  vars: Record<string, string>;
} {
  const isLight = relativeLum(bgHex) > 0.42;
  const surface = isLight ? mixHex(bgHex, "#ffffff", 0.55) : mixHex(bgHex, "#ffffff", 0.06);
  const elevated = isLight ? mixHex(bgHex, "#ffffff", 0.85) : mixHex(bgHex, "#ffffff", 0.11);
  const text = isLight ? mixHex(bgHex, "#0c0e14", 0.88) : mixHex(bgHex, "#f7f8fa", 0.92);
  const textSoft = isLight ? mixHex(bgHex, "#1f2430", 0.72) : mixHex(bgHex, "#cfd4e0", 0.74);
  const textMuted = isLight ? mixHex(bgHex, "#3b4252", 0.52) : mixHex(bgHex, "#949cae", 0.52);
  const border = isLight ? mixHex(bgHex, "#0f172a", 0.14) : mixHex(bgHex, "#ffffff", 0.12);
  const borderStrong = isLight ? mixHex(bgHex, "#0f172a", 0.24) : mixHex(bgHex, "#ffffff", 0.22);
  const accentRgb = hexToRgb(accentHex) ?? [125, 211, 252];
  return {
    mode: isLight ? "light" : "dark",
    vars: {
      "--canvas": bgHex,
      "--surface": surface,
      "--surface-elevated": elevated,
      "--text": text,
      "--text-soft": textSoft,
      "--text-muted": textMuted,
      "--border": border,
      "--border-strong": borderStrong,
      "--accent": accentHex,
      "--accent-soft": `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.14)`,
      "--focus-border": `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.42)`,
      "--ok": isLight ? "#15803d" : "#34d399",
      "--warn": isLight ? "#b45309" : "#fbbf24",
      "--err": isLight ? "#be123c" : "#fb7185",
    },
  };
}

function stripJsonc(raw: string): string {
  let out = "";
  let inStr = false;
  let escaped = false;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inStr) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      i++;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      i++;
    } else if (ch === "/" && next === "/") {
      i += 2;
      while (i < raw.length && raw[i] !== "\n") i++;
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i++;
      i += 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

function parseVsCodeThemeJson(text: string): {
  ok: boolean;
  name?: string;
  mode?: "dark" | "light";
  vars?: Record<string, string>;
  error?: string;
} {
  try {
    const parsed = JSON.parse(stripJsonc(text)) as {
      name?: string;
      type?: string;
      colors?: Record<string, string>;
      duetVars?: Record<string, string>;
    };
    if (parsed.duetVars && typeof parsed.duetVars === "object") {
      const cleanVars = sanitizeCustomVars(parsed.duetVars) ?? {};
      const canvas = cleanVars["--canvas"] || "#0c0c0d";
      return {
        ok: true,
        name: parsed.name || "Imported Duet Theme",
        mode: relativeLum(canvas) > 0.42 ? "light" : "dark",
        vars: cleanVars,
      };
    }
    const colors = parsed.colors;
    if (!colors || typeof colors !== "object") {
      return { ok: false, error: "JSON does not contain a VS Code `colors` object." };
    }
    const pick = (...keys: string[]): string | undefined => {
      for (const k of keys) {
        const val = colors[k];
        if (typeof val === "string") {
          const hex = cssColorToHex(val);
          if (hex) return hex;
        }
      }
      return undefined;
    };
    const canvas = pick("sideBar.background", "activityBar.background", "editor.background") || "#141519";
    const surface = pick("editor.background", "panel.background", "editorWidget.background") || canvas;
    const accent =
      pick("focusBorder", "button.background", "textLink.foreground", "activityBarBadge.background") ||
      "#7dd3fc";
    const base = deriveTwoColorPalette(canvas, accent);
    const vars: Record<string, string> = {
      ...base.vars,
      "--canvas": canvas,
      "--surface": surface,
    };
    const fgText = pick("editor.foreground", "foreground");
    if (fgText) vars["--text"] = fgText;
    const muted = pick("descriptionForeground", "editorLineNumber.foreground", "sideBarTitle.foreground");
    if (muted) vars["--text-muted"] = muted;
    const border = pick("panel.border", "sideBar.border", "editorGroup.border");
    if (border) vars["--border"] = border;
    const ok = pick("gitDecoration.addedResourceForeground", "testing.iconPassed", "terminal.ansiGreen");
    if (ok) vars["--ok"] = ok;
    const warn = pick("editorWarning.foreground", "list.warningForeground", "terminal.ansiYellow");
    if (warn) vars["--warn"] = warn;
    const err = pick("editorError.foreground", "errorForeground", "terminal.ansiRed");
    if (err) vars["--err"] = err;

    const mode: "dark" | "light" =
      parsed.type === "light" || relativeLum(canvas) > 0.42 ? "light" : "dark";
    return { ok: true, name: parsed.name || "VS Code Theme", mode, vars };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid theme JSON",
    };
  }
}

let measureCanvas: HTMLCanvasElement | null = null;

function isMonospaceFont(fontFamily: string): boolean {
  if (typeof document === "undefined") return false;
  try {
    if (!measureCanvas) measureCanvas = document.createElement("canvas");
    const ctx = measureCanvas.getContext("2d");
    if (!ctx) return false;
    const safeName = fontFamily.replace(/['"]/g, "");
    ctx.font = `16px "${safeName}", sans-serif`;
    const wNarrow = ctx.measureText("iiiiii").width;
    const wWide = ctx.measureText("WWWWWW").width;
    return Math.abs(wNarrow - wWide) < 0.75;
  } catch {
    return false;
  }
}

export function ThemeEditorModal(props: ThemeEditorModalProps) {
  let dialogRef: HTMLDivElement | undefined;
  const [tab, setTab] = createSignal<StudioTab>("palette");
  const [quickBg, setQuickBg] = createSignal("#11131a");
  const [quickAccent, setQuickAccent] = createSignal("#7dd3fc");

  // Eyedropper state
  const [inspecting, setInspecting] = createSignal(false);
  const [inspectTargetVar, setInspectTargetVar] = createSignal("--accent");
  const [hoverSample, setHoverSample] = createSignal<{ hex: string; tag: string } | null>(null);

  // Import/export feedback
  const [dragOver, setDragOver] = createSignal(false);
  const [importMsg, setImportMsg] = createSignal("");

  // Custom CSS editor state
  const [cssDraft, setCssDraft] = createSignal("");

  // Local fonts
  const [fontList, setFontList] = createSignal<Array<{ family: string; mono: boolean }>>(
    FALLBACK_FONTS,
  );
  const [fontsLoaded, setFontsLoaded] = createSignal(false);
  const [fontsLoading, setFontsLoading] = createSignal(false);

  const currentVars = createMemo<Record<string, string>>(
    () => props.prefs.customThemeVars ?? {},
  );

  const cssCheck = createMemo(() => sanitizeCustomCss(cssDraft()));

  const getVarValue = (varName: string, fallback: string): string => {
    const custom = currentVars()[varName];
    if (custom) {
      return cssColorToHex(custom) || fallback;
    }
    if (typeof document !== "undefined") {
      const computed = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
      const hex = cssColorToHex(computed);
      if (hex) return hex;
    }
    return fallback;
  };

  const setSemanticVar = (varName: string, value: string) => {
    const clean = sanitizeCustomVars({ [varName]: value });
    if (!clean) return;
    const next = { ...currentVars(), ...clean };
    props.onUpdatePrefs({ customThemeVars: next });
  };

  const applyTwoColorGenerator = () => {
    const derived = deriveTwoColorPalette(quickBg(), quickAccent());
    props.onUpdatePrefs({
      appearanceMode: derived.mode,
      customThemeVars: derived.vars,
    });
    props.onToast?.(`Generated ${derived.mode} palette from ${quickBg()} + ${quickAccent()}`);
  };

  const resetCustomPalette = () => {
    props.onUpdatePrefs({ customThemeVars: undefined });
    props.onToast?.("Reset custom theme palette");
  };

  const applyCommunityPreset = (preset: CommunityPreset) => {
    props.onUpdatePrefs({
      appearanceMode: preset.mode,
      customThemeVars: { ...preset.vars },
    });
    setQuickBg(preset.vars["--canvas"] || "#11131a");
    setQuickAccent(preset.vars["--accent"] || "#7dd3fc");
    props.onToast?.(`Applied preset: ${preset.name}`);
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseVsCodeThemeJson(text);
      if (!parsed.ok || !parsed.vars) {
        setImportMsg(parsed.error || "Could not parse theme JSON.");
        return;
      }
      props.onUpdatePrefs({
        appearanceMode: parsed.mode ?? "dark",
        customThemeVars: parsed.vars,
      });
      setImportMsg(`Imported "${parsed.name}" (${Object.keys(parsed.vars).length} tokens).`);
      props.onToast?.(`Imported theme: ${parsed.name}`);
    } catch (err) {
      setImportMsg(err instanceof Error ? err.message : "Failed to read file");
    }
  };

  const handleExportJson = () => {
    const resolved: Record<string, string> = {};
    for (const f of SEMANTIC_FIELDS) {
      resolved[f.varName] = getVarValue(f.varName, f.fallback);
    }
    const payload = {
      name: `Duet Custom (${props.prefs.theme})`,
      type: relativeLum(resolved["--canvas"]) > 0.42 ? "light" : "dark",
      colors: {
        "editor.background": resolved["--surface"],
        "sideBar.background": resolved["--canvas"],
        "editor.foreground": resolved["--text"],
        descriptionForeground: resolved["--text-muted"],
        "panel.border": resolved["--border"],
        focusBorder: resolved["--accent"],
        "button.background": resolved["--accent"],
        "gitDecoration.addedResourceForeground": resolved["--ok"],
        "editorWarning.foreground": resolved["--warn"],
        "editorError.foreground": resolved["--err"],
      },
      duetVars: { ...resolved, ...currentVars() },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `duet-theme-${props.prefs.theme}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    props.onToast?.("Exported VS Code compatible theme .json");
  };

  const loadLocalFonts = async () => {
    setFontsLoading(true);
    try {
      const q = (window as unknown as { queryLocalFonts?: () => Promise<Array<{ family: string }>> })
        .queryLocalFonts;
      if (typeof q === "function") {
        const raw = await q();
        const uniq = Array.from(
          new Set(
            raw
              .map((f) => sanitizeFontFamily(f.family))
              .filter((f): f is string => Boolean(f)),
          ),
        ).sort();
        if (uniq.length > 0) {
          const mapped = uniq.slice(0, 120).map((family) => ({
            family,
            mono: isMonospaceFont(family),
          }));
          setFontList(mapped);
          setFontsLoaded(true);
          props.onToast?.(`Loaded ${mapped.length} local system fonts`);
          return;
        }
      }
      setFontList(
        FALLBACK_FONTS.map((f) => ({
          family: f.family,
          mono: f.mono || isMonospaceFont(f.family),
        })),
      );
      setFontsLoaded(true);
      props.onToast?.("Using curated font list (browser local font API unavailable)");
    } catch {
      setFontList(FALLBACK_FONTS);
      setFontsLoaded(true);
    } finally {
      setFontsLoading(false);
    }
  };

  const saveCustomCss = () => {
    const res = sanitizeCustomCss(cssDraft());
    props.onUpdatePrefs({ customCss: res.css });
    setCssDraft(res.css);
    if (res.strippedCount > 0) {
      props.onToast?.(`Saved CSS (${res.strippedCount} remote rule(s) stripped for safety)`);
    } else {
      props.onToast?.("Applied custom CSS");
    }
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) {
        setInspecting(false);
        return;
      }
      setCssDraft(props.prefs.customCss ?? "");
      setQuickBg(getVarValue("--canvas", "#11131a"));
      setQuickAccent(getVarValue("--accent", "#7dd3fc"));
      setImportMsg("");
      return attachModalFocusTrap(dialogRef);
    },
  );

  // Live App Element Eyedropper event lifecycle
  createEffect(
    () => inspecting(),
    (active) => {
      if (!active) {
        setHoverSample(null);
        return;
      }
      const prevCursor = document.body.style.cursor;
      document.body.style.cursor = "crosshair";

      const sampleFromTarget = (el: HTMLElement | null): { hex: string; tag: string } | null => {
        if (!el || el.closest("[data-duet-eyedropper-hud]")) return null;
        let cur: HTMLElement | null = el;
        while (cur) {
          const cs = getComputedStyle(cur);
          const bgHex = cssColorToHex(cs.backgroundColor);
          if (bgHex) return { hex: bgHex, tag: cur.tagName.toLowerCase() };
          cur = cur.parentElement;
        }
        const fgHex = cssColorToHex(getComputedStyle(el).color);
        return fgHex ? { hex: fgHex, tag: el.tagName.toLowerCase() } : null;
      };

      const onMove = (e: MouseEvent) => {
        const hit = sampleFromTarget(e.target as HTMLElement | null);
        if (hit) setHoverSample(hit);
      };

      const onClick = (e: MouseEvent) => {
        const el = e.target as HTMLElement | null;
        if (el?.closest("[data-duet-eyedropper-hud]")) return;
        e.preventDefault();
        e.stopPropagation();
        const hit = sampleFromTarget(el);
        if (hit) {
          setSemanticVar(inspectTargetVar(), hit.hex);
          props.onToast?.(`Sampled ${hit.hex} → ${inspectTargetVar()}`);
        }
        setInspecting(false);
      };

      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setInspecting(false);
        }
      };

      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("click", onClick, true);
      window.addEventListener("keydown", onKey, true);
      return () => {
        document.body.style.cursor = prevCursor;
        window.removeEventListener("mousemove", onMove, true);
        window.removeEventListener("click", onClick, true);
        window.removeEventListener("keydown", onKey, true);
      };
    },
  );

  // Escape to close when modal is open & not inspecting
  createEffect(
    () => [props.open, inspecting()] as const,
    ([isOpen, isInspect]) => {
      if (!isOpen || isInspect) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    },
  );

  const monoFonts = createMemo(() => fontList().filter((f) => f.mono));
  const uiFonts = createMemo(() => fontList());

  return (
    <Show when={props.open}>
      {/* Floating HUD while inspecting live app colors */}
      <Show when={inspecting()}>
        <div
          data-duet-eyedropper-hud="true"
          style="position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:99999;background:var(--surface);border:1px solid var(--focus-border);border-radius:999px;padding:8px 14px;display:flex;align-items:center;gap:10px;box-shadow:0 12px 28px rgba(0,0,0,0.55);font-size:12px;"
        >
          <span
            style={`width:16px;height:16px;border-radius:4px;border:1px solid var(--border-strong);background:${
              hoverSample()?.hex || "#7dd3fc"
            };`}
          />
          <strong style="color:var(--text);">Eyedropper</strong>
          <select
            class="settings-input"
            style="height:24px;font-size:11px;padding:0 6px;"
            value={inspectTargetVar()}
            onChange={(e) => setInspectTargetVar(e.currentTarget.value)}
          >
            <For each={SEMANTIC_FIELDS}>
              {(f) => <option value={f.varName}>{f.label} ({f.varName})</option>}
            </For>
          </select>
          <span style="font-family:var(--mono);color:var(--accent);">
            {hoverSample() ? `${hoverSample()!.hex} <${hoverSample()!.tag}>` : "Hover any element…"}
          </span>
          <span style="color:var(--text-muted);font-size:11px;">Click to pick · Esc to cancel</span>
          <button
            type="button"
            class="mini-btn"
            onClick={() => setInspecting(false)}
          >
            Cancel
          </button>
        </div>
      </Show>

      <Show when={!inspecting()}>
        <div
          class="ql-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) props.onClose();
          }}
        >
          <div
            ref={(el) => (dialogRef = el)}
            class="glass-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t("nav.themeStudio", "Visual Theme Studio")}
            onMouseDown={(e) => e.stopPropagation()}
            style="width:min(920px,95vw);max-height:88vh;border-radius:12px;display:flex;flex-direction:column;overflow:hidden;"
          >
            {/* Header */}
            <div
              class="proj-modal-head"
              style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;"
            >
              <div style="display:flex;align-items:center;gap:10px;">
                <strong style="font-size:14.5px;color:var(--text);">
                  {t("nav.themeStudio", "Visual Theme Studio")}
                </strong>
                <div class="segmented-group">
                  {(
                    [
                      { id: "system", label: t("theme.system", "System") },
                      { id: "dark", label: t("theme.dark", "Dark") },
                      { id: "light", label: t("theme.light", "Light") },
                    ] as Array<{ id: AppearanceMode; label: string }>
                  ).map((m) => (
                    <button
                      type="button"
                      class={`seg-btn ${(props.prefs.appearanceMode ?? "dark") === m.id ? "active" : ""}`}
                      onClick={() =>
                        props.onUpdatePrefs(
                          m.id === "light"
                            ? {
                                appearanceMode: "light",
                                theme: isLightThemeId(props.prefs.theme)
                                  ? props.prefs.theme
                                  : props.prefs.preferredLightTheme || "paper",
                              }
                            : m.id === "dark" && isLightThemeId(props.prefs.theme)
                              ? {
                                  appearanceMode: "dark",
                                  theme: props.prefs.preferredDarkTheme || "codex",
                                }
                              : { appearanceMode: m.id },
                        )
                      }
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => setInspecting(true)}
                  title="Pick a color from any visible element on screen (Esc to cancel)"
                >
                  {t("theme.inspect", "Inspect app colors")}
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={handleExportJson}
                >
                  {t("theme.exportVscode", "Export .json")}
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  title="Close (Esc)"
                  onClick={() => props.onClose()}
                >
                  ×
                </button>
              </div>
            </div>

            {/* Studio Tabs */}
            <div style="display:flex;align-items:center;gap:6px;padding:10px 18px 0;border-bottom:1px solid var(--border);">
              {(
                [
                  { id: "palette", label: "Palette & Generator" },
                  { id: "presets", label: "Presets & VS Code Import" },
                  { id: "typography", label: "Typography & Surface" },
                  { id: "css", label: "Custom CSS" },
                ] as Array<{ id: StudioTab; label: string }>
              ).map((item) => (
                <button
                  type="button"
                  style={`background:transparent;border:none;border-bottom:2px solid ${
                    tab() === item.id ? "var(--accent)" : "transparent"
                  };padding:7px 10px 9px;font-size:12.5px;font-weight:${
                    tab() === item.id ? "600" : "450"
                  };color:${tab() === item.id ? "var(--text)" : "var(--text-muted)"};cursor:pointer;`}
                  onClick={() => setTab(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Body */}
            <div style="flex:1;min-height:0;overflow-y:auto;padding:16px 18px;display:flex;flex-direction:column;gap:16px;">
              {/* TAB 1: PALETTE & 2-COLOR GENERATOR */}
              <Show when={tab() === "palette"}>
                <div style="padding:14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:10px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                    <div>
                      <strong style="font-size:12.5px;color:var(--text);">
                        2-Color Quick Theme Generator
                      </strong>
                      <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                        Pick any background and accent color to synthesize a complete high-contrast semantic palette.
                      </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;">
                      <button
                        type="button"
                        class="mini-btn"
                        style="background:var(--accent);color:#0b0d12;border-color:transparent;font-weight:600;padding:5px 12px;"
                        onClick={applyTwoColorGenerator}
                      >
                        Generate Palette
                      </button>
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={resetCustomPalette}
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;">
                    <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-soft);">
                      <span>Background</span>
                      <input
                        type="color"
                        value={quickBg()}
                        onInput={(e) => setQuickBg(e.currentTarget.value)}
                        style="width:34px;height:26px;border:1px solid var(--border-strong);border-radius:6px;background:transparent;cursor:pointer;"
                      />
                      <code style="font-family:var(--mono);font-size:11.5px;">{quickBg()}</code>
                    </label>
                    <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-soft);">
                      <span>Accent</span>
                      <input
                        type="color"
                        value={quickAccent()}
                        onInput={(e) => setQuickAccent(e.currentTarget.value)}
                        style="width:34px;height:26px;border:1px solid var(--border-strong);border-radius:6px;background:transparent;cursor:pointer;"
                      />
                      <code style="font-family:var(--mono);font-size:11.5px;">{quickAccent()}</code>
                    </label>
                  </div>
                </div>

                {/* Semantic Palette Grid */}
                <div style="display:flex;flex-direction:column;gap:8px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;">
                    <span class="menu-section-label" style="margin:0;">
                      Advanced Semantic Palette
                    </span>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => setInspecting(true)}
                    >
                      Eyedropper: Pick from app…
                    </button>
                  </div>
                  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px;">
                    <For each={SEMANTIC_FIELDS}>
                      {(field) => {
                        const val = () => getVarValue(field.varName, field.fallback);
                        return (
                          <div style="padding:9px 11px;border-radius:9px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;align-items:center;justify-content:space-between;gap:8px;">
                            <div>
                              <div style="font-size:12px;font-weight:500;color:var(--text);">
                                {field.label}
                              </div>
                              <div style="font-size:10.5px;font-family:var(--mono);color:var(--text-muted);">
                                {field.varName}
                              </div>
                            </div>
                            <div style="display:flex;align-items:center;gap:6px;">
                              <input
                                type="color"
                                value={val()}
                                onInput={(e) => setSemanticVar(field.varName, e.currentTarget.value)}
                                style="width:28px;height:24px;border:1px solid var(--border-strong);border-radius:5px;background:transparent;cursor:pointer;"
                              />
                              <input
                                class="settings-input"
                                style="width:82px;height:24px;font-family:var(--mono);font-size:11px;padding:0 6px;"
                                value={val()}
                                onChange={(e) => {
                                  const v = e.currentTarget.value.trim();
                                  if (v) setSemanticVar(field.varName, v);
                                }}
                              />
                            </div>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </Show>

              {/* TAB 2: PRESETS & VS CODE IMPORT */}
              <Show when={tab() === "presets"}>
                <div style="display:flex;flex-direction:column;gap:8px;">
                  <span class="menu-section-label" style="margin:0;">
                    Curated Community Presets
                  </span>
                  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(195px,1fr));gap:10px;">
                    <For each={COMMUNITY_PRESETS}>
                      {(preset) => (
                        <button
                          type="button"
                          onClick={() => applyCommunityPreset(preset)}
                          style="text-align:left;padding:11px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);cursor:pointer;display:flex;flex-direction:column;gap:8px;"
                        >
                          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                            <strong style="font-size:12.5px;color:var(--text);">{preset.name}</strong>
                            <span style="font-size:10px;font-family:var(--mono);color:var(--text-muted);">
                              {preset.mode}
                            </span>
                          </div>
                          <div style="display:flex;gap:5px;">
                            {[
                              preset.vars["--canvas"],
                              preset.vars["--surface"],
                              preset.vars["--accent"],
                              preset.vars["--ok"],
                              preset.vars["--err"],
                            ].map((hex) => (
                              <span
                                style={`flex:1;height:14px;border-radius:4px;background:${hex};border:1px solid rgba(255,255,255,0.12);`}
                              />
                            ))}
                          </div>
                        </button>
                      )}
                    </For>
                  </div>
                </div>

                {/* VS Code .json Drag & Drop Import */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const file = e.dataTransfer?.files?.[0];
                    if (file) void handleImportFile(file);
                  }}
                  style={`padding:20px;border-radius:10px;border:1.5px dashed ${
                    dragOver() ? "var(--accent)" : "var(--border-strong)"
                  };background:${
                    dragOver() ? "var(--accent-soft)" : "var(--surface-elevated)"
                  };text-align:center;display:flex;flex-direction:column;align-items:center;gap:8px;`}
                >
                  <strong style="font-size:13px;color:var(--text);">
                    {t("theme.importVscode", "Import VS Code .json Theme")}
                  </strong>
                  <div style="font-size:11.5px;color:var(--text-muted);max-width:460px;">
                    Drop any VS Code color theme <code>.json</code> file here (comments &amp; trailing commas supported) to map its <code>colors</code> palette directly into Duet.
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;margin-top:4px;">
                    <label
                      class="mini-btn"
                      style="cursor:pointer;display:inline-flex;align-items:center;gap:6px;"
                    >
                      Choose .json file…
                      <input
                        type="file"
                        accept=".json,application/json"
                        style="display:none;"
                        onChange={(e) => {
                          const file = e.currentTarget.files?.[0];
                          if (file) void handleImportFile(file);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>
                    <button type="button" class="mini-btn" onClick={handleExportJson}>
                      {t("theme.exportVscode", "Export .json")}
                    </button>
                  </div>
                  <Show when={importMsg()}>
                    <div style="font-size:11.5px;color:var(--accent);margin-top:4px;">
                      {importMsg()}
                    </div>
                  </Show>
                </div>
              </Show>

              {/* TAB 3: TYPOGRAPHY & SURFACE DENSITY */}
              <Show when={tab() === "typography"}>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                  <div>
                    <strong style="font-size:12.5px;color:var(--text);">
                      Typography &amp; Density Engine
                    </strong>
                    <div style="font-size:11.5px;color:var(--text-muted);">
                      Configure independent fonts and pixel sizes for Interface, Thread Text, Composer, Code &amp; Diffs, and Terminal.
                    </div>
                  </div>
                  <button
                    type="button"
                    class="mini-btn"
                    disabled={fontsLoading()}
                    onClick={() => void loadLocalFonts()}
                  >
                    {fontsLoading()
                      ? "Scanning fonts…"
                      : fontsLoaded()
                        ? `System fonts (${fontList().length})`
                        : "Load system fonts"}
                  </button>
                </div>

                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:10px;">
                  {/* Interface Font */}
                  <div style="padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;justify-content:space-between;font-size:12px;">
                      <strong>Interface</strong>
                      <span style="font-family:var(--mono);color:var(--accent);">
                        {props.prefs.uiFontSize ?? 13.5}px
                      </span>
                    </div>
                    <select
                      class="settings-input"
                      value={props.prefs.uiFont ?? ""}
                      onChange={(e) =>
                        props.onUpdatePrefs({ uiFont: sanitizeFontFamily(e.currentTarget.value) })
                      }
                    >
                      <option value="">Default (Inter / System Sans)</option>
                      <For each={uiFonts()}>
                        {(f) => (
                          <option value={`"${f.family}", sans-serif`}>
                            {f.family} {f.mono ? "[Mono]" : ""}
                          </option>
                        )}
                      </For>
                    </select>
                    <input
                      type="range"
                      min="12"
                      max="19"
                      step="0.5"
                      value={props.prefs.uiFontSize ?? 13.5}
                      onInput={(e) =>
                        props.onUpdatePrefs({ uiFontSize: Number(e.currentTarget.value) })
                      }
                    />
                  </div>

                  {/* Thread Text Font & Size */}
                  <div style="padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">
                      <strong>Thread Text</strong>
                      <div style="display:flex;align-items:center;gap:6px;">
                        <span style="font-family:var(--mono);color:var(--accent);">
                          {props.prefs.threadFontSize ??
                            props.prefs.uiFontSize ??
                            (props.prefs.fontScale === "compact"
                              ? 12.5
                              : props.prefs.fontScale === "comfortable"
                                ? 14.5
                                : 13.5)}
                          px
                        </span>
                        <Show when={props.prefs.threadFontSize !== undefined}>
                          <button
                            type="button"
                            class="mini-btn"
                            style="height:19px;padding:0 6px;font-size:10px;"
                            onClick={() => props.onUpdatePrefs({ threadFontSize: undefined })}
                          >
                            Reset
                          </button>
                        </Show>
                      </div>
                    </div>
                    <select
                      class="settings-input"
                      value={props.prefs.threadFont ?? ""}
                      onChange={(e) =>
                        props.onUpdatePrefs({
                          threadFont: sanitizeFontFamily(e.currentTarget.value),
                        })
                      }
                    >
                      {THREAD_FONT_PRESETS.map((p) => (
                        <option value={p.value}>{p.label}</option>
                      ))}
                      <For each={uiFonts()}>
                        {(f) => (
                          <option value={`"${f.family}", sans-serif`}>
                            {f.family} {f.mono ? "[Mono]" : ""}
                          </option>
                        )}
                      </For>
                    </select>
                    <input
                      type="range"
                      min="11"
                      max="20"
                      step="0.5"
                      value={
                        props.prefs.threadFontSize ??
                        props.prefs.uiFontSize ??
                        (props.prefs.fontScale === "compact"
                          ? 12.5
                          : props.prefs.fontScale === "comfortable"
                            ? 14.5
                            : 13.5)
                      }
                      onInput={(e) =>
                        props.onUpdatePrefs({ threadFontSize: Number(e.currentTarget.value) })
                      }
                    />
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                      <span style="font-size:11px;color:var(--text-muted);">Line height</span>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "tight", label: "Tight" },
                            { id: "balanced", label: "Balanced" },
                            { id: "airy", label: "Airy" },
                          ] as Array<{ id: ThreadLineHeightMode; label: string }>
                        ).map((lh) => (
                          <button
                            type="button"
                            class={`seg-btn ${(props.prefs.threadLineHeight ?? "balanced") === lh.id ? "active" : ""}`}
                            onClick={() => props.onUpdatePrefs({ threadLineHeight: lh.id })}
                          >
                            {lh.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Composer Font */}
                  <div style="padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;justify-content:space-between;font-size:12px;">
                      <strong>Composer</strong>
                      <span style="font-family:var(--mono);color:var(--accent);">
                        {props.prefs.composerFontSize ?? 14}px
                      </span>
                    </div>
                    <select
                      class="settings-input"
                      value={props.prefs.composerFont ?? ""}
                      onChange={(e) =>
                        props.onUpdatePrefs({
                          composerFont: sanitizeFontFamily(e.currentTarget.value),
                        })
                      }
                    >
                      <option value="">Inherit Interface Font</option>
                      <For each={uiFonts()}>
                        {(f) => (
                          <option value={`"${f.family}", sans-serif`}>
                            {f.family} {f.mono ? "[Mono]" : ""}
                          </option>
                        )}
                      </For>
                    </select>
                    <input
                      type="range"
                      min="12"
                      max="19"
                      step="0.5"
                      value={props.prefs.composerFontSize ?? 14}
                      onInput={(e) =>
                        props.onUpdatePrefs({ composerFontSize: Number(e.currentTarget.value) })
                      }
                    />
                  </div>

                  {/* Code & Diffs Font */}
                  <div style="padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;justify-content:space-between;font-size:12px;">
                      <strong>Code &amp; Diffs</strong>
                      <span style="font-family:var(--mono);color:var(--accent);">
                        {props.prefs.codeFontSize ?? 12.5}px
                      </span>
                    </div>
                    <select
                      class="settings-input"
                      value={props.prefs.codeFont ?? ""}
                      onChange={(e) =>
                        props.onUpdatePrefs({ codeFont: sanitizeFontFamily(e.currentTarget.value) })
                      }
                    >
                      <option value="">Default (JetBrains Mono)</option>
                      <For each={monoFonts()}>
                        {(f) => (
                          <option value={`"${f.family}", monospace`}>
                            {f.family} [Mono]
                          </option>
                        )}
                      </For>
                    </select>
                    <input
                      type="range"
                      min="11"
                      max="18"
                      step="0.5"
                      value={props.prefs.codeFontSize ?? 12.5}
                      onInput={(e) =>
                        props.onUpdatePrefs({ codeFontSize: Number(e.currentTarget.value) })
                      }
                    />
                  </div>

                  {/* Terminal Font */}
                  <div style="padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;justify-content:space-between;font-size:12px;">
                      <strong>Terminal</strong>
                      <span style="font-family:var(--mono);color:var(--accent);">
                        {props.prefs.terminalFontSize ?? 13}px
                      </span>
                    </div>
                    <select
                      class="settings-input"
                      value={props.prefs.terminalFont ?? ""}
                      onChange={(e) =>
                        props.onUpdatePrefs({
                          terminalFont: sanitizeFontFamily(e.currentTarget.value),
                        })
                      }
                    >
                      <option value="">Default Monospace</option>
                      <For each={monoFonts()}>
                        {(f) => (
                          <option value={`"${f.family}", monospace`}>
                            {f.family} [Mono]
                          </option>
                        )}
                      </For>
                    </select>
                    <input
                      type="range"
                      min="11"
                      max="18"
                      step="0.5"
                      value={props.prefs.terminalFontSize ?? 13}
                      onInput={(e) =>
                        props.onUpdatePrefs({ terminalFontSize: Number(e.currentTarget.value) })
                      }
                    />
                  </div>
                </div>

                {/* Contrast, Glass Opacity & Font Smoothing */}
                <div style="padding:12px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px;align-items:center;">
                  <div style="display:flex;flex-direction:column;gap:6px;">
                    <div style="display:flex;justify-content:space-between;font-size:12px;">
                      <span>Contrast</span>
                      <span style="font-family:var(--mono);color:var(--accent);">
                        {props.prefs.contrast ?? 100}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="85"
                      max="125"
                      step="5"
                      value={props.prefs.contrast ?? 100}
                      onInput={(e) =>
                        props.onUpdatePrefs({ contrast: Number(e.currentTarget.value) })
                      }
                    />
                  </div>

                  <div style="display:flex;flex-direction:column;gap:6px;">
                    <div style="display:flex;justify-content:space-between;font-size:12px;">
                      <span>Glass Opacity</span>
                      <span style="font-family:var(--mono);color:var(--accent);">
                        {props.prefs.glassOpacity ?? 100}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="50"
                      max="100"
                      step="5"
                      value={props.prefs.glassOpacity ?? 100}
                      onInput={(e) =>
                        props.onUpdatePrefs({ glassOpacity: Number(e.currentTarget.value) })
                      }
                    />
                  </div>

                  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                    <div>
                      <div style="font-size:12px;font-weight:500;">Font Smoothing</div>
                      <div style="font-size:11px;color:var(--text-muted);">Subpixel / antialiased</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={props.prefs.fontSmoothing !== false ? "true" : "false"}
                      class={`toggle-switch sm ${props.prefs.fontSmoothing !== false ? "on" : ""}`}
                      onClick={() =>
                        props.onUpdatePrefs({
                          fontSmoothing: props.prefs.fontSmoothing === false,
                        })
                      }
                    >
                      <span class="toggle-thumb" />
                    </button>
                  </div>
                </div>

                {/* Live Typography Preview */}
                <div style="padding:14px;border-radius:10px;border:1px solid var(--border);background:var(--canvas);display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;">
                  <div style="padding:10px;border-radius:8px;border:1px solid var(--border);background:var(--surface);">
                    <div style="font-size:10px;color:var(--text-muted);margin-bottom:4px;">THREAD &amp; COMPOSER PREVIEW</div>
                    <div
                      style={`font-family:${sanitizeFontFamily(props.prefs.threadFont) || sanitizeFontFamily(props.prefs.uiFont) || "var(--sans)"};font-size:${
                        props.prefs.threadFontSize ??
                        props.prefs.uiFontSize ??
                        (props.prefs.fontScale === "compact"
                          ? 12.5
                          : props.prefs.fontScale === "comfortable"
                            ? 14.5
                            : 13.5)
                      }px;line-height:${
                        props.prefs.threadLineHeight === "tight"
                          ? 1.45
                          : props.prefs.threadLineHeight === "airy"
                            ? 1.78
                            : 1.6
                      };color:var(--text);margin-bottom:6px;`}
                    >
                      Reviewing 3 modified files on <strong>feat/theme-studio</strong>
                    </div>
                    <div
                      style={`padding:7px 9px;border-radius:6px;border:1px solid var(--border);background:var(--surface-elevated);font-family:${
                        sanitizeFontFamily(props.prefs.composerFont) ||
                        sanitizeFontFamily(props.prefs.uiFont) ||
                        "var(--sans)"
                      };font-size:${props.prefs.composerFontSize ?? 14}px;color:var(--text-soft);`}
                    >
                      Refactor the token parser and add unit tests…
                    </div>
                  </div>
                  <div style="padding:10px;border-radius:8px;border:1px solid var(--border);background:var(--surface);">
                    <div style="font-size:10px;color:var(--text-muted);margin-bottom:4px;">CODE &amp; TERMINAL PREVIEW</div>
                    <pre
                      style={`margin:0 0 6px;padding:6px 8px;border-radius:6px;background:var(--canvas);font-family:${
                        sanitizeFontFamily(props.prefs.codeFont) || "var(--mono)"
                      };font-size:${props.prefs.codeFontSize ?? 12.5}px;color:var(--ok);overflow:hidden;`}
                    >{`+ const palette = deriveTheme(bg, accent);`}</pre>
                    <div
                      style={`padding:6px 8px;border-radius:6px;background:#08090c;font-family:${
                        sanitizeFontFamily(props.prefs.terminalFont) || "var(--mono)"
                      };font-size:${props.prefs.terminalFontSize ?? 13}px;color:var(--accent);`}
                    >
                      $ bun run typecheck ✓ 0 errors
                    </div>
                  </div>
                </div>
              </Show>

              {/* TAB 4: PER-THEME CUSTOM CSS */}
              <Show when={tab() === "css"}>
                <div style="display:flex;flex-direction:column;gap:10px;">
                  <div>
                    <strong style="font-size:12.5px;color:var(--text);">
                      Per-Theme Custom CSS
                    </strong>
                    <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                      Inject local CSS overrides into <code>&lt;style id="duet-custom-css"&gt;</code>. Remote <code>@import</code> and external <code>url(http...)</code> rules are automatically blocked for privacy &amp; security.
                    </div>
                  </div>
                  <textarea
                    class="settings-input"
                    style="height:210px;padding:10px;font-family:var(--mono);font-size:12px;line-height:1.5;resize:vertical;"
                    placeholder={`:root {\n  --accent: #7dd3fc;\n}\n.status-pill {\n  letter-spacing: 0.02em;\n}`}
                    value={cssDraft()}
                    onInput={(e) => setCssDraft(e.currentTarget.value)}
                  />
                  <Show when={cssCheck().strippedCount > 0}>
                    <div style="padding:8px 10px;border-radius:8px;border:1px solid var(--warn-border);background:var(--warn-soft);color:var(--warn);font-size:11.5px;">
                      Security sanitizer will strip {cssCheck().strippedCount} remote <code>@import</code> / external <code>url(...)</code> rule(s) when applied.
                    </div>
                  </Show>
                  <div style="display:flex;justify-content:flex-end;gap:8px;">
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => {
                        setCssDraft("");
                        props.onUpdatePrefs({ customCss: "" });
                        props.onToast?.("Cleared custom CSS");
                      }}
                    >
                      Clear CSS
                    </button>
                    <button
                      type="button"
                      class="mini-btn"
                      style="background:var(--accent);color:#0b0d12;border-color:transparent;font-weight:600;padding:5px 14px;"
                      onClick={saveCustomCss}
                    >
                      Apply Custom CSS
                    </button>
                  </div>
                </div>
              </Show>
            </div>
          </div>
        </div>
      </Show>
    </Show>
  );
}
