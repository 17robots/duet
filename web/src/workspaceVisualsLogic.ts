export interface WorkspaceColorDef {
  fg: string;
  bg: string;
  border: string;
}

const WS_PALETTE: readonly WorkspaceColorDef[] = [
  { fg: "#7dd3fc", bg: "rgba(125, 211, 252, 0.14)", border: "rgba(125, 211, 252, 0.28)" },
  { fg: "#a5b4fc", bg: "rgba(165, 180, 252, 0.14)", border: "rgba(165, 180, 252, 0.28)" },
  { fg: "#6ee7b7", bg: "rgba(110, 231, 183, 0.14)", border: "rgba(110, 231, 183, 0.28)" },
  { fg: "#fcd34d", bg: "rgba(252, 211, 77, 0.14)", border: "rgba(252, 211, 77, 0.28)" },
  { fg: "#fda4af", bg: "rgba(253, 164, 175, 0.14)", border: "rgba(253, 164, 175, 0.28)" },
  { fg: "#c4b5fd", bg: "rgba(196, 181, 253, 0.14)", border: "rgba(196, 181, 253, 0.28)" },
  { fg: "#5eead4", bg: "rgba(94, 234, 212, 0.14)", border: "rgba(94, 234, 212, 0.28)" },
  { fg: "#fdba74", bg: "rgba(253, 186, 116, 0.14)", border: "rgba(253, 186, 116, 0.28)" },
];

export function hashWorkspaceName(name: string): number {
  let h = 2166136261;
  const s = (name || "").trim().toLowerCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function workspaceColorFor(name: string): WorkspaceColorDef {
  return WS_PALETTE[hashWorkspaceName(name) % WS_PALETTE.length];
}

export function workspaceMonogramText(name: string): string {
  const cleaned = (name || "").trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/[-_./\s]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  const alnum = cleaned.replace(/[^a-zA-Z0-9]/g, "");
  if (alnum.length >= 2) {
    const camel = alnum.match(/^[a-zA-Z][^A-Z]*([A-Z])/);
    if (camel && camel[1]) {
      return (alnum[0] + camel[1]).toUpperCase();
    }
    return alnum.slice(0, 2).toUpperCase();
  }
  return (alnum[0] || cleaned[0] || "?").toUpperCase();
}

export interface SidebarShiftGuard {
  noteUserInput: (now?: number) => void;
  recordPositions: (tops: ReadonlyMap<string, number>, now?: number) => void;
  shouldIgnoreClick: (key: string, now?: number) => boolean;
}

export function createSidebarShiftGuard(
  opts?: { ownInputWindowMs?: number; blockWindowMs?: number; minShiftPx?: number },
): SidebarShiftGuard {
  const ownWindow = opts?.ownInputWindowMs ?? 480;
  const blockWindow = opts?.blockWindowMs ?? 460;
  const minShiftPx = opts?.minShiftPx ?? 4;

  let lastUserInputAt = 0;
  let prevTops = new Map<string, number>();
  const blockedUntil = new Map<string, number>();

  return {
    noteUserInput(now = Date.now()) {
      lastUserInputAt = now;
    },
    recordPositions(tops, now = Date.now()) {
      const recentOwnInput = lastUserInputAt > 0 && now - lastUserInputAt <= ownWindow;
      if (!recentOwnInput && prevTops.size > 0) {
        for (const [key, top] of tops) {
          const prev = prevTops.get(key);
          if (prev !== undefined && Math.abs(top - prev) >= minShiftPx) {
            blockedUntil.set(key, now + blockWindow);
          }
        }
      }
      prevTops = new Map(tops);
      for (const [k, until] of blockedUntil) {
        if (until <= now) blockedUntil.delete(k);
      }
    },
    shouldIgnoreClick(key, now = Date.now()) {
      const until = blockedUntil.get(key);
      if (until === undefined) return false;
      if (now <= until) return true;
      blockedUntil.delete(key);
      return false;
    },
  };
}
