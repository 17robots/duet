import { describe, expect, test } from "bun:test";
import { ConnectionHealthMachine } from "./connectionState";

describe("ConnectionHealthMachine", () => {
  test("SSE dropping repeatedly while HTTP /api/runs succeeds never flips offline or spams Reconnected", () => {
    const m = new ConnectionHealthMachine({ reconnectedToastCooldownMs: 15_000 });
    let t = 1_000;

    // Initial bootstrap succeeds over HTTP
    let s = m.onHttpUp(t);
    expect(s.connected).toBe(true);
    expect(s.offlineBannerVisible).toBe(false);
    expect(s.showReconnectedToast).toBe(false);

    // Simulate 10 cycles of SSE failing every 4s while HTTP /api/runs keeps succeeding
    for (let i = 0; i < 10; i++) {
      t += 2_000;
      s = m.onSseDown();
      expect(s.connected).toBe(true);
      expect(s.offlineBannerVisible).toBe(false);
      expect(s.shouldStartGrace).toBe(false);
      expect(s.sseHealthy).toBe(false);

      t += 2_500;
      s = m.onHttpUp(t);
      expect(s.connected).toBe(true);
      expect(s.offlineBannerVisible).toBe(false);
      expect(s.showReconnectedToast).toBe(false);
    }

    // When SSE finally recovers, still no false Reconnected toast because app was never offline
    t += 1_000;
    s = m.onSseUp(t);
    expect(s.connected).toBe(true);
    expect(s.sseHealthy).toBe(true);
    expect(s.showReconnectedToast).toBe(false);
  });

  test("HTTP poll failing while SSE is up never flips offline or spams Reconnected", () => {
    const m = new ConnectionHealthMachine();
    let t = 1_000;

    m.onSseUp(t);
    t += 3_000;
    let s = m.onHttpDown(true);
    expect(s.connected).toBe(true);
    expect(s.offlineBannerVisible).toBe(false);
    expect(s.shouldStartGrace).toBe(false);

    t += 1_000;
    s = m.onSseUp(t);
    expect(s.connected).toBe(true);
    expect(s.showReconnectedToast).toBe(false);
  });

  test("Real outage (both transports down) shows Offline banner and fires exactly one Reconnected toast on recovery", () => {
    const m = new ConnectionHealthMachine({ reconnectedToastCooldownMs: 15_000 });
    let t = 1_000;

    m.onSseUp(t);
    m.onHttpUp(t);

    // SSE drops first (HTTP still unknown/up -> stays calm)
    t += 5_000;
    let s = m.onSseDown();
    expect(s.connected).toBe(true);
    expect(s.offlineBannerVisible).toBe(false);

    // HTTP also fails -> now both transports are down, go offline immediately
    t += 2_000;
    s = m.onHttpDown(true);
    expect(s.connected).toBe(false);
    expect(s.offlineBannerVisible).toBe(true);

    // Network recovers -> HTTP succeeds first -> shows ONE Reconnected toast
    t += 5_000;
    s = m.onHttpUp(t);
    expect(s.connected).toBe(true);
    expect(s.offlineBannerVisible).toBe(false);
    expect(s.showReconnectedToast).toBe(true);

    // SSE recovers 1s later -> does NOT show a second Reconnected toast
    t += 1_000;
    s = m.onSseUp(t);
    expect(s.connected).toBe(true);
    expect(s.showReconnectedToast).toBe(false);
  });

  test("Toast cooldown suppresses rapid repeated Reconnected toasts during flaky network", () => {
    const m = new ConnectionHealthMachine({ reconnectedToastCooldownMs: 15_000 });
    let t = 1_000;

    // Outage 1
    m.onSseDown();
    m.onGraceTimerElapsed();
    let s = m.onSseUp(t + 5_000);
    expect(s.showReconnectedToast).toBe(true);

    // Outage 2 just 4s later -> recovers without spamming toast again
    t += 9_000;
    m.onSseDown();
    m.onHttpDown(true);
    s = m.onSseUp(t + 1_000);
    expect(s.connected).toBe(true);
    expect(s.showReconnectedToast).toBe(false);

    // Outage 3 after cooldown (>15s later) -> shows toast again
    t += 20_000;
    m.onSseDown();
    m.onHttpDown(true);
    s = m.onSseUp(t + 1_000);
    expect(s.connected).toBe(true);
    expect(s.showReconnectedToast).toBe(true);
  });

  test("Auth error immediately marks offline regardless of prior transport health", () => {
    const m = new ConnectionHealthMachine();
    let s = m.onSseUp(1_000);
    expect(s.authFailed).toBe(false);
    s = m.onHttpUp(1_000);
    expect(s.authFailed).toBe(false);

    s = m.onAuthError();
    expect(s.connected).toBe(false);
    expect(s.offlineBannerVisible).toBe(true);
    expect(s.authFailed).toBe(true);
    expect(s.shouldClearGrace).toBe(true);

    // Recovering via HTTP or reset clears authFailed
    s = m.onHttpUp(2_000);
    expect(s.connected).toBe(true);
    expect(s.authFailed).toBe(false);

    m.onAuthError();
    s = m.reset(true);
    expect(s.authFailed).toBe(false);
  });
});
