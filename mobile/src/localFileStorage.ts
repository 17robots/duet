import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import {
  BOOKMARKS_FILE_NAME,
  BOOKMARKS_LEGACY_KEY,
  parkedRunsFileName,
  parkedRunsLegacyKey,
  parseParkedRunIds,
  readMigratedJsonString,
  type MigratingStorageAdapter,
} from "./storageMigration";
import { parseBookmarksMap, type PersistedBookmarksMap } from "./threadUtils";

const expoMigratingAdapter: MigratingStorageAdapter = {
  async readFile(filename: string): Promise<string | null> {
    const file = new File(Paths.document, filename);
    if (!file.exists) return null;
    return file.text();
  },
  async writeFile(filename: string, content: string): Promise<void> {
    const file = new File(Paths.document, filename);
    await file.write(content);
  },
  async readLegacySecure(key: string): Promise<string | null> {
    return SecureStore.getItemAsync(key);
  },
};

export async function loadMigratedJsonString(
  filename: string,
  legacySecureKey: string,
): Promise<string | null> {
  return readMigratedJsonString(filename, legacySecureKey, expoMigratingAdapter);
}

export async function saveJsonFileString(filename: string, content: string): Promise<void> {
  try {
    await expoMigratingAdapter.writeFile(filename, content);
  } catch {
    // Ignore disk write errors
  }
}

export async function loadBookmarksMap(): Promise<PersistedBookmarksMap> {
  const raw = await loadMigratedJsonString(BOOKMARKS_FILE_NAME, BOOKMARKS_LEGACY_KEY);
  return parseBookmarksMap(raw);
}

export async function saveBookmarksMap(map: PersistedBookmarksMap): Promise<void> {
  await saveJsonFileString(BOOKMARKS_FILE_NAME, JSON.stringify(map));
}

export async function loadParkedRunIds(hostId: string): Promise<Record<string, boolean>> {
  const raw = await loadMigratedJsonString(
    parkedRunsFileName(hostId),
    parkedRunsLegacyKey(hostId),
  );
  return parseParkedRunIds(raw);
}

export async function saveParkedRunIds(
  hostId: string,
  parkedMap: Record<string, boolean>,
): Promise<void> {
  await saveJsonFileString(
    parkedRunsFileName(hostId),
    JSON.stringify(Object.keys(parkedMap)),
  );
}
