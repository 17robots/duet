import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconCheck, IconFolder, IconSparkles, ProviderIcon } from "./icons";
import { t } from "./i18n";
import { attachModalFocusTrap } from "./modalFocus";
import {
  type AppearanceMode,
  type AppearancePrefs,
  loadAppearance,
  saveAndApplyAppearance,
} from "./themes";
import type { DiscoveredProject, DiscoveredTool } from "./types";

const WELCOME_DONE_KEY = "duet.welcomeCompleted.v1";

export function isWelcomeCompleted(): boolean {
  try {
    return localStorage.getItem(WELCOME_DONE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markWelcomeCompleted(): void {
  try {
    localStorage.setItem(WELCOME_DONE_KEY, "1");
  } catch {
    // ignore
  }
}

export interface WelcomeWizardProps {
  open: boolean;
  onClose: () => void;
  onAddProject: (name: string, dir: string) => void;
  onOpenImport: () => void;
  prefs?: AppearancePrefs;
  onUpdatePrefs?: (patch: Partial<AppearancePrefs>) => void;
  onToast?: (msg: string) => void;
}

interface AgentCliCard {
  id: string;
  name: string;
  providerKey: string;
  found: boolean;
  version: string;
  authStatus: string;
  authDetail: string;
  loginCmd: string;
  installHint: string;
}

const CORE_AGENTS: Array<{
  id: string;
  aliases: string[];
  name: string;
  providerKey: string;
  loginCmd: string;
  installHint: string;
}> = [
  {
    id: "claude",
    aliases: ["claude", "claude-code"],
    name: "Claude Code",
    providerKey: "claude",
    loginCmd: "claude login",
    installHint: "npm i -g @anthropic-ai/claude-code",
  },
  {
    id: "codex",
    aliases: ["codex", "openai"],
    name: "Codex CLI",
    providerKey: "codex",
    loginCmd: "codex login",
    installHint: "npm i -g @openai/codex",
  },
  {
    id: "antigravity",
    aliases: ["antigravity", "agy"],
    name: "Antigravity",
    providerKey: "antigravity",
    loginCmd: "agy auth login",
    installHint: "Install Antigravity CLI (agy)",
  },
  {
    id: "gemini",
    aliases: ["gemini", "gemini-cli"],
    name: "Gemini CLI",
    providerKey: "gemini",
    loginCmd: "gemini",
    installHint: "npm i -g @google/gemini-cli",
  },
  {
    id: "opencode",
    aliases: ["opencode"],
    name: "OpenCode",
    providerKey: "opencode",
    loginCmd: "opencode auth login",
    installHint: "curl -fsSL https://opencode.ai/install | bash",
  },
  {
    id: "pi",
    aliases: ["pi", "pi-coding-agent"],
    name: "Pi",
    providerKey: "pi",
    loginCmd: "pi --login",
    installHint: "npm i -g @mariozechner/pi-coding-agent",
  },
];

function authBadgeStyle(status: string): { label: string; color: string; bg: string; border: string } {
  if (status === "logged_in" || status === "api_key" || status === "local") {
    return {
      label: status === "api_key" ? "API key" : status === "local" ? "Local" : "Logged in",
      color: "var(--ok)",
      bg: "rgba(52,211,153,0.12)",
      border: "rgba(52,211,153,0.34)",
    };
  }
  if (status === "not_logged_in") {
    return {
      label: "Needs login",
      color: "var(--warn)",
      bg: "var(--warn-soft)",
      border: "var(--warn-border)",
    };
  }
  return {
    label: "Not installed",
    color: "var(--text-muted)",
    bg: "var(--surface-2)",
    border: "var(--border)",
  };
}

export function WelcomeWizard(props: WelcomeWizardProps) {
  const [step, setStep] = createSignal<1 | 2 | 3>(1);

  // Step 1: Discovery
  const [tools, setTools] = createSignal<DiscoveredTool[]>([]);
  const [discLoading, setDiscLoading] = createSignal(false);
  const [discError, setDiscError] = createSignal("");
  const [copiedCmd, setCopiedCmd] = createSignal("");

  // Step 2: Projects & Git Clone
  const [projQuery, setProjQuery] = createSignal("");
  const [projects, setProjects] = createSignal<DiscoveredProject[]>([]);
  const [defaultParent, setDefaultParent] = createSignal("");
  const [projLoading, setProjLoading] = createSignal(false);
  const [projError, setProjError] = createSignal("");
  let dialogRef: HTMLDivElement | undefined;
  const [addedProjPath, setAddedProjPath] = createSignal("");
  const [cloneUrl, setCloneUrl] = createSignal("");
  const [cloneDest, setCloneDest] = createSignal("");
  const [cloneName, setCloneName] = createSignal("");
  const [cloning, setCloning] = createSignal(false);
  const [cloneMsg, setCloneMsg] = createSignal<{ ok: boolean; text: string } | null>(null);

  // Step 3: Quick Preferences
  const [appearanceMode, setAppearanceMode] = createSignal<AppearanceMode>(
    props.prefs?.appearanceMode ?? loadAppearance().appearanceMode ?? "system",
  );
  const [sendShortcut, setSendShortcut] = createSignal<"enter" | "mod-enter">(
    props.prefs?.sendShortcut ?? loadAppearance().sendShortcut ?? "enter",
  );
  const [followUpMode, setFollowUpMode] = createSignal<"queue" | "steer">(
    props.prefs?.followUpMode ?? loadAppearance().followUpMode ?? "queue",
  );

  const loadDiscovery = async (refresh = false) => {
    setDiscLoading(true);
    setDiscError("");
    try {
      const res = await api.discovery(refresh);
      setTools(res.tools ?? []);
    } catch (err) {
      setDiscError(err instanceof Error ? err.message : "Could not scan local agent CLIs");
    } finally {
      setDiscLoading(false);
    }
  };

  const loadProjects = async (q = "") => {
    setProjLoading(true);
    setProjError("");
    try {
      const res = await api.projectsDiscover(q);
      setProjects(res.projects ?? []);
      setDefaultParent(res.default_parent || "");
    } catch (err) {
      setProjError(err instanceof Error ? err.message : "Could not discover local repositories");
    } finally {
      setProjLoading(false);
    }
  };

  const copyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      props.onToast?.(`Copied: ${cmd}`);
      window.setTimeout(() => {
        setCopiedCmd((prev) => (prev === cmd ? "" : prev));
      }, 1800);
    } catch {
      // ignore
    }
  };

  const handleSelectProject = (proj: DiscoveredProject) => {
    props.onAddProject(proj.name, proj.path);
    setAddedProjPath(proj.path);
    props.onToast?.(`Added project ${proj.name}`);
  };

  const handleClone = async () => {
    const url = cloneUrl().trim();
    if (!url || cloning()) return;
    setCloning(true);
    setCloneMsg(null);
    try {
      const res = await api.gitClone(url, cloneDest().trim(), cloneName().trim());
      if (res.ok && res.path) {
        const wsName =
          res.workspace ||
          cloneName().trim() ||
          res.path.split(/[\\/]/).filter(Boolean).pop() ||
          "project";
        props.onAddProject(wsName, res.path);
        setAddedProjPath(res.path);
        setCloneMsg({ ok: true, text: `Cloned into ${res.path}` });
        props.onToast?.(`Cloned & added ${wsName}`);
      } else {
        setCloneMsg({ ok: false, text: res.error || "Git clone failed" });
      }
    } catch (err) {
      setCloneMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Git clone failed",
      });
    } finally {
      setCloning(false);
    }
  };

  const applyQuickPref = (patch: Partial<AppearancePrefs>) => {
    if (props.onUpdatePrefs) {
      props.onUpdatePrefs(patch);
    } else {
      const current = loadAppearance();
      saveAndApplyAppearance({ ...current, ...patch });
    }
  };

  const handleFinish = () => {
    markWelcomeCompleted();
    props.onClose();
  };

  const agentCards = createMemo<AgentCliCard[]>(() => {
    const discovered = tools();
    return CORE_AGENTS.map((core) => {
      const match = discovered.find((d) => {
        const idLow = (d.id || "").toLowerCase();
        const binLow = (d.binary || "").toLowerCase();
        const nameLow = (d.name || "").toLowerCase();
        return core.aliases.some(
          (a) => idLow === a || binLow === a || nameLow.includes(a),
        );
      });
      return {
        id: core.id,
        name: match?.name || core.name,
        providerKey: core.providerKey,
        found: Boolean(match?.found),
        version: match?.version || "",
        authStatus: match?.auth_status || (match?.found ? "not_logged_in" : "not_installed"),
        authDetail: match?.auth_detail || "",
        loginCmd: core.loginCmd,
        installHint: core.installHint,
      };
    });
  });

  const installedCount = createMemo(
    () => agentCards().filter((a) => a.found).length,
  );

  const filteredProjects = createMemo(() => {
    const q = projQuery().trim().toLowerCase();
    const list = projects();
    if (!q) return list;
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q),
    );
  });

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setStep(1);
      setProjQuery("");
      setCloneUrl("");
      setCloneDest("");
      setCloneName("");
      setAddedProjPath("");
      setCloneMsg(null);
      void loadDiscovery(false);
      void loadProjects("");
      const cur = props.prefs ?? loadAppearance();
      setAppearanceMode(cur.appearanceMode ?? "system");
      setSendShortcut(cur.sendShortcut ?? "enter");
      setFollowUpMode(cur.followUpMode ?? "queue");

      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          handleFinish();
        }
      };
      window.addEventListener("keydown", onKey);
      const cleanupTrap = attachModalFocusTrap(dialogRef);
      return () => {
        window.removeEventListener("keydown", onKey);
        cleanupTrap();
      };
    },
  );

  return (
    <Show when={props.open}>
      <div
        class="ql-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) handleFinish();
        }}
      >
        <div
          ref={(el) => (dialogRef = el)}
          class="glass-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={t("nav.welcome", "Welcome to Duet")}
          onMouseDown={(e) => e.stopPropagation()}
          style="width:min(780px,94vw);max-height:86vh;border-radius:14px;display:flex;flex-direction:column;overflow:hidden;"
        >
          {/* Header + Step Indicator */}
          <div style="padding:16px 20px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:10px;">
              <IconSparkles size={16} />
              <div>
                <strong style="font-size:15px;color:var(--text);">
                  {t("nav.welcome", "Welcome to Duet")}
                </strong>
                <div style="font-size:11.5px;color:var(--text-muted);">
                  Get your local agent CLIs, workspace, and workflow preferences ready in under a minute.
                </div>
              </div>
            </div>
            <button
              type="button"
              class="icon-btn"
              title="Close (Esc)"
              aria-label="Close welcome wizard"
              onClick={handleFinish}
            >
              ×
            </button>
          </div>

          {/* 3-step Progress Stepper */}
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:12px 20px;border-bottom:1px solid var(--border);background:var(--surface-2);">
            {(
              [
                { n: 1 as const, label: t("welcome.step1", "1. Agent CLIs") },
                { n: 2 as const, label: t("welcome.step2", "2. First Project") },
                { n: 3 as const, label: t("welcome.step3", "3. Import & Preferences") },
              ]
            ).map((s) => (
              <button
                type="button"
                onClick={() => setStep(s.n)}
                style={`text-align:left;padding:7px 10px;border-radius:8px;border:1px solid ${
                  step() === s.n ? "var(--focus-border)" : "var(--border)"
                };background:${
                  step() === s.n ? "var(--accent-soft)" : "var(--surface)"
                };color:${
                  step() === s.n ? "var(--text)" : "var(--text-muted)"
                };font-size:12px;font-weight:${step() === s.n ? "600" : "450"};cursor:pointer;`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* Step Content */}
          <div style="flex:1;min-height:0;overflow-y:auto;padding:18px 20px;display:flex;flex-direction:column;gap:14px;">
            {/* STEP 1: AGENT CLI DISCOVERY */}
            <Show when={step() === 1}>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <div>
                  <strong style="font-size:13.5px;color:var(--text);">
                    Detected Coding Agent CLIs ({installedCount()} / {CORE_AGENTS.length} installed)
                  </strong>
                  <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
                    Duet orchestrates the local agent CLIs already installed on your machine. Copy any login or install command below to run in your terminal.
                  </div>
                </div>
                <button
                  type="button"
                  class="mini-btn"
                  disabled={discLoading()}
                  onClick={() => void loadDiscovery(true)}
                >
                  {discLoading() ? "Scanning…" : "Re-scan CLIs"}
                </button>
              </div>

              <Show when={discError()}>
                <div role="alert" style="padding:8px 11px;border-radius:8px;border:1px solid rgba(251,113,133,0.4);background:rgba(251,113,133,0.1);color:var(--err);font-size:12px;">
                  {discError()}
                </div>
              </Show>

              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(225px,1fr));gap:10px;">
                <For each={agentCards()}>
                  {(card) => {
                    const badge = () => authBadgeStyle(card.authStatus);
                    const cmdToCopy = () => (card.found ? card.loginCmd : card.installHint);
                    return (
                      <div style="padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:8px;">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                          <div style="display:flex;align-items:center;gap:7px;">
                            <ProviderIcon provider={card.providerKey} size={16} />
                            <strong style="font-size:12.5px;color:var(--text);">{card.name}</strong>
                          </div>
                          <span
                            class="status-pill"
                            style={`background:${badge().bg};border-color:${badge().border};color:${badge().color};font-size:10px;`}
                          >
                            {badge().label}
                          </span>
                        </div>

                        <div style="font-size:11px;font-family:var(--mono);color:var(--text-muted);min-height:16px;">
                          {card.found
                            ? card.version
                              ? `v${card.version.replace(/^v/, "")}`
                              : "Installed"
                            : "Not found on PATH"}
                        </div>

                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 8px;border-radius:6px;background:var(--canvas);border:1px solid var(--border);">
                          <code style="font-family:var(--mono);font-size:10.5px;color:var(--text-soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                            {cmdToCopy()}
                          </code>
                          <button
                            type="button"
                            class="mini-btn"
                            style="flex-shrink:0;font-size:10.5px;padding:2px 7px;"
                            onClick={() => void copyCommand(cmdToCopy())}
                          >
                            {copiedCmd() === cmdToCopy() ? (
                              <>
                                <IconCheck size={10} /> Copied
                              </>
                            ) : (
                              "Copy"
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>

            {/* STEP 2: ADD OR CLONE FIRST PROJECT */}
            <Show when={step() === 2}>
              <div style="display:flex;flex-direction:column;gap:14px;">
                {/* Local discovered projects */}
                <div style="display:flex;flex-direction:column;gap:8px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                    <div>
                      <strong style="font-size:13.5px;color:var(--text);">
                        Add a Local Repository
                      </strong>
                      <div style="font-size:11.5px;color:var(--text-muted);">
                        Discovered Git &amp; Jujutsu projects {defaultParent() ? `under ${defaultParent()}` : "on your machine"}.
                      </div>
                    </div>
                    <input
                      class="settings-input"
                      style="width:210px;height:28px;font-size:12px;"
                      placeholder="Filter repositories…"
                      value={projQuery()}
                      onInput={(e) => setProjQuery(e.currentTarget.value)}
                    />
                  </div>

                  <Show when={projError()}>
                    <div role="alert" style="padding:8px 11px;border-radius:8px;border:1px solid rgba(251,113,133,0.4);background:rgba(251,113,133,0.1);color:var(--err);font-size:12px;">
                      {projError()}
                    </div>
                  </Show>

                  <div style="max-height:185px;overflow-y:auto;border:1px solid var(--border);border-radius:10px;background:var(--surface-elevated);padding:6px;display:flex;flex-direction:column;gap:4px;">
                    <Show
                      when={!projLoading() && filteredProjects().length > 0}
                      fallback={
                        <div style="padding:18px;text-align:center;color:var(--text-muted);font-size:12px;">
                          {projLoading() ? "Scanning for repositories…" : "No matching local repositories found."}
                        </div>
                      }
                    >
                      <For each={filteredProjects().slice(0, 30)}>
                        {(proj) => {
                          const isAdded = () => addedProjPath() === proj.path;
                          return (
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 10px;border-radius:7px;background:var(--surface);">
                              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                                <IconFolder size={14} />
                                <div style="min-width:0;">
                                  <div style="font-size:12.5px;font-weight:500;color:var(--text);">
                                    {proj.name}
                                    <Show when={proj.vcs}>
                                      <span style="margin-left:6px;font-family:var(--mono);font-size:10px;color:var(--text-muted);">
                                        {proj.vcs}
                                      </span>
                                    </Show>
                                  </div>
                                  <div style="font-size:11px;font-family:var(--mono);color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                    {proj.path}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                class="mini-btn"
                                style={
                                  isAdded()
                                    ? "background:rgba(52,211,153,0.16);color:var(--ok);border-color:rgba(52,211,153,0.4);"
                                    : ""
                                }
                                onClick={() => handleSelectProject(proj)}
                              >
                                {isAdded() ? "Added ✓" : "Add Project"}
                              </button>
                            </div>
                          );
                        }}
                      </For>
                    </Show>
                  </div>
                </div>

                {/* Clone a Git URL */}
                <div style="padding:13px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:9px;">
                  <strong style="font-size:12.5px;color:var(--text);">Or Clone a Git Repository</strong>
                  <div class="welcome-clone-grid" style="display:grid;grid-template-columns:1.6fr 1fr 0.8fr;gap:8px;">
                    <input
                      class="settings-input"
                      placeholder="https://github.com/org/repo.git or git@github.com:…"
                      value={cloneUrl()}
                      onInput={(e) => setCloneUrl(e.currentTarget.value)}
                    />
                    <input
                      class="settings-input"
                      placeholder={defaultParent() || "Destination parent dir (optional)"}
                      value={cloneDest()}
                      onInput={(e) => setCloneDest(e.currentTarget.value)}
                    />
                    <input
                      class="settings-input"
                      placeholder="Workspace name"
                      value={cloneName()}
                      onInput={(e) => setCloneName(e.currentTarget.value)}
                    />
                  </div>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                    <span
                      style={`font-size:11.5px;color:${
                        cloneMsg()?.ok ? "var(--ok)" : "var(--err)"
                      };`}
                    >
                      {cloneMsg()?.text || ""}
                    </span>
                    <div style="display:flex;gap:8px;">
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => setStep(3)}
                      >
                        Start without a project
                      </button>
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={cloning() || !cloneUrl().trim()}
                        style="background:var(--accent);color:#0b0d12;border-color:transparent;font-weight:600;padding:5px 14px;"
                        onClick={() => void handleClone()}
                      >
                        {cloning() ? "Cloning…" : "Clone & Add"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </Show>

            {/* STEP 3: IMPORT EXISTING THREADS & QUICK PREFERENCES */}
            <Show when={step() === 3}>
              {/* Import Card */}
              <div style="padding:14px;border-radius:10px;border:1px solid var(--focus-border);background:var(--accent-soft);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                <div>
                  <strong style="font-size:13px;color:var(--text);">
                    Import Existing Threads &amp; MCP Servers
                  </strong>
                  <div style="font-size:12px;color:var(--text-soft);margin-top:2px;">
                    Bring in recent conversations and MCP tools from Claude Code, Codex, OpenCode, Cursor, or T3 Code.
                  </div>
                </div>
                <button
                  type="button"
                  class="mini-btn"
                  style="background:var(--surface);border-color:var(--focus-border);font-weight:500;padding:6px 12px;"
                  onClick={() => {
                    markWelcomeCompleted();
                    props.onClose();
                    props.onOpenImport();
                  }}
                >
                  Open Import Wizard…
                </button>
              </div>

              {/* Quick Preferences */}
              <div style="padding:14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:14px;">
                <strong style="font-size:13px;color:var(--text);">Quick Preferences</strong>

                <div class="settings-opt-row">
                  <div>
                    <strong>Theme Mode</strong>
                    <div class="settings-prov-detail">
                      Match your OS appearance automatically or lock Dark / Light mode.
                    </div>
                  </div>
                  <div class="segmented-group">
                    {(["system", "dark", "light"] as const).map((m) => (
                      <button
                        type="button"
                        class={`seg-btn ${appearanceMode() === m ? "active" : ""}`}
                        onClick={() => {
                          setAppearanceMode(m);
                          applyQuickPref({ appearanceMode: m });
                        }}
                      >
                        {m === "system" ? "System" : m === "dark" ? "Dark" : "Light"}
                      </button>
                    ))}
                  </div>
                </div>

                <div class="settings-opt-row">
                  <div>
                    <strong>Send Shortcut</strong>
                    <div class="settings-prov-detail">
                      Choose whether pressing Enter sends immediately or inserts a newline.
                    </div>
                  </div>
                  <div class="segmented-group">
                    <button
                      type="button"
                      class={`seg-btn ${sendShortcut() === "enter" ? "active" : ""}`}
                      onClick={() => {
                        setSendShortcut("enter");
                        applyQuickPref({ sendShortcut: "enter" });
                      }}
                    >
                      Enter
                    </button>
                    <button
                      type="button"
                      class={`seg-btn ${sendShortcut() === "mod-enter" ? "active" : ""}`}
                      onClick={() => {
                        setSendShortcut("mod-enter");
                        applyQuickPref({ sendShortcut: "mod-enter" });
                      }}
                    >
                      ⌘/Ctrl+Enter
                    </button>
                  </div>
                </div>

                <div class="settings-opt-row">
                  <div>
                    <strong>Follow-Up Mode (While Agent Runs)</strong>
                    <div class="settings-prov-detail">
                      Queue waits for the current turn to finish; Steer injects guidance right away.
                    </div>
                  </div>
                  <div class="segmented-group">
                    <button
                      type="button"
                      class={`seg-btn ${followUpMode() === "queue" ? "active" : ""}`}
                      onClick={() => {
                        setFollowUpMode("queue");
                        applyQuickPref({ followUpMode: "queue" });
                      }}
                    >
                      Queue
                    </button>
                    <button
                      type="button"
                      class={`seg-btn ${followUpMode() === "steer" ? "active" : ""}`}
                      onClick={() => {
                        setFollowUpMode("steer");
                        applyQuickPref({ followUpMode: "steer" });
                      }}
                    >
                      Steer
                    </button>
                  </div>
                </div>
              </div>
            </Show>
          </div>

          {/* Footer Navigation */}
          <div style="padding:12px 20px;border-top:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:10px;background:var(--surface);">
            <button
              type="button"
              class="mini-btn"
              onClick={handleFinish}
            >
              {t("common.skip", "Skip for now")}
            </button>
            <div style="display:flex;align-items:center;gap:8px;">
              <Show when={step() > 1}>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                >
                  {t("common.back", "Back")}
                </button>
              </Show>
              <Show
                when={step() < 3}
                fallback={
                  <button
                    type="button"
                    class="mini-btn"
                    style="background:var(--accent);color:#0b0d12;border-color:transparent;font-weight:600;padding:6px 16px;"
                    onClick={handleFinish}
                  >
                    {t("common.finish", "Finish & Launch Duet")}
                  </button>
                }
              >
                <button
                  type="button"
                  class="mini-btn"
                  style="background:var(--accent);color:#0b0d12;border-color:transparent;font-weight:600;padding:6px 16px;"
                  onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                >
                  {t("common.next", "Next")} →
                </button>
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}
