import QRCode from "qrcode";
import { For, Show, createEffect, createSignal } from "solid-js";
import { api } from "./api";
import { IconCheck, IconGlobe, IconRefresh, IconSmartphone, IconTerminal } from "./icons";
import type { ActivePairingCode, ConnectStatusResponse, LinkedRemoteHost } from "./types";

export interface ConnectModalProps {
  open: boolean;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

function formatSeenAgo(ms: number): string {
  if (!ms || ms <= 0) return "never";
  const diff = Math.max(0, Date.now() - ms);
  const secs = Math.floor(diff / 1000);
  if (secs < 45) return "active now";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function ConnectModal(props: ConnectModalProps) {
  const [tab, setTab] = createSignal<"phone" | "remotes">("phone");
  const [status, setStatus] = createSignal<ConnectStatusResponse | null>(null);
  const [pairing, setPairing] = createSignal<ActivePairingCode | null>(null);
  const [qrSvg, setQrSvg] = createSignal("");
  const [loading, setLoading] = createSignal(false);
  const [publicUrlInput, setPublicUrlInput] = createSignal("");
  const [savingUrl, setSavingUrl] = createSignal(false);
  const [tsBusy, setTsBusy] = createSignal<string>("");
  const [copiedCode, setCopiedCode] = createSignal(false);
  const [errorMsg, setErrorMsg] = createSignal("");
  const [okMsg, setOkMsg] = createSignal("");

  // Linked Remote Duet Machines (Desktop-to-Desktop / VPS)
  const [remotes, setRemotes] = createSignal<LinkedRemoteHost[]>([]);
  const [remoteUrl, setRemoteUrl] = createSignal("");
  const [remoteCode, setRemoteCode] = createSignal("");
  const [remoteName, setRemoteName] = createSignal("");
  const [pairingRemote, setPairingRemote] = createSignal(false);
  const [launchHostId, setLaunchHostId] = createSignal<string | null>(null);
  const [launchPrompt, setLaunchPrompt] = createSignal("");
  const [launching, setLaunching] = createSignal(false);

  const renderQr = async (payload: string) => {
    if (!payload) {
      setQrSvg("");
      return;
    }
    try {
      const svg = await QRCode.toString(payload, {
        type: "svg",
        margin: 1,
        errorCorrectionLevel: "M",
        color: {
          dark: "#0b0d12",
          light: "#ffffff",
        },
      });
      setQrSvg(svg);
    } catch {
      setQrSvg("");
    }
  };

  const refresh = async (ensureCode = true) => {
    setLoading(true);
    setErrorMsg("");
    try {
      const [res, linked] = await Promise.all([
        api.connectStatus(),
        api.connectRemotesList().catch(() => [] as LinkedRemoteHost[]),
      ]);
      setStatus(res);
      setRemotes(linked);
      setPublicUrlInput(res.public_url || "");
      if (res.pairing?.code && res.pairing.expires_at > Date.now() + 15_000) {
        setPairing(res.pairing);
        void renderQr(res.pairing.qr_payload);
      } else if (ensureCode) {
        const fresh = await api.connectPair();
        setPairing(fresh);
        void renderQr(fresh.qr_payload);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load Connect status");
    } finally {
      setLoading(false);
    }
  };

  const regenerateCode = async () => {
    setErrorMsg("");
    try {
      const fresh = await api.connectPair();
      setPairing(fresh);
      void renderQr(fresh.qr_payload);
      props.onToast?.("Generated a fresh pairing code");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to generate pairing code");
    }
  };

  const savePublicUrl = async () => {
    setSavingUrl(true);
    setErrorMsg("");
    try {
      const res = await api.connectSetPublicUrl(publicUrlInput().trim());
      setStatus(res);
      const fresh = await api.connectPair();
      setPairing(fresh);
      void renderQr(fresh.qr_payload);
      props.onToast?.("Updated tunnel URL");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed saving tunnel URL");
    } finally {
      setSavingUrl(false);
    }
  };

  const handleTailscaleServe = async (mode: "serve" | "funnel" | "off") => {
    setTsBusy(mode);
    setErrorMsg("");
    setOkMsg("");
    try {
      const res = await api.connectTailscaleServe(mode);
      if (res.status) {
        setStatus(res.status);
        setPublicUrlInput(res.status.public_url || "");
      }
      const fresh = await api.connectPair();
      setPairing(fresh);
      void renderQr(fresh.qr_payload);
      setOkMsg(
        mode === "off"
          ? "Disabled Tailscale HTTPS Serve."
          : `Tailscale ${mode === "funnel" ? "Public Funnel" : "HTTPS Serve"} active${res.url ? ` at ${res.url}` : ""}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Tailscale serve failed");
    } finally {
      setTsBusy("");
    }
  };

  const revokeDevice = async (id: string, name: string) => {
    try {
      await api.connectRevokeDevice(id);
      props.onToast?.(`Revoked ${name}`);
      void refresh(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to revoke device");
    }
  };

  const handlePairRemote = async () => {
    if (!remoteUrl().trim() || !remoteCode().trim()) return;
    setPairingRemote(true);
    setErrorMsg("");
    setOkMsg("");
    try {
      const res = await api.connectRemotesPair({
        url: remoteUrl().trim(),
        code: remoteCode().trim(),
        name: remoteName().trim(),
      });
      if (!res.ok) {
        setErrorMsg(res.error || "Remote pairing failed");
        return;
      }
      setRemoteUrl("");
      setRemoteCode("");
      setRemoteName("");
      setOkMsg(`Linked machine "${res.host.name}" (${res.host.url}).`);
      void refresh(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Remote pairing failed");
    } finally {
      setPairingRemote(false);
    }
  };

  const handleDeleteRemote = async (id: string, name: string) => {
    try {
      await api.connectRemotesDelete(id);
      props.onToast?.(`Unlinked ${name}`);
      void refresh(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed unlinking machine");
    }
  };

  const handleLaunchRemote = async (hostId: string) => {
    if (!launchPrompt().trim() || launching()) return;
    setLaunching(true);
    setErrorMsg("");
    setOkMsg("");
    try {
      const res = await api.connectRemotesLaunch(hostId, {
        prompt: launchPrompt().trim(),
      });
      if (!res.ok) {
        setErrorMsg(res.error || "Remote launch failed");
        return;
      }
      setLaunchPrompt("");
      setLaunchHostId(null);
      setOkMsg(`Launched thread ${res.remote_run_id} on ${res.remote_url}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Remote launch failed");
    } finally {
      setLaunching(false);
    }
  };

  const copyCode = async () => {
    const code = pairing()?.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore
    }
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setOkMsg("");
      setErrorMsg("");
      void refresh(true);
    },
  );

  return (
    <Show when={props.open}>
      <div
        class="modal-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
      >
        <div class="connect-modal" role="dialog" aria-modal="true" aria-label="Duet Connect & Phone Sync">
          <div class="import-head">
            <div class="import-head-title">
              <IconSmartphone size={15} class="import-head-ico" />
              <span>Duet Connect</span>
              <Show when={status()?.tailscale_online}>
                <span class="connect-ts-pill">
                  <span class="t-dot ok" />
                  Tailscale Ready
                </span>
              </Show>
            </div>
            <div class="import-cat-tabs">
              <button
                type="button"
                class={`import-cat-btn ${tab() === "phone" ? "active" : ""}`}
                onClick={() => setTab("phone")}
              >
                Phone &amp; QR <span>{status()?.devices?.length ?? 0}</span>
              </button>
              <button
                type="button"
                class={`import-cat-btn ${tab() === "remotes" ? "active" : ""}`}
                onClick={() => setTab("remotes")}
              >
                Linked Machines <span>{remotes().length}</span>
              </button>
            </div>
            <div class="import-head-actions">
              <button
                type="button"
                class="icon-btn"
                title="Refresh network & devices"
                disabled={loading()}
                onClick={() => void refresh(false)}
              >
                <IconRefresh size={13} />
              </button>
              <button type="button" class="icon-btn" title="Close (Esc)" onClick={() => props.onClose()}>
                ×
              </button>
            </div>
          </div>

          <Show when={errorMsg()}>
            <div class="import-banner error">{errorMsg()}</div>
          </Show>
          <Show when={okMsg()}>
            <div class="import-banner ok">{okMsg()}</div>
          </Show>

          {/* Tab 1: Phone QR Pairing + Tailscale Serve + Devices */}
          <Show when={tab() === "phone"}>
            <div class="connect-body">
              <div class="connect-qr-col">
                <div class="connect-qr-frame">
                  <Show
                    when={qrSvg()}
                    fallback={<div class="connect-qr-placeholder">{loading() ? "Generating…" : "No QR"}</div>}
                  >
                    <div class="connect-qr-svg" innerHTML={qrSvg()} />
                  </Show>
                </div>
                <div class="connect-code-box">
                  <span class="connect-code-label">One-time pairing code</span>
                  <div class="connect-code-row">
                    <code class="connect-code-val">{pairing()?.code || "----"}</code>
                    <button type="button" class="mini-btn" onClick={() => void copyCode()}>
                      <Show when={copiedCode()} fallback={"Copy"}>
                        <IconCheck size={11} /> Copied
                      </Show>
                    </button>
                    <button type="button" class="mini-btn" onClick={() => void regenerateCode()}>
                      New
                    </button>
                  </div>
                  <span class="connect-code-hint">
                    Scan with Duet Mobile (Expo) — valid 10 min, single-use
                  </span>
                </div>
              </div>

              <div class="connect-info-col">
                <div class="connect-section">
                  <div class="connect-sec-label">Reachable Addresses</div>
                  <div class="connect-endpoints">
                    <Show when={status()?.public_url}>
                      <div class="connect-ep-row">
                        <span class="import-pill done">HTTPS</span>
                        <code>{status()?.public_url}</code>
                      </div>
                    </Show>
                    <Show when={status()?.tailscale_ip}>
                      <div class="connect-ep-row">
                        <span class="import-pill resume">Tailscale</span>
                        <code>
                          http://{status()?.tailscale_ip}:{status()?.port}
                        </code>
                      </div>
                    </Show>
                    <Show when={status()?.tailscale_dns}>
                      <div class="connect-ep-row">
                        <span class="import-pill scope">MagicDNS</span>
                        <code>
                          http://{status()?.tailscale_dns}:{status()?.port}
                        </code>
                      </div>
                    </Show>
                    <Show when={status()?.lan_ip}>
                      <div class="connect-ep-row">
                        <span class="import-pill scope">Wi-Fi LAN</span>
                        <code>
                          http://{status()?.lan_ip}:{status()?.port}
                        </code>
                      </div>
                    </Show>
                  </div>
                </div>

                {/* One-click Tailscale Serve / Funnel HTTPS */}
                <Show when={status()?.tailscale_online}>
                  <div class="connect-section">
                    <div class="connect-sec-label">
                      <IconGlobe size={11} /> Tailscale HTTPS Relay
                    </div>
                    <div class="connect-ts-actions">
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={!!tsBusy()}
                        onClick={() => void handleTailscaleServe("serve")}
                      >
                        {tsBusy() === "serve" ? "Enabling…" : "Enable Tailscale HTTPS"}
                      </button>
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={!!tsBusy()}
                        onClick={() => void handleTailscaleServe("funnel")}
                      >
                        {tsBusy() === "funnel" ? "Enabling…" : "Public Funnel"}
                      </button>
                      <Show when={status()?.public_url}>
                        <button
                          type="button"
                          class="mini-btn danger"
                          disabled={!!tsBusy()}
                          onClick={() => void handleTailscaleServe("off")}
                        >
                          {tsBusy() === "off" ? "…" : "Off"}
                        </button>
                      </Show>
                    </div>
                  </div>
                </Show>

                <div class="connect-section">
                  <div class="connect-sec-label">Custom Tunnel / Public URL</div>
                  <form
                    class="connect-url-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void savePublicUrl();
                    }}
                  >
                    <input
                      type="url"
                      class="import-input"
                      placeholder="https://arch-desktop.tail.ts.net (optional)"
                      value={publicUrlInput()}
                      onInput={(e) => setPublicUrlInput(e.currentTarget.value)}
                    />
                    <button type="submit" class="mini-btn" disabled={savingUrl()}>
                      {savingUrl() ? "…" : "Save"}
                    </button>
                  </form>
                </div>

                <div class="connect-section">
                  <div class="connect-sec-label">
                    Paired Devices ({status()?.devices?.length ?? 0})
                  </div>
                  <div class="connect-devices-list">
                    <Show
                      when={(status()?.devices?.length ?? 0) > 0}
                      fallback={
                        <div class="connect-dev-empty">
                          No paired phones yet. Run <code>deck run mobile</code> to launch the native app on iOS or
                          Android, then scan the QR code.
                        </div>
                      }
                    >
                      <For each={status()?.devices ?? []} keyed={(d) => d.id}>
                        {(dev) => (
                          <div class="connect-dev-row">
                            <IconSmartphone size={13} class="import-row-ico" />
                            <div class="connect-dev-copy">
                              <span class="connect-dev-name">{dev().name}</span>
                              <span class="connect-dev-meta">
                                {dev().platform} · {formatSeenAgo(dev().last_seen_at)}
                                {dev().last_ip ? ` · ${dev().last_ip}` : ""}
                              </span>
                            </div>
                            <button
                              type="button"
                              class="mini-btn danger"
                              onClick={() => void revokeDevice(dev().id, dev().name)}
                            >
                              Revoke
                            </button>
                          </div>
                        )}
                      </For>
                    </Show>
                  </div>
                </div>
              </div>
            </div>
          </Show>

          {/* Tab 2: Desktop-to-Desktop / VPS Linked Machines */}
          <Show when={tab() === "remotes"}>
            <div class="import-body">
              <form
                class="connect-remote-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handlePairRemote();
                }}
              >
                <input
                  type="url"
                  class="import-input"
                  placeholder="Remote duet URL (e.g. http://100.x.y.z:4321)"
                  value={remoteUrl()}
                  onInput={(e) => setRemoteUrl(e.currentTarget.value)}
                />
                <input
                  type="text"
                  class="import-input"
                  style="max-width:130px;font-family:var(--mono);"
                  placeholder="XXXX-XXXX"
                  value={remoteCode()}
                  onInput={(e) => setRemoteCode(e.currentTarget.value.toUpperCase())}
                />
                <input
                  type="text"
                  class="import-input"
                  style="max-width:130px;"
                  placeholder="Name (optional)"
                  value={remoteName()}
                  onInput={(e) => setRemoteName(e.currentTarget.value)}
                />
                <button
                  type="submit"
                  class="primary-btn import-apply-btn"
                  disabled={pairingRemote() || !remoteUrl().trim() || !remoteCode().trim()}
                >
                  {pairingRemote() ? "Linking…" : "Link Host"}
                </button>
              </form>

              <div class="import-list">
                <Show
                  when={remotes().length > 0}
                  fallback={
                    <div class="import-empty">
                      No remote machines linked yet.
                      <div class="import-empty-sub">
                        Run <code>duet serve</code> on a VPS or second computer, grab its pairing code, and link it
                        above to launch or hand off threads across machines.
                      </div>
                    </div>
                  }
                >
                  <For each={remotes()} keyed={(r) => r.id}>
                    {(host) => (
                      <div class="connect-remote-item">
                        <div class="connect-dev-row">
                          <IconTerminal size={14} class="import-row-ico" />
                          <div class="connect-dev-copy">
                            <span class="connect-dev-name">{host().name}</span>
                            <span class="connect-dev-meta">{host().url}</span>
                          </div>
                          <button
                            type="button"
                            class="mini-btn"
                            onClick={() =>
                              setLaunchHostId((cur) => (cur === host().id ? null : host().id))
                            }
                          >
                            Launch Thread…
                          </button>
                          <button
                            type="button"
                            class="mini-btn danger"
                            onClick={() => void handleDeleteRemote(host().id, host().name)}
                          >
                            Unlink
                          </button>
                        </div>
                        <Show when={launchHostId() === host().id}>
                          <form
                            class="connect-remote-launch"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleLaunchRemote(host().id);
                            }}
                          >
                            <input
                              type="text"
                              class="import-input"
                              placeholder={`Prompt to launch on ${host().name}…`}
                              value={launchPrompt()}
                              onInput={(e) => setLaunchPrompt(e.currentTarget.value)}
                            />
                            <button
                              type="submit"
                              class="primary-btn import-apply-btn"
                              disabled={launching() || !launchPrompt().trim()}
                            >
                              {launching() ? "Sending…" : "Send ↵"}
                            </button>
                          </form>
                        </Show>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </div>
          </Show>

          <div class="import-foot">
            <span class="import-foot-note">
              Host: <strong>{status()?.host_name || "localhost"}</strong> · Non-localhost requests require paired Bearer
              token
            </span>
            <span class="spacer" />
            <button type="button" class="mini-btn" onClick={() => props.onClose()}>
              Done
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
}
