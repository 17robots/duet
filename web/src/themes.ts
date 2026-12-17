export type ThemeId =
  | "codex"
  | "obsidian"
  | "tokyo-night"
  | "catppuccin"
  | "rose-pine"
  | "nord"
  | "paper";

export type AccentId = "default" | "sky" | "violet" | "emerald" | "amber" | "rose";
export type MotionPref = "smooth" | "reduced";
export type FontScale = "compact" | "default" | "comfortable";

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
];

export const ACCENTS: Array<{ id: AccentId; label: string; color: string }> = [
  { id: "default", label: "Theme", color: "linear-gradient(135deg, #7dd3fc, #c084fc)" },
  { id: "sky", label: "Sky", color: "#7dd3fc" },
  { id: "violet", label: "Violet", color: "#c084fc" },
  { id: "emerald", label: "Emerald", color: "#34d399" },
  { id: "amber", label: "Amber", color: "#fbbf24" },
  { id: "rose", label: "Rose", color: "#fb7185" },
];

import type { ColumnWidthPreset } from "./types";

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

export type ReadingWidthMode = "t3" | "balanced" | "wide";
export type AutoParkHours = 0 | 6 | 24 | 72;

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
  autoParkHours: AutoParkHours;
}

const STORAGE_KEY = "duet.appearance.v1";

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
        parsed.readingWidth === "balanced" || parsed.readingWidth === "wide"
          ? parsed.readingWidth
          : "t3";
      const validAutoPark: AutoParkHours =
        parsed.autoParkHours === 6 || parsed.autoParkHours === 24 || parsed.autoParkHours === 72
          ? parsed.autoParkHours
          : 0;
      return {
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
        autoParkHours: validAutoPark,
      };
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
    autoParkHours: 0,
  };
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
  "tokyo-night": "#13141c",
  catppuccin: "#11111b",
  "rose-pine": "#16141f",
  nord: "#222730",
  paper: "#eef0f4",
};

let lastPersistedNativeBg = "";

export function applyAppearance(prefs: AppearancePrefs): void {
  const root = document.documentElement;
  const bg = THEME_CANVAS_HEX[prefs.theme] || "#0c0c0d";
  root.setAttribute("data-theme", prefs.theme);
  root.setAttribute("data-accent", prefs.accent);
  root.setAttribute("data-motion", prefs.motion);
  root.setAttribute("data-font-scale", prefs.fontScale);
  root.setAttribute("data-gaps", prefs.columnGaps);
  root.setAttribute("data-reading-width", prefs.readingWidth);
  root.style.backgroundColor = bg;
  root.style.colorScheme = prefs.theme === "paper" ? "light" : "dark";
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
}
