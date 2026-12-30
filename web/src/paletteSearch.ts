export interface SearchablePaletteItem {
  id: string;
  group: string;
  title: string;
  sub: string;
}

export const PALETTE_RECENTS_KEY = "duet.paletteRecents.v1";
export const MAX_PALETTE_RECENTS = 8;

export function readRecentCommandIds(): string[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(PALETTE_RECENTS_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((x): x is string => typeof x === "string" && x.length > 0)
        .slice(0, MAX_PALETTE_RECENTS);
    }
  } catch {}
  return [];
}

export function writeRecentCommandIds(ids: string[]): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(PALETTE_RECENTS_KEY, JSON.stringify(ids.slice(0, MAX_PALETTE_RECENTS)));
    }
  } catch {}
}

function isAlnumLower(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
}

function scoreTokenMatchLower(target: string, token: string): number {
  const tLen = target.length;
  const kLen = token.length;
  if (tLen === 0 || kLen === 0) return 0;
  if (target === token) return 140;

  // Fast substring check + linear charCode subsequence gate before any word/initials scan
  const subIdx = target.indexOf(token);
  if (subIdx === -1) {
    if (kLen < 2) return 0;

    let ti = 0;
    let prevPos = -2;
    let consecutive = 0;
    let boundaries = 0;
    let firstPos = -1;
    let lastPos = -1;
    let want = token.charCodeAt(0);
    for (let i = 0; i < tLen; i++) {
      if (target.charCodeAt(i) === want) {
        if (firstPos === -1) firstPos = i;
        if (i === prevPos + 1) consecutive += 1;
        if (i === 0 || !isAlnumLower(target.charCodeAt(i - 1))) boundaries += 1;
        prevPos = i;
        lastPos = i;
        ti += 1;
        if (ti === kLen) break;
        want = token.charCodeAt(ti);
      }
    }
    if (ti < kLen) return 0;

    // Check word initials (only reachable when token is already a confirmed subsequence)
    let initials = "";
    let inWord = false;
    for (let i = 0; i < tLen; i++) {
      const alnum = isAlnumLower(target.charCodeAt(i));
      if (alnum && !inWord) {
        initials += target[i];
      }
      inWord = alnum;
    }
    if (initials.length >= 2) {
      if (initials === token) return 114;
      if (initials.startsWith(token)) return 98;
      let ii = 0;
      let wantInit = token.charCodeAt(0);
      for (let k = 0; k < initials.length; k++) {
        if (initials.charCodeAt(k) === wantInit) {
          ii += 1;
          if (ii === kLen) return 80;
          wantInit = token.charCodeAt(ii);
        }
      }
    }

    const span = Math.max(1, lastPos - firstPos + 1);
    const tightness = kLen / span;
    return Math.max(
      12,
      Math.round(18 + boundaries * 12 + consecutive * 6 + tightness * 18 - Math.min(12, firstPos * 0.3)),
    );
  }

  let best = 66 - Math.min(20, subIdx * 0.4);
  if (subIdx === 0) {
    best = Math.max(best, 118);
  }

  // Single linear pass over alnum words for word exact/prefix match and initials
  let wi = 0;
  let initials = "";
  let i = 0;
  while (i < tLen) {
    while (i < tLen && !isAlnumLower(target.charCodeAt(i))) i++;
    if (i >= tLen) break;
    const start = i;
    initials += target[start];
    while (i < tLen && isAlnumLower(target.charCodeAt(i))) i++;
    const wLen = i - start;
    if (wLen >= kLen && target.startsWith(token, start)) {
      if (wLen === kLen) {
        best = Math.max(best, 108 - Math.min(8, wi));
      } else {
        best = Math.max(best, 92 - Math.min(10, wi * 1.5));
      }
    }
    wi++;
  }

  if (wi >= 2 && kLen >= 2) {
    if (initials === token) {
      best = Math.max(best, 114);
    } else if (initials.startsWith(token)) {
      best = Math.max(best, 98);
    } else {
      let ii = 0;
      let wantInit = token.charCodeAt(0);
      for (let k = 0; k < initials.length; k++) {
        if (initials.charCodeAt(k) === wantInit) {
          ii += 1;
          if (ii === kLen) {
            best = Math.max(best, 80);
            break;
          }
          wantInit = token.charCodeAt(ii);
        }
      }
    }
  }

  return best;
}

export function scoreTokenMatch(rawTarget: string, token: string): number {
  const target = rawTarget.toLowerCase();
  if (!target || !token) return 0;
  return scoreTokenMatchLower(target, token);
}

function scorePaletteItemParsed(
  item: SearchablePaletteItem,
  q: string,
  tokens: readonly string[],
  recentRankIndex: number,
): number {
  const titleLow = item.title.toLowerCase();
  const groupLow = item.group.toLowerCase();
  const subLow = item.sub.toLowerCase();

  let total = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const tScore = scoreTokenMatchLower(titleLow, tok);
    const gScore = scoreTokenMatchLower(groupLow, tok) * 0.55;
    const sScore = scoreTokenMatchLower(subLow, tok) * 0.42;
    const best = Math.max(tScore, gScore, sScore);
    if (best <= 0) return 0;
    total += best;
    if (tScore > 0 && (gScore > 0 || sScore > 0)) {
      total += 4;
    }
  }

  if (titleLow.includes(q)) {
    total += 24;
  } else if (subLow.includes(q)) {
    total += 6;
  }

  if (recentRankIndex >= 0) {
    total += Math.max(2, 12 - recentRankIndex * 2);
  }

  return total;
}

export function scorePaletteItem(
  item: SearchablePaletteItem,
  rawQuery: string,
  recentRankIndex = -1,
): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 0;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 0;
  return scorePaletteItemParsed(item, q, tokens, recentRankIndex);
}

export function rankPaletteItems<T extends SearchablePaletteItem>(
  items: T[],
  rawQuery: string,
  recentIds: string[] = [],
  limit = 50,
): T[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const recentRank = new Map<string, number>();
  recentIds.forEach((id, i) => recentRank.set(id, i));

  const scored: Array<{ item: T; score: number; idx: number }> = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const score = scorePaletteItemParsed(item, q, tokens, recentRank.get(item.id) ?? -1);
    if (score > 0) {
      scored.push({ item, score, idx: i });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, limit).map((s) => s.item);
}
