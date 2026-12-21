import { describe, expect, test } from "bun:test";
import {
  DARK_ANSI_PALETTE,
  LIGHT_ANSI_PALETTE,
  applyAnsiChunkLines,
  createAnsiParserState,
  xterm256ToHex,
  type AnsiTermLine,
} from "./terminalAnsi";

describe("mobile terminalAnsi", () => {
  test("parses standard 16-color, bold, dim, italic, and reset SGR sequences", () => {
    let nextId = 1;
    const alloc = () => nextId++;
    const parser = createAnsiParserState();
    const lines = applyAnsiChunkLines(
      [],
      "\x1b[1;32mPASS\x1b[0m \x1b[2;3mtest_foo\x1b[0m\r\n",
      parser,
      DARK_ANSI_PALETTE,
      alloc,
    );
    expect(lines[0].plain).toBe("PASS test_foo");
    expect(lines[0].spans[0]).toEqual({
      text: "PASS",
      fg: DARK_ANSI_PALETTE.colors[2],
      bg: undefined,
      bold: true,
      dim: undefined,
      italic: undefined,
      underline: undefined,
      strike: undefined,
    });
    expect(lines[0].spans[2]).toEqual({
      text: "test_foo",
      fg: undefined,
      bg: undefined,
      bold: undefined,
      dim: true,
      italic: true,
      underline: undefined,
      strike: undefined,
    });
  });

  test("supports 256-color and 24-bit TrueColor foreground/background", () => {
    let nextId = 1;
    const parser = createAnsiParserState();
    const lines = applyAnsiChunkLines(
      [],
      "\x1b[38;5;196mRED256\x1b[0m \x1b[38;2;16;185;129mTRUE\x1b[0m",
      parser,
      LIGHT_ANSI_PALETTE,
      () => nextId++,
    );
    expect(lines[0].spans[0].fg).toBe(xterm256ToHex(196, LIGHT_ANSI_PALETTE));
    expect(lines[0].spans[2].fg).toBe("#10b981");
  });

  test("handles split escape sequences across network chunks cleanly", () => {
    let nextId = 1;
    const alloc = () => nextId++;
    const parser = createAnsiParserState();
    let lines: AnsiTermLine[] = [];
    lines = applyAnsiChunkLines(lines, "ok \x1b[3", parser, DARK_ANSI_PALETTE, alloc);
    lines = applyAnsiChunkLines(lines, "1mERR\x1b[0m", parser, DARK_ANSI_PALETTE, alloc);
    expect(lines[0].plain).toBe("ok ERR");
    expect(lines[0].spans[1].fg).toBe(DARK_ANSI_PALETTE.colors[1]);
  });

  test("handles carriage-return progress overwrites and erase-to-end-of-line", () => {
    let nextId = 1;
    const alloc = () => nextId++;
    const parser = createAnsiParserState();
    let lines: AnsiTermLine[] = [];
    lines = applyAnsiChunkLines(lines, "Downloading 25%...", parser, DARK_ANSI_PALETTE, alloc);
    lines = applyAnsiChunkLines(lines, "\rDownloading 100%\x1b[K", parser, DARK_ANSI_PALETTE, alloc);
    expect(lines).toHaveLength(1);
    expect(lines[0].plain).toBe("Downloading 100%");
  });
});
