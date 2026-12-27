export const SNIPPETS_FILE_NAME = "duet-snippets-v1.json";
export const BOOKMARKS_FILE_NAME = "duet-bookmarks-v1.json";
export const BOOKMARKS_LEGACY_KEY = "duet.mobile.bookmarks.v1";

export interface MigratingStorageAdapter {
  readFile: (filename: string) => Promise<string | null>;
  writeFile: (filename: string, content: string) => Promise<void>;
  readLegacySecure: (key: string) => Promise<string | null>;
}

export function safeFileSegment(id: string): string {
  return (id || "default").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
}

export function parkedRunsFileName(hostId: string): string {
  return `duet-parked-${safeFileSegment(hostId)}.json`;
}

export function parkedRunsLegacyKey(hostId: string): string {
  const hostKey = (hostId || "").replace(/[^a-zA-Z0-9._-]/g, "_");
  return `duet.parked.${hostKey}`;
}

export function parseParkedRunIds(raw: string | null | undefined): Record<string, boolean> {
  if (!raw) return {};
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return {};
    const map: Record<string, boolean> = {};
    for (const id of arr) {
      if (typeof id === "string" && id) map[id] = true;
    }
    return map;
  } catch {
    return {};
  }
}

/**
 * Read a JSON payload from file-backed storage, performing a one-time migration
 * from legacy SecureStore if the file does not exist yet.
 */
export async function readMigratedJsonString(
  filename: string,
  legacySecureKey: string,
  adapter: MigratingStorageAdapter,
): Promise<string | null> {
  try {
    const fromFile = await adapter.readFile(filename);
    if (fromFile !== null) return fromFile;
  } catch {
    // Fall through to legacy SecureStore read
  }
  try {
    const legacy = await adapter.readLegacySecure(legacySecureKey);
    if (legacy !== null) {
      await adapter.writeFile(filename, legacy).catch(() => {});
      return legacy;
    }
  } catch {
    // Ignore legacy read errors
  }
  return null;
}
