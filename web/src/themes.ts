import type { ColumnWidthPreset } from "./types";
import { setLocale, setScreenReaderMode, setTimeFormat } from "./i18n";
import { type InterfaceMode, normalizeInterfaceMode } from "./progressiveDisclosure";

export type ThemeId =
  | "codex"
  | "obsidian"
  | "warm-charcoal"
  | "tokyo-night"
  | "catppuccin"
  | "rose-pine"
  | "nord"
  | "paper"
  | "sepia";

export type AccentId = "default" | "sky" | "violet" | "emerald" | "amber" | "rose";
export type MotionPref = "smooth" | "reduced";
export type FontScale = "compact" | "default" | "comfortable";
export type AppearanceMode = "system" | "dark" | "light";
export type ThreadLineHeightMode = "tight" | "balanced" | "airy";

export function isLightThemeId(id: ThemeId): boolean {
  return id === "paper" || id === "sepia";
}

export interface ThemeDef {
  id: ThemeId;
  name: string;
  tagline: string;
  mode: "dark" | "light";
  swatches: [string, string, string, string]; // canvas, surface, accent, text
}

export const THEMES: ThemeDef[] = [
  {
    id: "codex",
    name: "Codex Minimal",
    tagline: "Pure neutral charcoal · crisp white chrome",
    mode: "dark",
    swatches: ["#0d0d0d", "#141414", "#f4f4f5", "#e4e4e7"],
  },
  {
    id: "obsidian",
    name: "Obsidian",
    tagline: "Deep ink-black · calm ice sky",
    mode: "dark",
    swatches: ["#08090c", "#111318", "#7dd3fc", "#eceef2"],
  },
  {
    id: "warm-charcoal",
    name: "Warm Charcoal",
    tagline: "Low-glare warm slate · soft cream text for long sessions",
    mode: "dark",
    swatches: ["#171513", "#1f1c19", "#e2b36b", "#e6ddd0"],
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    tagline: "Midnight indigo · electric blue",
    mode: "dark",
    swatches: ["#16161e", "#1a1b26", "#7aa2f7", "#c0caf5"],
  },
  {
    id: "catppuccin",
    name: "Catppuccin Mocha",
    tagline: "Velvet mocha · soft lavender",
    mode: "dark",
    swatches: ["#11111b", "#1e1e2e", "#cba6f7", "#cdd6f4"],
  },
  {
    id: "rose-pine",
    name: "Rosé Pine",
    tagline: "Muted pine noir · dusty rose",
    mode: "dark",
    swatches: ["#191724", "#1f1d2e", "#ebbcba", "#e0def4"],
  },
  {
    id: "nord",
    name: "Nordic Frost",
    tagline: "Arctic polar slate · glacial frost",
    mode: "dark",
    swatches: ["#242933", "#2e3440", "#88c0d0", "#eceff4"],
  },
  {
    id: "paper",
    name: "Daylight Paper",
    tagline: "Warm daylight · crisp charcoal ink",
    mode: "light",
    swatches: ["#f4f5f7", "#ffffff", "#0284c7", "#14171f"],
  },
  {
    id: "sepia",
    name: "Warm Sepia",
    tagline: "E-ink parchment · low-glare espresso ink",
    mode: "light",
    swatches: ["#f2eadc", "#faf5eb", "#a45a2a", "#2c241b"],
  },
];

export const THREAD_FONT_PRESETS: Array<{ value: string; label: string }> = [
  { value: "", label: "Default (UI Sans)" },
  { value: 'Georgia, "Iowan Old Style", Charter, serif', label: "Book Serif (Georgia / Charter)" },
  { value: '"Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif', label: "Atkinson Hyperlegible" },
  { value: '"Newsreader", "Source Serif 4", Georgia, serif', label: "Editorial Serif (Newsreader)" },
  { value: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', label: "System Humanist Sans" },
  { value: '"JetBrains Mono", ui-monospace, monospace', label: "Monospace" },
];

export const ACCENTS: Array<{ id: AccentId; label: string; color: string }> = [
  { id: "default", label: "Theme", color: "linear-gradient(135deg, #7dd3fc, #c084fc)" },
  { id: "sky", label: "Sky", color: "#7dd3fc" },
  { id: "violet", label: "Violet", color: "#c084fc" },
  { id: "emerald", label: "Emerald", color: "#34d399" },
  { id: "amber", label: "Amber", color: "#fbbf24" },
  { id: "rose", label: "Rose", color: "#fb7185" },
];

export type CenterFocusedMode = "always" | "on-overflow" | "never";
export type ColumnGapsMode = "none" | "compact" | "default";

export const ALL_WIDTH_PRESETS: Array<{
  id: ColumnWidthPreset;
  short: string;
  label: string;
  pct: string;
}> = [
  { id: "full", short: "1", label: "Full", pct: "100%" },
  { id: "wide", short: "⅔", label: "Wide", pct: "66%" },
  { id: "half", short: "½", label: "Half", pct: "50%" },
  { id: "narrow", short: "⅓", label: "Narrow", pct: "33%" },
];

const VALID_WIDTHS = new Set<ColumnWidthPreset>(["narrow", "half", "wide", "full"]);

export type ReadingWidthMode = "book" | "t3" | "balanced" | "wide";

export interface AppearancePrefs {
  theme: ThemeId;
  accent: AccentId;
  motion: MotionPref;
  fontScale: FontScale;
  defaultChatWidth: ColumnWidthPreset;
  defaultToolWidth: ColumnWidthPreset;
  presetWidths: ColumnWidthPreset[];
  centerFocused: CenterFocusedMode;
  columnGaps: ColumnGapsMode;
  readingWidth: ReadingWidthMode;

  // Extended visual studio, typography, composer, triage, localization & guard prefs
  appearanceMode?: AppearanceMode;
  preferredLightTheme?: ThemeId;
  preferredDarkTheme?: ThemeId;
  interfaceMode?: InterfaceMode;
  customThemeVars?: Record<string, string>;
  customCss?: string;
  uiFont?: string;
  uiFontSize?: number;
  threadFont?: string;
  threadFontSize?: number;
  threadLineHeight?: ThreadLineHeightMode;
  readerMode?: boolean;
  autoCollapseOldTurns?: boolean;
  codeWrapDefault?: boolean;
  codeFoldLines?: number;
  composerFont?: string;
  composerFontSize?: number;
  codeFont?: string;
  codeFontSize?: number;
  terminalFont?: string;
  terminalFontSize?: number;
  contrast?: number;
  glassOpacity?: number;
  fontSmoothing?: boolean;
  sendShortcut?: "enter" | "mod-enter";
  followUpMode?: "queue" | "steer";
  toolVisibility?: "all" | "hide_ok" | "zen";
  notificationMode?: "off" | "notifications" | "sound" | "both";
  inAppNotifications?: boolean;
  openAtLastMessage?: boolean;
  renderMath?: boolean;
  suggestNextPrompt?: boolean;
  spellcheck?: boolean;
  confirmDeleteThread?: boolean;
  confirmSettleThread?: boolean;
  confirmCloseTerminal?: boolean;
  confirmUnpinThread?: boolean;
  quitGuard?: "direct" | "hold" | "double";
  locale?: string;
  timeFormat?: "locale" | "12h" | "24h";
  screenReaderMode?: "off" | "basic" | "all";
  powerProfile?: "balanced" | "performance" | "battery";
  autoSettleDays?: number;
  autoSettleKeepPrs?: boolean;
  autoSettleOnMerge?: boolean;
  stripAgentCreditsOnMerge?: boolean;
}

export type UiPrefs = AppearancePrefs;

const STORAGE_KEY = "duet.appearance.v1";

function clampNum(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== "number" || !Number.isFinite(val)) return undefined;
  return Math.min(max, Math.max(min, val));
}

export function sanitizeFontFamily(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 120) return undefined;
  if (/[;{}()<>\\\u0000-\u001f\u007f]/.test(trimmed)) return undefined;
  if (!/^[a-zA-Z0-9\s,'"_.-]{1,120}$/.test(trimmed)) return undefined;
  return trimmed;
}

export function sanitizeCustomVars(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (
      typeof k === "string" &&
      /^--[a-zA-Z0-9_-]{1,64}$/.test(k) &&
      typeof v === "string"
    ) {
      const trimmed = v.trim();
      if (
        trimmed.length > 0 &&
        trimmed.length <= 160 &&
        !/[;{}<>\\@\u0000-\u001f\u007f]/.test(trimmed) &&
        !/\/\*|\*\//.test(trimmed) &&
        !/(?:url|image-set|cross-fade|expression)\s*\(/i.test(trimmed) &&
        !/(?<![a-zA-Z0-9_-])src\s*\(/i.test(trimmed)
      ) {
        out[k] = trimmed;
      }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const DANGEROUS_CSS_RULE_RE =
  /@import\b|(?:url|image-set|cross-fade|expression)\s*\(|(?<![a-zA-Z0-9_-])src\s*\(|-moz-binding\s*:|behavior\s*:/i;

function filterCssRuleList(rules: CSSRuleList): { kept: string[]; dropped: number } {
  const kept: string[] = [];
  let dropped = 0;
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    const cssText = rule.cssText || "";
    if (
      (typeof CSSImportRule !== "undefined" && rule instanceof CSSImportRule) ||
      /^@import\b/i.test(cssText.trim())
    ) {
      dropped++;
      continue;
    }
    const maybeGrouping = rule as CSSGroupingRule;
    if (maybeGrouping.cssRules && maybeGrouping.cssRules.length > 0) {
      const inner = filterCssRuleList(maybeGrouping.cssRules);
      dropped += inner.dropped;
      if (inner.dropped === 0) {
        if (DANGEROUS_CSS_RULE_RE.test(cssText)) {
          dropped++;
        } else {
          kept.push(cssText);
        }
      } else if (inner.kept.length > 0) {
        const openIdx = cssText.indexOf("{");
        if (openIdx > 0) {
          const prelude = cssText.slice(0, openIdx).trim();
          if (!DANGEROUS_CSS_RULE_RE.test(prelude)) {
            kept.push(`${prelude} {\n${inner.kept.join("\n")}\n}`);
          } else {
            dropped++;
          }
        }
      }
      continue;
    }
    if (DANGEROUS_CSS_RULE_RE.test(cssText)) {
      dropped++;
      continue;
    }
    kept.push(cssText);
  }
  return { kept, dropped };
}

/** Strips CSS comments, backslash/unicode escapes, @import, url/image-set/src/cross-fade/expression, -moz-binding, and behavior rules. */
export function sanitizeCustomCss(raw: string): { css: string; strippedCount: number } {
  if (!raw) return { css: "", strippedCount: 0 };
  let strippedCount = 0;
  let css = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  // Iterate comment/escape/dangerous-construct stripping to a fixed point so nested splits cannot bypass checks
  let prev = "";
  let iterations = 0;
  while (prev !== css && iterations < 12) {
    prev = css;
    iterations++;
    // 1. Strip CSS comments
    css = css.replace(/\/\*[\s\S]*?\*\//g, "");
    css = css.replace(/\/\*|\*\//g, "");
    // 2. Reject backslash & unicode escapes (e.g. @\69mport, u\72l(...))
    css = css.replace(/\\(?:[0-9a-fA-F]{1,6}[ \t\r\n\f]?|[\s\S])/g, () => {
      strippedCount++;
      return "";
    });
    // 3. Block @import rules
    css = css.replace(/@import\b[^;{}]*;?/gi, () => {
      strippedCount++;
      return "";
    });
    // 4. Block url(...), image-set(...), cross-fade(...), src(...), expression(...), -moz-binding, behavior
    css = css.replace(/\b(?:url|image-set|cross-fade|expression)\s*\([^)]*\)/gi, () => {
      strippedCount++;
      return "none";
    });
    css = css.replace(/(?<![a-zA-Z0-9_-])src\s*\([^)]*\)/gi, () => {
      strippedCount++;
      return "none";
    });
    css = css.replace(/(?:-moz-binding|behavior)\s*:[^;{}]*;?/gi, () => {
      strippedCount++;
      return "";
    });
  }
  // 5. Inspect parsed stylesheet via CSSStyleSheet.replaceSync when available and ALWAYS re-serialize
  if (
    css.trim() &&
    typeof CSSStyleSheet !== "undefined" &&
    typeof CSSStyleSheet.prototype?.replaceSync === "function"
  ) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      const { kept, dropped } = filterCssRuleList(sheet.cssRules);
      strippedCount += dropped;
      css = kept.join("\n");
    } catch {
      // Fall back to regex-sanitized CSS if replaceSync is unavailable
    }
  }
  // 6. Final hard assertion: reject completely if any @import remains
  if (/@import\b/i.test(css)) {
    strippedCount++;
    return { css: "", strippedCount };
  }
  return { css, strippedCount };
}

function hexLuminance(hex: string): number | null {
  const clean = hex.trim().replace(/^#/, "");
  let r = 0;
  let g = 0;
  let b = 0;
  if (clean.length === 3 && /^[0-9a-f]{3}$/i.test(clean)) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length === 6 && /^[0-9a-f]{6}$/i.test(clean)) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  } else {
    return null;
  }
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function loadAppearance(): AppearancePrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearancePrefs>;
      const validTheme = THEMES.some((t) => t.id === parsed.theme)
        ? (parsed.theme as ThemeId)
        : "codex";
      const validAccent = ACCENTS.some((a) => a.id === parsed.accent)
        ? (parsed.accent as AccentId)
        : "default";
      const validMotion: MotionPref = parsed.motion === "reduced" ? "reduced" : "smooth";
      const validFont: FontScale =
        parsed.fontScale === "compact" || parsed.fontScale === "comfortable"
          ? parsed.fontScale
          : "default";
      const validChatW: ColumnWidthPreset =
        parsed.defaultChatWidth && VALID_WIDTHS.has(parsed.defaultChatWidth)
          ? parsed.defaultChatWidth
          : "full";
      const validToolW: ColumnWidthPreset =
        parsed.defaultToolWidth && VALID_WIDTHS.has(parsed.defaultToolWidth)
          ? parsed.defaultToolWidth
          : "half";
      const rawPresets = Array.isArray(parsed.presetWidths)
        ? parsed.presetWidths.filter((w): w is ColumnWidthPreset => VALID_WIDTHS.has(w))
        : [];
      const validPresets: ColumnWidthPreset[] =
        rawPresets.length > 0 ? rawPresets : ["full", "wide", "half", "narrow"];
      const validCenter: CenterFocusedMode =
        parsed.centerFocused === "never" ||
        parsed.centerFocused === "on-overflow" ||
        parsed.centerFocused === "always"
          ? parsed.centerFocused
          : "on-overflow";
      const validGaps: ColumnGapsMode =
        parsed.columnGaps === "none" || parsed.columnGaps === "compact"
          ? parsed.columnGaps
          : "default";
      const validReading: ReadingWidthMode =
        parsed.readingWidth === "book" ||
        parsed.readingWidth === "balanced" ||
        parsed.readingWidth === "wide"
          ? parsed.readingWidth
          : "t3";

      const out: AppearancePrefs = {
        theme: validTheme,
        accent: validAccent,
        motion: validMotion,
        fontScale: validFont,
        defaultChatWidth: validChatW,
        defaultToolWidth: validToolW,
        presetWidths: validPresets,
        centerFocused: validCenter,
        columnGaps: validGaps,
        readingWidth: validReading,
      };

      if (
        parsed.appearanceMode === "system" ||
        parsed.appearanceMode === "dark" ||
        parsed.appearanceMode === "light"
      ) {
        out.appearanceMode = parsed.appearanceMode;
      }
      if (
        parsed.preferredLightTheme &&
        THEMES.some((t) => t.id === parsed.preferredLightTheme && t.mode === "light")
      ) {
        out.preferredLightTheme = parsed.preferredLightTheme;
      }
      if (
        parsed.preferredDarkTheme &&
        THEMES.some((t) => t.id === parsed.preferredDarkTheme && t.mode === "dark")
      ) {
        out.preferredDarkTheme = parsed.preferredDarkTheme;
      }
      if (parsed.interfaceMode !== undefined) {
        out.interfaceMode = normalizeInterfaceMode(parsed.interfaceMode);
      }
      const customVars = sanitizeCustomVars(parsed.customThemeVars);
      if (customVars) out.customThemeVars = customVars;
      if (typeof parsed.customCss === "string") out.customCss = parsed.customCss;
      const uiFont = sanitizeFontFamily(parsed.uiFont);
      if (uiFont) out.uiFont = uiFont;
      const uiFontSize = clampNum(parsed.uiFontSize, 12, 19);
      if (uiFontSize !== undefined) out.uiFontSize = uiFontSize;
      const threadFont = sanitizeFontFamily(parsed.threadFont);
      if (threadFont) out.threadFont = threadFont;
      const threadFontSize = clampNum(parsed.threadFontSize, 11, 20);
      if (threadFontSize !== undefined) out.threadFontSize = threadFontSize;
      if (
        parsed.threadLineHeight === "tight" ||
        parsed.threadLineHeight === "balanced" ||
        parsed.threadLineHeight === "airy"
      ) {
        out.threadLineHeight = parsed.threadLineHeight;
      }
      if (typeof parsed.readerMode === "boolean") out.readerMode = parsed.readerMode;
      if (typeof parsed.autoCollapseOldTurns === "boolean") {
        out.autoCollapseOldTurns = parsed.autoCollapseOldTurns;
      }
      if (typeof parsed.codeWrapDefault === "boolean") {
        out.codeWrapDefault = parsed.codeWrapDefault;
      }
      const codeFoldLines = clampNum(parsed.codeFoldLines, 0, 500);
      if (codeFoldLines !== undefined) out.codeFoldLines = Math.round(codeFoldLines);
      const composerFont = sanitizeFontFamily(parsed.composerFont);
      if (composerFont) out.composerFont = composerFont;
      const composerFontSize = clampNum(parsed.composerFontSize, 12, 19);
      if (composerFontSize !== undefined) out.composerFontSize = composerFontSize;
      const codeFont = sanitizeFontFamily(parsed.codeFont);
      if (codeFont) out.codeFont = codeFont;
      const codeFontSize = clampNum(parsed.codeFontSize, 11, 18);
      if (codeFontSize !== undefined) out.codeFontSize = codeFontSize;
      const terminalFont = sanitizeFontFamily(parsed.terminalFont);
      if (terminalFont) out.terminalFont = terminalFont;
      const terminalFontSize = clampNum(parsed.terminalFontSize, 11, 18);
      if (terminalFontSize !== undefined) out.terminalFontSize = terminalFontSize;
      const contrast = clampNum(parsed.contrast, 75, 135);
      if (contrast !== undefined) out.contrast = contrast;
      const glassOpacity = clampNum(parsed.glassOpacity, 30, 100);
      if (glassOpacity !== undefined) out.glassOpacity = glassOpacity;
      if (typeof parsed.fontSmoothing === "boolean") out.fontSmoothing = parsed.fontSmoothing;
      if (parsed.sendShortcut === "enter" || parsed.sendShortcut === "mod-enter") {
        out.sendShortcut = parsed.sendShortcut;
      }
      if (parsed.followUpMode === "queue" || parsed.followUpMode === "steer") {
        out.followUpMode = parsed.followUpMode;
      }
      if (
        parsed.toolVisibility === "all" ||
        parsed.toolVisibility === "hide_ok" ||
        parsed.toolVisibility === "zen"
      ) {
        out.toolVisibility = parsed.toolVisibility;
      }
      if (
        parsed.notificationMode === "off" ||
        parsed.notificationMode === "notifications" ||
        parsed.notificationMode === "sound" ||
        parsed.notificationMode === "both"
      ) {
        out.notificationMode = parsed.notificationMode;
      }
      if (typeof parsed.inAppNotifications === "boolean") {
        out.inAppNotifications = parsed.inAppNotifications;
      }
      if (typeof parsed.openAtLastMessage === "boolean") {
        out.openAtLastMessage = parsed.openAtLastMessage;
      }
      if (typeof parsed.renderMath === "boolean") out.renderMath = parsed.renderMath;
      if (typeof parsed.suggestNextPrompt === "boolean") {
        out.suggestNextPrompt = parsed.suggestNextPrompt;
      }
      if (typeof parsed.spellcheck === "boolean") {
        out.spellcheck = parsed.spellcheck;
      }
      if (typeof parsed.confirmDeleteThread === "boolean") {
        out.confirmDeleteThread = parsed.confirmDeleteThread;
      }
      if (typeof parsed.confirmSettleThread === "boolean") {
        out.confirmSettleThread = parsed.confirmSettleThread;
      }
      if (typeof parsed.confirmCloseTerminal === "boolean") {
        out.confirmCloseTerminal = parsed.confirmCloseTerminal;
      }
      if (typeof parsed.confirmUnpinThread === "boolean") {
        out.confirmUnpinThread = parsed.confirmUnpinThread;
      }
      if (
        parsed.quitGuard === "direct" ||
        parsed.quitGuard === "hold" ||
        parsed.quitGuard === "double"
      ) {
        out.quitGuard = parsed.quitGuard;
      }
      if (typeof parsed.locale === "string" && parsed.locale.trim()) out.locale = parsed.locale;
      if (
        parsed.timeFormat === "locale" ||
        parsed.timeFormat === "12h" ||
        parsed.timeFormat === "24h"
      ) {
        out.timeFormat = parsed.timeFormat;
      }
      if (
        parsed.screenReaderMode === "off" ||
        parsed.screenReaderMode === "basic" ||
        parsed.screenReaderMode === "all"
      ) {
        out.screenReaderMode = parsed.screenReaderMode;
      }
      if (
        parsed.powerProfile === "balanced" ||
        parsed.powerProfile === "performance" ||
        parsed.powerProfile === "battery"
      ) {
        out.powerProfile = parsed.powerProfile;
      }
      const autoSettleDays = clampNum(parsed.autoSettleDays, 0, 365);
      if (autoSettleDays !== undefined) out.autoSettleDays = autoSettleDays;
      if (typeof parsed.autoSettleKeepPrs === "boolean") {
        out.autoSettleKeepPrs = parsed.autoSettleKeepPrs;
      }
      if (typeof parsed.autoSettleOnMerge === "boolean") {
        out.autoSettleOnMerge = parsed.autoSettleOnMerge;
      }
      if (typeof parsed.stripAgentCreditsOnMerge === "boolean") {
        out.stripAgentCreditsOnMerge = parsed.stripAgentCreditsOnMerge;
      }

      return out;
    }
  } catch {}
  return {
    theme: "codex",
    accent: "default",
    motion: "smooth",
    fontScale: "default",
    defaultChatWidth: "full",
    defaultToolWidth: "half",
    presetWidths: ["full", "wide", "half", "narrow"],
    centerFocused: "on-overflow",
    columnGaps: "default",
    readingWidth: "t3",
  };
}

export const WELCOME_DONE_KEY = "duet.welcomeCompleted.v1";

export function isWelcomeCompleted(): boolean {
  try {
    return localStorage.getItem(WELCOME_DONE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markWelcomeCompleted(): void {
  try {
    localStorage.setItem(WELCOME_DONE_KEY, "1");
  } catch {
    // ignore
  }
}

export function saveAndApplyAppearance(prefs: AppearancePrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {}
  applyAppearance(prefs);
}

export const THEME_CANVAS_HEX: Record<ThemeId, string> = {
  codex: "#0c0c0d",
  obsidian: "#08090c",
  "warm-charcoal": "#171513",
  "tokyo-night": "#13141c",
  catppuccin: "#11111b",
  "rose-pine": "#16141f",
  nord: "#222730",
  paper: "#eef0f4",
  sepia: "#f2eadc",
};

let lastPersistedNativeBg = "";
const appliedCustomVarKeys = new Set<string>();
let systemSchemeMql: MediaQueryList | null = null;
let systemSchemeListener: (() => void) | null = null;
let lastAppliedPrefs: AppearancePrefs | null = null;

function resolveEffectiveTheme(prefs: AppearancePrefs): { theme: ThemeId; isLight: boolean } {
  const mode = prefs.appearanceMode;
  const hasCustomCanvas = Boolean(prefs.customThemeVars?.["--canvas"]);
  if (hasCustomCanvas) {
    const lum = hexLuminance(prefs.customThemeVars!["--canvas"]);
    if (lum !== null) {
      return { theme: prefs.theme, isLight: lum > 0.42 };
    }
  }
  const lightFallback: ThemeId =
    prefs.preferredLightTheme && isLightThemeId(prefs.preferredLightTheme)
      ? prefs.preferredLightTheme
      : isLightThemeId(prefs.theme)
        ? prefs.theme
        : "paper";
  const darkFallback: ThemeId =
    prefs.preferredDarkTheme && !isLightThemeId(prefs.preferredDarkTheme)
      ? prefs.preferredDarkTheme
      : !isLightThemeId(prefs.theme)
        ? prefs.theme
        : "codex";
  if (mode === "system") {
    const prefersLight =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: light)").matches;
    if (prefersLight) {
      return { theme: lightFallback, isLight: true };
    }
    return { theme: darkFallback, isLight: false };
  }
  if (mode === "light") {
    return { theme: isLightThemeId(prefs.theme) ? prefs.theme : lightFallback, isLight: true };
  }
  if (mode === "dark") {
    return { theme: isLightThemeId(prefs.theme) ? darkFallback : prefs.theme, isLight: false };
  }
  return { theme: prefs.theme, isLight: isLightThemeId(prefs.theme) };
}

function syncSystemSchemeListener(prefs: AppearancePrefs): void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  if (prefs.appearanceMode === "system") {
    if (!systemSchemeMql) {
      systemSchemeMql = window.matchMedia("(prefers-color-scheme: light)");
    }
    if (!systemSchemeListener) {
      systemSchemeListener = () => {
        if (lastAppliedPrefs && lastAppliedPrefs.appearanceMode === "system") {
          applyAppearance(lastAppliedPrefs);
        }
      };
      systemSchemeMql.addEventListener("change", systemSchemeListener);
    }
  } else if (systemSchemeMql && systemSchemeListener) {
    systemSchemeMql.removeEventListener("change", systemSchemeListener);
    systemSchemeListener = null;
  }
}

function updateDynamicStyleTag(id: string, cssText: string): void {
  if (typeof document === "undefined") return;
  const existing = document.getElementById(id) as HTMLStyleElement | null;
  if (!cssText.trim()) {
    existing?.remove();
    return;
  }
  const el = existing ?? document.createElement("style");
  el.id = id;
  el.textContent = cssText;
  if (!existing) {
    document.head.appendChild(el);
  }
}

export function applyAppearance(prefs: AppearancePrefs): void {
  if (typeof document === "undefined") return;
  lastAppliedPrefs = prefs;
  syncSystemSchemeListener(prefs);

  const root = document.documentElement;
  const { theme: effectiveTheme, isLight } = resolveEffectiveTheme(prefs);

  root.setAttribute("data-theme", effectiveTheme);
  root.setAttribute("data-theme-mode", isLight ? "light" : "dark");
  root.setAttribute("data-accent", prefs.accent);
  root.setAttribute("data-motion", prefs.motion);
  root.setAttribute("data-font-scale", prefs.fontScale);
  root.setAttribute("data-gaps", prefs.columnGaps);
  root.setAttribute("data-reading-width", prefs.readingWidth);
  root.setAttribute("data-line-height", prefs.threadLineHeight ?? "balanced");
  if (prefs.readerMode) {
    root.setAttribute("data-reader-mode", "on");
  } else {
    root.removeAttribute("data-reader-mode");
  }
  if (prefs.appearanceMode) {
    root.setAttribute("data-appearance-mode", prefs.appearanceMode);
  } else {
    root.removeAttribute("data-appearance-mode");
  }
  if (prefs.powerProfile) {
    root.setAttribute("data-power-profile", prefs.powerProfile);
  } else {
    root.removeAttribute("data-power-profile");
  }

  // Clear any previously set custom theme vars before applying current ones
  for (const key of appliedCustomVarKeys) {
    root.style.removeProperty(key);
  }
  appliedCustomVarKeys.clear();

  const customVars = sanitizeCustomVars(prefs.customThemeVars);
  if (customVars) {
    for (const [k, v] of Object.entries(customVars)) {
      root.style.setProperty(k, v);
      appliedCustomVarKeys.add(k);
    }
    const accentHex = customVars["--accent"];
    if (accentHex && /^#[0-9a-fA-F]{6}$/.test(accentHex.trim())) {
      const hex = accentHex.trim();
      const lum =
        0.299 * parseInt(hex.slice(1, 3), 16) +
        0.587 * parseInt(hex.slice(3, 5), 16) +
        0.114 * parseInt(hex.slice(5, 7), 16);
      root.style.setProperty("--accent-fg", lum > 150 ? "#0b0d12" : "#ffffff");
      appliedCustomVarKeys.add("--accent-fg");
    }
  }

  // Typography & Density CSS vars
  const setOrClearVar = (name: string, value: string | undefined) => {
    if (value && value.trim()) {
      root.style.setProperty(name, value.trim());
    } else {
      root.style.removeProperty(name);
    }
  };

  const safeUiFont = sanitizeFontFamily(prefs.uiFont);
  const safeThreadFont = sanitizeFontFamily(prefs.threadFont);
  const safeComposerFont = sanitizeFontFamily(prefs.composerFont);
  const safeCodeFont = sanitizeFontFamily(prefs.codeFont);
  const safeTerminalFont = sanitizeFontFamily(prefs.terminalFont);
  const safeUiFontSize = clampNum(prefs.uiFontSize, 12, 19);
  const safeThreadFontSize = clampNum(prefs.threadFontSize, 11, 20);
  const safeComposerFontSize = clampNum(prefs.composerFontSize, 12, 19);
  const safeCodeFontSize = clampNum(prefs.codeFontSize, 11, 18);
  const safeTerminalFontSize = clampNum(prefs.terminalFontSize, 11, 18);

  setOrClearVar("--duet-ui-font", safeUiFont);
  if (safeUiFont) {
    root.style.setProperty("--sans", safeUiFont);
  } else if (!customVars?.["--sans"]) {
    root.style.removeProperty("--sans");
  }
  setOrClearVar("--duet-ui-font-size", safeUiFontSize ? `${safeUiFontSize}px` : undefined);
  setOrClearVar("--duet-thread-font", safeThreadFont);
  const effectiveThreadFontSize = safeThreadFontSize ?? safeUiFontSize;
  setOrClearVar(
    "--duet-thread-font-size",
    effectiveThreadFontSize ? `${effectiveThreadFontSize}px` : undefined,
  );
  const lhMode = prefs.threadLineHeight ?? "balanced";
  setOrClearVar(
    "--duet-thread-line-height",
    lhMode === "tight" ? "1.45" : lhMode === "airy" ? "1.78" : "1.6",
  );
  setOrClearVar(
    "--duet-thread-p-gap",
    lhMode === "tight" ? "7px" : lhMode === "airy" ? "15px" : "10px",
  );
  setOrClearVar("--duet-composer-font", safeComposerFont);
  setOrClearVar(
    "--duet-composer-font-size",
    safeComposerFontSize ? `${safeComposerFontSize}px` : undefined,
  );
  setOrClearVar(
    "--duet-composer-line-height",
    safeComposerFontSize ? `${Math.round(safeComposerFontSize * 1.46)}px` : undefined,
  );
  setOrClearVar("--duet-code-font", safeCodeFont);
  if (safeCodeFont) {
    root.style.setProperty("--mono", safeCodeFont);
  } else if (!customVars?.["--mono"]) {
    root.style.removeProperty("--mono");
  }
  setOrClearVar("--duet-code-font-size", safeCodeFontSize ? `${safeCodeFontSize}px` : undefined);
  setOrClearVar("--duet-terminal-font", safeTerminalFont);
  setOrClearVar(
    "--duet-terminal-font-size",
    safeTerminalFontSize ? `${safeTerminalFontSize}px` : undefined,
  );

  // Contrast & Glass opacity
  const contrastVal = prefs.contrast ?? 100;
  root.style.setProperty("--duet-contrast", String(contrastVal / 100));
  root.style.setProperty("--duet-contrast-target", isLight ? "#000000" : "#ffffff");
  root.style.setProperty("--duet-contrast-boost", `${Math.max(0, contrastVal - 100)}%`);
  root.setAttribute("data-contrast", contrastVal > 105 ? "high" : contrastVal < 95 ? "soft" : "normal");
  root.setAttribute("data-spellcheck", prefs.spellcheck === false ? "off" : "on");

  const glassVal = prefs.glassOpacity ?? 100;
  root.style.setProperty("--duet-glass-opacity", String(glassVal / 100));

  // Font smoothing
  const smoothingOn = prefs.fontSmoothing !== false;
  root.setAttribute("data-font-smoothing", smoothingOn ? "on" : "off");
  root.style.setProperty(
    "-webkit-font-smoothing",
    smoothingOn ? "antialiased" : "auto",
  );

  // Dynamic typography overrides (scoped safely without breaking layout)
  const typoRules: string[] = [];
  if (safeUiFontSize) {
    typoRules.push(`html, body, #app { font-size: ${safeUiFontSize}px; }`);
  }
  if (!smoothingOn) {
    typoRules.push(
      `html, body, #app { -webkit-font-smoothing: auto; -moz-osx-font-smoothing: auto; }`,
    );
  }
  if (safeComposerFont || safeComposerFontSize) {
    const composerLh = safeComposerFontSize ? `${Math.round(safeComposerFontSize * 1.46)}px` : "";
    typoRules.push(
      `.tp-input, .md-composer-backdrop, .composer-textarea, .mention-textarea, .chat-input textarea { ${
        safeComposerFont ? `font-family: ${safeComposerFont};` : ""
      } ${safeComposerFontSize ? `font-size: ${safeComposerFontSize}px; line-height: ${composerLh};` : ""} }`,
    );
  }
  if (safeCodeFont || safeCodeFontSize) {
    typoRules.push(
      `pre, code, .md-code-pre, .md-shell-pre, .md-html code, .diff-code, .diff-line-text, .code-block { ${
        safeCodeFont ? `font-family: ${safeCodeFont};` : ""
      } ${safeCodeFontSize ? `font-size: ${safeCodeFontSize}px;` : ""} }`,
    );
  }
  if (safeTerminalFont || safeTerminalFontSize) {
    typoRules.push(
      `.xterm, .xterm-rows { ${
        safeTerminalFont ? `font-family: ${safeTerminalFont};` : ""
      } ${safeTerminalFontSize ? `font-size: ${safeTerminalFontSize}px;` : ""} }`,
    );
  }
  if (glassVal < 100) {
    const pct = Math.max(30, Math.min(100, glassVal));
    typoRules.push(
      `.glass-dialog, .glass-menu, .ql-modal, .connect-modal { background: color-mix(in srgb, var(--surface) ${pct}%, transparent); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); }`,
    );
  }
  if (contrastVal > 105 && !customVars?.["--border"]) {
    const delta = contrastVal - 100;
    const boost = Math.min(0.45, 0.08 + (delta / 35) * 0.22);
    const strongBoost = Math.min(0.65, 0.16 + (delta / 35) * 0.3);
    const textMix = Math.min(34, Math.round((delta / 35) * 30));
    const thumbAlpha = Math.min(0.55, (isLight ? 0.32 : 0.36) + (delta / 35) * 0.16);
    const rgb = isLight ? "0, 0, 0" : "255, 255, 255";
    const target = isLight ? "#000000" : "#ffffff";
    typoRules.push(
      `:root { --border: rgba(${rgb}, ${boost.toFixed(3)}); --border-strong: rgba(${rgb}, ${strongBoost.toFixed(3)}); --text-soft: color-mix(in srgb, var(--text-soft) ${100 - textMix}%, ${target}); --text-muted: color-mix(in srgb, var(--text-muted) ${100 - textMix}%, ${target}); --scrollbar-thumb: rgba(${rgb}, ${thumbAlpha.toFixed(3)}); }`,
    );
  } else if (contrastVal < 95 && !customVars?.["--border"]) {
    const soften = Math.max(0.03, 0.062 - ((100 - contrastVal) / 35) * 0.035);
    const strongSoften = Math.max(0.06, 0.13 - ((100 - contrastVal) / 35) * 0.06);
    const rgb = isLight ? "0, 0, 0" : "255, 255, 255";
    typoRules.push(
      `:root { --border: rgba(${rgb}, ${soften.toFixed(3)}); --border-strong: rgba(${rgb}, ${strongSoften.toFixed(3)}); }`,
    );
  }
  updateDynamicStyleTag("duet-typography-vars", typoRules.join("\n"));

  // Per-theme sanitized custom CSS
  const { css: safeCustomCss } = sanitizeCustomCss(prefs.customCss ?? "");
  updateDynamicStyleTag("duet-custom-css", safeCustomCss);

  // Sync localization / accessibility settings if specified
  if (prefs.locale) setLocale(prefs.locale);
  if (prefs.timeFormat) setTimeFormat(prefs.timeFormat);
  if (prefs.screenReaderMode) setScreenReaderMode(prefs.screenReaderMode);

  const bg = customVars?.["--canvas"] || THEME_CANVAS_HEX[effectiveTheme] || "#0c0c0d";
  root.style.backgroundColor = bg;
  root.style.colorScheme = isLight ? "light" : "dark";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", bg);
  if (bg !== lastPersistedNativeBg && typeof fetch === "function") {
    lastPersistedNativeBg = bg;
    void fetch("/api/ui/theme-bg", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bg }),
    }).catch(() => {});
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("duet:theme-change"));
    window.dispatchEvent(new CustomEvent("duet:appearance-change", { detail: prefs }));
  }
}

export const loadUiPrefs = loadAppearance;
export const saveAndApplyUiPrefs = saveAndApplyAppearance;
export const applyUiPrefs = applyAppearance;
