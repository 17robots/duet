import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { Terminal } from "@xterm/xterm";
import { api } from "./api";
import { IconCheck, IconFolder, IconSparkles, IconTerminal, ProviderIcon } from "./icons";
import { t } from "./i18n";
import { attachModalFocusTrap } from "./modalFocus";
import { terminalStreamHub, type TerminalSubscriptionHandle } from "./terminalStreamHub";
import {
  type AppearanceMode,
  type AppearancePrefs,
  isWelcomeCompleted,
  loadAppearance,
  markWelcomeCompleted,
  saveAndApplyAppearance,
} from "./themes";
import { type InterfaceMode, normalizeInterfaceMode } from "./progressiveDisclosure";
import type { DiscoveredProject, DiscoveredTool } from "./types";
import { CORE_AGENTS, canRunAgentCommand, isAgentCardReady } from "./day1Presets";
import { safeExternalOpenUrl } from "./urlSafety";
import { loadXterm } from "./xtermRuntime";

export { CORE_AGENTS, canRunAgentCommand, isAgentCardReady, isWelcomeCompleted, markWelcomeCompleted };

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
  tagline: string;
}

function authBadgeStyle(status: string): { label: string; color: string; bg: string; border: string } {
  if (isAgentCardReady(status)) {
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

  // Step 1: Discovery & inline PTY login/install drawer
  const [tools, setTools] = createSignal<DiscoveredTool[]>([]);
  const [discLoading, setDiscLoading] = createSignal(false);
  const [discError, setDiscError] = createSignal("");
  const [copiedCmd, setCopiedCmd] = createSignal("");
  const [activeTerm, setActiveTerm] = createSignal<{
    id: string;
    agentName: string;
    command: string;
    exited: boolean;
    starting: boolean;
    error: string;
  } | null>(null);
  let termHostRef: HTMLDivElement | undefined;
  let activeXterm: Terminal | null = null;
  let activeTermSub: TerminalSubscriptionHandle | null = null;
  let activeTermCleanup: (() => void) | null = null;
  let termLaunchSeq = 0;

  // Step 2: Projects & Git Clone
  const [projQuery, setProjQuery] = createSignal("");
  const [projects, setProjects] = createSignal<DiscoveredProject[]>([]);
  const [defaultParent, setDefaultParent] = createSignal("");
  const [projLoading, setProjLoading] = createSignal(false);
  const [projError, setProjError] = createSignal("");
  let dialogRef: HTMLDivElement | undefined;
  const [addedProjPaths, setAddedProjPaths] = createSignal<Set<string>>(new Set());
  const markAddedProjPath = (path: string) => {
    setAddedProjPaths((prev) => {
      if (prev.has(path)) return prev;
      const next = new Set(prev);
      next.add(path);
      return next;
    });
  };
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
  const [interfaceMode, setInterfaceMode] = createSignal<InterfaceMode>(
    normalizeInterfaceMode(props.prefs?.interfaceMode ?? loadAppearance().interfaceMode),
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
    if (addedProjPaths().has(proj.path)) return;
    props.onAddProject(proj.name, proj.path);
    markAddedProjPath(proj.path);
    props.onToast?.(`Added workspace ${proj.name}`);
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
        markAddedProjPath(res.path);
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

  const teardownInlineTerminal = (closeRemote: boolean, rescan: boolean) => {
    termLaunchSeq += 1;
    const cur = activeTerm();
    activeTermCleanup?.();
    activeTermCleanup = null;
    activeTermSub?.close();
    activeTermSub = null;
    try {
      activeXterm?.dispose();
    } catch {}
    activeXterm = null;
    setActiveTerm(null);
    if (closeRemote && cur?.id) {
      void api.closeTerminal(cur.id).catch(() => {});
    }
    if (rescan) {
      void loadDiscovery(true);
    }
  };

  onCleanup(() => {
    teardownInlineTerminal(true, false);
  });

  const runInInlineTerminal = async (card: AgentCliCard, cmd: string) => {
    const cleanCmd = cmd.trim();
    if (!cleanCmd || !canRunAgentCommand(cleanCmd)) return;
    teardownInlineTerminal(true, false);
    const seq = ++termLaunchSeq;
    setActiveTerm({
      id: "",
      agentName: card.name,
      command: cleanCmd,
      exited: false,
      starting: true,
      error: "",
    });
    try {
      const created = await api.createTerminal({ cwd: ".", cols: 88, rows: 14 });
      if (seq !== termLaunchSeq) {
        void api.closeTerminal(created.id).catch(() => {});
        return;
      }
      setActiveTerm({
        id: created.id,
        agentName: card.name,
        command: cleanCmd,
        exited: false,
        starting: false,
        error: "",
      });

      const rt = await loadXterm();
      if (seq !== termLaunchSeq) {
        void api.closeTerminal(created.id).catch(() => {});
        return;
      }

      const mountNow = () => {
        if (seq !== termLaunchSeq || !termHostRef) return;
        termHostRef.innerHTML = "";
        const term = new rt.Terminal({
          cols: 88,
          rows: 14,
          cursorBlink: true,
          fontSize: 12,
          fontFamily: "var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
          theme: {
            background: "#0d0f14",
            foreground: "#e4e8f0",
            cursor: "#7dd3fc",
          },
        });
        const fit = new rt.FitAddon();
        term.loadAddon(fit);
        term.loadAddon(
          new rt.WebLinksAddon((_ev, uri) => {
            const safe = safeExternalOpenUrl(uri);
            if (!safe) return;
            void api.openExternalUrl(safe).catch(() => {
              window.open(safe, "_blank", "noopener,noreferrer");
            });
          }),
        );
        term.open(termHostRef);
        try {
          fit.fit();
          if (term.cols >= 20 && term.rows >= 4) {
            void api.terminalResize(created.id, term.cols, term.rows).catch(() => {});
          }
        } catch {}
        term.focus();
        activeXterm = term;

        const dataDisp = term.onData((data) => {
          void api.terminalInput(created.id, data).catch(() => {});
        });

        const ro = new ResizeObserver(() => {
          try {
            fit.fit();
            if (term.cols >= 20 && term.rows >= 4) {
              void api.terminalResize(created.id, term.cols, term.rows).catch(() => {});
            }
          } catch {}
        });
        ro.observe(termHostRef);

        activeTermCleanup = () => {
          dataDisp.dispose();
          ro.disconnect();
        };

        activeTermSub = terminalStreamHub.subscribe(created.id, "0", {
          onData: (chunk) => {
            if (chunk && activeXterm === term) {
              term.write(chunk);
            }
          },
          onExit: () => {
            setActiveTerm((prev) =>
              prev && prev.id === created.id ? { ...prev, exited: true } : prev,
            );
            void loadDiscovery(true);
          },
          onError: () => {
            // Stream hub retries automatically
          },
        });

        // Dispatch the login/install command after the shell prompt initializes
        window.setTimeout(() => {
          if (seq !== termLaunchSeq) return;
          void api.terminalInput(created.id, `${cleanCmd}\n`).catch(() => {});
        }, 180);
      };

      requestAnimationFrame(mountNow);
    } catch (err) {
      if (seq !== termLaunchSeq) return;
      setActiveTerm({
        id: "",
        agentName: card.name,
        command: cleanCmd,
        exited: true,
        starting: false,
        error: err instanceof Error ? err.message : "Could not spawn Duet PTY terminal",
      });
    }
  };

  const handleFinish = () => {
    teardownInlineTerminal(true, false);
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
        tagline: core.tagline || "",
      };
    });
  });

  const installedCount = createMemo(
    () => agentCards().filter((a) => a.found || isAgentCardReady(a.authStatus)).length,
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
      if (!isOpen) {
        teardownInlineTerminal(true, false);
        return;
      }
      setStep(1);
      setProjQuery("");
      setCloneUrl("");
      setCloneDest("");
      setCloneName("");
      setAddedProjPaths(new Set<string>());
      setCloneMsg(null);
      void loadDiscovery(false);
      void loadProjects("");
      const cur = props.prefs ?? loadAppearance();
      setAppearanceMode(cur.appearanceMode ?? "system");
      setSendShortcut(cur.sendShortcut ?? "enter");
      setFollowUpMode(cur.followUpMode ?? "queue");

      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          if (activeTerm()) {
            // Let the user interact with the inline terminal (e.g. CLI menus) without closing the wizard
            if (termHostRef && document.activeElement && termHostRef.contains(document.activeElement)) {
              return;
            }
            e.preventDefault();
            teardownInlineTerminal(true, true);
            return;
          }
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

  createEffect(
    () => step(),
    (s) => {
      if (s !== 1 && activeTerm()) {
        teardownInlineTerminal(true, false);
      }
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
                { n: 2 as const, label: t("welcome.step2", "2. First Workspace") },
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
                    Duet auto-selects your first available CLI (Claude Code, Codex, Gemini, OpenCode, Pi, or local Ollama). Run login or install commands right inside Duet or copy them below.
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

              <Show when={!discLoading() && installedCount() === 0}>
                <div style="padding:10px 12px;border-radius:9px;border:1px solid var(--focus-border);background:var(--accent-soft);font-size:12px;color:var(--text-soft);line-height:1.45;">
                  <strong style="color:var(--text);">No coding CLI detected yet.</strong>{" "}
                  Install any popular provider below (Claude Code, Codex CLI, Gemini CLI, OpenCode, or Ollama for 100% local models) and Duet will pick it automatically — no manual config required.
                </div>
              </Show>

              <Show when={discError()}>
                <div role="alert" style="padding:8px 11px;border-radius:8px;border:1px solid rgba(251,113,133,0.4);background:rgba(251,113,133,0.1);color:var(--err);font-size:12px;">
                  {discError()}
                </div>
              </Show>

              <Show when={activeTerm()}>
                {(termState) => (
                  <div
                    class="terminal-pane"
                    style="border-radius:10px;border:1px solid var(--focus-border);background:#0d0f14;overflow:hidden;display:flex;flex-direction:column;"
                  >
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 11px;background:var(--surface-2);border-bottom:1px solid var(--border);">
                      <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                        <IconTerminal size={13} />
                        <strong style="font-size:12px;color:var(--text);white-space:nowrap;">
                          {termState().agentName}
                        </strong>
                        <code style="font-family:var(--mono);font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                          {termState().command}
                        </code>
                        <Show when={termState().exited && !termState().error}>
                          <span
                            class="status-pill"
                            style="background:rgba(52,211,153,0.12);border-color:rgba(52,211,153,0.34);color:var(--ok);font-size:10px;"
                          >
                            Finished
                          </span>
                        </Show>
                      </div>
                      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                        <button
                          type="button"
                          class="primary-btn"
                          style="height:24px;padding:0 10px;font-size:11px;"
                          onClick={() => teardownInlineTerminal(true, true)}
                        >
                          Done &amp; Re-scan
                        </button>
                      </div>
                    </div>
                    <Show
                      when={!termState().error}
                      fallback={
                        <div style="padding:12px;color:var(--err);font-size:12px;">
                          {termState().error}
                        </div>
                      }
                    >
                      <Show when={termState().starting}>
                        <div style="padding:12px;color:var(--text-muted);font-size:12px;font-family:var(--mono);">
                          Starting interactive terminal…
                        </div>
                      </Show>
                      <div
                        ref={(el) => (termHostRef = el)}
                        style="height:220px;width:100%;padding:6px 8px;box-sizing:border-box;"
                      />
                    </Show>
                  </div>
                )}
              </Show>

              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(225px,1fr));gap:10px;">
                <For each={agentCards()}>
                  {(card) => {
                    const badge = () => authBadgeStyle(card.authStatus);
                    const isReady = () => isAgentCardReady(card.authStatus);
                    const cmdToRun = () => (card.found ? card.loginCmd : card.installHint);
                    const runnable = () => canRunAgentCommand(cmdToRun());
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
                            : card.id === "ollama" && isReady()
                              ? "Listening on :11434"
                              : "Not found on PATH"}
                        </div>
                        <Show when={card.tagline}>
                          <div style="font-size:11px;color:var(--text-muted);margin-top:-4px;line-height:1.35;">
                            {card.tagline}
                          </div>
                        </Show>

                        <Show
                          when={!isReady()}
                          fallback={
                            <div
                              title={card.authDetail || "Ready to run"}
                              style="display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:6px;background:rgba(52,211,153,0.09);border:1px solid rgba(52,211,153,0.28);color:var(--ok);font-size:11.5px;font-weight:500;"
                            >
                              <IconCheck size={12} />
                              <span>Ready to run</span>
                            </div>
                          }
                        >
                          <div style="display:flex;flex-direction:column;gap:6px;">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 8px;border-radius:6px;background:var(--canvas);border:1px solid var(--border);">
                              <code style="font-family:var(--mono);font-size:10.5px;color:var(--text-soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                {cmdToRun()}
                              </code>
                              <button
                                type="button"
                                class="mini-btn"
                                style="flex-shrink:0;font-size:10.5px;padding:2px 7px;"
                                onClick={() => void copyCommand(cmdToRun())}
                              >
                                {copiedCmd() === cmdToRun() ? (
                                  <>
                                    <IconCheck size={10} /> Copied
                                  </>
                                ) : (
                                  "Copy"
                                )}
                              </button>
                            </div>
                            <Show when={runnable()}>
                              <button
                                type="button"
                                class="primary-btn"
                                style="height:26px;font-size:11px;padding:0 10px;display:inline-flex;align-items:center;justify-content:center;gap:5px;width:100%;"
                                onClick={() => void runInInlineTerminal(card, cmdToRun())}
                              >
                                <IconTerminal size={11} />
                                <span>Run in Terminal</span>
                              </button>
                            </Show>
                          </div>
                        </Show>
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
                        Discovered Git &amp; Jujutsu workspaces {defaultParent() ? `under ${defaultParent()}` : "on your machine"}.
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
                          const isAdded = () => addedProjPaths().has(proj.path);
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
                                disabled={isAdded()}
                                style={
                                  isAdded()
                                    ? "background:rgba(52,211,153,0.16);color:var(--ok);border-color:rgba(52,211,153,0.4);"
                                    : ""
                                }
                                onClick={() => handleSelectProject(proj)}
                              >
                                {isAdded() ? "Added ✓" : "Add Workspace"}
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
                    teardownInlineTerminal(true, false);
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

                <div class="settings-opt-row">
                  <div>
                    <strong>Interface Complexity</strong>
                    <div class="settings-prov-detail">
                      Focused keeps chat calm on day 1; Full surfaces Kanban, Race Arena, Worktrees, Workflows &amp; Schedules up front.
                    </div>
                  </div>
                  <div class="segmented-group">
                    <button
                      type="button"
                      class={`seg-btn ${interfaceMode() === "focused" ? "active" : ""}`}
                      onClick={() => {
                        setInterfaceMode("focused");
                        applyQuickPref({ interfaceMode: "focused" });
                      }}
                    >
                      Focused
                    </button>
                    <button
                      type="button"
                      class={`seg-btn ${interfaceMode() === "full" ? "active" : ""}`}
                      onClick={() => {
                        setInterfaceMode("full");
                        applyQuickPref({ interfaceMode: "full" });
                      }}
                    >
                      Full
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
