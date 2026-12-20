/**
 * Lightweight shared focus-trap & focus-restore helper for accessible modals.
 */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") return false;
    if (el.offsetParent === null && getComputedStyle(el).position !== "fixed") return false;
    return true;
  });
}

export interface ModalFocusTrapOptions {
  initialFocus?: HTMLElement | null | (() => HTMLElement | null | undefined);
}

/**
 * Traps Tab/Shift+Tab inside `container` and restores focus to the previously
 * focused element when the returned cleanup function is invoked.
 */
export function attachModalFocusTrap(
  container: HTMLElement | null | undefined,
  opts?: ModalFocusTrapOptions,
): () => void {
  if (!container || typeof document === "undefined") return () => {};

  const previouslyFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  let disposed = false;

  const rafId = requestAnimationFrame(() => {
    if (disposed || !container.isConnected) return;
    if (container.contains(document.activeElement)) return;
    const explicit =
      typeof opts?.initialFocus === "function" ? opts.initialFocus() : opts?.initialFocus;
    if (explicit && explicit.isConnected && container.contains(explicit)) {
      explicit.focus();
      return;
    }
    const focusables = getFocusableElements(container);
    if (focusables.length > 0) {
      focusables[0].focus();
    } else {
      if (!container.hasAttribute("tabindex")) {
        container.setAttribute("tabindex", "-1");
      }
      container.focus();
    }
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || !container.isConnected) return;
    const focusables = getFocusableElements(container);
    if (focusables.length === 0) {
      e.preventDefault();
      container.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;

    if (e.shiftKey) {
      if (!active || active === first || !container.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (!active || active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  container.addEventListener("keydown", onKeyDown);

  return () => {
    disposed = true;
    cancelAnimationFrame(rafId);
    container.removeEventListener("keydown", onKeyDown);
    if (previouslyFocused && previouslyFocused.isConnected) {
      try {
        previouslyFocused.focus();
      } catch {
        // ignore focus restore failures
      }
    }
  };
}
