import QRCode from "qrcode";
import { For, Show, createEffect, createSignal } from "solid-js";
import { api } from "./api";
import { IconCheck, IconGlobe, IconRefresh, IconSmartphone } from "./icons";
import type { ActivePairingCode, ConnectStatusResponse } from "./types";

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
  const [status, setStatus] = createSignal<ConnectStatusResponse | null>(null);
  const [pairing, setPairing] = createSignal<ActivePairingCode | null>(null);
  const [qrSvg, setQrSvg] = createSignal("");
  const [loading, setLoading] = createSignal(false);
  const [publicUrlInput, setPublicUrlInput] = createSignal("");
  const [savingUrl, setSavingUrl] = createSignal(false);
  const [copiedCode, setCopiedCode] = createSignal(false);
  const [errorMsg, setErrorMsg] = createSignal("");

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
      const res = await api.connectStatus();
      setStatus(res);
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
      // Regenerate QR so it includes the new tunnel URL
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

  const revokeDevice = async (id: string, name: string) => {
    try {
      await api.connectRevokeDevice(id);
      props.onToast?.(`Revoked ${name}`);
      void refresh(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to revoke device");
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
      // ignore clipboard errors
    }
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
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
              <span>Duet Connect — Phone &amp; Live Sync</span>
              <Show when={status()?.tailscale_online}>
                <span class="connect-ts-pill">
                  <span class="t-dot ok" />
                  Tailscale Ready
                </span>
              </Show>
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

          <div class="connect-body">
            {/* Left column: QR Code + Pairing Code */}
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
                  Scan with the native Duet phone app (Expo) — valid 10 min, single-use
                </span>
              </div>
            </div>

            {/* Right column: Endpoints + Tunnel + Paired Devices */}
            <div class="connect-info-col">
              <div class="connect-section">
                <div class="connect-sec-label">Reachable Addresses</div>
                <div class="connect-endpoints">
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

              <div class="connect-section">
                <div class="connect-sec-label">
                  <IconGlobe size={11} /> Optional Tunnel / Public URL
                </div>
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
                        No paired phones yet. Run <code>just mobile</code> to launch the native app on iOS or Android,
                        then scan the QR code.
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
