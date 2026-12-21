import {
  WEB_SNIPPETS_STORAGE_KEY,
  parsePromptSnippets,
  upsertPromptSnippet,
  type PromptSnippet,
} from "@duet/core/snippets";

export { normalizeSnippetName, type PromptSnippet } from "@duet/core/snippets";

export function loadPromptSnippets(): PromptSnippet[] {
  try {
    return parsePromptSnippets(localStorage.getItem(WEB_SNIPPETS_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function savePromptSnippet(rawName: string, body: string): PromptSnippet | null {
  const res = upsertPromptSnippet(loadPromptSnippets(), rawName, body, 60);
  if (!res) return null;
  try {
    localStorage.setItem(WEB_SNIPPETS_STORAGE_KEY, JSON.stringify(res.next));
    window.dispatchEvent(new CustomEvent("duet:snippets-changed"));
  } catch {
    // ignore storage limits
  }
  return res.entry;
}

export function deletePromptSnippet(name: string): void {
  const list = loadPromptSnippets().filter((s) => s.name !== name);
  try {
    localStorage.setItem(WEB_SNIPPETS_STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent("duet:snippets-changed"));
  } catch {
    // ignore
  }
}
