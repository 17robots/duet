import * as SecureStore from "expo-secure-store";
import {
  DEFAULT_MOBILE_SNIPPETS,
  MOBILE_SNIPPETS_STORAGE_KEY,
  parseMobileSnippets,
  type MobilePromptSnippet,
} from "@duet/core/snippets";

export const DEFAULT_SNIPPETS: MobilePromptSnippet[] = DEFAULT_MOBILE_SNIPPETS;

export async function loadSnippets(): Promise<MobilePromptSnippet[]> {
  try {
    const raw = await SecureStore.getItemAsync(MOBILE_SNIPPETS_STORAGE_KEY);
    return parseMobileSnippets(raw, DEFAULT_SNIPPETS);
  } catch {
    return DEFAULT_SNIPPETS;
  }
}

export async function saveSnippets(list: MobilePromptSnippet[]): Promise<void> {
  try {
    const safe = list.slice(0, 30);
    await SecureStore.setItemAsync(MOBILE_SNIPPETS_STORAGE_KEY, JSON.stringify(safe));
  } catch {
    // Ignore SecureStore size/quota errors
  }
}
