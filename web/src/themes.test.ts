import { afterEach, describe, expect, test } from "bun:test";
import { applyAppearance, isLightThemeId, loadAppearance, type AppearancePrefs } from "./themes";
import {
  addThreadHighlight,
  extractStepHeadings,
  loadThreadHighlights,
  loadThreadScrollState,
  removeThreadHighlight,
  resolveUnreadDividerStepId,
  saveThreadScrollState,
  summarizeTurnForOutline,
} from "./threadReadingState";

const origLocalStorage = globalThis.localStorage;
const origDocument = globalThis.document;
const origWindow = globalThis.window;

function makeMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  } as unknown as Storage;
}

function makeMockDom() {
  const attrs = new Map<string, string>();
  const styleProps = new Map<string, string>();
  const styleTags = new Map<string, { id: string; textContent: string; remove: () => void }>();

  const root = {
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    style: {
      backgroundColor: "",
      colorScheme: "",
      setProperty: (k: string, v: string) => styleProps.set(k, v),
      removeProperty: (k: string) => styleProps.delete(k),
      getPropertyValue: (k: string) => styleProps.get(k) ?? "",
    },
  };

  const doc = {
    documentElement: root,
    getElementById: (id: string) => styleTags.get(id) ?? null,
    createElement: () => {
      const tag = {
        id: "",
        textContent: "",
        remove: () => {
          if (tag.id) styleTags.delete(tag.id);
        },
      };
      return tag;
    },
    head: {
      appendChild: (el: { id: string; textContent: string; remove: () => void }) => {
        if (el.id) styleTags.set(el.id, el);
        return el;
      },
    },
    querySelector: () => null,
  };

  const dispatched: Array<{ type: string; detail?: unknown }> = [];
  const win = {
    dispatchEvent: (ev: Event) => {
      dispatched.push({
        type: ev.type,
        detail: (ev as CustomEvent).detail,
      });
      return true;
    },
  };

  return { attrs, styleProps, styleTags, doc, win, dispatched };
}

afterEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    value: origLocalStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "document", {
    value: origDocument,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "window", {
    value: origWindow,
    configurable: true,
    writable: true,
  });
});

describe("Appearance & Thread Typography Settings", () => {
  test("loadAppearance parses and clamps threadFontSize alongside all chat/merge settings", () => {
    const ls = makeMockStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: ls,
      configurable: true,
      writable: true,
    });

    ls.setItem(
      "duet.appearance.v1",
      JSON.stringify({
        theme: "tokyo-night",
        threadFontSize: 24, // clamped to 20
        toolVisibility: "hide_ok",
        renderMath: false,
        followUpMode: "queue",
        openAtLastMessage: false,
        autoSettleOnMerge: true,
        stripAgentCreditsOnMerge: true,
        timeFormat: "24h",
      }),
    );

    const loaded = loadAppearance();
    expect(loaded.theme).toBe("tokyo-night");
    expect(loaded.threadFontSize).toBe(20);
    expect(loaded.toolVisibility).toBe("hide_ok");
    expect(loaded.renderMath).toBe(false);
    expect(loaded.followUpMode).toBe("queue");
    expect(loaded.openAtLastMessage).toBe(false);
    expect(loaded.autoSettleOnMerge).toBe(true);
    expect(loaded.stripAgentCreditsOnMerge).toBe(true);
    expect(loaded.timeFormat).toBe("24h");

    ls.setItem("duet.appearance.v1", JSON.stringify({ threadFontSize: 8 }));
    expect(loadAppearance().threadFontSize).toBe(11);
  });

  test("applyAppearance wires threadFontSize, composer .tp-input typography, fontSmoothing, and emits appearance-change", () => {
    const dom = makeMockDom();
    Object.defineProperty(globalThis, "document", {
      value: dom.doc,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: dom.win,
      configurable: true,
      writable: true,
    });

    const prefs: AppearancePrefs = {
      theme: "codex",
      accent: "sky",
      motion: "smooth",
      fontScale: "default",
      defaultChatWidth: "full",
      defaultToolWidth: "half",
      presetWidths: ["full", "half"],
      centerFocused: "on-overflow",
      columnGaps: "default",
      readingWidth: "t3",
      threadFontSize: 16,
      composerFontSize: 15,
      codeFontSize: 13,
      fontSmoothing: false,
    };

    applyAppearance(prefs);

    expect(dom.styleProps.get("--duet-thread-font-size")).toBe("16px");
    expect(dom.styleProps.get("--duet-composer-font-size")).toBe("15px");
    expect(dom.styleProps.get("--duet-composer-line-height")).toBe("22px");
    expect(dom.styleProps.get("--duet-code-font-size")).toBe("13px");

    const typoCss = dom.styleTags.get("duet-typography-vars")?.textContent || "";
    expect(typoCss).toContain(".tp-input, .md-composer-backdrop");
    expect(typoCss).toContain("font-size: 15px; line-height: 22px;");
    expect(typoCss).toContain(".md-code-pre, .md-shell-pre, .md-html code");
    expect(typoCss).toContain("-webkit-font-smoothing: auto");

    const changeEvent = dom.dispatched.find((e) => e.type === "duet:appearance-change");
    expect(changeEvent).toBeDefined();
    expect((changeEvent?.detail as AppearancePrefs).threadFontSize).toBe(16);

    // Clearing threadFontSize and uiFontSize removes --duet-thread-font-size so fontScale rules take over
    applyAppearance({ ...prefs, threadFontSize: undefined, uiFontSize: undefined });
    expect(dom.styleProps.has("--duet-thread-font-size")).toBe(false);
  });

  test("warm-charcoal and sepia themes, Book reading width, thread font, line height, reader mode, and code prefs apply cleanly", () => {
    const ls = makeMockStorage();
    const dom = makeMockDom();
    Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });
    Object.defineProperty(globalThis, "document", { value: dom.doc, configurable: true, writable: true });
    Object.defineProperty(globalThis, "window", { value: dom.win, configurable: true, writable: true });

    expect(isLightThemeId("paper")).toBe(true);
    expect(isLightThemeId("sepia")).toBe(true);
    expect(isLightThemeId("warm-charcoal")).toBe(false);

    ls.setItem(
      "duet.appearance.v1",
      JSON.stringify({
        theme: "sepia",
        appearanceMode: "light",
        readingWidth: "book",
        threadFont: 'Georgia, "Iowan Old Style", Charter, serif',
        threadLineHeight: "airy",
        readerMode: true,
        autoCollapseOldTurns: true,
        codeWrapDefault: true,
        codeFoldLines: 80,
      }),
    );

    const loaded = loadAppearance();
    expect(loaded.theme).toBe("sepia");
    expect(loaded.readingWidth).toBe("book");
    expect(loaded.threadFont).toBe('Georgia, "Iowan Old Style", Charter, serif');
    expect(loaded.threadLineHeight).toBe("airy");
    expect(loaded.readerMode).toBe(true);
    expect(loaded.autoCollapseOldTurns).toBe(true);
    expect(loaded.codeWrapDefault).toBe(true);
    expect(loaded.codeFoldLines).toBe(80);

    applyAppearance(loaded);
    expect(dom.attrs.get("data-theme")).toBe("sepia");
    expect(dom.attrs.get("data-theme-mode")).toBe("light");
    expect(dom.attrs.get("data-reading-width")).toBe("book");
    expect(dom.attrs.get("data-line-height")).toBe("airy");
    expect(dom.attrs.get("data-reader-mode")).toBe("on");
    expect(dom.styleProps.get("--duet-thread-font")).toBe('Georgia, "Iowan Old Style", Charter, serif');
    expect(dom.styleProps.get("--duet-thread-line-height")).toBe("1.78");
    expect(dom.styleProps.get("--duet-thread-p-gap")).toBe("15px");

    applyAppearance({ ...loaded, theme: "warm-charcoal", appearanceMode: "dark", readerMode: false });
    expect(dom.attrs.get("data-theme")).toBe("warm-charcoal");
    expect(dom.attrs.get("data-theme-mode")).toBe("dark");
    expect(dom.attrs.has("data-reader-mode")).toBe(false);
  });

  test("threadReadingState persists scroll memory, resolves unread divider, and summarizes collapsed turns", () => {
    const ls = makeMockStorage();
    Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });

    saveThreadScrollState("run-1", { scrollTop: 412.6, atBottom: false, lastSeenStepId: "s2" });
    const restored = loadThreadScrollState("run-1");
    expect(restored?.scrollTop).toBe(413);
    expect(restored?.atBottom).toBe(false);
    expect(restored?.lastSeenStepId).toBe("s2");

    const steps = [{ step_id: "s1" }, { step_id: "s2" }, { step_id: "s3" }];
    expect(resolveUnreadDividerStepId(steps, undefined, "s2")).toBe("s3");
    expect(resolveUnreadDividerStepId(steps, undefined, "s3")).toBe("");
    expect(resolveUnreadDividerStepId(steps, 1, "s2")).toBe("s2");

    const summary = summarizeTurnForOutline(
      "## Refactor `auth.ts` with [spec](https://example.com)",
      "Updated `auth.ts` and added tests.\n```ts\nconst x = 1;\n```",
    );
    expect(summary.promptLine).toBe("Refactor auth.ts with spec");
    expect(summary.outputLine).toBe("Updated auth.ts and added tests. [code]");
  });

  test("Day/Night theme pair resolves preferredLightTheme and preferredDarkTheme in system mode", () => {
    const dom = makeMockDom();
    Object.defineProperty(globalThis, "document", { value: dom.doc, configurable: true, writable: true });
    const ls = makeMockStorage();
    Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });

    let prefersLight = true;
    Object.defineProperty(globalThis, "window", {
      value: {
        matchMedia: () => ({
          matches: prefersLight,
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
        dispatchEvent: () => true,
      },
      configurable: true,
      writable: true,
    });

    ls.setItem(
      "duet.appearance.v1",
      JSON.stringify({
        theme: "codex",
        appearanceMode: "system",
        preferredLightTheme: "sepia",
        preferredDarkTheme: "warm-charcoal",
      }),
    );

    const loaded = loadAppearance();
    expect(loaded.preferredLightTheme).toBe("sepia");
    expect(loaded.preferredDarkTheme).toBe("warm-charcoal");

    applyAppearance(loaded);
    expect(dom.attrs.get("data-theme")).toBe("sepia");
    expect(dom.attrs.get("data-theme-mode")).toBe("light");

    prefersLight = false;
    applyAppearance(loaded);
    expect(dom.attrs.get("data-theme")).toBe("warm-charcoal");
    expect(dom.attrs.get("data-theme-mode")).toBe("dark");
  });

  test("extractStepHeadings and persistent thread highlights work cleanly", () => {
    const ls = makeMockStorage();
    Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });

    const md = [
      "# Top Title",
      "## **Overview** & `Plan`",
      "```md",
      "## Not a heading inside code fence",
      "```",
      "### Deep [Details](https://example.com)",
    ].join("\n");
    const headings = extractStepHeadings(md);
    expect(headings).toEqual([
      { level: 2, text: "Overview & Plan", ordinal: 0 },
      { level: 3, text: "Deep Details", ordinal: 1 },
    ]);

    const afterAdd = addThreadHighlight("run-hl", "s1", "  Key architectural insight  ");
    expect(afterAdd).toHaveLength(1);
    expect(afterAdd[0].text).toBe("Key architectural insight");
    // Deduplicates identical highlight in same step
    expect(addThreadHighlight("run-hl", "s1", "Key architectural insight")).toHaveLength(1);
    expect(loadThreadHighlights("run-hl")).toHaveLength(1);

    const afterDel = removeThreadHighlight("run-hl", afterAdd[0].id);
    expect(afterDel).toHaveLength(0);
    expect(loadThreadHighlights("run-hl")).toHaveLength(0);
  });
});
