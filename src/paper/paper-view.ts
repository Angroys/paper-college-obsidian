/**
 * Custom `TextFileView` for `.paper` remote-pointer files.
 *
 * Streams the remote PDF in memory via Obsidian's built-in `loadPdfJs()`,
 * renders selectable text + highlight overlays on the PDF pages (left),
 * and Paper's reader UI with the highlights & explanations panel (right).
 *
 * Writes nothing to the vault except the `.paper` JSON pointer itself.
 * Never calls `fetch` directly; every network hop goes through
 * `obsidianFetch` (`requestUrl`).
 */

import {
  loadPdfJs,
  TextFileView,
  type TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";

import {
  createHighlight,
  deleteHighlight,
  explainSelection,
  fetchSignedUrl,
  signedUrlExpired,
  type ExplainSelectionResult,
  type SignedUrlFetchResult,
} from "../api";
import type { HighlightPosition } from "../canvas/types";
import {
  PAPER_READER_COPY,
  pdfTabTitle,
  paperReaderTabTooltip,
  PLUGIN_COPY,
} from "../copy";
import {
  addHighlightToPaperFile,
  isPaperFileContent,
  parsePaperFile,
  removeHighlightFromPaperFile,
  serializePaperFile,
  upsertExplanationInPaperFile,
  type PaperFileDocument,
} from "../paper-file";
import { PDF_TOOLBAR_CONTROLS } from "../pdf-view-policy";
import { obsidianFetch } from "../request";
import { libraryUrl, PAPER_VIEW_TYPE } from "../urls";
import {
  PAPER_MOTION_MS,
  flashHighlightGroup,
  prefersReducedMotion,
} from "./paper-reader-motion";
import {
  computeSelectionBarPlacement,
  normalizeSelectedText,
  validateSelection,
  type PageClientRect,
  type PageMetrics,
  normalizeClientRects,
} from "./selection-geometry";

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 0.25;
const DEFAULT_ZOOM = 1.0;

export interface PaperViewHost {
  getToken: () => string;
  getBaseUrl: () => string;
  openConnect: () => void;
  openGlossaryNote?: (notePath: string) => void;
  fetchFn?: typeof fetch;
}

type PdfPage = {
  getViewport: (opts: { scale: number }) => {
    width: number;
    height: number;
    scale: number;
  };
  getTextContent: () => Promise<{ items: ReadonlyArray<unknown> }>;
  render: (opts: {
    canvas: HTMLCanvasElement;
    canvasContext: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
  }) => { promise: Promise<void> };
};

type PdfDocument = {
  numPages: number;
  getPage: (n: number) => Promise<PdfPage>;
};

type PdfjsLib = {
  getDocument: (opts: { data: ArrayBuffer }) => { promise: Promise<PdfDocument> };
  renderTextLayer?: (opts: {
    textContentSource: unknown;
    container: HTMLElement;
    viewport: { width: number; height: number };
    textDivs?: HTMLElement[];
  }) => { promise: Promise<void> };
};

type FatalKind =
  | "malformed_json"
  | "missing_paper_id"
  | "auth"
  | "offline"
  | "load_error"
  | "missing"
  | null;

/**
 * Custom `TextFileView` for `.paper` files. The on-disk content is the
 * JSON pointer produced by `paper-file.ts`; the view parses it, streams
 * the matching PDF in memory, and renders the reader UI.
 */
export class PaperReaderView extends TextFileView {
  private doc: PaperFileDocument | null = null;
  private fatalKind: FatalKind = null;
  private zoom = DEFAULT_ZOOM;
  private pageCount: number | null = null;
  private currentPage = 1;
  private pdfBytes: ArrayBuffer | null = null;
  private pdfDoc: PdfDocument | null = null;
  private signedUrl = "";
  private signedExpiresAt = 0;
  private pageEls: Array<HTMLElement | null> = [];
  private pendingSelectionText = "";
  private pendingSelectionPosition: HighlightPosition | null = null;
  private pendingSelectionPage: number | null = null;
  private pendingSelectionContextBefore: string | null = null;
  private pendingSelectionContextAfter: string | null = null;
  private selectionBarEl: HTMLElement | null = null;
  private destroyed = false;
  private toolbarEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private stageEl: HTMLElement | null = null;
  private sidebarEl: HTMLElement | null = null;
  private sidebarOpen = true;
  private readonly inFlightExplains = new Map<string, AbortController>();

  constructor(
    leaf: WorkspaceLeaf,
    private readonly host: PaperViewHost,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return PAPER_VIEW_TYPE;
  }

  getDisplayText(): string {
    return pdfTabTitle(this.doc?.title ?? this.file?.basename ?? null);
  }

  getIcon(): string {
    return "paper-file";
  }

  getViewData(): string {
    if (this.doc) {
      return serializePaperFile(this.doc);
    }
    return this.data ?? "";
  }

  setViewData(data: string, clear: boolean): void {
    this.data = data;
    if (clear) {
      this.resetRuntimeState();
    }
    const parsed = parsePaperFile(data);
    if (!parsed) {
      this.doc = null;
      this.fatalKind = data.trim().length === 0
        ? "missing_paper_id"
        : "malformed_json";
      this.renderFatal();
      return;
    }
    this.doc = parsed;
    this.fatalKind = null;
    void this.openPaper();
  }

  clear(): void {
    this.resetRuntimeState();
    this.doc = null;
    this.fatalKind = null;
    this.data = "";
  }

  async onLoadFile(file: TFile): Promise<void> {
    await super.onLoadFile(file);
  }

  async onUnloadFile(file: TFile): Promise<void> {
    this.resetRuntimeState();
    await super.onUnloadFile(file);
  }

  async onClose(): Promise<void> {
    this.destroyed = true;
    this.resetRuntimeState();
    await super.onClose();
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
  }

  canAcceptExtension(extension: string): boolean {
    return extension === "paper";
  }

  // --- runtime bookkeeping ------------------------------------------------

  private resetRuntimeState(): void {
    this.pageCount = null;
    this.currentPage = 1;
    this.pdfBytes = null;
    this.pdfDoc = null;
    this.signedUrl = "";
    this.signedExpiresAt = 0;
    this.pageEls = [];
    this.pendingSelectionText = "";
    this.pendingSelectionPosition = null;
    this.pendingSelectionPage = null;
    this.pendingSelectionContextBefore = null;
    this.pendingSelectionContextAfter = null;
    this.selectionBarEl = null;
    for (const controller of this.inFlightExplains.values()) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
    }
    this.inFlightExplains.clear();
  }

  private fetchFn(): typeof fetch {
    return this.host.fetchFn ?? obsidianFetch;
  }

  // --- rendering ----------------------------------------------------------

  private renderFatal(): void {
    this.contentEl.empty();
    this.contentEl.addClass("paper-view");
    const toolbar = this.renderToolbar({ zoomEnabled: false, openInPaperEnabled: false });
    const body = this.contentEl.createDiv({ cls: "paper-reader-body" });
    const alert = body.createDiv({
      cls: "paper-fatal",
      attr: { role: "alert" },
    });
    if (this.fatalKind === "missing_paper_id") {
      alert.createEl("h2", { text: PAPER_READER_COPY.missingPaperIdTitle });
      alert.createEl("p", { text: PAPER_READER_COPY.missingPaperIdBody });
    } else {
      alert.createEl("h2", { text: PAPER_READER_COPY.malformedJsonTitle });
      alert.createEl("p", { text: PAPER_READER_COPY.malformedJsonBody });
    }
    void toolbar;
  }

  private renderToolbar(options: {
    zoomEnabled: boolean;
    openInPaperEnabled: boolean;
  }): HTMLElement {
    const toolbar = this.contentEl.createDiv({
      cls: "paper-reader-toolbar",
      attr: {
        role: "toolbar",
        "aria-label": PAPER_READER_COPY.toolbarAria,
      },
    });
    this.toolbarEl = toolbar;

    // Close
    const closeBtn = toolbar.createEl("button", {
      cls: "paper-reader-btn paper-reader-btn-close",
      text: PLUGIN_COPY.close,
      attr: {
        type: "button",
        title: PAPER_READER_COPY.closeTooltip,
        "aria-label": PAPER_READER_COPY.closeTooltip,
      },
    });
    closeBtn.addEventListener("click", () => this.leaf.detach());

    toolbar.createSpan({
      cls: "paper-reader-title",
      text: pdfTabTitle(this.doc?.title ?? null),
      attr: { title: paperReaderTabTooltip(this.doc?.title ?? null) },
    });

    // Page counter + jump input
    const pageText =
      this.pageCount != null
        ? `Page ${this.currentPage} of ${this.pageCount}`
        : "Page – of –";
    toolbar.createSpan({
      cls: "paper-reader-page",
      text: pageText,
      attr: { "aria-label": PAPER_READER_COPY.pageInputLabel },
    });

    // Zoom controls
    const zoomOut = toolbar.createEl("button", {
      cls: "paper-reader-btn paper-reader-btn-zoom",
      text: "−",
      attr: {
        type: "button",
        "aria-label": PLUGIN_COPY.pdfZoomOut,
        title: PLUGIN_COPY.pdfZoomOut,
      },
    });
    zoomOut.disabled = !options.zoomEnabled || this.zoom <= ZOOM_MIN;
    zoomOut.addEventListener("click", () => void this.setZoom(this.zoom - ZOOM_STEP));

    const zoomPercent = Math.round(this.zoom * 100);
    const zoomLevel = toolbar.createEl("button", {
      cls: "paper-reader-btn paper-reader-btn-zoom-level",
      text: `${zoomPercent}%`,
      attr: {
        type: "button",
        "aria-label": PAPER_READER_COPY.zoomResetTooltip,
        title: PAPER_READER_COPY.zoomResetTooltip,
      },
    });
    zoomLevel.disabled = !options.zoomEnabled;
    zoomLevel.addEventListener("click", () => void this.setZoom(1.0));

    const zoomIn = toolbar.createEl("button", {
      cls: "paper-reader-btn paper-reader-btn-zoom",
      text: "+",
      attr: {
        type: "button",
        "aria-label": PLUGIN_COPY.pdfZoomIn,
        title: PLUGIN_COPY.pdfZoomIn,
      },
    });
    zoomIn.disabled = !options.zoomEnabled || this.zoom >= ZOOM_MAX;
    zoomIn.addEventListener("click", () => void this.setZoom(this.zoom + ZOOM_STEP));

    const openBtn = toolbar.createEl("button", {
      cls: "paper-reader-open-in-paper",
      text: PLUGIN_COPY.pdfOpenInPaper,
      attr: {
        type: "button",
        "aria-label": PAPER_READER_COPY.openInPaperTooltip,
        title: options.openInPaperEnabled
          ? PAPER_READER_COPY.openInPaperTooltip
          : PAPER_READER_COPY.openInPaperOfflineTooltip,
      },
    });
    openBtn.disabled = !options.openInPaperEnabled;
    openBtn.addEventListener("click", () => {
      if (!this.doc) return;
      window.open(libraryUrl(this.host.getBaseUrl(), this.doc.paperId), "_blank");
    });

    // Sidebar toggle
    const count =
      (this.doc?.highlights.length ?? 0) + (this.doc?.glossaryTerms.length ?? 0);
    const toggle = toolbar.createEl("button", {
      cls: "paper-reader-btn paper-reader-btn-sidebar-toggle",
      text: this.sidebarOpen
        ? PAPER_READER_COPY.sidebarHide
        : PAPER_READER_COPY.sidebarShow,
      attr: {
        type: "button",
        "aria-expanded": this.sidebarOpen ? "true" : "false",
        "aria-controls": "paper-reader-sidebar",
        "aria-label": this.sidebarOpen
          ? PAPER_READER_COPY.sidebarHide
          : PAPER_READER_COPY.sidebarShow,
      },
    });
    if (count > 0) {
      toggle.createSpan({
        cls: "paper-reader-toggle-count",
        text: String(count),
      });
    }
    toggle.addEventListener("click", () => this.toggleSidebar());

    // Policy hard-reference so bundlers never tree-shake the audit.
    void PDF_TOOLBAR_CONTROLS;
    return toolbar;
  }

  private renderBody(): void {
    const body = this.contentEl.createDiv({
      cls: "paper-reader-body",
      attr: { "data-sidebar-open": this.sidebarOpen ? "true" : "false" },
    });
    this.bodyEl = body;

    const stage = body.createDiv({
      cls: "paper-pdf-stage",
      attr: {
        role: "region",
        "aria-label": PAPER_READER_COPY.documentAria,
        tabindex: "0",
      },
    });
    this.stageEl = stage;
    stage.addEventListener("mouseup", () => this.handleSelectionChange());
    stage.addEventListener("keyup", (event) => {
      if (event.shiftKey) {
        this.handleSelectionChange();
      }
    });

    const sidebar = body.createEl("aside", {
      cls: "paper-reader-sidebar",
      attr: {
        id: "paper-reader-sidebar",
        "aria-label": PAPER_READER_COPY.sidebarRegionAria,
      },
    });
    this.sidebarEl = sidebar;
    this.renderSidebar();
  }

  private renderSidebar(): void {
    const sidebar = this.sidebarEl;
    if (!sidebar) return;
    sidebar.empty();

    const header = sidebar.createDiv({ cls: "paper-reader-sidebar-header" });
    header.createEl("h2", { text: PAPER_READER_COPY.sidebarTitle });

    const entries = this.doc
      ? [...this.doc.highlights, ...this.doc.glossaryTerms]
      : [];
    if (entries.length === 0) {
      const empty = sidebar.createDiv({ cls: "paper-reader-sidebar-empty" });
      empty.createEl("h3", { text: PAPER_READER_COPY.emptySidebarTitle });
      empty.createEl("p", { text: PAPER_READER_COPY.emptySidebarBody });
      return;
    }

    const list = sidebar.createDiv({ cls: "paper-reader-sidebar-list" });

    for (const highlight of this.doc?.highlights ?? []) {
      // Skip highlights that have a linked explanation so they render as
      // explanation cards instead of duplicating.
      const linked = this.doc?.glossaryTerms.find(
        (t) => t.highlightId === highlight.id,
      );
      if (linked) continue;
      const card = list.createEl("article", {
        cls: "paper-card paper-card--highlight",
        attr: {
          "data-highlight-id": highlight.id,
          "aria-label": PAPER_READER_COPY.badgeHighlight,
        },
      });
      card.createSpan({
        cls: "paper-card-badge",
        text: PAPER_READER_COPY.badgeHighlight,
      });
      if (highlight.pageNumber != null) {
        card.createSpan({
          cls: "paper-card-page",
          text: `Page ${highlight.pageNumber}`,
        });
      }
      card.createEl("blockquote", { text: highlight.selectedText });
      const del = card.createEl("button", {
        cls: "paper-card-delete",
        text: PAPER_READER_COPY.deleteAction,
        attr: {
          type: "button",
          "aria-label": PAPER_READER_COPY.deleteHighlightAria,
        },
      });
      del.addEventListener("click", () => void this.onDeleteHighlight(highlight.id));
      card.addEventListener("click", (event) => {
        if (event.target === del) return;
        this.jumpToHighlight(highlight.id, highlight.pageNumber ?? null);
      });
    }

    for (const term of this.doc?.glossaryTerms ?? []) {
      const card = list.createEl("article", {
        cls: "paper-card paper-card--explanation",
        attr: {
          "data-term-id": term.id,
          "aria-label": PAPER_READER_COPY.badgeExplanation,
        },
      });
      card.createEl("h3", { text: term.term });
      if (term.highlightId) {
        const linked = this.doc?.highlights.find(
          (h) => h.id === term.highlightId,
        );
        if (linked?.pageNumber != null) {
          card.createSpan({
            cls: "paper-card-page",
            text: `Page ${linked.pageNumber}`,
          });
        }
      }
      card.createEl("p", { text: term.explanation });
      if (term.notePath && this.host.openGlossaryNote) {
        const link = card.createEl("button", {
          cls: "paper-card-glossary-link",
          text: PAPER_READER_COPY.openGlossaryNote,
          attr: {
            type: "button",
            "aria-label": PAPER_READER_COPY.openGlossaryNoteTooltip,
          },
        });
        link.addEventListener("click", (event) => {
          event.stopPropagation();
          this.host.openGlossaryNote?.(term.notePath as string);
        });
      }
    }
  }

  private toggleSidebar(): void {
    this.sidebarOpen = !this.sidebarOpen;
    if (this.bodyEl) {
      this.bodyEl.dataset.sidebarOpen = this.sidebarOpen ? "true" : "false";
    }
    if (this.sidebarEl) {
      this.sidebarEl.toggleClass("paper-reader-sidebar--hidden", !this.sidebarOpen);
    }
    this.rerenderToolbar();
  }

  private rerenderToolbar(): void {
    if (!this.toolbarEl) return;
    this.toolbarEl.remove();
    this.toolbarEl = null;
    const openInPaperEnabled =
      !!this.doc && (typeof navigator === "undefined" || navigator.onLine);
    this.renderToolbar({
      zoomEnabled: this.pdfBytes != null,
      openInPaperEnabled,
    });
    // Toolbar was re-inserted at the end of contentEl; move it back to first.
    if (this.toolbarEl && this.bodyEl) {
      this.contentEl.insertBefore(this.toolbarEl, this.bodyEl);
    }
  }

  // --- PDF streaming ------------------------------------------------------

  private async openPaper(): Promise<void> {
    if (!this.doc) return;
    this.contentEl.empty();
    this.contentEl.addClass("paper-view");
    this.renderToolbar({ zoomEnabled: false, openInPaperEnabled: false });
    this.renderBody();
    await this.loadPdf();
  }

  private async ensureSignedUrl(): Promise<SignedUrlFetchResult> {
    if (!this.doc) {
      return { ok: false, status: 0, kind: "unknown" };
    }
    if (
      this.signedUrl &&
      this.signedExpiresAt &&
      !signedUrlExpired(this.signedExpiresAt)
    ) {
      return {
        ok: true,
        value: { url: this.signedUrl, expiresIn: 3600 },
        expiresAt: this.signedExpiresAt,
      };
    }
    const result = await fetchSignedUrl(
      this.fetchFn(),
      this.host.getBaseUrl(),
      this.host.getToken(),
      this.doc.paperId,
    );
    if (result.ok) {
      this.signedUrl = result.value.url;
      this.signedExpiresAt = result.expiresAt;
    }
    return result;
  }

  private async loadPdf(): Promise<void> {
    if (!this.doc) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.renderStageBanner(PLUGIN_COPY.pdfOffline, "retry", false);
      return;
    }
    this.renderStageLoading();

    const signed = await this.ensureSignedUrl();
    if (this.destroyed) return;
    if (!signed.ok) {
      if (signed.kind === "auth") {
        this.renderStageBanner(PLUGIN_COPY.pdfErrorAuth, "connect", true);
      } else if (signed.kind === "missing") {
        this.renderStageBanner(PLUGIN_COPY.pdfErrorMissing, undefined, true);
      } else if (signed.kind === "offline") {
        this.renderStageBanner(PLUGIN_COPY.pdfOffline, "retry", false);
      } else {
        this.renderStageBanner(PLUGIN_COPY.pdfErrorRetry, "retry", true);
      }
      return;
    }

    let bytes: ArrayBuffer;
    try {
      const response = await this.fetchFn()(signed.value.url);
      if (!response.ok) {
        throw new Error("pdf fetch failed");
      }
      bytes = await response.arrayBuffer();
    } catch {
      this.renderStageBanner(PLUGIN_COPY.pdfErrorRetry, "retry", true);
      return;
    }

    if (this.destroyed) return;
    this.pdfBytes = bytes;
    await this.paintPages(bytes);
  }

  private renderStageLoading(): void {
    const stage = this.stageEl;
    if (!stage) return;
    stage.empty();
    const loading = stage.createDiv({
      cls: "paper-pdf-message",
      attr: { "aria-live": "polite" },
    });
    loading.createDiv({ cls: "paper-pdf-progress" });
    loading.createSpan({ text: PLUGIN_COPY.pdfLoading });
  }

  private renderStageBanner(
    text: string,
    action: "retry" | "connect" | undefined,
    openInPaperEnabled: boolean,
  ): void {
    const stage = this.stageEl;
    if (!stage) return;
    stage.empty();
    const banner = stage.createDiv({
      cls: "paper-pdf-banner paper-pdf-banner-error",
      attr: { role: "alert" },
    });
    banner.createSpan({ text });
    if (action === "retry") {
      const retry = banner.createEl("button", {
        cls: "paper-reader-btn",
        text: PLUGIN_COPY.retry,
        attr: { type: "button" },
      });
      retry.addEventListener("click", () => void this.loadPdf());
    } else if (action === "connect") {
      const connect = banner.createEl("button", {
        cls: "paper-reader-btn",
        text: PLUGIN_COPY.connect,
        attr: { type: "button" },
      });
      connect.addEventListener("click", () => this.host.openConnect());
    }
    void openInPaperEnabled;
  }

  private async paintPages(bytes: ArrayBuffer): Promise<void> {
    const stage = this.stageEl;
    if (!stage) return;
    const pdfjs = await loadPdfjsLib();
    const data = bytes.slice(0);
    let pdf: PdfDocument;
    try {
      pdf = await pdfjs.getDocument({ data }).promise;
    } catch {
      this.renderStageBanner(PLUGIN_COPY.pdfErrorRetry, "retry", true);
      return;
    }
    if (this.destroyed) return;
    this.pdfDoc = pdf;
    this.pageCount = pdf.numPages;
    this.currentPage = 1;
    this.pageEls = new Array<HTMLElement | null>(pdf.numPages + 1).fill(null);

    stage.empty();
    const pagesRoot = stage.createDiv({ cls: "paper-pdf-pages" });

    for (let n = 1; n <= pdf.numPages; n += 1) {
      const pageEl = pagesRoot.createDiv({
        cls: "paper-pdf-page",
        attr: { "data-page-number": String(n) },
      });
      this.pageEls[n] = pageEl;
      try {
        const page = await pdf.getPage(n);
        const viewport = page.getViewport({ scale: this.zoom });
        const canvas = pageEl.createEl("canvas", { cls: "paper-pdf-page-canvas" });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        pageEl.style.width = `${viewport.width}px`;
        pageEl.style.height = `${viewport.height}px`;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        }
        const textLayer = pageEl.createDiv({ cls: "paper-pdf-text-layer textLayer" });
        textLayer.style.width = `${viewport.width}px`;
        textLayer.style.height = `${viewport.height}px`;
        if (typeof pdfjs.renderTextLayer === "function") {
          try {
            const textContent = await page.getTextContent();
            await pdfjs
              .renderTextLayer({
                textContentSource: textContent,
                container: textLayer,
                viewport,
              })
              .promise;
          } catch {
            // Text layer failure is non-fatal: canvas is still readable.
          }
        }
        const overlays = pageEl.createDiv({ cls: "paper-highlight-layer" });
        this.paintHighlightsForPage(overlays, n);
      } catch {
        pageEl.addClass("paper-pdf-page--failed");
        pageEl.createSpan({ text: `Page ${n} could not load.` });
      }
    }

    this.rerenderToolbar();
  }

  private paintHighlightsForPage(layer: HTMLElement, pageNumber: number): void {
    if (!this.doc) return;
    for (const h of this.doc.highlights) {
      if (h.pageNumber !== pageNumber || !h.position) continue;
      for (const rect of h.position.rects) {
        const mark = layer.createDiv({
          cls: "paper-highlight-rect",
          attr: {
            "data-mark-id": h.id,
            "aria-label": `Highlight on page ${pageNumber}`,
          },
        });
        mark.style.left = `${rect.x * 100}%`;
        mark.style.top = `${rect.y * 100}%`;
        mark.style.width = `${rect.width * 100}%`;
        mark.style.height = `${rect.height * 100}%`;
      }
    }
  }

  private async setZoom(next: number): Promise<void> {
    const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
    if (clamped === this.zoom) return;
    this.zoom = clamped;
    this.dismissSelectionBar();
    if (this.pdfBytes) {
      await this.paintPages(this.pdfBytes);
    }
  }

  // --- selection + floating bar ------------------------------------------

  private handleSelectionChange(): void {
    const stage = this.stageEl;
    if (!stage) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) {
      this.dismissSelectionBar();
      return;
    }
    const range = selection.getRangeAt(0);
    const pageEl = findEnclosingPage(range.commonAncestorContainer);
    if (!pageEl || !stage.contains(pageEl)) {
      this.dismissSelectionBar();
      return;
    }
    const pageNumber = Number(pageEl.dataset.pageNumber);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) return;

    const raw = selection.toString();
    const text = normalizeSelectedText(raw);
    if (text.length === 0) {
      this.dismissSelectionBar();
      return;
    }

    const pageRect = pageEl.getBoundingClientRect();
    const rects = Array.from(range.getClientRects());
    const pageClientRects: PageClientRect[] = rects.map((r) => ({
      x: r.left,
      y: r.top,
      width: r.width,
      height: r.height,
    }));
    const page: PageMetrics = {
      pageRect: {
        left: pageRect.left,
        top: pageRect.top,
        width: pageRect.width,
        height: pageRect.height,
      },
    };
    const normalized = normalizeClientRects(pageClientRects, page);

    this.pendingSelectionText = text;
    this.pendingSelectionPage = pageNumber;
    this.pendingSelectionPosition =
      normalized.length > 0
        ? { pageNumber, rects: normalized }
        : null;
    this.pendingSelectionContextBefore = null;
    this.pendingSelectionContextAfter = null;

    this.renderSelectionBar(rects, stage);
  }

  private renderSelectionBar(rects: DOMRect[], stage: HTMLElement): void {
    this.dismissSelectionBar();
    const unionTop = Math.min(...rects.map((r) => r.top));
    const unionBottom = Math.max(...rects.map((r) => r.bottom));
    const unionLeft = Math.min(...rects.map((r) => r.left));
    const unionRight = Math.max(...rects.map((r) => r.right));
    const stageRect = stage.getBoundingClientRect();

    const bar = this.contentEl.createDiv({
      cls: "paper-selection-bar",
      attr: {
        role: "dialog",
        "aria-label": PAPER_READER_COPY.selectionBarAria,
      },
    });
    const validation = validateSelection(this.pendingSelectionText);
    const explainBtn = bar.createEl("button", {
      cls: "paper-selection-explain",
      text: PAPER_READER_COPY.actionExplain,
      attr: {
        type: "button",
        "aria-label": PAPER_READER_COPY.actionExplainTooltip,
        title: validation.ok
          ? PAPER_READER_COPY.actionExplainTooltip
          : validation.reason === "too_long"
            ? PAPER_READER_COPY.actionSelectionTooLongTooltip
            : PAPER_READER_COPY.actionSelectionPunctuationTooltip,
      },
    });
    explainBtn.disabled = !validation.ok;
    explainBtn.addEventListener("click", () => void this.onExplain());

    const highlightBtn = bar.createEl("button", {
      cls: "paper-selection-highlight",
      text: PAPER_READER_COPY.actionHighlight,
      attr: {
        type: "button",
        "aria-label": PAPER_READER_COPY.actionHighlightTooltip,
        title: validation.ok
          ? PAPER_READER_COPY.actionHighlightTooltip
          : validation.reason === "too_long"
            ? PAPER_READER_COPY.actionSelectionTooLongTooltip
            : PAPER_READER_COPY.actionSelectionPunctuationTooltip,
      },
    });
    highlightBtn.disabled = !validation.ok;
    highlightBtn.addEventListener("click", () => void this.onHighlight());

    const copyBtn = bar.createEl("button", {
      cls: "paper-selection-copy",
      text: PAPER_READER_COPY.actionCopy,
      attr: {
        type: "button",
        "aria-label": PAPER_READER_COPY.actionCopyTooltip,
        title: PAPER_READER_COPY.actionCopyTooltip,
      },
    });
    copyBtn.addEventListener("click", () => {
      void navigator.clipboard?.writeText(this.pendingSelectionText);
      copyBtn.setText(PLUGIN_COPY.copied);
      window.setTimeout(() => {
        copyBtn.setText(PAPER_READER_COPY.actionCopy);
      }, PAPER_MOTION_MS.copyDwell);
    });

    const barSize = { width: bar.offsetWidth || 220, height: bar.offsetHeight || 36 };
    const placement = computeSelectionBarPlacement({
      selectionRect: {
        top: unionTop,
        bottom: unionBottom,
        left: unionLeft,
        width: unionRight - unionLeft,
      },
      stageRect: {
        top: stageRect.top,
        bottom: stageRect.bottom,
        left: stageRect.left,
        right: stageRect.right,
      },
      barSize,
    });
    bar.setCssStyles({
      position: "fixed",
      top: `${placement.top}px`,
      left: `${placement.left}px`,
    });
    bar.dataset.placement = placement.placement;
    this.selectionBarEl = bar;
  }

  private dismissSelectionBar(): void {
    if (this.selectionBarEl) {
      this.selectionBarEl.remove();
      this.selectionBarEl = null;
    }
  }

  // --- API actions --------------------------------------------------------

  private async onHighlight(): Promise<void> {
    if (!this.doc || !this.pendingSelectionText) return;
    const paperId = this.doc.paperId;
    const captured = {
      paperId,
      selectedText: this.pendingSelectionText,
      pageNumber: this.pendingSelectionPage ?? undefined,
      position: this.pendingSelectionPosition ?? undefined,
      contextBefore: this.pendingSelectionContextBefore ?? undefined,
      contextAfter: this.pendingSelectionContextAfter ?? undefined,
    };
    this.dismissSelectionBar();
    const result = await createHighlight(
      this.fetchFn(),
      this.host.getBaseUrl(),
      this.host.getToken(),
      captured,
    );
    if (!result.ok) {
      this.showToolbarBanner(
        result.kind === "auth"
          ? PAPER_READER_COPY.noticeAuthExpiredWrite
          : result.kind === "offline"
            ? PAPER_READER_COPY.noticeHighlightOffline
            : PAPER_READER_COPY.noticeHighlightSyncFailed,
      );
      return;
    }
    this.doc = addHighlightToPaperFile(this.doc, result.highlight);
    await this.persistDoc();
    this.renderSidebar();
    this.repaintHighlights();
  }

  private async onExplain(): Promise<void> {
    if (!this.doc || !this.pendingSelectionText) return;
    const paperId = this.doc.paperId;
    const captured = {
      paperId,
      selectedText: this.pendingSelectionText,
      pageNumber: this.pendingSelectionPage ?? undefined,
      position: this.pendingSelectionPosition ?? undefined,
    };
    this.dismissSelectionBar();
    const result: ExplainSelectionResult = await explainSelection(
      this.fetchFn(),
      this.host.getBaseUrl(),
      this.host.getToken(),
      captured,
    );
    if (!result.ok) {
      this.showToolbarBanner(
        result.kind === "auth"
          ? PAPER_READER_COPY.noticeAuthExpiredWrite
          : result.kind === "rate_limited"
            ? PAPER_READER_COPY.noticeRateLimited
            : PAPER_READER_COPY.cardExplainError,
      );
      return;
    }
    this.doc = upsertExplanationInPaperFile(
      this.doc,
      result.highlight,
      result.glossaryTerm,
    );
    await this.persistDoc();
    this.renderSidebar();
    this.repaintHighlights();
  }

  private async onDeleteHighlight(highlightId: string): Promise<void> {
    if (!this.doc) return;
    const result = await deleteHighlight(
      this.fetchFn(),
      this.host.getBaseUrl(),
      this.host.getToken(),
      highlightId,
    );
    if (!result.ok && result.kind !== "missing") {
      this.showToolbarBanner(PAPER_READER_COPY.noticeDeleteHighlightFailed);
      return;
    }
    this.doc = removeHighlightFromPaperFile(this.doc, highlightId);
    await this.persistDoc();
    this.renderSidebar();
    this.repaintHighlights();
  }

  private repaintHighlights(): void {
    if (!this.pageCount) return;
    for (let n = 1; n <= this.pageCount; n += 1) {
      const pageEl = this.pageEls[n];
      if (!pageEl) continue;
      const layer = pageEl.querySelector<HTMLElement>(".paper-highlight-layer");
      if (!layer) continue;
      layer.empty();
      this.paintHighlightsForPage(layer, n);
    }
  }

  private async persistDoc(): Promise<void> {
    if (!this.doc || !this.file) return;
    const next = serializePaperFile(this.doc);
    if (next === this.data) return;
    this.data = next;
    await this.app.vault.modify(this.file, next);
  }

  private showToolbarBanner(text: string): void {
    const body = this.bodyEl;
    if (!body) return;
    let banner = body.querySelector<HTMLElement>(".paper-reader-banner");
    if (!banner) {
      banner = body.createDiv({
        cls: "paper-reader-banner paper-reader-banner--error",
        attr: { role: "alert" },
      });
      body.insertBefore(banner, body.firstChild);
    }
    banner.empty();
    banner.createSpan({ text });
    const dismiss = banner.createEl("button", {
      cls: "paper-reader-btn",
      text: PLUGIN_COPY.dismiss,
      attr: { type: "button" },
    });
    dismiss.addEventListener("click", () => banner?.remove());
  }

  private jumpToHighlight(highlightId: string, pageNumber: number | null): void {
    if (!this.stageEl) return;
    if (pageNumber != null) {
      const pageEl = this.pageEls[pageNumber];
      if (pageEl) {
        const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : "smooth";
        pageEl.scrollIntoView({ block: "start", behavior });
      }
    }
    flashHighlightGroup(this.stageEl, highlightId);
  }
}

function findEnclosingPage(node: Node | null): HTMLElement | null {
  let n: Node | null = node;
  while (n && n !== document.body) {
    if (n.nodeType === Node.ELEMENT_NODE) {
      const el = n as HTMLElement;
      if (el.classList.contains("paper-pdf-page")) {
        return el;
      }
    }
    n = n.parentNode;
  }
  return null;
}

let pdfjsCached: PdfjsLib | null = null;

async function loadPdfjsLib(): Promise<PdfjsLib> {
  if (!pdfjsCached) {
    pdfjsCached = (await loadPdfJs()) as PdfjsLib;
  }
  return pdfjsCached;
}

/**
 * Exported predicate for the plugin's icon / picker code to decide whether
 * a file is a plugin-owned `.paper` pointer. Delegates to `paper-file.ts`.
 */
export function isPaperReaderFileContent(raw: string): boolean {
  return isPaperFileContent(raw);
}
