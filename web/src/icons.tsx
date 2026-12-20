// Crisp 1.5px stroke UI icons (Lucide-inspired) for whisper-quiet chrome and menus.

interface IconProps {
  size?: number;
  class?: string;
}

const base = (p: IconProps) => ({
  width: p.size ?? 14,
  height: p.size ?? 14,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.5",
  "stroke-linecap": "round" as const,
  "stroke-linejoin": "round" as const,
  class: p.class,
});

export function IconPlus(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </svg>
  );
}

export function IconChevronDown(p: IconProps) {
  return (
    <svg {...base({ ...p, size: p.size ?? 12 })}>
      <path d="M4.5 6.25L8 9.75l3.5-3.5" />
    </svg>
  );
}

export function IconMessage(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M2.5 4.25A1.75 1.75 0 0 1 4.25 2.5h7.5A1.75 1.75 0 0 1 13.5 4.25v5.5a1.75 1.75 0 0 1-1.75 1.75H6.25L3.25 13.5v-2h-.75A1.75 1.75 0 0 1 2.5 9.75v-5.5Z" />
    </svg>
  );
}

export function IconTerminal(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M3 4.5L6.5 8 3 11.5M8 11.5h5" />
    </svg>
  );
}

export function IconFolder(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M2.25 4.25A1.25 1.25 0 0 1 3.5 3h2.8l1.4 1.5h4.8a1.25 1.25 0 0 1 1.25 1.25v6a1.25 1.25 0 0 1-1.25 1.25h-9a1.25 1.25 0 0 1-1.25-1.25v-7.5Z" />
    </svg>
  );
}

export function IconGitPr(p: IconProps) {
  return (
    <svg {...base(p)}>
      <circle cx="4.5" cy="4" r="1.5" />
      <circle cx="4.5" cy="12" r="1.5" />
      <circle cx="11.5" cy="12" r="1.5" />
      <path d="M4.5 5.5v5M11.5 10.5V6.25A2.25 2.25 0 0 0 9.25 4H7.75" />
    </svg>
  );
}

export function IconGlobe(p: IconProps) {
  return (
    <svg {...base(p)}>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M2.5 8h11M8 2.25c1.6 1.7 2.4 3.65 2.4 5.75S9.6 12.05 8 13.75C6.4 12.05 5.6 10.1 5.6 8S6.4 3.95 8 2.25Z" />
    </svg>
  );
}

export function IconFlask(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M6 2.5h4M6.75 2.5v3.6L3.4 12.1a1.1 1.1 0 0 0 .96 1.65h7.28a1.1 1.1 0 0 0 .96-1.65L9.25 6.1V2.5M5.1 9.5h5.8" />
    </svg>
  );
}

export function IconGrid(p: IconProps) {
  return (
    <svg {...base(p)}>
      <rect x="2.25" y="2.25" width="4.75" height="4.75" rx="1.2" />
      <rect x="9" y="2.25" width="4.75" height="4.75" rx="1.2" />
      <rect x="2.25" y="9" width="4.75" height="4.75" rx="1.2" />
      <rect x="9" y="9" width="4.75" height="4.75" rx="1.2" />
    </svg>
  );
}

export function IconSettings(p: IconProps) {
  return (
    <svg {...base(p)}>
      <circle cx="8" cy="8" r="2.1" />
      <path d="M8 2.25v1.3M8 12.45v1.3M2.25 8h1.3M12.45 8h1.3M3.93 3.93l.92.92M11.15 11.15l.92.92M12.07 3.93l-.92.92M4.85 11.15l-.92.92" />
    </svg>
  );
}

export function IconCheck(p: IconProps) {
  return (
    <svg {...base({ ...p, size: p.size ?? 13 })}>
      <path d="M3.25 8.5l3 3 6.5-6.75" />
    </svg>
  );
}

export function IconSliders(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M3 4.5h10M3 8h10M3 11.5h10" />
      <circle cx="5.5" cy="4.5" r="1.25" fill="var(--surface)" />
      <circle cx="10.5" cy="8" r="1.25" fill="var(--surface)" />
      <circle cx="6.5" cy="11.5" r="1.25" fill="var(--surface)" />
    </svg>
  );
}

export function IconFileCode(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M4.25 2.25h5L12.5 5.5v8.25a1 1 0 0 1-1 1h-7.25a1 1 0 0 1-1-1v-10.5a1 1 0 0 1 1-1Z" />
      <path d="M9 2.25V5.75h3.5M6.75 9.25L5.5 10.5l1.25 1.25M9.25 9.25l1.25 1.25-1.25 1.25" />
    </svg>
  );
}

export function IconKeyboard(p: IconProps) {
  return (
    <svg {...base(p)}>
      <rect x="1.75" y="4" width="12.5" height="8" rx="1.5" />
      <path d="M4.25 6.75h1M7.5 6.75h1M10.75 6.75h1M5.25 9.5h5.5" />
    </svg>
  );
}

export function IconSparkles(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M8 2.25l1.1 3.65L12.75 7l-3.65 1.1L8 11.75 6.9 8.1 3.25 7l3.65-1.1L8 2.25Z" />
    </svg>
  );
}

export function IconFocus(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M5.75 2.5H2.5v3.25M10.25 2.5h3.25v3.25M5.75 13.5H2.5v-3.25M10.25 13.5h3.25v-3.25" />
    </svg>
  );
}

export function IconMic(p: IconProps) {
  return (
    <svg {...base(p)}>
      <rect x="5.75" y="2.25" width="4.5" height="7" rx="2.25" />
      <path d="M3.5 7.75a4.5 4.5 0 0 0 9 0M8 12.25v2M5.75 14.25h4.5" />
    </svg>
  );
}

export function IconPaperclip(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M12.2 7.2l-5 5a3 3 0 0 1-4.24-4.24l5.65-5.65a2 2 0 0 1 2.83 2.83L5.8 10.78a1 1 0 0 1-1.42-1.41l4.95-4.95" />
    </svg>
  );
}

export function IconBranch(p: IconProps) {
  return (
    <svg {...base(p)}>
      <circle cx="4.5" cy="4" r="1.5" />
      <circle cx="4.5" cy="12" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5.5v5M11.5 7c0 2.5-2 3.5-7 3.5" />
    </svg>
  );
}

export function IconCommand(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M9.75 2.75l-3.5 10.5" />
    </svg>
  );
}

export function IconDownload(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M8 2.5v7.5" />
      <path d="M5 7.25L8 10.25l3-3" />
      <path d="M2.75 11.75v1a1 1 0 001 1h8.5a1 1 0 001-1v-1" />
    </svg>
  );
}

export function IconRefresh(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M13.25 8a5.25 5.25 0 11-1.4-3.55" />
      <path d="M13.25 2.75v2.75H10.5" />
    </svg>
  );
}

export function IconSmartphone(p: IconProps) {
  return (
    <svg {...base(p)}>
      <rect x="4.25" y="1.75" width="7.5" height="12.5" rx="1.6" />
      <path d="M7.25 11.75h1.5" />
    </svg>
  );
}

export function IconCopy(p: IconProps) {
  return (
    <svg {...base(p)}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M3.5 10.5H3a1.25 1.25 0 01-1.25-1.25V3A1.25 1.25 0 013 1.75h6.25A1.25 1.25 0 0110.5 3v.5" />
    </svg>
  );
}

export function IconEdit(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M11.35 2.65a1.5 1.5 0 012.12 2.12L6.1 12.15 2.75 13.25l1.1-3.35 7.5-7.25z" />
      <path d="M9.9 4.1l2 2" />
    </svg>
  );
}

export function IconBookmark(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M4 2.5h8a1 1 0 011 1v10.25L8 10.75l-5 3V3.5a1 1 0 011-1z" />
    </svg>
  );
}

export function IconLink(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M6.75 9.25a3 3 0 004.24 0l2-2a3 3 0 00-4.24-4.24l-1.1 1.1" />
      <path d="M9.25 6.75a3 3 0 00-4.24 0l-2 2a3 3 0 004.24 4.24l1.1-1.1" />
    </svg>
  );
}

export function IconPlay(p: IconProps) {
  return (
    <svg {...base(p)}>
      <polygon points="4.75,3 13,8 4.75,13" />
    </svg>
  );
}

export function IconWrapText(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M2.5 4h11M2.5 8h8.25a2.25 2.25 0 010 4.5H8.5M10 10.75L8.25 12.5 10 14.25M2.5 12h3.25" />
    </svg>
  );
}

export function IconEye(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M1.75 8s2.4-4.25 6.25-4.25S14.25 8 14.25 8s-2.4 4.25-6.25 4.25S1.75 8 1.75 8Z" />
      <circle cx="8" cy="8" r="1.75" />
    </svg>
  );
}

export function IconCode(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M5.5 4.75L2.25 8l3.25 3.25M10.5 4.75L13.75 8l-3.25 3.25M9 3.25l-2 9.5" />
    </svg>
  );
}

export function IconChevronsUpDown(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M5 6.25L8 3.25l3 3M5 9.75L8 12.75l3-3" />
    </svg>
  );
}

export function IconChevronsDownUp(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M5 3.75L8 6.75l3-3M5 12.25L8 9.25l3 3" />
    </svg>
  );
}

export function IconInfo(p: IconProps) {
  return (
    <svg {...base(p)}>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M10 2.5v11" />
      <path d="M4.75 6h3M4.75 8.5h2.25" />
    </svg>
  );
}

export function IconHome(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M2.5 7.5L8 2.75l5.5 4.75" />
      <path d="M4 6.5v6.25a.75.75 0 0 0 .75.75h6.5a.75.75 0 0 0 .75-.75V6.5" />
    </svg>
  );
}

export function IconBell(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M4.25 10.75V7a3.75 3.75 0 0 1 7.5 0v3.75l1.25 1.5H3l1.25-1.5Z" />
      <path d="M6.75 13.75a1.25 1.25 0 0 0 2.5 0" />
    </svg>
  );
}

export function IconBellOff(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M6.2 3.7A3.75 3.75 0 0 1 11.75 7v2.4M4.25 6.8v3.95L3 12.25h7.2" />
      <path d="M6.75 13.75a1.25 1.25 0 0 0 2.5 0" />
      <path d="M2.5 2.5l11 11" />
    </svg>
  );
}

export function IconLock(p: IconProps) {
  return (
    <svg {...base(p)}>
      <rect x="3.5" y="7.25" width="9" height="6.5" rx="1.5" />
      <path d="M5.5 7.25V5.25a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

export function IconAlertTriangle(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M8 2.5L13.75 12.75a.75.75 0 0 1-.65 1.12H2.9a.75.75 0 0 1-.65-1.12L8 2.5Z" />
      <path d="M8 6.5v3.25M8 11.75h.01" />
    </svg>
  );
}

export function IconStar(p: IconProps & { filled?: boolean }) {
  return (
    <svg
      {...base(p)}
      fill={p.filled ? "currentColor" : "none"}
    >
      <path d="M8 2.25l1.75 3.55 3.9.57-2.82 2.75.67 3.88L8 11.16 4.5 13l.67-3.88-2.82-2.75 3.9-.57L8 2.25Z" />
    </svg>
  );
}

export function IconSearch(p: IconProps) {
  return (
    <svg {...base(p)}>
      <circle cx="7.25" cy="7.25" r="4.5" />
      <path d="M10.5 10.5l3 3" />
    </svg>
  );
}

export function IconMenu(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M2.75 4.5h10.5M2.75 8h10.5M2.75 11.5h10.5" />
    </svg>
  );
}

export function IconClock(p: IconProps) {
  return (
    <svg {...base(p)}>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5.25V8l2 1.25" />
    </svg>
  );
}

export function IconInbox(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M2.75 9.25V4.5a1.5 1.5 0 0 1 1.5-1.5h7.5a1.5 1.5 0 0 1 1.5 1.5v4.75" />
      <path d="M2.75 9.25h3l1 1.75h2.5l1-1.75h3v2.25a1.5 1.5 0 0 1-1.5 1.5h-7.5a1.5 1.5 0 0 1-1.5-1.5V9.25Z" />
    </svg>
  );
}

export function IconActivity(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M2 8.5h2.5l1.75-4.5 2.5 8 2-5.5 1.25 2H14" />
    </svg>
  );
}

export function IconCircleDot(p: IconProps) {
  return (
    <svg {...base(p)}>
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconClose(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M4 4l8 8" />
      <path d="M12 4l-8 8" />
    </svg>
  );
}

export function IconSidebar(p: IconProps) {
  return (
    <svg {...base(p)}>
      <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="2" />
      <path d="M6.25 2.75v10.5" />
    </svg>
  );
}

export type ProviderBrand =
  | "anthropic"
  | "openai"
  | "google"
  | "antigravity"
  | "ollama"
  | "cursor"
  | "openrouter"
  | "xai"
  | "deepseek"
  | "mistral"
  | "mock"
  | "generic";

export function detectProviderBrand(
  provider?: string,
  kind?: string,
  model?: string,
  preferModel = false,
): ProviderBrand {
  const m = (model ?? "").toLowerCase();
  const p = (provider ?? "").toLowerCase();
  const k = (kind ?? "").toLowerCase();

  const fromModel = (): ProviderBrand | null => {
    if (!m) return null;
    if (m.includes("claude") || m === "sonnet" || m === "opus" || m === "haiku") return "anthropic";
    if (m.startsWith("gpt") || /^o[134](-|$)/.test(m) || m.includes("codex") || m.includes("openai")) return "openai";
    if (m.includes("gemini")) return "google";
    if (m.includes("grok")) return "xai";
    if (m.includes("deepseek")) return "deepseek";
    if (m.includes("mistral") || m.includes("codestral") || m.includes("mixtral")) return "mistral";
    if (m.includes("qwen") || m.includes("llama")) return "ollama";
    return null;
  };

  if (preferModel) {
    const mb = fromModel();
    if (mb) return mb;
  }

  if (p.includes("antigravity") || p === "agy" || k === "antigravity-cli") return "antigravity";
  if (p.includes("claude") || p.includes("anthropic") || k === "claude-cli") return "anthropic";
  if (p.includes("codex") || p.includes("openai") || k === "codex-cli") return "openai";
  if (p.includes("gemini") || p.includes("google") || k === "gemini-cli") return "google";
  if (p.includes("ollama") || p.includes("local")) return "ollama";
  if (p.includes("cursor")) return "cursor";
  if (p.includes("openrouter")) return "openrouter";
  if (p.includes("xai") || p.includes("grok")) return "xai";
  if (p.includes("deepseek")) return "deepseek";
  if (p.includes("mistral")) return "mistral";
  if (p.includes("mock") || k === "mock") return "mock";

  return fromModel() ?? "generic";
}

export interface ProviderIconProps {
  provider?: string;
  kind?: string;
  model?: string;
  /** When true, derive the icon from model family first (e.g. Claude vs Gemini inside Antigravity). */
  preferModel?: boolean;
  size?: number;
  class?: string;
}

export function ProviderIcon(p: ProviderIconProps) {
  const size = () => p.size ?? 14;
  const brand = () => detectProviderBrand(p.provider, p.kind, p.model, p.preferModel);
  const cls = () => `prov-ico brand-${brand()}${p.class ? ` ${p.class}` : ""}`;

  return (
    <span class={cls()} style={`width:${size()}px;height:${size()}px;`} aria-hidden="true">
      {(() => {
        const b = brand();
        const s = size();
        if (b === "anthropic") {
          // Anthropic / Claude iconic 12-ray sunburst mark
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
              <path d="M12 2.6v5.2M12 16.2v5.2M2.6 12h5.2M16.2 12h5.2M5.35 5.35l3.7 3.7M14.95 14.95l3.7 3.7M18.65 5.35l-3.7 3.7M9.05 14.95l-3.7 3.7" />
              <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
            </svg>
          );
        }
        if (b === "openai") {
          // OpenAI / Codex geometric hexagonal blossom knot
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 3.2a4.1 4.1 0 0 1 3.7 2.3l2.6 1.5a4.1 4.1 0 0 1 1.5 5.5 4.1 4.1 0 0 1-1.5 5.5l-2.6 1.5a4.1 4.1 0 0 1-7.4 0l-2.6-1.5a4.1 4.1 0 0 1-1.5-5.5 4.1 4.1 0 0 1 1.5-5.5l2.6-1.5A4.1 4.1 0 0 1 12 3.2Z" />
              <polygon points="12,8.4 15.1,10.2 15.1,13.8 12,15.6 8.9,13.8 8.9,10.2" />
              <path d="M12 8.4V4.5M15.1 10.2l3.3-1.9M15.1 13.8l3.3 1.9M12 15.6v3.9M8.9 13.8l-3.3 1.9M8.9 10.2L5.6 8.3" />
            </svg>
          );
        }
        if (b === "google") {
          // Google Gemini 4-point sparkle star
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C12.7 7.6 16.4 11.3 22 12c-5.6.7-9.3 4.4-10 10-.7-5.6-4.4-9.3-10-10 5.6-.7 9.3-4.4 10-10Z" />
            </svg>
          );
        }
        if (b === "antigravity") {
          // Antigravity levitation apex + orbital lift arc
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5.5 18.5L12 4.5l6.5 14" />
              <path d="M7.8 14.5c2.7-1.6 5.7-1.6 8.4 0" />
              <circle cx="12" cy="18.2" r="1.4" fill="currentColor" stroke="none" />
            </svg>
          );
        }
        if (b === "ollama") {
          // Ollama minimal llama head silhouette
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="M8.5 9.2V4.8c0-1 .8-1.6 1.6-1.3.7.2 1.2 1 1.2 2v2.3h1.4V5.5c0-1 .5-1.8 1.2-2 .8-.3 1.6.3 1.6 1.3v4.4c1.6.9 2.5 2.5 2.5 4.4 0 3.2-2.6 5.6-6 5.6s-6-2.4-6-5.6c0-1.9.9-3.5 2.5-4.4Z" />
              <circle cx="10" cy="13.2" r="0.9" fill="currentColor" stroke="none" />
              <circle cx="14" cy="13.2" r="0.9" fill="currentColor" stroke="none" />
              <path d="M11 16c.6.5 1.4.5 2 0" />
            </svg>
          );
        }
        if (b === "cursor") {
          // Cursor isometric 3D cube prism
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" />
              <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
            </svg>
          );
        }
        if (b === "openrouter") {
          // OpenRouter branching paths mark
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="5" cy="12" r="2" />
              <circle cx="19" cy="6.5" r="2" />
              <circle cx="19" cy="17.5" r="2" />
              <path d="M7 12h4.2c1.8 0 2.4-5.5 4.8-5.5H17M7 12h4.2c1.8 0 2.4 5.5 4.8 5.5H17" />
            </svg>
          );
        }
        if (b === "xai") {
          // xAI / Grok diagonal geometric slash-X
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <path d="M4.5 19.5L19.5 4.5M6 5.5l5 6.5M13 12l5 6.5" />
            </svg>
          );
        }
        if (b === "deepseek") {
          // DeepSeek sleek wave/whale fin mark
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 13.5c1.5-4.5 5.2-7.2 9.4-6.8 2.6.2 4.6 1.7 5.8 3.8 1-1.3 1.4-2.5 1.3-3.5 1.1 1.6 1.2 4.1-.3 6.2-1.8 2.6-5.2 4.3-9 4.3-3.6 0-6.2-1.6-7.2-4Z" />
              <circle cx="10.2" cy="12" r="0.9" fill="currentColor" stroke="none" />
            </svg>
          );
        }
        if (b === "mistral") {
          // Mistral iconic geometric M blocks
          return (
            <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor">
              <rect x="3" y="4" width="3.5" height="3.5" rx="0.5" />
              <rect x="17.5" y="4" width="3.5" height="3.5" rx="0.5" />
              <rect x="3" y="8.2" width="7" height="3.5" rx="0.5" />
              <rect x="14" y="8.2" width="7" height="3.5" rx="0.5" />
              <rect x="3" y="12.4" width="18" height="3.5" rx="0.5" />
              <rect x="3" y="16.6" width="3.5" height="3.5" rx="0.5" />
              <rect x="10.25" y="16.6" width="3.5" height="3.5" rx="0.5" />
              <rect x="17.5" y="16.6" width="3.5" height="3.5" rx="0.5" />
            </svg>
          );
        }
        if (b === "mock") {
          return <IconFlask size={s} />;
        }
        return <IconSparkles size={s} />;
      })()}
    </span>
  );
}
