import * as SecureStore from "expo-secure-store";
import type { PromptSnippet } from "./types";

const SNIPPETS_KEY = "duet.mobile.snippets.v1";

export const DEFAULT_SNIPPETS: PromptSnippet[] = [
  {
    id: "review",
    name: "review",
    prompt: "Review the recent changes for bugs, edge cases, security issues, and missing tests.",
  },
  {
    id: "tests",
    name: "tests",
    prompt: "Write focused unit tests covering the changed behavior and run the test suite.",
  },
  {
    id: "explain",
    name: "explain",
    prompt: "Explain how this module works concisely, referencing key file paths and line numbers.",
  },
];

export async function loadSnippets(): Promise<PromptSnippet[]> {
  try {
    const raw = await SecureStore.getItemAsync(SNIPPETS_KEY);
    if (!raw) return DEFAULT_SNIPPETS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_SNIPPETS;
    return parsed.filter(
      (s): s is PromptSnippet =>
        s &&
        typeof s === "object" &&
        typeof s.id === "string" &&
        typeof s.name === "string" &&
        typeof s.prompt === "string",
    );
  } catch {
    return DEFAULT_SNIPPETS;
  }
}

export async function saveSnippets(list: PromptSnippet[]): Promise<void> {
  try {
    const safe = list.slice(0, 30);
    await SecureStore.setItemAsync(SNIPPETS_KEY, JSON.stringify(safe));
  } catch {
    // Ignore SecureStore size/quota errors
  }
}
