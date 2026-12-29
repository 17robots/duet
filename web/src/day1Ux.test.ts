import { describe, expect, test } from "bun:test";
import {
  CORE_AGENTS,
  TRACKR_VAULT_MCP_PRESET,
  buildDefaultDuetDcf,
  canRunAgentCommand,
  isAgentCardReady,
} from "./day1Presets";

describe("Day-1 UX improvements", () => {
  test("WelcomeWizard CORE_AGENTS includes Ollama (Local) and helper predicates behave accurately", () => {
    const ollama = CORE_AGENTS.find((a) => a.id === "ollama");
    expect(ollama).toBeDefined();
    expect(ollama?.name).toBe("Ollama (Local)");
    expect(ollama?.providerKey).toBe("ollama");
    expect(ollama?.loginCmd).toBe("ollama serve");
    expect(ollama?.installHint).toContain("ollama.com");

    expect(isAgentCardReady("logged_in")).toBe(true);
    expect(isAgentCardReady("api_key")).toBe(true);
    expect(isAgentCardReady("local")).toBe(true);
    expect(isAgentCardReady("not_logged_in")).toBe(false);
    expect(isAgentCardReady("not_installed")).toBe(false);

    expect(canRunAgentCommand("claude auth login")).toBe(true);
    expect(canRunAgentCommand("ollama serve")).toBe(true);
    expect(canRunAgentCommand("npm i -g @openai/codex")).toBe(true);
    expect(canRunAgentCommand("Install Antigravity CLI (agy)")).toBe(false);
    expect(canRunAgentCommand("")).toBe(false);
  });

  test("DraftPane buildDefaultDuetDcf emits clean commented .duet.dcf with verify_cmd", () => {
    const withVerify = buildDefaultDuetDcf("claude", "deck run check && deck run test");
    expect(withVerify).toContain('provider = "claude"');
    expect(withVerify).toContain('verify_cmd = "deck run check && deck run test"');
    expect(withVerify).toContain("// permission_policy");

    const withoutVerify = buildDefaultDuetDcf("", "");
    expect(withoutVerify).toContain('provider = "claude"');
    expect(withoutVerify).toContain('// verify_cmd = "npm test"');
  });

  test("SettingsConnectionsTab TRACKR_VAULT_MCP_PRESET defines clean stdio trackr mcp config", () => {
    expect(TRACKR_VAULT_MCP_PRESET).toEqual({
      kind: "mcp",
      name: "trackr",
      enabled: true,
      command: "trackr",
      args: "mcp",
      endpoint: "",
      scope: "global",
    });
  });
});
