import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import { api, getApiTarget, setApiTarget } from "./api";
import { IconCheck, IconGlobe, ProviderIcon } from "./icons";
import { formatTimePref, t } from "./i18n";
import { RichText } from "./markdown";
import { attachModalFocusTrap } from "./modalFocus";
import type {
  GuestMessageItem,
  GuestShareItem,
  RunDetailResponse,
} from "./types";

export interface GuestShareModalProps {
  open: boolean;
  runId: string;
  runTitle?: string;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

function buildGuestUrl(token: string, urlPath?: string): string {
  const origin =
    getApiTarget()?.url || (typeof window !== "undefined" ? window.location.origin : "");
  if (urlPath && urlPath.startsWith("/")) {
    const normalized = urlPath.replace(/^\/\?guest=/, "/#guest=");
    return `${origin}${normalized}`;
  }
  return `${origin}/#guest=${encodeURIComponent(token)}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function GuestShareModal(props: GuestShareModalProps) {
  const [shares, setShares] = createSignal<GuestShareItem[]>([]);
  const [pending, setPending] = createSignal<GuestMessageItem[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [creating, setCreating] = createSignal(false);
  const [label, setLabel] = createSignal("");
  const [allowMessages, setAllowMessages] = createSignal(true);
  const [copiedToken, setCopiedToken] = createSignal("");
  const [busyMsgId, setBusyMsgId] = createSignal<number | null>(null);
  const [revokingToken, setRevokingToken] = createSignal("");
  const [errorMsg, setErrorMsg] = createSignal("");

  let refreshSeq = 0;
  let copyResetTimer: number | undefined;
  let dialogRef: HTMLDivElement | undefined;

  onCleanup(() => {
    refreshSeq += 1;
    if (copyResetTimer !== undefined) {
      window.clearTimeout(copyResetTimer);
      copyResetTimer = undefined;
    }
  });

  const refresh = async (silent = false) => {
    const targetRunId = props.runId;
    if (!targetRunId || !props.open) return;
    const seq = ++refreshSeq;
    if (!silent) setLoading(true);
    setErrorMsg("");
    try {
      const res = await api.guestSharesList(targetRunId);
      if (seq !== refreshSeq || props.runId !== targetRunId || !props.open) return;
      setShares(res.shares ?? []);
      setPending((res.pending_messages ?? []).filter((m) => m.status === "pending" || !m.status));
    } catch (err) {
      if (seq !== refreshSeq || props.runId !== targetRunId || !props.open) return;
      if (!silent) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load guest shares");
      }
    } finally {
      if (!silent && seq === refreshSeq) setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (!props.runId || creating()) return;
    setCreating(true);
    setErrorMsg("");
    try {
      const res = await api.guestShareCreate(
        props.runId,
        label().trim() || props.runTitle || "Guest session",
        allowMessages(),
      );
      if (res.ok && res.token) {
        const fullUrl = buildGuestUrl(res.token, res.url_path);
        const copied = await copyText(fullUrl);
        setCopiedToken(res.token);
        setLabel("");
        props.onToast?.(copied ? "Guest share link created & copied" : "Guest share link created");
        await refresh(true);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not create guest share link");
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (token: string) => {
    setRevokingToken(token);
    try {
      await api.guestShareRevoke(token);
      props.onToast?.("Guest share link revoked");
      await refresh(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to revoke share link");
    } finally {
      setRevokingToken("");
    }
  };

  const handleCopy = async (token: string) => {
    const ok = await copyText(buildGuestUrl(token));
    if (ok) {
      setCopiedToken(token);
      props.onToast?.("Copied guest share URL");
      if (copyResetTimer !== undefined) window.clearTimeout(copyResetTimer);
      copyResetTimer = window.setTimeout(() => {
        copyResetTimer = undefined;
        setCopiedToken((prev) => (prev === token ? "" : prev));
      }, 2000);
    }
  };

  const handleDecide = async (mid: number, approve: boolean) => {
    setBusyMsgId(mid);
    try {
      await api.guestMessageDecide(mid, approve);
      props.onToast?.(approve ? "Guest message approved & sent to thread" : "Guest message denied");
      await refresh(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to process guest message");
    } finally {
      setBusyMsgId(null);
    }
  };

  createEffect(
    () => [props.open, props.runId] as const,
    ([isOpen, rid]) => {
      if (!isOpen || !rid) return;
      let inFlight = false;
      const poll = () => {
        if (inFlight || (typeof document !== "undefined" && document.hidden)) return;
        inFlight = true;
        void refresh(true).finally(() => {
          inFlight = false;
        });
      };
      void refresh(false);
      const timer = window.setInterval(poll, 4000);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey);
      const cleanupTrap = attachModalFocusTrap(dialogRef);
      return () => {
        refreshSeq += 1;
        window.clearInterval(timer);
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
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          ref={(el) => (dialogRef = el)}
          class="glass-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={t("nav.guestShare", "Share Guest Link")}
          onMouseDown={(e) => e.stopPropagation()}
          style="width:min(660px,94vw);max-height:84vh;border-radius:12px;display:flex;flex-direction:column;overflow:hidden;"
        >
          <div
            class="proj-modal-head"
            style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:10px;"
          >
            <div style="display:flex;align-items:center;gap:8px;">
              <IconGlobe size={15} />
              <strong style="font-size:14px;color:var(--text);">
                {t("nav.guestShare", "Share Live Guest Thread")}
              </strong>
              <Show when={props.runTitle}>
                <span style="font-size:11.5px;color:var(--text-muted);max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  · {props.runTitle}
                </span>
              </Show>
            </div>
            <button
              type="button"
              class="icon-btn"
              title="Close (Esc)"
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </div>

          <div style="flex:1;min-height:0;overflow-y:auto;padding:16px 18px;display:flex;flex-direction:column;gap:16px;">
            <Show when={errorMsg()}>
              <div style="padding:9px 11px;border-radius:8px;border:1px solid var(--err);color:var(--err);font-size:12px;">
                {errorMsg()}
              </div>
            </Show>

            {/* Create new link */}
            <div style="padding:13px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:10px;">
              <strong style="font-size:12.5px;color:var(--text);">Create Guest Share Link</strong>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <input
                  class="settings-input"
                  style="flex:1;min-width:190px;"
                  placeholder="Optional label (e.g. Design review with Alex)"
                  value={label()}
                  onInput={(e) => setLabel(e.currentTarget.value)}
                />
                <button
                  type="button"
                  class="mini-btn"
                  disabled={creating()}
                  style="background:var(--accent);color:var(--accent-fg, #0b0d12);border-color:transparent;font-weight:600;padding:0 14px;height:32px;"
                  onClick={() => void handleCreate()}
                >
                  {creating() ? "Creating…" : "Create & Copy Link"}
                </button>
              </div>
              <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:var(--text-soft);cursor:pointer;">
                <span>Allow guests to submit moderated follow-up messages (requires your approval)</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={allowMessages() ? "true" : "false"}
                  class={`toggle-switch sm ${allowMessages() ? "on" : ""}`}
                  onClick={() => setAllowMessages((v) => !v)}
                >
                  <span class="toggle-thumb" />
                </button>
              </label>
            </div>

            {/* Active Share Links */}
            <div style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;align-items:center;justify-content:space-between;">
                <span class="menu-section-label" style="margin:0;">
                  Active Links ({shares().length})
                </span>
                <Show when={loading()}>
                  <span style="font-size:11px;color:var(--text-muted);">Loading…</span>
                </Show>
              </div>

              <Show
                when={shares().length > 0}
                fallback={
                  <div style="padding:12px;border-radius:9px;border:1px dashed var(--border-strong);color:var(--text-muted);font-size:12px;text-align:center;">
                    No active guest links for this thread yet.
                  </div>
                }
              >
                <div style="display:flex;flex-direction:column;gap:8px;">
                  <For each={shares()}>
                    {(share) => {
                      const shareUrl = () => buildGuestUrl(share.token);
                      return (
                        <div style="padding:10px 12px;border-radius:9px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:6px;">
                          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                            <div style="display:flex;align-items:center;gap:8px;">
                              <strong style="font-size:12.5px;color:var(--text);">
                                {share.label || "Guest Link"}
                              </strong>
                              <span
                                class="status-pill"
                                style="background:var(--surface-2);border-color:var(--border);color:var(--text-soft);font-size:10px;"
                              >
                                {share.allow_messages ? "Moderated chat" : "View-only"}
                              </span>
                            </div>
                            <span style="font-size:10.5px;color:var(--text-muted);font-family:var(--mono);">
                              {formatTimePref(share.created_at, { includeDate: true })}
                            </span>
                          </div>

                          <div style="display:flex;align-items:center;gap:6px;">
                            <input
                              class="settings-input"
                              readonly
                              style="flex:1;height:28px;font-family:var(--mono);font-size:11px;color:var(--text-soft);"
                              value={shareUrl()}
                              onClick={(e) => e.currentTarget.select()}
                            />
                            <button
                              type="button"
                              class="mini-btn"
                              onClick={() => void handleCopy(share.token)}
                            >
                              {copiedToken() === share.token ? (
                                <>
                                  <IconCheck size={11} /> {t("common.copied", "Copied")}
                                </>
                              ) : (
                                t("common.copy", "Copy")
                              )}
                            </button>
                            <button
                              type="button"
                              class="mini-btn"
                              style="color:var(--err);border-color:rgba(251,113,133,0.35);"
                              disabled={revokingToken() === share.token}
                              onClick={() => void handleRevoke(share.token)}
                            >
                              {revokingToken() === share.token ? "Revoking…" : "Revoke"}
                            </button>
                          </div>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </div>

            {/* Live Pending Guest Messages Queue */}
            <div style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;align-items:center;justify-content:space-between;">
                <span class="menu-section-label" style="margin:0;">
                  Pending Guest Messages ({pending().length})
                </span>
                <span style="font-size:11px;color:var(--text-muted);">Live queue</span>
              </div>

              <Show
                when={pending().length > 0}
                fallback={
                  <div style="padding:12px;border-radius:9px;border:1px dashed var(--border);color:var(--text-muted);font-size:12px;text-align:center;">
                    No guest messages awaiting approval.
                  </div>
                }
              >
                <div style="display:flex;flex-direction:column;gap:8px;">
                  <For each={pending()}>
                    {(msg) => (
                      <div style="padding:11px 12px;border-radius:9px;border:1px solid var(--warn-border);background:var(--warn-soft);display:flex;flex-direction:column;gap:8px;">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                          <strong style="font-size:12px;color:var(--text);">
                            {msg.guest_name || "Guest"}
                          </strong>
                          <span style="font-size:10.5px;color:var(--text-muted);font-family:var(--mono);">
                            {formatTimePref(msg.created_at, { includeSeconds: true })}
                          </span>
                        </div>
                        <div style="font-size:12.5px;color:var(--text);white-space:pre-wrap;">
                          {msg.text}
                        </div>
                        <div style="display:flex;justify-content:flex-end;gap:6px;">
                          <button
                            type="button"
                            class="mini-btn"
                            style="color:var(--err);border-color:rgba(251,113,133,0.35);"
                            disabled={busyMsgId() === msg.id}
                            onClick={() => void handleDecide(msg.id, false)}
                          >
                            {t("guest.deny", "Deny")}
                          </button>
                          <button
                            type="button"
                            class="mini-btn"
                            style="background:var(--ok);color:#06120c;border-color:transparent;font-weight:600;"
                            disabled={busyMsgId() === msg.id}
                            onClick={() => void handleDecide(msg.id, true)}
                          >
                            {t("guest.approve", "Approve & Send")}
                          </button>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}

export interface GuestThreadPageProps {
  token: string;
}

const GUEST_NAME_KEY = "duet.guestName.v1";

function loadGuestName(): string {
  try {
    return localStorage.getItem(GUEST_NAME_KEY) || "";
  } catch {
    return "";
  }
}

export function GuestThreadPage(props: GuestThreadPageProps) {
  if (typeof window !== "undefined" && !getApiTarget()) {
    const relayMatch = /^\/m\/([^/]+)(?:\/|$)/.exec(window.location.pathname || "");
    if (relayMatch?.[1]) {
      const machineId = relayMatch[1];
      setApiTarget({
        id: machineId,
        name: machineId,
        url: `${window.location.origin}/m/${machineId}`,
        token: "",
      });
    }
  }

  const [detail, setDetail] = createSignal<RunDetailResponse | null>(null);
  const [allowMessages, setAllowMessages] = createSignal(false);
  const [revoked, setRevoked] = createSignal(false);
  const [loading, setLoading] = createSignal(true);
  const [errorMsg, setErrorMsg] = createSignal("");
  const [guestName, setGuestName] = createSignal(loadGuestName());
  const [msgDraft, setMsgDraft] = createSignal("");
  const [sending, setSending] = createSignal(false);
  const [sentFeedback, setSentFeedback] = createSignal("");

  let lastSnapshotJson = "";

  const clearGuestTokenStorage = () => {
    try {
      sessionStorage.removeItem("duet.guest.token");
    } catch {
      // ignore storage errors
    }
  };

  const exitGuestView = () => {
    clearGuestTokenStorage();
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("guest");
      if (url.hash && /(?:^|[#&])guest=/.test(url.hash)) {
        url.hash = "";
      }
      window.location.replace(url.toString());
    } catch {
      window.location.href = "/";
    }
  };

  const pollState = async (initial = false) => {
    if (!props.token) {
      clearGuestTokenStorage();
      setRevoked(true);
      setLoading(false);
      return;
    }
    if (initial) setLoading(true);
    try {
      const res = await api.guestState(props.token);
      if (res.revoked || !res.ok || !res.detail) {
        lastSnapshotJson = "";
        clearGuestTokenStorage();
        setRevoked(true);
        setDetail(null);
        setErrorMsg(res.error || "");
      } else {
        setRevoked(false);
        const snap = JSON.stringify(res.detail);
        if (snap !== lastSnapshotJson) {
          lastSnapshotJson = snap;
          setDetail(res.detail);
        }
        setAllowMessages(Boolean(res.allow_messages));
        setErrorMsg("");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to load shared thread";
      if (/404|revoked|ended|invalid/i.test(msg)) {
        lastSnapshotJson = "";
        clearGuestTokenStorage();
        setRevoked(true);
      } else {
        setErrorMsg(msg);
      }
    } finally {
      if (initial) setLoading(false);
    }
  };

  const handleSubmitMessage = async (e: Event) => {
    e.preventDefault();
    const text = msgDraft().trim();
    const name = guestName().trim() || "Guest";
    if (!text || sending() || revoked()) return;
    setSending(true);
    setSentFeedback("");
    try {
      try {
        localStorage.setItem(GUEST_NAME_KEY, name);
      } catch {
        // ignore
      }
      const res = await api.guestMessagePost(props.token, name, text);
      if (res.ok) {
        setMsgDraft("");
        setSentFeedback("Sent for host approval — your message will appear once approved.");
      } else {
        setSentFeedback("Could not submit message.");
      }
    } catch (err) {
      setSentFeedback(err instanceof Error ? err.message : "Failed to submit message");
    } finally {
      setSending(false);
    }
  };

  createEffect(
    () => props.token,
    () => {
      lastSnapshotJson = "";
      let inFlight = false;
      const tick = () => {
        if (revoked() || inFlight || (typeof document !== "undefined" && document.hidden)) return;
        inFlight = true;
        void pollState(false).finally(() => {
          inFlight = false;
        });
      };
      void pollState(true);
      const timer = window.setInterval(tick, 3000);
      return () => window.clearInterval(timer);
    },
  );

  return (
    <div style="height:100vh;width:100vw;background:var(--canvas);color:var(--text);display:flex;flex-direction:column;overflow:hidden;">
      {/* Top Bar */}
      <header style="padding:12px 20px;border-bottom:1px solid var(--border);background:var(--surface);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-shrink:0;">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <IconGlobe size={16} />
          <strong style="font-size:14px;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            {detail()?.run?.title || detail()?.run?.workspace || "Duet Guest Thread"}
          </strong>
          <Show when={detail()?.run?.status}>
            <span
              class="status-pill"
              style="background:var(--surface-2);border-color:var(--border);color:var(--accent);"
            >
              {detail()!.run.status}
            </span>
          </Show>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <Show when={!revoked() && detail()}>
            <span
              class="status-pill"
              style="background:rgba(52,211,153,0.12);border-color:rgba(52,211,153,0.3);color:var(--ok);"
            >
              ● Live Guest View
            </span>
          </Show>
          <button
            type="button"
            class="mini-btn"
            onClick={exitGuestView}
            title="Clear guest session and exit Guest View"
          >
            Exit Guest View
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main style="flex:1;min-height:0;overflow-y:auto;padding:24px 20px;">
        <div style="max-width:820px;margin:0 auto;display:flex;flex-direction:column;gap:16px;">
          <Show when={loading()}>
            <div style="padding:48px 20px;text-align:center;color:var(--text-muted);font-size:13px;">
              {t("common.loading", "Loading shared thread…")}
            </div>
          </Show>

          <Show when={!loading() && revoked()}>
            <div style="margin:48px auto;max-width:440px;padding:28px 24px;border-radius:12px;border:1px solid var(--border-strong);background:var(--surface);text-align:center;display:flex;flex-direction:column;gap:12px;align-items:center;">
              <strong style="font-size:16px;color:var(--text);">
                {t("guest.ended", "This link has ended")}
              </strong>
              <p style="margin:0;font-size:12.5px;color:var(--text-muted);line-height:1.5;">
                The host has revoked this guest share link or it is no longer available. Ask the host for a new link if you still need access.
              </p>
              <button
                type="button"
                class="mini-btn"
                onClick={exitGuestView}
                style="margin-top:4px;padding:0 14px;height:30px;"
              >
                Exit Guest View
              </button>
            </div>
          </Show>

          <Show when={!loading() && !revoked() && errorMsg()}>
            <div style="padding:12px 14px;border-radius:9px;border:1px solid var(--err);color:var(--err);font-size:12.5px;">
              {errorMsg()}
            </div>
          </Show>

          <Show when={!loading() && !revoked() && detail()}>
            {(d) => (
              <>
                {/* Initial Thread Prompt */}
                <Show when={d().run.prompt}>
                  <div style="padding:14px 16px;border-radius:10px;border:1px solid var(--focus-border);background:var(--accent-soft);">
                    <div style="font-size:11px;color:var(--accent);font-weight:600;margin-bottom:5px;">
                      Prompt · {d().run.workspace}
                    </div>
                    <div style="font-size:13.5px;color:var(--text);white-space:pre-wrap;line-height:1.55;">
                      {d().run.prompt}
                    </div>
                  </div>
                </Show>

                {/* Steps */}
                <For each={d().steps ?? []} keyed={(s) => s.step_id}>
                  {(step) => {
                    const stepEvents = () =>
                      (d().events ?? []).filter((ev) => ev.step_id === step().step_id);
                    return (
                      <article style="padding:14px 16px;border-radius:10px;border:1px solid var(--border);background:var(--surface);display:flex;flex-direction:column;gap:10px;">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                          <div style="display:flex;align-items:center;gap:8px;">
                            <Show when={step().provider}>
                              <ProviderIcon provider={step().provider} size={14} />
                            </Show>
                            <strong style="font-size:13px;color:var(--text);">
                              {step().title || step().step_id}
                            </strong>
                            <Show when={step().model}>
                              <span style="font-family:var(--mono);font-size:11px;color:var(--text-muted);">
                                {step().model}
                              </span>
                            </Show>
                          </div>
                          <span
                            class="status-pill"
                            style="background:var(--surface-2);border-color:var(--border);color:var(--text-soft);"
                          >
                            {step().status}
                          </span>
                        </div>

                        <Show when={step().prompt && step().prompt !== d().run.prompt}>
                          <div style="padding:9px 11px;border-radius:8px;background:var(--surface-elevated);font-size:12.5px;color:var(--text-soft);white-space:pre-wrap;">
                            {step().prompt}
                          </div>
                        </Show>

                        <Show when={step().output}>
                          <div class="md-prose" style="font-size:13px;color:var(--text);line-height:1.6;">
                            <RichText text={step().output} />
                          </div>
                        </Show>

                        <Show when={step().error}>
                          <div style="padding:8px 10px;border-radius:7px;background:rgba(251,113,133,0.1);color:var(--err);font-size:12px;font-family:var(--mono);">
                            {step().error}
                          </div>
                        </Show>

                        <Show when={stepEvents().length > 0}>
                          <details style="font-size:11.5px;color:var(--text-muted);">
                            <summary style="cursor:pointer;">
                              Activity log ({stepEvents().length} event{stepEvents().length === 1 ? "" : "s"})
                            </summary>
                            <div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;max-height:180px;overflow-y:auto;font-family:var(--mono);font-size:11px;padding:8px;border-radius:7px;background:var(--canvas);">
                              <For each={stepEvents().slice(-40)} keyed={(ev) => ev.id}>
                                {(ev) => (
                                  <div style="color:var(--text-soft);white-space:pre-wrap;">
                                    <span style="color:var(--text-dim);">[{ev().kind}]</span> {ev().text}
                                  </div>
                                )}
                              </For>
                            </div>
                          </details>
                        </Show>
                      </article>
                    );
                  }}
                </For>
              </>
            )}
          </Show>
        </div>
      </main>

      {/* Moderated Guest Message Composer */}
      <Show when={!loading() && !revoked() && detail() && allowMessages()}>
        <footer style="border-top:1px solid var(--border);background:var(--surface);padding:12px 20px;flex-shrink:0;">
          <form
            onSubmit={(e) => void handleSubmitMessage(e)}
            style="max-width:820px;margin:0 auto;display:flex;flex-direction:column;gap:8px;"
          >
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <input
                class="settings-input"
                style="width:180px;"
                placeholder="Your name"
                value={guestName()}
                onInput={(e) => setGuestName(e.currentTarget.value)}
              />
              <input
                class="settings-input"
                style="flex:1;min-width:220px;"
                placeholder="Write a message for the host to approve & send…"
                value={msgDraft()}
                onInput={(e) => setMsgDraft(e.currentTarget.value)}
              />
              <button
                type="submit"
                class="mini-btn"
                disabled={sending() || !msgDraft().trim()}
                style="background:var(--accent);color:var(--accent-fg, #0b0d12);border-color:transparent;font-weight:600;height:32px;padding:0 14px;"
              >
                {sending() ? "Sending…" : t("guest.send", "Send for Approval")}
              </button>
            </div>
            <Show when={sentFeedback()}>
              <div style="font-size:11.5px;color:var(--ok);">{sentFeedback()}</div>
            </Show>
          </form>
        </footer>
      </Show>
    </div>
  );
}
