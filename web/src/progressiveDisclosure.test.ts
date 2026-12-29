import { describe, expect, test } from "bun:test";
import {
  CORE_SETTINGS_TABS,
  DEFAULT_INTERFACE_MODE,
  POWER_SETTINGS_TABS,
  isPowerSettingsTab,
  normalizeInterfaceMode,
  shouldShowDraftRaceControls,
  shouldShowDraftWorktreeControls,
  shouldShowHomeBoardToggle,
  shouldShowPowerNavTools,
  shouldShowSettingsTab,
} from "./progressiveDisclosure";

describe("progressiveDisclosure", () => {
  test("defaults to calm focused mode and normalizes unknown values", () => {
    expect(DEFAULT_INTERFACE_MODE).toBe("focused");
    expect(normalizeInterfaceMode(undefined)).toBe("focused");
    expect(normalizeInterfaceMode("unknown")).toBe("focused");
    expect(normalizeInterfaceMode("focused")).toBe("focused");
    expect(normalizeInterfaceMode("full")).toBe("full");
  });

  test("partitions core and power settings tabs cleanly", () => {
    for (const tab of CORE_SETTINGS_TABS) {
      expect(isPowerSettingsTab(tab)).toBe(false);
    }
    for (const tab of POWER_SETTINGS_TABS) {
      expect(isPowerSettingsTab(tab)).toBe(true);
    }
  });

  test("settings tabs stay calm in focused mode but auto-reveal on search, selection, or badges", () => {
    expect(
      shouldShowSettingsTab({
        tab: "general",
        mode: "focused",
        powerExpanded: false,
        isSearching: false,
        activeTab: "general",
      }),
    ).toBe(true);

    expect(
      shouldShowSettingsTab({
        tab: "schedules",
        mode: "focused",
        powerExpanded: false,
        isSearching: false,
        activeTab: "general",
      }),
    ).toBe(false);

    expect(
      shouldShowSettingsTab({
        tab: "schedules",
        mode: "full",
        powerExpanded: false,
        isSearching: false,
        activeTab: "general",
      }),
    ).toBe(true);

    expect(
      shouldShowSettingsTab({
        tab: "workflows",
        mode: "focused",
        powerExpanded: false,
        isSearching: false,
        activeTab: "general",
        badgeCount: 1,
      }),
    ).toBe(true);

    expect(
      shouldShowSettingsTab({
        tab: "secrets",
        mode: "focused",
        powerExpanded: false,
        isSearching: true,
        activeTab: "general",
      }),
    ).toBe(true);

    expect(
      shouldShowSettingsTab({
        tab: "diagnostics",
        mode: "focused",
        powerExpanded: false,
        isSearching: false,
        activeTab: "diagnostics",
      }),
    ).toBe(true);
  });

  test("draft Race and Worktree controls stay tucked in focused mode unless active or expanded", () => {
    expect(
      shouldShowDraftRaceControls({
        mode: "focused",
        compareModeActive: false,
        canCompare: true,
        isSideChat: false,
      }),
    ).toBe(false);

    expect(
      shouldShowDraftRaceControls({
        mode: "focused",
        compareModeActive: true,
        canCompare: true,
        isSideChat: false,
      }),
    ).toBe(true);

    expect(
      shouldShowDraftRaceControls({
        mode: "full",
        compareModeActive: false,
        canCompare: true,
        isSideChat: false,
      }),
    ).toBe(true);

    expect(
      shouldShowDraftRaceControls({
        mode: "full",
        compareModeActive: true,
        canCompare: true,
        isSideChat: true,
      }),
    ).toBe(false);

    expect(
      shouldShowDraftWorktreeControls({
        mode: "focused",
        worktreeActive: false,
        isHome: false,
      }),
    ).toBe(false);

    expect(
      shouldShowDraftWorktreeControls({
        mode: "focused",
        worktreeActive: true,
        isHome: false,
      }),
    ).toBe(true);

    expect(
      shouldShowDraftWorktreeControls({
        mode: "full",
        worktreeActive: false,
        isHome: true,
      }),
    ).toBe(false);
  });

  test("home Kanban toggle and power nav tools auto-reveal when already in use", () => {
    expect(shouldShowHomeBoardToggle({ mode: "focused", homeViewMode: "strip" })).toBe(false);
    expect(shouldShowHomeBoardToggle({ mode: "focused", homeViewMode: "board" })).toBe(true);
    expect(shouldShowHomeBoardToggle({ mode: "full", homeViewMode: "strip" })).toBe(true);

    expect(shouldShowPowerNavTools({ mode: "focused" })).toBe(false);
    expect(shouldShowPowerNavTools({ mode: "focused", hasRemotes: true })).toBe(true);
    expect(shouldShowPowerNavTools({ mode: "focused", expanded: true })).toBe(true);
    expect(shouldShowPowerNavTools({ mode: "full" })).toBe(true);
  });
});
