import { describe, expect, test } from "bun:test";
import { createTerminalStreamHub } from "./terminalStreamHub";

interface FakeStream {
  path: string;
  closed: boolean;
  emitOpen: () => void;
  emit: (event: string, data: string, id?: string) => void;
  emitError: () => void;
}

function makeFakeOpener() {
  const streams: FakeStream[] = [];
  const open = (
    path: string,
    handlers: {
      onOpen?: () => void;
      onMessage?: (event: string, data: string, id?: string) => void;
      onError?: () => void;
    },
  ) => {
    const rec: FakeStream = {
      path,
      closed: false,
      emitOpen: () => handlers.onOpen?.(),
      emit: (ev, data, id) => handlers.onMessage?.(ev, data, id),
      emitError: () => handlers.onError?.(),
    };
    streams.push(rec);
    return {
      close: () => {
        rec.closed = true;
      },
      managedReconnect: false,
      isClosed: () => rec.closed,
    };
  };
  return { streams, open: open as unknown as Parameters<typeof createTerminalStreamHub>[0] };
}

describe("terminalStreamHub", () => {
  test("multiplexes multiple terminals over a single shared SSE connection", async () => {
    const { streams, open } = makeFakeOpener();
    const hub = createTerminalStreamHub(open);
    const out1: string[] = [];
    const out2: string[] = [];

    const s1 = hub.subscribe("term-1", "", {
      onData: (d) => out1.push(d),
      onExit: () => {},
      onError: () => {},
    });
    const s2 = hub.subscribe("term-2", "10", {
      onData: (d) => out2.push(d),
      onExit: () => {},
      onError: () => {},
    });

    await Promise.resolve();
    expect(streams.length).toBe(1);
    expect(streams[0].path).toBe("/api/terminals/stream?subs=term-1%3A0%2Cterm-2%3A10");

    streams[0].emitOpen();
    streams[0].emit("data", JSON.stringify({ id: "term-1", cursor: 5, data: "hello" }));
    streams[0].emit("data", JSON.stringify({ id: "term-2", cursor: 16, data: "world!" }));
    expect(out1).toEqual(["hello"]);
    expect(out2).toEqual(["world!"]);

    // Adding a third terminal preserves existing cursors without replaying earlier bytes
    const out3: string[] = [];
    const s3 = hub.subscribe("term-3", "", {
      onData: (d) => out3.push(d),
      onExit: () => {},
      onError: () => {},
    });
    await Promise.resolve();
    expect(streams.length).toBe(2);
    expect(streams[0].closed).toBe(true);
    expect(streams[1].path).toBe("/api/terminals/stream?subs=term-1%3A5%2Cterm-2%3A16%2Cterm-3%3A0");

    s1.close();
    s2.close();
    s3.close();
    expect(streams[1].closed).toBe(true);
    expect(hub.activeCount()).toBe(0);
  });

  test("falls back to per-terminal streams when mux endpoint is unsupported", async () => {
    const { streams, open } = makeFakeOpener();
    const hub = createTerminalStreamHub(open);
    const out: string[] = [];

    const s1 = hub.subscribe("term-9", "42", {
      onData: (d) => out.push(d),
      onExit: () => {},
      onError: () => {},
    });
    await Promise.resolve();
    expect(streams.length).toBe(1);
    expect(streams[0].path).toContain("/api/terminals/stream?subs=");

    // Two pre-open errors trigger automatic fallback to /api/terminals/:id/stream
    streams[0].emitError();
    streams[0].emitError();
    expect(streams.length).toBe(2);
    expect(streams[0].closed).toBe(true);
    expect(streams[1].path).toBe("/api/terminals/term-9/stream?after=42");

    streams[1].emit("data", JSON.stringify({ data: "fallback-ok" }), "53");
    expect(out).toEqual(["fallback-ok"]);
    s1.close();
  });

  test("re-probes multiplexed streaming on reconnectAll if initial outage prevented any stream from opening", async () => {
    const { streams, open } = makeFakeOpener();
    const hub = createTerminalStreamHub(open);
    const out: string[] = [];

    const s1 = hub.subscribe("term-10", "0", {
      onData: (d) => out.push(d),
      onExit: () => {},
      onError: () => {},
    });
    await Promise.resolve();
    expect(streams.length).toBe(1);
    expect(streams[0].path).toContain("/api/terminals/stream?subs=");

    // Server is restarting at page load: mux fails twice, switching to fallback, which also never opens.
    streams[0].emitError();
    streams[0].emitError();
    expect(streams.length).toBe(2);
    expect(streams[1].path).toBe("/api/terminals/term-10/stream");

    // Once main SSE reconnects (server is back), reconnectAll re-probes /api/terminals/stream.
    hub.reconnectAll();
    expect(streams.length).toBe(3);
    expect(streams[1].closed).toBe(true);
    expect(streams[2].path).toBe("/api/terminals/stream?subs=term-10%3A0");
    streams[2].emitOpen();
    streams[2].emit("data", JSON.stringify({ id: "term-10", cursor: 4, data: "back" }));
    expect(out).toEqual(["back"]);
    s1.close();
  });

  test("propagates exit reason (not_found vs exited) for both mux and fallback streams", async () => {
    const { streams, open } = makeFakeOpener();
    const hub = createTerminalStreamHub(open);
    const exits: Array<{ id: string; code: number; reason?: string }> = [];

    const s1 = hub.subscribe("term-lost", "0", {
      onData: () => {},
      onExit: (code, reason) => exits.push({ id: "term-lost", code, reason }),
      onError: () => {},
    });
    const s2 = hub.subscribe("term-done", "0", {
      onData: () => {},
      onExit: (code, reason) => exits.push({ id: "term-done", code, reason }),
      onError: () => {},
    });
    await Promise.resolve();
    streams[0].emitOpen();
    streams[0].emit("exit", JSON.stringify({ id: "term-lost", code: 0, reason: "not_found" }));
    streams[0].emit("exit", JSON.stringify({ id: "term-done", code: 0, reason: "exited" }));

    expect(exits).toEqual([
      { id: "term-lost", code: 0, reason: "not_found" },
      { id: "term-done", code: 0, reason: "exited" },
    ]);
    s1.close();
    s2.close();
  });
});
