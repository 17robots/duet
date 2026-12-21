import { describe, expect, test } from "bun:test";
import { defaultKeybinds, formatChord, matchChord, matchesAction } from "./keybinds";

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

  test("matchesAction recognizes default toggleOverview and toggleVerticalTabs", () => {
    const map = defaultKeybinds();
    expect(matchesAction(fakeKeyEvent({ key: "o", code: "KeyO", altKey: true }), "toggleOverview", map)).toBe(true);
    expect(matchesAction(fakeKeyEvent({ key: "b", code: "KeyB", ctrlKey: true }), "toggleVerticalTabs", map)).toBe(true);
  });

  test("formatChord returns clean readable chord label", () => {
    expect(formatChord("Alt+O")).toBe("Alt+O");
    expect(formatChord("")).toBe("Unassigned");
    expect(formatChord("Mod+K")).toBe("⌘/Ctrl+K");
    expect(formatChord("Alt+Up")).toBe("Alt+↑");
  });
});
