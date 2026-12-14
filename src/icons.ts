/**
 * Custom monochrome SVG marks for Paper's Obsidian file & view types:
 * `.pcanvas` (`paper-canvas`) and `.paper` (`paper-file`).
 *
 * Obsidian's `addIcon()` wraps passed markup inside a `100x100` host SVG, so
 * each constant wraps the canonical `24x24` viewBox in `<svg viewBox="0 0 24 24"
 * width="100" height="100">` per `.handoffs/design/01-brand-and-tokens.md` §5.2–§5.3.
 */

import { addIcon } from "obsidian";

export const PAPER_CANVAS_ICON_ID = "paper-canvas";
export const PAPER_FILE_ICON_ID = "paper-file";

export const PAPER_CANVAS_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="100" height="100" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="8" height="10" rx="2"/><circle cx="18" cy="6.5" r="2.5"/><rect x="13" y="14" width="8" height="7" rx="2"/><path d="M11 6.5h4.5"/><path d="M7 13v2.5a2 2 0 0 0 2 2h4"/></svg>';

export const PAPER_FILE_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="100" height="100" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2.5H6a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14.5 2.5V8H20"/><path d="M8 11h8"/><rect x="7.75" y="13.75" width="8.5" height="2.75" rx="1" fill="currentColor" fill-opacity="0.22"/><path d="M8 19h5.5"/></svg>';

export function registerPaperIcons(): void {
  addIcon(PAPER_CANVAS_ICON_ID, PAPER_CANVAS_ICON_SVG);
  addIcon(PAPER_FILE_ICON_ID, PAPER_FILE_ICON_SVG);
}
