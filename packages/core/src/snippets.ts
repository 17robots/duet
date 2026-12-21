export interface PromptSnippet {
  name: string;
  body: string;
}

export interface MobilePromptSnippet {
  id: string;
  name: string;
  prompt: string;
}

export const WEB_SNIPPETS_STORAGE_KEY = "duet.snippets.v1";
export const MOBILE_SNIPPETS_STORAGE_KEY = "duet.mobile.snippets.v1";

export const DEFAULT_MOBILE_SNIPPETS: MobilePromptSnippet[] = [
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

export function normalizeSnippetName(rawName: string): string {
  return (rawName || "")
    .trim()
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function parsePromptSnippets(raw: string | null | undefined): PromptSnippet[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is PromptSnippet =>
        Boolean(s) &&
        typeof s === "object" &&
        typeof s.name === "string" &&
        Boolean(s.name.trim()) &&
        typeof s.body === "string",
    );
  } catch {
    return [];
  }
}

export function upsertPromptSnippet(
  existing: PromptSnippet[],
  rawName: string,
  body: string,
  maxItems = 60,
): { entry: PromptSnippet; next: PromptSnippet[] } | null {
  const cleanName = normalizeSnippetName(rawName);
  const cleanBody = (body || "").trim();
  if (!cleanName || !cleanBody) return null;
  const entry: PromptSnippet = { name: cleanName, body: cleanBody };
  const next = [entry, ...existing.filter((s) => s.name !== cleanName)].slice(0, maxItems);
  return { entry, next };
}

export function parseMobileSnippets(
  raw: string | null | undefined,
  fallback: MobilePromptSnippet[] = DEFAULT_MOBILE_SNIPPETS,
): MobilePromptSnippet[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    return parsed.filter(
      (s): s is MobilePromptSnippet =>
        Boolean(s) &&
        typeof s === "object" &&
        typeof s.id === "string" &&
        typeof s.name === "string" &&
        typeof s.prompt === "string",
    );
  } catch {
    return fallback;
  }
}
