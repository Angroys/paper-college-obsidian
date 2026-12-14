/**
 * Pure camera-motion contract for the custom `.pcanvas` Paper canvas view.
 *
 * Mirrors the M1 motion tokens (`--paper-dur-press|reveal|settle|camera`,
 * `--paper-ease-reveal|settle`) one-to-one so CSS and JS animations stay in
 * step. Nothing here imports `obsidian`: the constants, easing, timing picker
 * and `PcanvasCameraEngine` driver run under vitest with a fake window.
 *
 * The legacy `.canvas` double-click zoom path keeps using
 * `ZOOM_ANIMATION_MS = 300` from `canvas-zoom-logic.ts` untouched; `.pcanvas`
 * picks up its own `PCANVAS_MOTION.cameraMs = 260` for the editorial snap.
 */
import {
  interpolateViewport,
  sameViewport,
  shouldAnimate,
  type Viewport,
} from "../canvas-zoom-logic";

/** Numeric mirror of M1 §3.3 motion tokens and D1/D4 deterministic timings. */
export const PCANVAS_MOTION = {
  pressMs: 80,
  revealMs: 150,
  settleMs: 200,
  cameraMs: 260,
  hoverDelayMs: 40,
  gestureSettleMs: 80,
  presetSkeletonDelayMs: 120,
  shortHopPanPx: 120,
  shortHopZoomLog2: 0.25,
} as const;

export type CameraMoveKind =
  | "focus"
  | "step-back"
  | "reset"
  | "zoom-step"
  | "search-jump"
  | "roving-pan"
  | "key-pan"
  | "key-pan-repeat";

/**
 * Exact cubic-bezier(x1, y1, x2, y2) evaluator using Newton-Raphson with a
 * bisection fallback (< 1e-6 error). Zero external animation libraries.
 */
export function cubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): (t: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;

  const sampleX = (u: number): number => ((ax * u + bx) * u + cx) * u;
  const sampleY = (u: number): number => ((ay * u + by) * u + cy) * u;
  const sampleDX = (u: number): number => (3 * ax * u + 2 * bx) * u + cx;

  return (t: number): number => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let u = t;
    for (let i = 0; i < 8; i++) {
      const err = sampleX(u) - t;
      if (Math.abs(err) < 1e-6) return sampleY(u);
      const dx = sampleDX(u);
      if (Math.abs(dx) < 1e-6) break;
      u -= err / dx;
    }
    let lo = 0;
    let hi = 1;
    u = t;
    for (let i = 0; i < 24; i++) {
      const x = sampleX(u);
      if (Math.abs(x - t) < 1e-6) break;
      if (t > x) lo = u;
      else hi = u;
      u = (lo + hi) * 0.5;
    }
    return sampleY(u);
  };
}

/** M1 `--paper-ease-reveal`: cubic-bezier(0, 0, 0.2, 1). */
export const easeReveal = cubicBezier(0, 0, 0.2, 1);

/** M1 `--paper-ease-settle`: cubic-bezier(0.4, 0, 0.2, 1). */
export const easeSettle = cubicBezier(0.4, 0, 0.2, 1);

/**
 * True when `from`→`to` is a short screen-space hop (< `shortHopPanPx` and
 * less than `shortHopZoomLog2` zoom delta), so a focus/step-back can run on
 * the shorter 200ms settle rather than the 260ms camera duration.
 */
export function isShortCameraHop(from: Viewport, to: Viewport): boolean {
  const midScale = Math.pow(2, (from.zoom + to.zoom) * 0.5);
  const panPx = Math.hypot((to.x - from.x) * midScale, (to.y - from.y) * midScale);
  const zoomDelta = Math.abs(to.zoom - from.zoom);
  return panPx < PCANVAS_MOTION.shortHopPanPx && zoomDelta < PCANVAS_MOTION.shortHopZoomLog2;
}

/** Duration + easing for a camera move of the given kind. */
export function cameraTimingFor(
  kind: CameraMoveKind,
  from: Viewport,
  to: Viewport,
): { durationMs: number; ease: (t: number) => number } {
  switch (kind) {
    case "focus":
    case "step-back":
    case "reset":
      return {
        durationMs: isShortCameraHop(from, to)
          ? PCANVAS_MOTION.settleMs
          : PCANVAS_MOTION.cameraMs,
        ease: easeSettle,
      };
    case "search-jump":
    case "roving-pan":
      return { durationMs: PCANVAS_MOTION.settleMs, ease: easeSettle };
    case "zoom-step":
    case "key-pan":
      return { durationMs: PCANVAS_MOTION.revealMs, ease: easeReveal };
    case "key-pan-repeat":
      return { durationMs: PCANVAS_MOTION.pressMs, ease: easeReveal };
  }
}

/** Viewport `elapsedMs` into an eased camera tween; exactly `to` once done. */
export function cameraFrameAt(
  from: Viewport,
  to: Viewport,
  elapsedMs: number,
  durationMs: number,
  ease: (t: number) => number,
): Viewport {
  if (durationMs <= 0 || elapsedMs >= durationMs) {
    return { x: to.x, y: to.y, zoom: to.zoom };
  }
  const progress = Math.max(0, elapsedMs) / durationMs;
  return interpolateViewport(from, to, ease(progress));
}

/** Host surface the camera engine drives. */
export interface CameraEngineHost {
  win: Window;
  stageEl: HTMLElement;
  viewEl: HTMLElement;
  getViewport: () => Viewport;
  applyViewport: (v: Viewport) => void;
  getAnimateSetting: () => boolean;
  getNodeCount: () => number;
  onInterrupt?: (current: Viewport) => void;
  onLand?: (landed: Viewport, kind: CameraMoveKind) => void;
}

interface ActiveTween {
  rafId: number;
  kind: CameraMoveKind;
  from: Viewport;
  to: Viewport;
  durationMs: number;
  ease: (t: number) => number;
  startMs: number | null;
}

/**
 * rAF-driven camera for the `.pcanvas` view.
 *
 * Guarantees: immediate interruption at the current interpolated frame on a
 * new gesture; retargeting without stacking tweens; reactive reduced-motion
 * tracking (OS-level `prefers-reduced-motion: reduce`); and an 80ms
 * post-gesture settle timer that clears `data-gesture`/`data-lod-defer` so
 * LOD body rendering resumes cleanly on canvases over 150 cards.
 */
export class PcanvasCameraEngine {
  private tween: ActiveTween | null = null;
  private gestureTimer: number | null = null;
  private pointerGestureActive = false;
  private reducedMotion = false;
  private readonly mq: MediaQueryList | null;
  private readonly onMqChange: (ev: MediaQueryListEvent) => void;

  constructor(private readonly host: CameraEngineHost) {
    this.mq =
      typeof host.win.matchMedia === "function"
        ? host.win.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    this.reducedMotion = Boolean(this.mq && this.mq.matches);
    this.onMqChange = (ev: MediaQueryListEvent) => {
      this.reducedMotion = ev.matches;
      if (this.reducedMotion && this.tween) {
        const target = this.tween.to;
        const kind = this.tween.kind;
        this.cancelTween();
        this.host.applyViewport(target);
        if (this.host.onLand) this.host.onLand(target, kind);
      }
    };
    if (this.mq && typeof this.mq.addEventListener === "function") {
      this.mq.addEventListener("change", this.onMqChange);
    }
  }

  get prefersReducedMotion(): boolean {
    return this.reducedMotion;
  }

  /** Target zoom if a discrete zoom-step is in flight; otherwise live zoom. */
  zoomReferenceForStep(): number {
    return this.tween && this.tween.kind === "zoom-step"
      ? this.tween.to.zoom
      : this.host.getViewport().zoom;
  }

  flyTo(to: Viewport, kind: CameraMoveKind): void {
    const from = this.host.getViewport();
    this.cancelTween();
    if (sameViewport(from, to)) {
      this.host.applyViewport(to);
      if (this.host.onLand) this.host.onLand(to, kind);
      return;
    }
    const animate = shouldAnimate(this.host.getAnimateSetting(), this.reducedMotion);
    if (!animate || typeof this.host.win.requestAnimationFrame !== "function") {
      this.host.applyViewport(to);
      if (this.host.onLand) this.host.onLand(to, kind);
      return;
    }
    const { durationMs, ease } = cameraTimingFor(kind, from, to);
    const tween: ActiveTween = {
      rafId: 0,
      kind,
      from: { x: from.x, y: from.y, zoom: from.zoom },
      to: { x: to.x, y: to.y, zoom: to.zoom },
      durationMs,
      ease,
      startMs: null,
    };
    const tick = (now: number): void => {
      if (this.tween !== tween) return;
      if (tween.startMs === null) tween.startMs = now;
      const elapsed = now - tween.startMs;
      if (elapsed >= tween.durationMs) {
        this.tween = null;
        this.host.applyViewport(tween.to);
        if (this.host.onLand) this.host.onLand(tween.to, tween.kind);
        return;
      }
      this.host.applyViewport(
        cameraFrameAt(tween.from, tween.to, elapsed, tween.durationMs, tween.ease),
      );
      tween.rafId = this.host.win.requestAnimationFrame(tick);
    };
    this.tween = tween;
    tween.rafId = this.host.win.requestAnimationFrame(tick);
  }

  /** Cancels any active tween at the exact painted frame (no snap-to-target). */
  interrupt(): boolean {
    if (!this.tween) return false;
    this.cancelTween();
    if (this.host.onInterrupt) this.host.onInterrupt(this.host.getViewport());
    return true;
  }

  beginPointerGesture(): void {
    this.interrupt();
    this.clearGestureTimer();
    this.pointerGestureActive = true;
    this.host.stageEl.dataset.gesture = "active";
    this.host.viewEl.dataset.panning = "true";
    if (this.host.getNodeCount() > 150) {
      this.host.viewEl.dataset.lodDefer = "true";
    }
  }

  endPointerGesture(): void {
    if (!this.pointerGestureActive) return;
    this.pointerGestureActive = false;
    this.host.viewEl.dataset.panning = "false";
    this.scheduleGestureSettle();
  }

  pingWheelGesture(): void {
    this.interrupt();
    this.host.stageEl.dataset.gesture = "active";
    if (this.host.getNodeCount() > 150) {
      this.host.viewEl.dataset.lodDefer = "true";
    }
    this.scheduleGestureSettle();
  }

  destroy(): void {
    this.cancelTween();
    this.clearGestureTimer();
    if (this.mq && typeof this.mq.removeEventListener === "function") {
      this.mq.removeEventListener("change", this.onMqChange);
    }
  }

  /** Testing seam: whether a tween is currently in flight. */
  get hasActiveTween(): boolean {
    return this.tween !== null;
  }

  private cancelTween(): void {
    if (!this.tween) return;
    const id = this.tween.rafId;
    this.tween = null;
    if (typeof this.host.win.cancelAnimationFrame === "function") {
      this.host.win.cancelAnimationFrame(id);
    }
  }

  private clearGestureTimer(): void {
    if (this.gestureTimer !== null) {
      this.host.win.clearTimeout(this.gestureTimer);
      this.gestureTimer = null;
    }
  }

  private scheduleGestureSettle(): void {
    this.clearGestureTimer();
    this.gestureTimer = this.host.win.setTimeout(() => {
      this.gestureTimer = null;
      if (this.pointerGestureActive) return;
      delete this.host.stageEl.dataset.gesture;
      delete this.host.viewEl.dataset.lodDefer;
    }, PCANVAS_MOTION.gestureSettleMs);
  }
}

/**
 * Coordinates `hidden` with CSS `data-motion-state` enter/exit transitions,
 * so overlays (search popover, filter drawer, minimap) open and close in
 * step with CSS. Under reduced motion, toggles `hidden` synchronously.
 */
const closeTimers = new WeakMap<HTMLElement, number>();

export function setSurfaceVisible(
  el: HTMLElement,
  open: boolean,
  prefersReducedMotion: boolean,
  exitMs: number = PCANVAS_MOTION.revealMs,
): void {
  const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
  const pending = closeTimers.get(el);
  if (pending !== undefined) {
    win.clearTimeout(pending);
    closeTimers.delete(el);
  }

  if (prefersReducedMotion) {
    delete el.dataset.motionState;
    el.hidden = !open;
    return;
  }

  if (open) {
    if (!el.hidden && el.dataset.motionState === "open") return;
    el.hidden = false;
    el.dataset.motionState = "entering";
    win.requestAnimationFrame(() => {
      if (el.dataset.motionState === "entering") {
        el.dataset.motionState = "open";
      }
    });
    return;
  }

  if (el.hidden) return;
  el.dataset.motionState = "closing";
  const finish = (): void => {
    closeTimers.delete(el);
    if (el.dataset.motionState !== "closing") return;
    el.hidden = true;
    delete el.dataset.motionState;
  };
  el.addEventListener("transitionend", finish, { once: true });
  closeTimers.set(el, win.setTimeout(finish, exitMs + 24));
}
