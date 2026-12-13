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
