// Analytical critically-damped spring scroll engine (Neovide-style velocity continuity).
// Frame-rate independent (60Hz–240Hz), zero overshoot, instant Frame-0 response.

interface SpringState {
  rafId: number | null;
  pos: number;
  target: number;
  vel: number;
  lastTs: number;
  omega: number;
  followBottom?: boolean;
  onFrame?: (pos: number) => void;
  onComplete?: () => void;
}

const leftSprings = new WeakMap<HTMLElement, SpringState>();
const topSprings = new WeakMap<HTMLElement, SpringState>();

function mapFor(axis: "left" | "top") {
  return axis === "left" ? leftSprings : topSprings;
}

export function prefersReducedMotion(): boolean {
  if (typeof document !== "undefined" && document.documentElement.dataset.motion === "reduced") {
    return true;
  }
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

export function cancelSpringScroll(el: HTMLElement | null | undefined, axis?: "left" | "top"): void {
  if (!el) return;
  const axes: Array<"left" | "top"> = axis ? [axis] : ["left", "top"];
  for (const ax of axes) {
    const map = mapFor(ax);
    const st = map.get(el);
    if (st) {
      if (st.rafId !== null) cancelAnimationFrame(st.rafId);
      st.rafId = null;
      st.vel = 0;
      map.delete(el);
    }
  }
}

export function isSpringScrolling(el: HTMLElement | null | undefined, axis: "left" | "top"): boolean {
  if (!el) return false;
  return mapFor(axis).get(el)?.rafId != null;
}

export function springScrollTo(
  el: HTMLElement,
  axis: "left" | "top",
  target: number,
  opts?: {
    instant?: boolean;
    omega?: number;
    followBottom?: boolean;
    onFrame?: (pos: number) => void;
    onComplete?: () => void;
  },
): void {
  const maxScroll =
    axis === "left"
      ? Math.max(0, el.scrollWidth - el.clientWidth)
      : Math.max(0, el.scrollHeight - el.clientHeight);
  const dest =
    opts?.followBottom && axis === "top"
      ? maxScroll
      : Math.max(0, Math.min(maxScroll, target));
  const current = axis === "left" ? el.scrollLeft : el.scrollTop;
  const map = mapFor(axis);

  if (opts?.instant || prefersReducedMotion() || Math.abs(dest - current) < 1) {
    cancelSpringScroll(el, axis);
    if (axis === "left") el.scrollLeft = dest;
    else el.scrollTop = dest;
    opts?.onFrame?.(axis === "left" ? el.scrollLeft : el.scrollTop);
    opts?.onComplete?.();
    return;
  }

  const omega = opts?.omega ?? 34;
  const prev = map.get(el);
  if (prev && prev.rafId !== null) {
    // Seamlessly redirect running spring while preserving current velocity!
    prev.pos = current;
    prev.target = dest;
    prev.omega = omega;
    prev.followBottom = Boolean(opts?.followBottom);
    prev.onFrame = opts?.onFrame;
    prev.onComplete = opts?.onComplete;
    return;
  }

  const state: SpringState = {
    rafId: null,
    pos: current,
    target: dest,
    vel: prev ? prev.vel : 0,
    lastTs: performance.now(),
    omega,
    followBottom: Boolean(opts?.followBottom),
    onFrame: opts?.onFrame,
    onComplete: opts?.onComplete,
  };
  map.set(el, state);

  // Kick an immediate Frame-0 micro-step (~8ms equivalent) so motion starts without 1-frame input lag
  const stepSpring = (dtSec: number) => {
    const x0 = state.pos - state.target;
    const w = state.omega;
    const exp = Math.exp(-w * dtSec);
    const c2 = state.vel + w * x0;
    const nextX = (x0 + c2 * dtSec) * exp;
    const nextV = (c2 - w * (x0 + c2 * dtSec)) * exp;
    state.pos = state.target + nextX;
    state.vel = nextV;
  };

  const applyPos = (v: number) => {
    if (axis === "left") el.scrollLeft = v;
    else el.scrollTop = v;
    state.onFrame?.(axis === "left" ? el.scrollLeft : el.scrollTop);
  };

  stepSpring(0.008);
  applyPos(state.pos);

  const tick = (now: number) => {
    const dtSec = Math.min(0.04, Math.max(0.001, (now - state.lastTs) / 1000));
    state.lastTs = now;
    if (state.followBottom && axis === "top") {
      state.target = Math.max(0, el.scrollHeight - el.clientHeight);
    }
    stepSpring(dtSec);

    if (Math.abs(state.pos - state.target) < 0.65 && Math.abs(state.vel) < 12) {
      applyPos(state.target);
      state.rafId = null;
      state.vel = 0;
      map.delete(el);
      state.onComplete?.();
      return;
    }

    applyPos(state.pos);
    state.rafId = requestAnimationFrame(tick);
  };

  state.rafId = requestAnimationFrame(tick);
}
