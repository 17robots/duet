export interface DetectedSecret {
  kind: string;
  match: string;
  masked: string;
  start: number;
  end: number;
}

interface SecretPattern {
  kind: string;
  re: RegExp;
}

const SECRET_PATTERNS: readonly SecretPattern[] = [
  { kind: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "OpenAI API key", re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{24,}\b/g },
  { kind: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{24,}\b/g },
  { kind: "GitHub fine-grained token", re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g },
  { kind: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "AWS Access Key", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: "Slack token", re: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g },
  { kind: "Stripe live key", re: /\bsk_live_[0-9A-Za-z]{20,}\b/g },
  { kind: "Private key block", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g },
];

export function maskSecretValue(raw: string): string {
  if (raw.startsWith("-----BEGIN ")) {
    return "[REDACTED_PRIVATE_KEY]";
  }
  if (raw.length <= 10) return "••••••";
  return `${raw.slice(0, 6)}••••${raw.slice(-4)}`;
}

/**
 * Scan composer text for accidental pasted credentials / API keys.
 */
export function detectPastedSecrets(text: string): DetectedSecret[] {
  if (!text || text.length < 16) return [];
  const found: DetectedSecret[] = [];
  const seenSpans = new Set<string>();
  for (const pat of SECRET_PATTERNS) {
    pat.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pat.re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      // Avoid overlapping matches (e.g. sk-ant matched by sk-)
      let overlaps = false;
      for (const existing of found) {
        if (start < existing.end && end > existing.start) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      const key = `${start}:${end}`;
      if (seenSpans.has(key)) continue;
      seenSpans.add(key);
      found.push({
        kind: pat.kind,
        match: m[0],
        masked: maskSecretValue(m[0]),
        start,
        end,
      });
      if (found.length >= 6) return found;
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

export function redactSecretsInText(text: string, secrets: readonly DetectedSecret[]): string {
  if (secrets.length === 0) return text;
  const sorted = [...secrets].sort((a, b) => b.start - a.start);
  let out = text;
  for (const s of sorted) {
    out = out.slice(0, s.start) + s.masked + out.slice(s.end);
  }
  return out;
}
