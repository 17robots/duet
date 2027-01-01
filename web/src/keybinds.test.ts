import { describe, expect, test } from "bun:test";
import {
  KEYBIND_DEFS,
  defaultKeybinds,
  detectKeymapPreset,
  eventToChord,
  findKeybindConflicts,
  formatChord,
  isComposerSubmitKey,
  isTerminalReadlineAltChord,
  matchChord,
  matchesAction,
  wmSafeKeybinds,
} from "./keybinds";

function fakeKeyEvent(init: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    getModifierState: () => false,
    ...init,
  } as unknown as KeyboardEvent;
}

describe("keybinds", () => {
  test("matchChord matches Alt, Ctrl, and Shift chords accurately", () => {
    expect(matchChord(fakeKeyEvent({ key: "o", code: "KeyO", altKey: true }), "Alt+O")).toBe(true);
    expect(matchChord(fakeKeyEvent({ key: "o", code: "KeyO", altKey: true, shiftKey: true }), "Alt+O")).toBe(false);
    expect(matchChord(fakeKeyEvent({ key: "A", code: "KeyA", altKey: true, shiftKey: true }), "Alt+Shift+A")).toBe(true);
    expect(matchChord(fakeKeyEvent({ key: "b", code: "KeyB", ctrlKey: true }), "Mod+B")).toBe(true);
  });

  test("matchesAction recognizes default toggleOverview, toggleVerticalTabs (sole sidebar toggle), and Alt+A active filter", () => {
    const map = defaultKeybinds();
    expect(matchesAction(fakeKeyEvent({ key: "o", code: "KeyO", altKey: true }), "toggleOverview", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "b", code: "KeyB", ctrlKey: true }), "toggleVerticalTabs", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "b", code: "KeyB", altKey: true }), "toggleVerticalTabs", map)).toBe(false);
    expect(matchesAction(fakeKeyEvent({ key: "a", code: "KeyA", altKey: true }), "toggleInbox", map)).toBe(true);
    expect("toggleRail" in map).toBe(false);
  });

  test("default column & workspace navigation uses Alt+H/J/K/L (not Alt+Arrows) unless explicitly rebound", () => {
    const map = defaultKeybinds();
    expect(matchesAction(fakeKeyEvent({ key: "h", code: "KeyH", altKey: true }), "focusLeft", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "l", code: "KeyL", altKey: true }), "focusRight", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "j", code: "KeyJ", altKey: true }), "wsDown", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "k", code: "KeyK", altKey: true }), "wsUp", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "ArrowLeft", code: "ArrowLeft", altKey: true }), "focusLeft", map)).toBe(false);
    expect(matchesAction(fakeKeyEvent({ key: "ArrowRight", code: "ArrowRight", altKey: true }), "focusRight", map)).toBe(false);
    expect(matchesAction(fakeKeyEvent({ key: "ArrowDown", code: "ArrowDown", altKey: true }), "wsDown", map)).toBe(false);
    expect(matchesAction(fakeKeyEvent({ key: "ArrowUp", code: "ArrowUp", altKey: true }), "wsUp", map)).toBe(false);
    expect(matchesAction(fakeKeyEvent({ key: "ArrowLeft", code: "ArrowLeft", altKey: true, shiftKey: true }), "moveColLeft", map)).toBe(false);
    expect(matchesAction(fakeKeyEvent({ key: "ArrowRight", code: "ArrowRight", altKey: true, shiftKey: true }), "moveColRight", map)).toBe(false);

    const custom = { ...map, focusLeft: "Alt+Left", focusRight: "Alt+Right", wsUp: "Alt+Up", wsDown: "Alt+Down" };
    expect(matchesAction(fakeKeyEvent({ key: "ArrowLeft", code: "ArrowLeft", altKey: true }), "focusLeft", custom)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "ArrowRight", code: "ArrowRight", altKey: true }), "focusRight", custom)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "ArrowUp", code: "ArrowUp", altKey: true }), "wsUp", custom)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "ArrowDown", code: "ArrowDown", altKey: true }), "wsDown", custom)).toBe(true);
  });

  test("formatChord returns clean readable chord label", () => {
    expect(formatChord("Alt+O")).toBe("Alt+O");
    expect(formatChord("")).toBe("Unassigned");
    expect(formatChord("Mod+K")).toBe("⌘/Ctrl+K");
    expect(formatChord("Alt+Up")).toBe("Alt+↑");
  });

  test("isComposerSubmitKey respects enter vs mod-enter modes cleanly", () => {
    // Enter mode: plain Enter and Mod+Enter submit; Shift+Enter and Alt+Enter do not
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter" }), "enter")).toBe(true);
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter", ctrlKey: true }), "enter")).toBe(true);
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter", metaKey: true }), "enter")).toBe(true);
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter", shiftKey: true }), "enter")).toBe(false);
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter", altKey: true }), "enter")).toBe(false);

    // mod-enter mode: plain Enter inserts newline (false); Ctrl/Cmd+Enter submits; Mod+Shift+Enter does not
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter" }), "mod-enter")).toBe(false);
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter", shiftKey: true }), "mod-enter")).toBe(false);
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter", ctrlKey: true }), "mod-enter")).toBe(true);
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter", metaKey: true }), "mod-enter")).toBe(true);
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter", ctrlKey: true, shiftKey: true }), "mod-enter")).toBe(false);
    expect(isComposerSubmitKey(fakeKeyEvent({ key: "Enter", metaKey: true, altKey: true }), "mod-enter")).toBe(false);
  });

  test("eventToChord normalizes macOS Option+<letter> and Option+<digit> via e.code instead of garbled Unicode", () => {
    // macOS Option+H produces key="˙", code="KeyH"
    expect(eventToChord(fakeKeyEvent({ key: "˙", code: "KeyH", altKey: true }))).toBe("Alt+H");
    // macOS Option+L produces key="¬", code="KeyL"
    expect(eventToChord(fakeKeyEvent({ key: "¬", code: "KeyL", altKey: true }))).toBe("Alt+L");
    // macOS Option+Shift+J produces key="Ô", code="KeyJ"
    expect(eventToChord(fakeKeyEvent({ key: "Ô", code: "KeyJ", altKey: true, shiftKey: true }))).toBe("Alt+Shift+J");
    // macOS Option+1 produces key="¡", code="Digit1"
    expect(eventToChord(fakeKeyEvent({ key: "¡", code: "Digit1", altKey: true }))).toBe("Alt+1");
    // Non-QWERTY layout (e.g., Dvorak physical KeyD produces logical 'e') keeps logical key
    expect(eventToChord(fakeKeyEvent({ key: "e", code: "KeyD", ctrlKey: true }))).toBe("Ctrl+E");
    expect(eventToChord(fakeKeyEvent({ key: "k", code: "KeyV", altKey: true }))).toBe("Alt+K");
  });

  test("wmSafeKeybinds has zero conflicts, zero bare Alt+/Alt+Shift+ chords, and detectKeymapPreset distinguishes presets", () => {
    const spatial = defaultKeybinds();
    const wmSafe = wmSafeKeybinds();

    expect(findKeybindConflicts(spatial).size).toBe(0);
    expect(findKeybindConflicts(wmSafe).size).toBe(0);

    for (const def of KEYBIND_DEFS) {
      const chord = wmSafe[def.id];
      expect(chord.startsWith("Alt+")).toBe(false);
    }
    expect(wmSafe.focusLeft).toBe("Mod+Shift+H");
    expect(wmSafe.focusRight).toBe("Mod+Shift+L");
    expect(wmSafe.wsDown).toBe("Mod+Shift+J");
    expect(wmSafe.wsUp).toBe("Mod+Shift+K");
    expect(wmSafe.moveColLeft).toBe("Ctrl+Alt+H");
    expect(wmSafe.moveColWsDown).toBe("Ctrl+Alt+Shift+J");
    expect(wmSafe.toggleThreadInfo).toBe("Ctrl+Alt+I");
    expect(wmSafe.openPalette).toBe("Mod+K");

    expect(detectKeymapPreset(spatial)).toBe("spatial");
    expect(detectKeymapPreset(wmSafe)).toBe("wm-safe");
    expect(detectKeymapPreset({ ...spatial, newChat: "Ctrl+Alt+N" })).toBe("custom");
  });

  test("isTerminalReadlineAltChord matches Alt+B, Alt+F, Alt+D, and Alt+Backspace only", () => {
    expect(isTerminalReadlineAltChord(fakeKeyEvent({ key: "b", code: "KeyB", altKey: true }))).toBe(true);
    expect(isTerminalReadlineAltChord(fakeKeyEvent({ key: "∫", code: "KeyB", altKey: true }))).toBe(true);
    expect(isTerminalReadlineAltChord(fakeKeyEvent({ key: "f", code: "KeyF", altKey: true }))).toBe(true);
    expect(isTerminalReadlineAltChord(fakeKeyEvent({ key: "d", code: "KeyD", altKey: true }))).toBe(true);
    expect(isTerminalReadlineAltChord(fakeKeyEvent({ key: "Backspace", code: "Backspace", altKey: true }))).toBe(true);

    expect(isTerminalReadlineAltChord(fakeKeyEvent({ key: "h", code: "KeyH", altKey: true }))).toBe(false);
    expect(isTerminalReadlineAltChord(fakeKeyEvent({ key: "b", code: "KeyB", altKey: true, shiftKey: true }))).toBe(false);
    expect(isTerminalReadlineAltChord(fakeKeyEvent({ key: "f", code: "KeyF", altKey: true, ctrlKey: true }))).toBe(false);
    expect(isTerminalReadlineAltChord(fakeKeyEvent({ key: "d", code: "KeyD", altKey: false }))).toBe(false);
  });

  test("Voice Mode avoids Alt+Space collision and Mod+P / Mod+, aliases match Command Palette & Settings", () => {
    const map = defaultKeybinds();
    expect(map.toggleVoice).toBe("Alt+Shift+V");
    expect(matchesAction(fakeKeyEvent({ key: " ", code: "Space", altKey: true }), "toggleVoice", map)).toBe(false);
    expect(matchesAction(fakeKeyEvent({ key: "V", code: "KeyV", altKey: true, shiftKey: true }), "toggleVoice", map)).toBe(true);

    // 17robots shared aliases: Mod+P alongside Mod+K for Command Palette, Mod+, alongside Alt+, for Settings
    expect(matchesAction(fakeKeyEvent({ key: "p", code: "KeyP", ctrlKey: true }), "openPalette", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "k", code: "KeyK", metaKey: true }), "openPalette", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: ",", code: "Comma", ctrlKey: true }), "openSettings", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: ",", code: "Comma", altKey: true }), "openSettings", map)).toBe(true);

    // Essential vs Power tiers are populated
    const essentials = KEYBIND_DEFS.filter((d) => d.tier === "essential");
    const powers = KEYBIND_DEFS.filter((d) => d.tier === "power");
    expect(essentials.length).toBeGreaterThanOrEqual(12);
    expect(powers.length).toBeGreaterThanOrEqual(20);
  });

  test("macOS Option dead-key chords (Alt+I, Alt+E, Alt+U, Alt+N) match via e.code even when key='Dead' / keyCode=229 / isComposing=true", () => {
    const map = defaultKeybinds();
    const macDeadI = fakeKeyEvent({
      key: "Dead",
      code: "KeyI",
      altKey: true,
      keyCode: 229,
      isComposing: true,
    });
    expect(matchesAction(macDeadI, "toggleThreadInfo", map)).toBe(true);
    expect(eventToChord(macDeadI)).toBe("Alt+I");

    const macDeadE = fakeKeyEvent({
      key: "Dead",
      code: "KeyE",
      altKey: true,
      keyCode: 229,
      isComposing: true,
    });
    expect(matchesAction(macDeadE, "expelPane", map)).toBe(true);

    // Real IME composition (no Alt) and AltGraph must still be ignored
    const plainDead = fakeKeyEvent({ key: "Dead", code: "KeyI", altKey: false, isComposing: true });
    expect(matchesAction(plainDead, "toggleThreadInfo", map)).toBe(false);
    const imeProcess = fakeKeyEvent({ key: "Process", code: "KeyI", altKey: true, keyCode: 229, isComposing: true });
    expect(matchesAction(imeProcess, "toggleThreadInfo", map)).toBe(false);
    const altGrDead = fakeKeyEvent({
      key: "Dead",
      code: "KeyI",
      altKey: true,
      getModifierState: (m: string) => m === "AltGraph",
    });
    expect(matchesAction(altGrDead, "toggleThreadInfo", map)).toBe(false);
  });
});
