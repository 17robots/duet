export type TransportHealth = "unknown" | "up" | "down";

export interface ConnectionHealthSnapshot {
  sse: TransportHealth;
  http: TransportHealth;
  /** True when the host is reachable via SSE or HTTP (not Offline). */
  connected: boolean;
  /** True when the slim Offline banner should be shown. */
  offlineBannerVisible: boolean;
  /** True when authentication was rejected (401/403) and the user must re-pair. */
  authFailed: boolean;
  /** True only when the SSE transport itself is healthy (controls poll cadence). */
  sseHealthy: boolean;
  /** True if the caller should start the offline grace timer. */
  shouldStartGrace: boolean;
  /** True if the caller should cancel any pending offline grace timer. */
  shouldClearGrace: boolean;
  /** True if the caller should show the brief "Reconnected" HUD + haptic. */
  showReconnectedToast: boolean;
}

export interface ConnectionHealthOptions {
  /** Minimum ms between consecutive "Reconnected" toasts to prevent spam. */
  reconnectedToastCooldownMs?: number;
}

/**
 * Coordinates SSE stream health and HTTP poll health into a single calm UI state.
 *
 * Prevents the 3-5s "Reconnected" ping-pong loop where one failing transport
 * (e.g., SSE reconnecting) flips the UI offline while the other working transport
 * (e.g., /api/runs HTTP polling) immediately flips it back online.
 */
export class ConnectionHealthMachine {
  private sse: TransportHealth = "unknown";
  private http: TransportHealth = "unknown";
  private offline = false;
  private authFailed = false;
  private graceArmed = false;
  private lastToastAt = -Infinity;
  private readonly toastCooldownMs: number;

  constructor(opts?: ConnectionHealthOptions) {
    this.toastCooldownMs = opts?.reconnectedToastCooldownMs ?? 15_000;
  }

  reset(initialConnected = true): ConnectionHealthSnapshot {
    this.sse = "unknown";
    this.http = "unknown";
    this.offline = !initialConnected;
    this.authFailed = false;
    this.graceArmed = false;
    return this.snapshot(false, true, false);
  }

  get isConnected(): boolean {
    return !this.offline;
  }

  get isSseHealthy(): boolean {
    return this.sse === "up";
  }

  onSseUp(nowMs: number): ConnectionHealthSnapshot {
    this.sse = "up";
    this.authFailed = false;
    return this.transitionOnline(nowMs);
  }

  onHttpUp(nowMs: number): ConnectionHealthSnapshot {
    this.http = "up";
    this.authFailed = false;
    return this.transitionOnline(nowMs);
  }

  onSseDown(): ConnectionHealthSnapshot {
    this.sse = "down";
    // If HTTP polling is healthy, stay online calmly while SSE retries in the background.
    if (this.http === "up") {
      this.graceArmed = false;
      return this.snapshot(false, true, false);
    }
    if (this.offline) {
      return this.snapshot(false, false, false);
    }
    if (this.graceArmed) {
      return this.snapshot(false, false, false);
    }
    this.graceArmed = true;
    return this.snapshot(true, false, false);
  }

  onHttpDown(immediate = false): ConnectionHealthSnapshot {
    this.http = "down";
    // If SSE is actively delivering events/pings, stay online calmly.
    if (this.sse === "up") {
      this.graceArmed = false;
      return this.snapshot(false, true, false);
    }
    if (this.offline) {
      return this.snapshot(false, false, false);
    }
    if (immediate || this.sse === "down") {
      this.offline = true;
      this.graceArmed = false;
      return this.snapshot(false, true, false);
    }
    if (!this.graceArmed) {
      this.graceArmed = true;
      return this.snapshot(true, false, false);
    }
    return this.snapshot(false, false, false);
  }

  onGraceTimerElapsed(): ConnectionHealthSnapshot {
    this.graceArmed = false;
    // Double-check neither transport recovered before the grace timer fired.
    if (this.sse === "up" || this.http === "up") {
      return this.snapshot(false, false, false);
    }
    this.offline = true;
    return this.snapshot(false, false, false);
  }

  onAuthError(): ConnectionHealthSnapshot {
    this.sse = "down";
    this.http = "down";
    this.authFailed = true;
    this.offline = true;
    this.graceArmed = false;
    return this.snapshot(false, true, false);
  }

  private transitionOnline(nowMs: number): ConnectionHealthSnapshot {
    const wasOffline = this.offline;
    const hadGrace = this.graceArmed;
    this.offline = false;
    this.graceArmed = false;
    let showToast = false;
    if (wasOffline && nowMs - this.lastToastAt >= this.toastCooldownMs) {
      this.lastToastAt = nowMs;
      showToast = true;
    }
    return this.snapshot(false, hadGrace || wasOffline, showToast);
  }

  private snapshot(
    shouldStartGrace: boolean,
    shouldClearGrace: boolean,
    showReconnectedToast: boolean,
  ): ConnectionHealthSnapshot {
    return {
      sse: this.sse,
      http: this.http,
      connected: !this.offline,
      offlineBannerVisible: this.offline || this.authFailed,
      authFailed: this.authFailed,
      sseHealthy: this.sse === "up",
      shouldStartGrace,
      shouldClearGrace,
      showReconnectedToast,
    };
  }
}
