import { describe, expect, test } from "bun:test";
import { createSseFrameParser } from "./sseFraming";

describe("mobile sseFraming", () => {
  test("parses incremental SSE frames split across chunk boundaries and normalizes CRLF", () => {
    const parser = createSseFrameParser();

    // Partial frame across two chunks with CRLF split across boundary
    expect(parser.push("event: ready\r")).toEqual([]);
    expect(parser.push('\ndata: {"boot_id":7}\r\n\r\n')).toEqual([
      { event: "ready", id: "", data: '{"boot_id":7}' },
    ]);

    // Comments-only keepalive blocks are skipped; multi-line data and id are preserved
    const frames = parser.push(
      [
        ": keepalive comment",
        "",
        "event: duet",
        "id: 42",
        'data: {"id":42,',
        'data: "text":"hi"}',
        "",
        "event: ping",
        "",
        "",
      ].join("\n"),
    );
    expect(frames).toEqual([
      { event: "duet", id: "42", data: '{"id":42,\n"text":"hi"}' },
      { event: "ping", id: "", data: "" },
    ]);

    // Trailing partial frame buffers until reset or completion
    expect(parser.push("event: chunk\ndata: partial")).toEqual([]);
    parser.reset();
    expect(parser.push("event: exit\ndata: {\"code\":0}\n\n")).toEqual([
      { event: "exit", id: "", data: '{"code":0}' },
    ]);
  });
});
