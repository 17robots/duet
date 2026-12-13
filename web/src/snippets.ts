export interface PromptSnippet {
  name: string;
  body: string;
}

const SNIPPETS_STORAGE_KEY = "duet.snippets.v1";

export function loadPromptSnippets(): PromptSnippet[] {
  try {
    const raw = localStorage.getItem(SNIPPETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PromptSnippet[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s) => s && typeof s.name === "string" && s.name.trim() && typeof s.body === "string",
    );
  } catch {
    return [];
  }
}

export function savePromptSnippet(rawName: string, body: string): PromptSnippet | null {
  const cleanName = rawName
    .trim()
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const cleanBody = body.trim();
  if (!cleanName || !cleanBody) return null;
  const list = loadPromptSnippets().filter((s) => s.name !== cleanName);
  const entry: PromptSnippet = { name: cleanName, body: cleanBody };
  list.unshift(entry);
  try {
    localStorage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(list.slice(0, 60)));
    window.dispatchEvent(new CustomEvent("duet:snippets-changed"));
  } catch {
    // ignore storage limits
  }
  return entry;
}

export function deletePromptSnippet(name: string): void {
  const list = loadPromptSnippets().filter((s) => s.name !== name);
  try {
    localStorage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent("duet:snippets-changed"));
  } catch {
    // ignore
  }
}
