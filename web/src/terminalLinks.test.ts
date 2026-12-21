import { describe, expect, test } from "bun:test";
import { findTerminalFileLinks, resolveTerminalFilePath } from "./terminalLinks";

describe("terminalLinks", () => {
  test("extracts relative, absolute, line:col, and tsc-style file links", () => {
    const line =
      "Error in web/src/App.tsx:420:12 and ./providers.dyn:979 and mobile/src/ThreadScreen.tsx(330,4)";
    const found = findTerminalFileLinks(line);
    expect(found.map((f) => ({ path: f.path, line: f.line, col: f.column }))).toEqual([
      { path: "web/src/App.tsx", line: 420, col: 12 },
      { path: "./providers.dyn", line: 979, col: undefined },
      { path: "mobile/src/ThreadScreen.tsx", line: 330, col: 4 },
    ]);
  });

  test("ignores URLs, versions, and IP addresses", () => {
    const line = "Listening on http://127.0.0.1:4321 (v0.1.35) see https://github.com/17robots/duet/blob/main/README.md";
    expect(findTerminalFileLinks(line)).toEqual([]);
  });

  test("resolves relative paths against terminal cwd including parent traversal", () => {
    expect(resolveTerminalFilePath("web/src/App.tsx", "/home/mdray/17robots/duet")).toBe(
      "/home/mdray/17robots/duet/web/src/App.tsx",
    );
    expect(resolveTerminalFilePath("../shared/util.ts", "/home/mdray/17robots/duet/web")).toBe(
      "/home/mdray/17robots/duet/shared/util.ts",
    );
    expect(resolveTerminalFilePath("/etc/hosts", "/home/mdray/17robots/duet")).toBe("/etc/hosts");
  });
});
