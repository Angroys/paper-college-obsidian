/**
 * Motion timing & reduced-motion helpers for the custom `.paper` reader
 * TextFileView (`.paper-view`).
 *
 * Mirrors M1 §3.3 and D4 motion tokens from the CMO design spec; zero
 * external animation libraries. Pure DOM helpers so the module can be
 * loaded by vitest without the Obsidian runtime.
 */

export const PAPER_MOTION_MS = {
  press: 80,
  reveal: 150,
  settle: 200,
  jumpPulse: 600,
  jumpFocusDwell: 1800,
  jumpPendingTtl: 2000,
  copyDwell: 1600,
} as const;

type WindowLike = Window;

function hostWindow(win?: WindowLike): WindowLike {
  return win ?? window;
}

/**
 * True when the host prefers reduced motion. Returns `false` in test
 * environments that do not implement `matchMedia`.
 */
export function prefersReducedMotion(win?: WindowLike): boolean {
  const w = hostWindow(win);
  if (typeof w.matchMedia !== "function") {
    return false;
  }
  try {
    return w.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
  } catch {
    return false;
  }
}

/** `"auto"` under reduced motion, `"smooth"` otherwise. */
export function scrollBehavior(win?: WindowLike): ScrollBehavior {
  return prefersReducedMotion(win) ? "auto" : "smooth";
}

/**
 * Adds an exit class (`is-leaving`) and invokes `onDone` after `animationend`
 * (with a safety fallback timer). Under reduced motion `onDone` is called
 * synchronously.
 *
 * Returns a cancel function that detaches listeners and short-circuits the
 * pending invocation.
 */
export function runExitAndUnmount(
  el: HTMLElement,
  durationMs: number,
  onDone: () => void,
  win?: WindowLike,
): () => void {
  const w = hostWindow(win);
  if (prefersReducedMotion(w)) {
    onDone();
    return () => {};
  }

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    el.removeEventListener("animationend", onEnd);
    w.clearTimeout(timer);
    onDone();
  };
  const onEnd = (event: AnimationEvent) => {
    if (event.target === el) finish();
  };

  el.classList.remove("is-entering");
  el.classList.add("is-leaving");
  el.addEventListener("animationend", onEnd);
  const timer = w.setTimeout(finish, durationMs + 30);

  return () => {
    if (finished) return;
    finished = true;
    el.removeEventListener("animationend", onEnd);
    w.clearTimeout(timer);
  };
}

/**
 * Pulses every rendered highlight fragment that shares `data-mark-id`
 * with `highlightId`, holding a focused ring for `jumpFocusDwell` ms.
 * Under reduced motion only the static focused ring is applied.
 */
export function flashHighlightGroup(
  stageEl: HTMLElement,
  highlightId: string,
  win?: WindowLike,
): () => void {
  const w = hostWindow(win);
  const escape =
    typeof (w as unknown as { CSS?: { escape?: (v: string) => string } }).CSS?.escape === "function"
      ? (w as unknown as { CSS: { escape: (v: string) => string } }).CSS.escape
      : (value: string) => value.replace(/["\\]/g, "\\$&");
  const selector = `.paper-highlight-rect[data-mark-id="${escape(highlightId)}"]`;
  const fragments = Array.from(
    stageEl.querySelectorAll<HTMLElement>(selector),
  );
  if (fragments.length === 0) {
    return () => {};
  }

  const reduced = prefersReducedMotion(w);
  for (const el of fragments) {
    el.classList.remove("is-flashing");
    // Force restart when re-jumping to the same highlight.
    if (!reduced) {
      void el.offsetWidth;
    }
    el.classList.add("paper-highlight-rect--focused");
    if (!reduced) {
      el.classList.add("is-flashing");
    }
  }

  const pulseTimer = w.setTimeout(
    () => {
      for (const el of fragments) {
        el.classList.remove("is-flashing");
      }
    },
    reduced
      ? PAPER_MOTION_MS.jumpFocusDwell
      : PAPER_MOTION_MS.jumpPulse + 40,
  );

  const focusTimer = w.setTimeout(() => {
    for (const el of fragments) {
      el.classList.remove("paper-highlight-rect--focused", "is-flashing");
    }
  }, PAPER_MOTION_MS.jumpFocusDwell);

  return () => {
    w.clearTimeout(pulseTimer);
    w.clearTimeout(focusTimer);
    for (const el of fragments) {
      el.classList.remove("paper-highlight-rect--focused", "is-flashing");
    }
  };
}

/** Pending sidebar-to-PDF jump target waiting for its page to mount. */
export interface PendingJumpTarget {
  highlightId: string;
  pageNumber: number;
  expiresAt: number;
}

/**
 * Scrolls the PDF stage to the computed target top and arms the highlight
 * flash. When the target page is not mounted yet, stores a `PendingJumpTarget`
 * for `flushPendingJumpOnPageMount` to fire once the page mounts.
 */
export function scheduleScrollToHighlight(
  stageEl: HTMLElement,
  targetTop: number,
  target: { highlightId: string; pageNumber: number },
  isPageMounted: (pageNumber: number) => boolean,
  setPending: (pending: PendingJumpTarget | null) => void,
  onFlashCancel: (cancel: () => void) => void,
  win?: WindowLike,
): void {
  const w = hostWindow(win);
  const maxTop = Math.max(0, stageEl.scrollHeight - stageEl.clientHeight);
  const clampedTop = Math.min(Math.max(0, targetTop), maxTop);
  const reduced = prefersReducedMotion(w);
  const alreadyNear = Math.abs(stageEl.scrollTop - clampedTop) < 8;

  stageEl.scrollTo({ top: clampedTop, behavior: scrollBehavior(w) });

  if (!isPageMounted(target.pageNumber)) {
    setPending({
      highlightId: target.highlightId,
      pageNumber: target.pageNumber,
      expiresAt: nowMs(w) + PAPER_MOTION_MS.jumpPendingTtl,
    });
    return;
  }

  setPending(null);
  if (reduced || alreadyNear) {
    onFlashCancel(flashHighlightGroup(stageEl, target.highlightId, w));
    return;
  }

  let fired = false;
  const trigger = () => {
    if (fired) return;
    fired = true;
    stageEl.removeEventListener("scrollend", trigger as EventListener);
    w.clearTimeout(fallback);
    onFlashCancel(flashHighlightGroup(stageEl, target.highlightId, w));
  };
  stageEl.addEventListener("scrollend", trigger as EventListener, { once: true });
  const fallback = w.setTimeout(trigger, 300);
}

/**
 * Called immediately after a virtualized page's highlight overlay mounts.
 * Fires the deferred flash when it matches a pending jump that has not
 * expired, then clears the pending marker.
 */
export function flushPendingJumpOnPageMount(
  stageEl: HTMLElement,
  mountedPageNumber: number,
  pending: PendingJumpTarget | null,
  clearPending: () => void,
  onFlashCancel: (cancel: () => void) => void,
  win?: WindowLike,
): void {
  if (!pending || pending.pageNumber !== mountedPageNumber) {
    return;
  }
  const w = hostWindow(win);
  clearPending();
  if (nowMs(w) > pending.expiresAt) {
    return;
  }
  const raf =
    typeof w.requestAnimationFrame === "function"
      ? w.requestAnimationFrame.bind(w)
      : (cb: FrameRequestCallback) => w.setTimeout(() => cb(nowMs(w)), 16);
  raf(() => {
    onFlashCancel(flashHighlightGroup(stageEl, pending.highlightId, w));
  });
}

/**
 * Settles a discrete sidebar width reset (double-click handle or keyboard
 * Home/End/Enter). Never touches live pointer drag-resize, which runs with
 * `[data-resizing="true"]` forcing `transition: none` in CSS.
 */
export function settleSidebarWidthReset(
  sidebarEl: HTMLElement,
  nextWidthPx: number,
  win?: WindowLike,
): void {
  const w = hostWindow(win);
  if (prefersReducedMotion(w)) {
    sidebarEl.style.width = `${nextWidthPx}px`;
    return;
  }
  sidebarEl.classList.add("is-settling-width");
  sidebarEl.style.width = `${nextWidthPx}px`;
  const cleanup = () => {
    sidebarEl.classList.remove("is-settling-width");
    sidebarEl.removeEventListener("transitionend", onEnd);
    w.clearTimeout(timer);
  };
  const onEnd = (event: TransitionEvent) => {
    if (event.target === sidebarEl && event.propertyName === "width") {
      cleanup();
    }
  };
  sidebarEl.addEventListener("transitionend", onEnd);
  const timer = w.setTimeout(cleanup, PAPER_MOTION_MS.settle + 30);
}

/**
 * Prevents spurious drawer slide-out transitions when `ResizeObserver` flips
 * `data-layout` between `"wide"` and `"narrow"` across the 720px threshold.
 */
export function switchLayoutModeCleanly(
  rootEl: HTMLElement,
  nextLayout: "wide" | "narrow",
  sidebarOpen: boolean,
  win?: WindowLike,
): void {
  const w = hostWindow(win);
  rootEl.dataset.layoutSwitching = "true";
  rootEl.dataset.layout = nextLayout;
  rootEl.dataset.sidebarOpen = String(sidebarOpen);
  const raf =
    typeof w.requestAnimationFrame === "function"
      ? w.requestAnimationFrame.bind(w)
      : (cb: FrameRequestCallback) => w.setTimeout(() => cb(nowMs(w)), 16);
  raf(() => {
    raf(() => {
      delete rootEl.dataset.layoutSwitching;
    });
  });
}

function nowMs(win: WindowLike): number {
  if (typeof win.performance?.now === "function") {
    return win.performance.now();
  }
  return Date.now();
}
