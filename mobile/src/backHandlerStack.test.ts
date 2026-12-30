import { describe, expect, test } from "bun:test";
import { createBackHandlerStack } from "./backHandlerStack";

describe("backHandlerStack", () => {
  test("dispatches registered handlers in LIFO order and stops at first handled", () => {
    const stack = createBackHandlerStack();
    const order: string[] = [];

    const unFiles = stack.push(() => {
      order.push("files");
      return true;
    });
    const unTerm = stack.push(() => {
      order.push("term");
      return true;
    });
    const unFind = stack.push(() => {
      order.push("find");
      return true;
    });

    expect(stack.size()).toBe(3);

    expect(stack.dispatch()).toBe(true);
    expect(order).toEqual(["find"]);

    unFind();
    expect(stack.dispatch()).toBe(true);
    expect(order).toEqual(["find", "term"]);

    unTerm();
    expect(stack.dispatch()).toBe(true);
    expect(order).toEqual(["find", "term", "files"]);

    unFiles();
    expect(stack.size()).toBe(0);
    expect(stack.dispatch()).toBe(false);
  });

  test("falls through to lower handlers when top handler returns false", () => {
    const stack = createBackHandlerStack();
    const called: string[] = [];

    stack.push(() => {
      called.push("files-dirty-prompt");
      return true;
    });
    stack.push(() => {
      called.push("noop-overlay");
      return false;
    });

    expect(stack.dispatch()).toBe(true);
    expect(called).toEqual(["noop-overlay", "files-dirty-prompt"]);
  });

  test("handles unregistration during dispatch safely", () => {
    const stack = createBackHandlerStack();
    const events: string[] = [];

    let unTop: () => void = () => {};
    stack.push(() => {
      events.push("bottom");
      return true;
    });
    unTop = stack.push(() => {
      events.push("top");
      unTop();
      return false;
    });

    expect(stack.dispatch()).toBe(true);
    expect(events).toEqual(["top", "bottom"]);
    expect(stack.size()).toBe(1);
  });
});
