export interface CoreAgentDef {
  id: string;
  aliases: string[];
  name: string;
  providerKey: string;
  loginCmd: string;
  installHint: string;
  tagline?: string;
}

export const CORE_AGENTS: CoreAgentDef[] = [
  {
    id: "claude",
    aliases: ["claude", "claude-code"],
    name: "Claude Code",
    providerKey: "claude",
    loginCmd: "claude auth login",
    installHint: "npm i -g @anthropic-ai/claude-code",
    tagline: "Anthropic CLI with live hook approvals",
  },
  {
    id: "codex",
    aliases: ["codex", "openai"],
    name: "Codex CLI",
    providerKey: "codex",
    loginCmd: "codex login",
    installHint: "npm i -g @openai/codex",
    tagline: "OpenAI CLI with built-in sandbox policy",
  },
  {
    id: "gemini",
    aliases: ["gemini", "gemini-cli"],
    name: "Gemini CLI",
    providerKey: "gemini",
    loginCmd: "gemini",
    installHint: "npm i -g @google/gemini-cli",
    tagline: "Google Gemini CLI (free tier & API key)",
  },
  {
    id: "opencode",
    aliases: ["opencode"],
    name: "OpenCode",
    providerKey: "opencode",
    loginCmd: "opencode auth login",
    installHint: "curl -fsSL https://opencode.ai/install | bash",
    tagline: "Multi-provider open-source coding CLI",
  },
  {
    id: "pi",
    aliases: ["pi", "pi-coding-agent"],
    name: "Pi",
    providerKey: "pi",
    loginCmd: "pi auth",
    installHint: "npm i -g @mariozechner/pi-coding-agent",
    tagline: "Lightweight extensible coding agent",
  },
  {
    id: "ollama",
    aliases: ["ollama"],
    name: "Ollama (Local)",
    providerKey: "ollama",
    loginCmd: "ollama serve",
    installHint: "curl -fsSL https://ollama.com/install.sh | sh",
    tagline: "100% local open-weight models (no API key)",
  },
  {
    id: "antigravity",
    aliases: ["antigravity", "agy"],
    name: "Antigravity",
    providerKey: "antigravity",
    loginCmd: "agy login",
    installHint: "Install Antigravity CLI (agy)",
    tagline: "Optional Google DeepMind agent CLI",
  },
];

export function isAgentCardReady(authStatus: string): boolean {
  return authStatus === "logged_in" || authStatus === "api_key" || authStatus === "local";
}

export function canRunAgentCommand(cmd: string): boolean {
  const trimmed = cmd.trim();
  if (!trimmed) return false;
  return !/^Install\s+/i.test(trimmed);
}

export function buildDefaultDuetDcf(provider: string, verifyCmd: string): string {
  const cleanProv = (provider || "claude").trim() || "claude";
  const cleanVerify = (verifyCmd || "").trim();
  const q = (s: string) => JSON.stringify(s);
  const lines = [
    "// Project-local Duet configuration (loaded automatically when opening this repo).",
    "// Docs: https://github.com/17robots/duet",
    "",
    `provider = ${q(cleanProv)}`,
    cleanVerify ? `verify_cmd = ${q(cleanVerify)}` : `// verify_cmd = "npm test"`,
    "",
    "// Optional overrides:",
    `// model = ""`,
    `// effort = "medium"              // low | medium | high`,
    `// permission_policy = "ask"    // read_only | ask | accept_edits | full_auto`,
    `// system_prompt = ""`,
    "",
  ];
  return lines.join("\n");
}

export const TRACKR_VAULT_MCP_PRESET = {
  kind: "mcp" as const,
  name: "trackr",
  enabled: true,
  command: "trackr",
  args: "mcp",
  endpoint: "",
  scope: "global",
};
