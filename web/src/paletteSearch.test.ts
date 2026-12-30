import { describe, expect, test } from "bun:test";
import { rankPaletteItems, scorePaletteItem, type SearchablePaletteItem } from "./paletteSearch";

const CATALOG: SearchablePaletteItem[] = [
  {
    id: "act-new",
    group: "Quick Actions",
    title: "New Chat",
    sub: "Opens a fresh chat column immediately to the right",
  },
  {
    id: "act-term-drawer",
    group: "Quick Actions",
    title: "Toggle / Focus Terminal",
    sub: "Focus the adjacent terminal column, or open one beside this thread",
  },
  {
    id: "act-term",
    group: "Quick Actions",
    title: "New Terminal Column",
    sub: "Opens a full-height interactive shell (native Dyn PTY) beside your chat",
  },
  {
    id: "act-diff",
    group: "Quick Actions",
    title: "Open PR & Diff View",
    sub: "Inspect local Git changes, recent commits, and GitHub Pull Requests",
  },
  {
    id: "act-files",
    group: "Quick Actions",
    title: "Open Files Viewer",
    sub: "Browse project files with syntax highlighting, inline Run, and Ask Chat",
  },
  {
    id: "act-connect-phone",
    group: "Tools & Workspace",
    title: "Duet Connect — Pair Phone & Live Sync…",
    sub: "Show Tailscale / LAN QR code, one-time pairing code & paired mobile devices",
  },
];

describe("CommandPalette fuzzy & multi-token search", () => {
  test("matches multi-token query 'new term' to New Terminal Column first", () => {
    const ranked = rankPaletteItems(CATALOG, "new term");
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].id).toBe("act-term");
    expect(ranked.some((i) => i.id === "act-term-drawer")).toBe(false);
  });

  test("matches multi-token query 'pr diff' to Open PR & Diff View first", () => {
    const ranked = rankPaletteItems(CATALOG, "pr diff");
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].id).toBe("act-diff");
  });

  test("matches initials 'nc' to New Chat above partial subsequence matches", () => {
    const ranked = rankPaletteItems(CATALOG, "nc");
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].id).toBe("act-new");
  });

  test("rejects items missing any whitespace token and boosts recent commands", () => {
    expect(scorePaletteItem(CATALOG[0], "new xyznotfound")).toBe(0);
    const withoutRecent = scorePaletteItem(CATALOG[3], "open", -1);
    const withRecent = scorePaletteItem(CATALOG[3], "open", 0);
    expect(withRecent).toBeGreaterThan(withoutRecent);
  });
});
