import { describe, expect, test } from "bun:test";
import {
  BOOKMARKS_FILE_NAME,
  BOOKMARKS_LEGACY_KEY,
  parkedRunsFileName,
  parkedRunsLegacyKey,
  parseParkedRunIds,
  readMigratedJsonString,
  type MigratingStorageAdapter,
} from "./storageMigration";

function makeMemoryAdapter(
  files: Record<string, string> = {},
  legacy: Record<string, string> = {},
): MigratingStorageAdapter & { legacyReads: string[]; writes: Array<[string, string]> } {
  const legacyReads: string[] = [];
  const writes: Array<[string, string]> = [];
  return {
    legacyReads,
    writes,
    async readFile(filename) {
      return filename in files ? files[filename] : null;
    },
    async writeFile(filename, content) {
      files[filename] = content;
      writes.push([filename, content]);
    },
    async readLegacySecure(key) {
      legacyReads.push(key);
      return key in legacy ? legacy[key] : null;
    },
  };
}

describe("mobile storageMigration", () => {
  test("migrates legacy SecureStore value to file once on first read", async () => {
    const legacyPayload = JSON.stringify({ "run-1": ["s1", "s2"] });
    const adapter = makeMemoryAdapter({}, { [BOOKMARKS_LEGACY_KEY]: legacyPayload });

    const first = await readMigratedJsonString(BOOKMARKS_FILE_NAME, BOOKMARKS_LEGACY_KEY, adapter);
    expect(first).toBe(legacyPayload);
    expect(adapter.writes).toEqual([[BOOKMARKS_FILE_NAME, legacyPayload]]);
    expect(adapter.legacyReads).toEqual([BOOKMARKS_LEGACY_KEY]);

    // Second read hits the file directly without consulting SecureStore again
    const second = await readMigratedJsonString(BOOKMARKS_FILE_NAME, BOOKMARKS_LEGACY_KEY, adapter);
    expect(second).toBe(legacyPayload);
    expect(adapter.legacyReads).toEqual([BOOKMARKS_LEGACY_KEY]);
  });

  test("respects empty file payload instead of resurrecting stale SecureStore data", async () => {
    const adapter = makeMemoryAdapter(
      { [parkedRunsFileName("host:1")]: "[]" },
      { [parkedRunsLegacyKey("host:1")]: JSON.stringify(["run-old"]) },
    );

    const raw = await readMigratedJsonString(
      parkedRunsFileName("host:1"),
      parkedRunsLegacyKey("host:1"),
      adapter,
    );
    expect(raw).toBe("[]");
    expect(parseParkedRunIds(raw)).toEqual({});
    expect(adapter.legacyReads).toEqual([]);
  });

  test("parseParkedRunIds handles valid arrays, large payloads, and invalid inputs safely", () => {
    const manyIds = Array.from({ length: 150 }, (_, i) => `run-${i}`);
    const parsed = parseParkedRunIds(JSON.stringify(manyIds));
    expect(Object.keys(parsed)).toHaveLength(150);
    expect(parsed["run-0"]).toBe(true);
    expect(parsed["run-149"]).toBe(true);

    expect(parseParkedRunIds(null)).toEqual({});
    expect(parseParkedRunIds("{bad json")).toEqual({});
    expect(parseParkedRunIds(JSON.stringify({ not: "array" }))).toEqual({});
    expect(parseParkedRunIds(JSON.stringify(["ok", "", 42, null]))).toEqual({ ok: true });
  });
});
