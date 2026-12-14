/**
 * Pure geometry helpers for the `.paper` reader text selection flow.
 *
 * Covers:
 *   1. Converting a DOM selection on a pdf.js `.textLayer` into a normalized
 *      `HighlightPosition` (0..1 page-relative rects).
 *   2. Placing the floating selection action bar above or below the
 *      selection and clamping it inside the PDF stage.
 *   3. Client-side gating for `Explain` / `Highlight` (<= 500 chars,
 *      must contain a letter or digit) so the plugin never round-trips
 *      a request the server will reject.
 *
 * No `obsidian` import — the module is pure DOM / geometry so the
 * test suite can load it without the Obsidian runtime.
 */

import type { HighlightPosition, HighlightRect } from "../canvas/types";

/** Max selection size the Paper API accepts for Highlight/Explain. */
export const MAX_SELECTION_CHARS = 500;
/** Minimum gap between the selection bar and the stage edges. */
export const SELECTION_BAR_MARGIN = 8;

export interface SelectionValidation {
  ok: boolean;
  /** Only populated when `ok === false`. */
  reason?: "empty" | "too_long" | "punctuation_only";
  length: number;
}

/** Collapses whitespace and strips the `-\n` hyphen pdf.js leaves between lines. */
export function normalizeSelectedText(raw: string): string {
  if (typeof raw !== "string") {
    return "";
  }
  return raw
    .replace(/\u00AD/g, "")
    .replace(/-\s*\n\s*/g, "")
    .replace(/[\t\xa0]+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** True iff `text` has any letter or digit. Mirrors `validateGlossaryBody`. */
export function hasWordCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch >= "0" && ch <= "9") return true;
    if (ch.toLowerCase() !== ch.toUpperCase()) return true;
  }
  return false;
}

/**
 * Validates a selection against the Paper API's shared `validateGlossaryBody`
 * rules without hitting the network. Empty / whitespace-only -> `empty`.
 * `> 500` chars -> `too_long`. No letters or digits -> `punctuation_only`.
 */
export function validateSelection(raw: string): SelectionValidation {
  const text = normalizeSelectedText(raw);
  if (text.length === 0) {
    return { ok: false, reason: "empty", length: 0 };
  }
  if (text.length > MAX_SELECTION_CHARS) {
    return { ok: false, reason: "too_long", length: text.length };
  }
  if (!hasWordCharacter(text)) {
    return { ok: false, reason: "punctuation_only", length: text.length };
  }
  return { ok: true, length: text.length };
}

/** Rectangle on the PDF page element, before normalization. */
export interface PageClientRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageMetrics {
  /** The `<div class="paper-pdf-page">` bounding client rect. */
  pageRect: { left: number; top: number; width: number; height: number };
  /** The scale pdf.js rendered the text layer at (optional, stored for debugging). */
  textLayerScale?: number;
}

/**
 * Converts raw `DOMRect`s from a selection range into page-relative
 * normalized rects in `[0, 1]` for both axes. Drops zero-sized rects
 * and those outside the page.
 */
export function normalizeClientRects(
  rects: readonly PageClientRect[],
  page: PageMetrics,
): HighlightRect[] {
  const { pageRect } = page;
  if (!(pageRect.width > 0) || !(pageRect.height > 0)) {
    return [];
  }
  const out: HighlightRect[] = [];
  for (const r of rects) {
    if (!(r.width > 0) || !(r.height > 0)) {
      continue;
    }
    const nx = (r.x - pageRect.left) / pageRect.width;
    const ny = (r.y - pageRect.top) / pageRect.height;
    const nw = r.width / pageRect.width;
    const nh = r.height / pageRect.height;
    // Drop rects that start outside the page or collapse to nothing.
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
      continue;
    }
    if (nx + nw <= 0 || ny + nh <= 0 || nx >= 1 || ny >= 1) {
      continue;
    }
    const clampedX = Math.max(0, Math.min(nx, 1));
    const clampedY = Math.max(0, Math.min(ny, 1));
    const clampedW = Math.max(0, Math.min(nx + nw, 1) - clampedX);
    const clampedH = Math.max(0, Math.min(ny + nh, 1) - clampedY);
    if (!(clampedW > 0) || !(clampedH > 0)) {
      continue;
    }
    out.push({
      x: clampedX,
      y: clampedY,
      width: clampedW,
      height: clampedH,
    });
  }
  return out;
}

/**
 * Builds a `HighlightPosition` for a selection whose rects are already
 * collected. Returns `null` when the selection is empty, the page
 * number is invalid, or no rect survives normalization.
 */
export function buildHighlightPosition(input: {
  pageNumber: number;
  page: PageMetrics;
  clientRects: readonly PageClientRect[];
}): HighlightPosition | null {
  const { pageNumber, page, clientRects } = input;
  if (
    !Number.isFinite(pageNumber) ||
    !Number.isInteger(pageNumber) ||
    pageNumber < 1
  ) {
    return null;
  }
  const rects = normalizeClientRects(clientRects, page);
  if (rects.length === 0) {
    return null;
  }
  const out: HighlightPosition = { pageNumber, rects };
  if (
    typeof page.textLayerScale === "number" &&
    Number.isFinite(page.textLayerScale) &&
    page.textLayerScale > 0
  ) {
    out.textLayerScale = page.textLayerScale;
  }
  return out;
}

export interface SelectionBarPlacementInput {
  /** Union bounding rect of the selection in viewport coordinates. */
  selectionRect: { top: number; bottom: number; left: number; width: number };
  /** PDF stage visible bounding rect in viewport coordinates. */
  stageRect: { top: number; bottom: number; left: number; right: number };
  /** Selection action bar measured size. */
  barSize: { width: number; height: number };
  margin?: number;
}

export interface SelectionBarPlacement {
  top: number;
  left: number;
  placement: "above" | "below";
}

/**
 * Deterministic placement of the floating selection action bar inside the
 * stage. Prefers above; flips below when there is no room above; clamps
 * horizontally so the bar never clips off the stage.
 */
export function computeSelectionBarPlacement(
  input: SelectionBarPlacementInput,
): SelectionBarPlacement {
  const margin = input.margin ?? SELECTION_BAR_MARGIN;
  const { selectionRect, stageRect, barSize } = input;

  const stageInnerTop = stageRect.top + margin;
  const stageInnerBottom = stageRect.bottom - margin;
  const stageInnerLeft = stageRect.left + margin;
  const stageInnerRight = stageRect.right - margin;

  // Vertical placement — prefer above; flip below if no room.
  const spaceAbove = selectionRect.top - stageInnerTop;
  let placement: "above" | "below";
  let top: number;
  if (spaceAbove >= barSize.height + margin) {
    placement = "above";
    top = selectionRect.top - barSize.height - margin;
  } else {
    placement = "below";
    top = selectionRect.bottom + margin;
  }
  // Clamp inside the stage in case the selection spans the viewport.
  const maxTop = stageInnerBottom - barSize.height;
  if (maxTop >= stageInnerTop) {
    top = Math.min(Math.max(top, stageInnerTop), maxTop);
  } else {
    top = stageInnerTop;
  }

  // Horizontal placement — center on the selection's midpoint, then clamp.
  const rawLeft =
    selectionRect.left + selectionRect.width / 2 - barSize.width / 2;
  const maxLeft = stageInnerRight - barSize.width;
  let left: number;
  if (maxLeft >= stageInnerLeft) {
    left = Math.min(Math.max(rawLeft, stageInnerLeft), maxLeft);
  } else {
    left = stageInnerLeft;
  }

  return { top, left, placement };
}

/**
 * True when the selection's vertical bounds lie entirely outside the
 * stage's visible vertical range. Used for auto-dismiss when the user
 * scrolls the PDF away from the selection.
 */
export function isSelectionOffScreen(
  selectionRect: { top: number; bottom: number },
  stageRect: { top: number; bottom: number },
): boolean {
  return (
    selectionRect.bottom < stageRect.top ||
    selectionRect.top > stageRect.bottom
  );
}
