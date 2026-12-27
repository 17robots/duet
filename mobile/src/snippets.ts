import {
  DEFAULT_MOBILE_SNIPPETS,
  MOBILE_SNIPPETS_STORAGE_KEY,
  parseMobileSnippets,
  type MobilePromptSnippet,
} from "@duet/core/snippets";
import { loadMigratedJsonString, saveJsonFileString } from "./localFileStorage";
import { SNIPPETS_FILE_NAME } from "./storageMigration";

export const DEFAULT_SNIPPETS: MobilePromptSnippet[] = DEFAULT_MOBILE_SNIPPETS;

export async function loadSnippets(): Promise<MobilePromptSnippet[]> {
  try {
    const raw = await loadMigratedJsonString(SNIPPETS_FILE_NAME, MOBILE_SNIPPETS_STORAGE_KEY);
    return parseMobileSnippets(raw, DEFAULT_SNIPPETS);
  } catch {
    return DEFAULT_SNIPPETS;
  }
}

export async function saveSnippets(list: MobilePromptSnippet[]): Promise<void> {
  try {
    const safe = list.slice(0, 30);
    await saveJsonFileString(SNIPPETS_FILE_NAME, JSON.stringify(safe));
  } catch {
    // Ignore disk write errors
  }
}
