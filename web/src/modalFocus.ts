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

const TEXT_INPUT_SELECTOR = [
  '[data-autofocus]',
  'input:not([disabled]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"])',
  'textarea:not([disabled])',
  '[contenteditable="true"]',
].join(",");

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
    // Prefer focusing an explicit text input if one exists; otherwise focus the dialog
    // container itself so keyboard shortcuts & Tab work cleanly without lighting up a
    // glaring focus ring on the top-right close (×) button.
    const textInput = container.querySelector<HTMLElement>(TEXT_INPUT_SELECTOR);
    if (
      textInput &&
      textInput.offsetParent !== null &&
      textInput.getAttribute("aria-hidden") !== "true"
    ) {
      textInput.focus();
      return;
    }
    if (!container.hasAttribute("tabindex")) {
      container.setAttribute("tabindex", "-1");
    }
    container.focus({ preventScroll: true });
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

/**
 * Traps focus inside a drawer/dialog and closes it on capture-phase Escape.
 */
export function attachDrawerFocusAndEscape(
  container: HTMLElement | null | undefined,
  onClose: () => void,
): () => void {
  const cleanupTrap = attachModalFocusTrap(container);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };
  window.addEventListener("keydown", onKey, true);
  return () => {
    window.removeEventListener("keydown", onKey, true);
    cleanupTrap();
  };
}
