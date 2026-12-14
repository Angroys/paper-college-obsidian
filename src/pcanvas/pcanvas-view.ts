/**
 * Custom Obsidian `TextFileView` for `.pcanvas` Paper canvas files.
 *
 * Responsibilities:
 * - Parses the `.pcanvas` JSON (written by `canvas/generate.ts`, T3).
 * - Renders Paper's research graph: papers, projects, glossary terms,
 *   highlights, cite-add provenance edges.
 * - Pan / zoom / focus with the `PcanvasCameraEngine` from
 *   `camera-motion.ts`. Honors `prefers-reduced-motion`.
 * - LOD: nodes collapse to simplified boxes at low zoom.
 * - Search, filter (type + project + added-from only) and preset switcher
 *   driven by the pure state in `pcanvas-state.ts`.
 * - Minimap overlay projecting the whole graph.
 * - Click-through: double-click a paper/term/canvas node opens the
 *   corresponding `.paper` / `.md` / `.pcanvas` file via the workspace.
 *
 * The `.pcanvas` text is kept verbatim across edits; this view is read-only
 * and does not mutate the file (`getViewData()` returns the raw text,
 * `save()` is never requested). All DOM wiring lives here; every piece of
 * logic that can be, is in the sibling pure modules so vitest can test it.
 */
import {
  normalizePath,
  TextFileView,
  TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import type { Viewport } from "../canvas-zoom-logic";
import { sameViewport } from "../canvas-zoom-logic";
import { PCANVAS_COPY, pcanvasTabTitle } from "../copy";
import { DEFAULT_PRESET_ID, SHIPPED_PRESETS } from "../canvas/presets";
import type { CanvasDocument, CanvasNode } from "../canvas/types";
import { PCANVAS_VIEW_TYPE, libraryUrl, DEFAULT_BASE_URL } from "../urls";
import { PcanvasCameraEngine, setSurfaceVisible } from "./camera-motion";
import {
  buildMinimap,
  computeVisibility,
  documentBBox,
  documentPresetId,
  edgeStyle,
  EMPTY_FILTER,
  fitToBBox,
  isFilterEmpty,
  lodLevel,
  nodeBBox,
  nodeOpenTarget,
  parsePcanvas,
  subsetBBox,
  type PcanvasFilter,
  type VisibilityResult,
} from "./pcanvas-state";

export { PCANVAS_VIEW_TYPE };

const MIN_ZOOM = -4;
const MAX_ZOOM = 1;
const WHEEL_ZOOM_STEP = 0.2;
const BUTTON_ZOOM_STEP = 0.25;

export interface PcanvasViewHost {
  /** The base URL used for `Open in Paper` links; defaults to paper.college. */
  getBaseUrl: () => string;
  /** Returns `true` when the "animate canvas zoom" setting is on. */
  getAnimateZoom: () => boolean;
}

export type PcanvasViewState = {
  /** Last-committed viewport for session-restore. */
  viewport?: Viewport;
  minimapHidden?: boolean;
};

/**
 * Custom `TextFileView` for `.pcanvas`. Read-only view: `getViewData()` just
 * returns the original text, and `clear()` wipes rendered state.
 */
export class PcanvasView extends TextFileView {
  private readonly host: PcanvasViewHost;

  // Parsed document + current filter/search.
  private document: CanvasDocument | null = null;
  private parseReason: string = "empty";
  private filter: PcanvasFilter = { ...EMPTY_FILTER };
  private visibility: VisibilityResult = {
    visibleNodes: new Set<string>(),
    visibleEdges: new Set<string>(),
    queryMatches: new Set<string>(),
  };

  // Viewport (`x`, `y` = canvas coords at the stage centre; `zoom` = log2).
  private viewport: Viewport = { x: 0, y: 0, zoom: 0 };
  private minimapHidden = false;
  private focusStack: Viewport[] = [];
  private selectedNodeId: string | null = null;

  // DOM.
  private root: HTMLElement | null = null;
  private toolbar: HTMLElement | null = null;
  private stage: HTMLElement | null = null;
  private world: HTMLElement | null = null;
  private edgesSvg: SVGSVGElement | null = null;
  private nodesLayer: HTMLElement | null = null;
  private minimap: HTMLElement | null = null;
  private minimapGraph: HTMLElement | null = null;
  private minimapFrame: HTMLElement | null = null;
  private searchInput: HTMLInputElement | null = null;
  private filterTypeSelect: HTMLSelectElement | null = null;
  private filterProjectSelect: HTMLSelectElement | null = null;
  private filterCiteAddBox: HTMLInputElement | null = null;
  private presetSelect: HTMLSelectElement | null = null;
  private liveRegion: HTMLElement | null = null;

  private camera: PcanvasCameraEngine | null = null;

  constructor(leaf: WorkspaceLeaf, host: PcanvasViewHost) {
    super(leaf);
    this.host = host;
  }

  getViewType(): string {
    return PCANVAS_VIEW_TYPE;
  }

  getIcon(): string {
    return "paper-canvas";
  }

  canAcceptExtension(extension: string): boolean {
    return extension === "pcanvas";
  }

  getDisplayText(): string {
    const name = this.file ? baseName(this.file.path) : null;
    return pcanvasTabTitle(name);
  }

  getViewData(): string {
    return this.data;
  }

  setViewData(data: string, clear: boolean): void {
    this.data = data;
    if (clear) this.clear();
    const parsed = parsePcanvas(data);
    this.document = parsed.document;
    this.parseReason = parsed.reason;
    this.filter = { ...EMPTY_FILTER };
    this.selectedNodeId = null;
    this.focusStack = [];
    this.recomputeVisibility();
    this.mount();
    // Fit the whole graph on first render.
    if (this.document && this.stage) {
      const vp = this.computeFitViewport();
      if (vp) this.viewport = vp;
    }
    this.renderAll();
  }

  clear(): void {
    this.document = null;
    this.visibility = {
      visibleNodes: new Set<string>(),
      visibleEdges: new Set<string>(),
      queryMatches: new Set<string>(),
    };
    this.selectedNodeId = null;
    this.focusStack = [];
    if (this.nodesLayer) this.nodesLayer.empty();
    if (this.edgesSvg) while (this.edgesSvg.firstChild) this.edgesSvg.removeChild(this.edgesSvg.firstChild);
  }

  async onOpen(): Promise<void> {
    // The container may render before `setViewData`; mount an empty shell.
    this.mount();
  }

  async onClose(): Promise<void> {
    if (this.camera) {
      this.camera.destroy();
      this.camera = null;
    }
    this.clear();
    this.root = null;
  }

  getState(): PcanvasViewState {
    return {
      viewport: { x: this.viewport.x, y: this.viewport.y, zoom: this.viewport.zoom },
      minimapHidden: this.minimapHidden,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    const next = (state ?? {}) as PcanvasViewState;
    if (next.viewport && isViewport(next.viewport)) {
      this.viewport = { ...next.viewport };
    }
    if (typeof next.minimapHidden === "boolean") {
      this.minimapHidden = next.minimapHidden;
    }
    this.renderAll();
  }

  // --- Mounting -----------------------------------------------------------

  private mount(): void {
    const parent = this.contentEl;
    if (!parent) return;
    if (this.root && parent.contains(this.root)) return;
    parent.empty();
    parent.addClass("pcanvas-view");

    this.root = parent.createDiv({ cls: "pcanvas-root" });
    this.toolbar = this.root.createDiv({ cls: "pcanvas-toolbar" });
    this.buildToolbar(this.toolbar);

    const body = this.root.createDiv({ cls: "pcanvas-body" });
    this.stage = body.createDiv({ cls: "pcanvas-stage", attr: { tabindex: "0" } });
    this.world = this.stage.createDiv({ cls: "pcanvas-world" });

    const svg = this.world.createSvg("svg", { cls: "pcanvas-edges", attr: { "aria-hidden": "true" } });
    this.edgesSvg = svg;

    this.nodesLayer = this.world.createDiv({ cls: "pcanvas-nodes" });

    // Minimap overlay.
    this.minimap = this.stage.createDiv({ cls: "pcanvas-minimap", attr: { role: "region", "aria-label": PCANVAS_COPY.a11yMinimap } });
    this.minimapGraph = this.minimap.createDiv({ cls: "pcanvas-minimap-graph" });
    this.minimapFrame = this.minimap.createDiv({ cls: "pcanvas-minimap-frame" });

    this.liveRegion = this.root.createDiv({ cls: "pcanvas-live", attr: { "aria-live": "polite", role: "status" } });

    this.installInteraction();
    this.installCamera();
  }

  private buildToolbar(bar: HTMLElement): void {
    bar.setAttr("role", "toolbar");
    bar.setAttr("aria-label", PCANVAS_COPY.a11yToolbar);

    // Search input.
    const search = bar.createDiv({ cls: "pcanvas-toolbar-search" });
    this.searchInput = search.createEl("input", {
      type: "search",
      cls: "pcanvas-search-input",
      attr: {
        placeholder: PCANVAS_COPY.searchPlaceholder,
        "aria-label": PCANVAS_COPY.searchInputAriaLabel,
      },
    });
    this.searchInput.addEventListener("input", () => {
      if (!this.searchInput) return;
      this.filter = { ...this.filter, query: this.searchInput.value };
      this.applyFilterChange();
    });

    // Type filter.
    const typeWrap = bar.createDiv({ cls: "pcanvas-toolbar-filter" });
    typeWrap.createEl("label", { cls: "pcanvas-filter-label", text: PCANVAS_COPY.filterTypeLabel });
    this.filterTypeSelect = typeWrap.createEl("select", { cls: "pcanvas-filter-type" });
    const typeOptions: Array<[PcanvasFilter["type"], string]> = [
      ["all", PCANVAS_COPY.filterTypeAll],
      ["papers", PCANVAS_COPY.filterTypePapers],
      ["projects", PCANVAS_COPY.filterTypeProjects],
      ["terms", PCANVAS_COPY.filterTypeTerms],
      ["highlights", PCANVAS_COPY.filterTypeHighlights],
    ];
    for (const [value, label] of typeOptions) {
      const opt = this.filterTypeSelect.createEl("option", { value, text: label });
      if (value === this.filter.type) opt.selected = true;
    }
    this.filterTypeSelect.addEventListener("change", () => {
      if (!this.filterTypeSelect) return;
      this.filter = { ...this.filter, type: this.filterTypeSelect.value as PcanvasFilter["type"] };
      this.applyFilterChange();
    });

    // Project filter.
    const projWrap = bar.createDiv({ cls: "pcanvas-toolbar-filter" });
    projWrap.createEl("label", { cls: "pcanvas-filter-label", text: PCANVAS_COPY.filterProjectLabel });
    this.filterProjectSelect = projWrap.createEl("select", { cls: "pcanvas-filter-project" });
    this.filterProjectSelect.addEventListener("change", () => {
      if (!this.filterProjectSelect) return;
      const value = this.filterProjectSelect.value;
      this.filter = { ...this.filter, projectId: value ? value : null };
      this.applyFilterChange();
    });

    // Added-from only.
    const citeWrap = bar.createDiv({ cls: "pcanvas-toolbar-filter" });
    this.filterCiteAddBox = citeWrap.createEl("input", { type: "checkbox", cls: "pcanvas-filter-cite" });
    citeWrap.createEl("label", { cls: "pcanvas-filter-label", text: PCANVAS_COPY.filterProvenanceAddedFrom });
    this.filterCiteAddBox.addEventListener("change", () => {
      if (!this.filterCiteAddBox) return;
      this.filter = { ...this.filter, addedFromOnly: this.filterCiteAddBox.checked };
      this.applyFilterChange();
    });

    // Preset switcher (display only — rebuild lives in the plugin command).
    const presetWrap = bar.createDiv({ cls: "pcanvas-toolbar-preset" });
    presetWrap.createEl("label", { cls: "pcanvas-filter-label", text: PCANVAS_COPY.toolbarPresetFallback });
    this.presetSelect = presetWrap.createEl("select", {
      cls: "pcanvas-preset-select",
      attr: { "aria-label": PCANVAS_COPY.toolbarPresetTooltip },
    });
    for (const preset of SHIPPED_PRESETS) {
      this.presetSelect.createEl("option", { value: preset.id, text: preset.name });
    }

    // Zoom HUD.
    const hud = bar.createDiv({ cls: "pcanvas-hud" });
    hud.setAttr("role", "group");
    hud.setAttr("aria-label", PCANVAS_COPY.a11yHud);
    const zoomOut = hud.createEl("button", {
      cls: "pcanvas-hud-btn",
      text: "-",
      attr: { type: "button", "aria-label": PCANVAS_COPY.hudZoomOut, title: PCANVAS_COPY.hudZoomOut },
    });
    zoomOut.addEventListener("click", () => this.stepZoom(-BUTTON_ZOOM_STEP));
    const zoomIn = hud.createEl("button", {
      cls: "pcanvas-hud-btn",
      text: "+",
      attr: { type: "button", "aria-label": PCANVAS_COPY.hudZoomIn, title: PCANVAS_COPY.hudZoomIn },
    });
    zoomIn.addEventListener("click", () => this.stepZoom(BUTTON_ZOOM_STEP));
    const reset = hud.createEl("button", {
      cls: "pcanvas-hud-btn pcanvas-hud-reset",
      text: PCANVAS_COPY.hudResetView,
      attr: { type: "button", title: PCANVAS_COPY.hudResetViewTooltip },
    });
    reset.addEventListener("click", () => this.resetView());
    const toggleMm = hud.createEl("button", {
      cls: "pcanvas-hud-btn pcanvas-hud-minimap",
      text: PCANVAS_COPY.hudHideMinimap,
      attr: { type: "button" },
    });
    toggleMm.addEventListener("click", () => {
      this.minimapHidden = !this.minimapHidden;
      toggleMm.textContent = this.minimapHidden ? PCANVAS_COPY.hudShowMinimap : PCANVAS_COPY.hudHideMinimap;
      if (this.minimap && this.camera) {
        setSurfaceVisible(this.minimap, !this.minimapHidden, this.camera.prefersReducedMotion);
      } else if (this.minimap) {
        this.minimap.hidden = this.minimapHidden;
      }
    });
  }

  // --- Interaction --------------------------------------------------------

  private installInteraction(): void {
    const stage = this.stage;
    if (!stage) return;

    // Wheel = pan; wheel + Ctrl/Meta = zoom at pointer.
    stage.addEventListener(
      "wheel",
      (ev: WheelEvent) => {
        ev.preventDefault();
        this.camera?.pingWheelGesture();
        if (ev.ctrlKey || ev.metaKey) {
          const dz = -Math.sign(ev.deltaY) * WHEEL_ZOOM_STEP;
          this.zoomAt(ev.offsetX, ev.offsetY, dz);
        } else {
          const scale = Math.pow(2, this.viewport.zoom);
          this.viewport = {
            x: this.viewport.x + ev.deltaX / scale,
            y: this.viewport.y + ev.deltaY / scale,
            zoom: this.viewport.zoom,
          };
          this.applyViewport(this.viewport);
        }
      },
      { passive: false },
    );

    // Drag-pan on primary button over empty stage.
    let dragStart: { x: number; y: number; vp: Viewport } | null = null;
    stage.addEventListener("pointerdown", (ev: PointerEvent) => {
      if (ev.button !== 0 && ev.button !== 1) return;
      const target = ev.target as HTMLElement | null;
      if (target && target.closest(".pcanvas-node")) return;
      dragStart = { x: ev.clientX, y: ev.clientY, vp: { ...this.viewport } };
      stage.setPointerCapture(ev.pointerId);
      this.camera?.beginPointerGesture();
    });
    stage.addEventListener("pointermove", (ev: PointerEvent) => {
      if (!dragStart) return;
      const scale = Math.pow(2, this.viewport.zoom);
      this.viewport = {
        x: dragStart.vp.x - (ev.clientX - dragStart.x) / scale,
        y: dragStart.vp.y - (ev.clientY - dragStart.y) / scale,
        zoom: this.viewport.zoom,
      };
      this.applyViewport(this.viewport);
    });
    const endDrag = (): void => {
      dragStart = null;
      this.camera?.endPointerGesture();
    };
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);

    // Keyboard: Esc steps back out of focus; +/- zoom; arrows pan.
    stage.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && this.focusStack.length > 0) {
        ev.preventDefault();
        this.stepBack();
        return;
      }
      if (ev.key === "+" || (ev.key === "=" && ev.shiftKey)) {
        ev.preventDefault();
        this.stepZoom(BUTTON_ZOOM_STEP);
        return;
      }
      if (ev.key === "-" || ev.key === "_") {
        ev.preventDefault();
        this.stepZoom(-BUTTON_ZOOM_STEP);
        return;
      }
    });

    // Minimap scrubbing.
    if (this.minimapGraph) {
      let scrubbing = false;
      const scrub = (ev: PointerEvent): void => {
        if (!this.document || !this.minimap) return;
        const rect = this.minimap.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        const bbox = documentBBox(this.document.nodes);
        if (!bbox) return;
        const size = { width: rect.width, height: rect.height };
        const mm = buildMinimap(this.document, this.viewport, this.stageSize(), size);
        if (mm.scale <= 0) return;
        const margin = 4;
        const canvasX = (x - margin) / mm.scale + bbox.minX;
        const canvasY = (y - margin) / mm.scale + bbox.minY;
        this.viewport = { x: canvasX, y: canvasY, zoom: this.viewport.zoom };
        this.applyViewport(this.viewport);
      };
      this.minimap?.addEventListener("pointerdown", (ev: PointerEvent) => {
        if (ev.button !== 0) return;
        scrubbing = true;
        (this.minimap as HTMLElement).setPointerCapture(ev.pointerId);
        scrub(ev);
      });
      this.minimap?.addEventListener("pointermove", (ev: PointerEvent) => {
        if (scrubbing) scrub(ev);
      });
      const end = (): void => {
        scrubbing = false;
      };
      this.minimap?.addEventListener("pointerup", end);
      this.minimap?.addEventListener("pointercancel", end);
    }
  }

  private installCamera(): void {
    if (!this.stage || !this.world) return;
    const win = this.stage.ownerDocument.defaultView || window;
    this.camera = new PcanvasCameraEngine({
      win,
      stageEl: this.stage,
      viewEl: this.world,
      getViewport: () => ({ ...this.viewport }),
      applyViewport: (v) => {
        this.viewport = { ...v };
        this.renderViewport();
      },
      getAnimateSetting: () => this.host.getAnimateZoom(),
      getNodeCount: () => (this.document ? this.document.nodes.length : 0),
    });
  }

  // --- Rendering ----------------------------------------------------------

  private renderAll(): void {
    this.renderToolbarOptions();
    this.renderStageState();
    this.renderEdges();
    this.renderNodes();
    this.renderMinimap();
    this.renderViewport();
  }

  private renderToolbarOptions(): void {
    if (!this.filterProjectSelect) return;
    const select = this.filterProjectSelect;
    while (select.firstChild) select.removeChild(select.firstChild);
    select.createEl("option", { value: "", text: PCANVAS_COPY.filterProjectAll });
    if (this.document) {
      for (const n of this.document.nodes) {
        if (n.type !== "group") continue;
        const opt = select.createEl("option", { value: n.id, text: n.label });
        if (this.filter.projectId === n.id) opt.selected = true;
      }
    }
    if (this.presetSelect) {
      const current = this.document ? documentPresetId(this.document) : DEFAULT_PRESET_ID;
      for (const opt of Array.from(this.presetSelect.options)) {
        opt.selected = opt.value === current;
      }
    }
  }

  private renderStageState(): void {
    if (!this.root) return;
    this.root.dataset.lod = lodLevel(this.viewport.zoom);
    if (this.document) {
      this.root.dataset.state = "ok";
    } else {
      this.root.dataset.state = this.parseReason;
    }
  }

  private renderEdges(): void {
    const svg = this.edgesSvg;
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!this.document) return;
    const nodes = new Map(this.document.nodes.map((n) => [n.id, n]));
    const bbox = documentBBox(this.document.nodes);
    if (!bbox) return;
    svg.setAttribute("width", String(bbox.maxX - bbox.minX));
    svg.setAttribute("height", String(bbox.maxY - bbox.minY));
    svg.setAttribute("viewBox", `${bbox.minX} ${bbox.minY} ${bbox.maxX - bbox.minX} ${bbox.maxY - bbox.minY}`);
    for (const e of this.document.edges) {
      if (!this.visibility.visibleEdges.has(e.id)) continue;
      const from = nodes.get(e.fromNode);
      const to = nodes.get(e.toNode);
      if (!from || !to) continue;
      const style = edgeStyle(e);
      const p1 = sidePoint(from, e.fromSide);
      const p2 = sidePoint(to, e.toSide);
      const classes = ["pcanvas-edge", `pcanvas-edge-${style.kind}`];
      if (style.arrow) classes.push("pcanvas-edge-arrow");
      const line = svg.createSvg("path", {
        cls: classes.join(" "),
        attr: {
          d: `M${p1.x} ${p1.y} L${p2.x} ${p2.y}`,
          ...(style.dashed ? { "stroke-dasharray": "5 3" } : {}),
        },
      });
      void line;
    }
  }

  private renderNodes(): void {
    const layer = this.nodesLayer;
    if (!layer) return;
    layer.empty();
    if (!this.document) {
      this.renderEmptyState(layer);
      return;
    }
    for (const n of this.document.nodes) {
      if (!this.visibility.visibleNodes.has(n.id)) continue;
      const el = this.renderNode(n);
      layer.appendChild(el);
    }
  }

  private renderNode(node: CanvasNode): HTMLElement {
    const el = createDiv();
    el.classList.add("pcanvas-node");
    el.classList.add(`pcanvas-node-${node.type}`);
    const kind = node.paperCollege?.kind ?? null;
    if (kind) {
      el.classList.add(`pcanvas-node-kind-${kind}`);
      el.dataset.paperKind = kind;
    }
    el.dataset.nodeId = node.id;
    el.style.setProperty("left", `${node.x}px`);
    el.style.setProperty("top", `${node.y}px`);
    el.style.setProperty("width", `${node.width}px`);
    el.style.setProperty("height", `${node.height}px`);
    if (node.color) el.style.setProperty("--pcanvas-node-color", node.color);

    const label = nodeLabel(node);
    const title = el.createDiv({ cls: "pcanvas-node-title", text: label });
    title.setAttr("aria-label", label);

    if (this.visibility.queryMatches.has(node.id)) {
      el.classList.add("is-match");
    }
    if (this.selectedNodeId === node.id) {
      el.classList.add("is-selected");
    }

    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.selectedNodeId = node.id;
      this.renderNodes();
    });
    el.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void this.activateNode(node);
    });
    el.tabIndex = 0;
    el.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        void this.activateNode(node);
      }
    });
    return el;
  }

  private renderEmptyState(layer: HTMLElement): void {
    const state = layer.createDiv({ cls: "pcanvas-empty" });
    switch (this.parseReason) {
      case "empty":
        state.createEl("h3", { text: PCANVAS_COPY.emptyLibraryTitle });
        state.createEl("p", { text: PCANVAS_COPY.emptyLibraryBody });
        break;
      case "unsupported-version":
        state.createEl("h3", { text: PCANVAS_COPY.errorMalformedTitle });
        state.createEl("p", { text: PCANVAS_COPY.errorUnsupportedVersionBody });
        break;
      case "invalid-json":
      case "not-paper-canvas":
      default:
        state.createEl("h3", { text: PCANVAS_COPY.errorMalformedTitle });
        state.createEl("p", { text: PCANVAS_COPY.errorMalformedBody });
        break;
    }
  }

  private renderMinimap(): void {
    if (!this.minimap || !this.minimapGraph || !this.minimapFrame) return;
    this.minimap.hidden = this.minimapHidden || !this.document;
    if (!this.document || this.minimapHidden) return;
    const rect = this.minimap.getBoundingClientRect();
    const size = { width: rect.width || 160, height: rect.height || 120 };
    const mm = buildMinimap(this.document, this.viewport, this.stageSize(), size);
    this.minimapGraph.empty();
    for (const r of mm.rects) {
      const el = this.minimapGraph.createDiv({ cls: "pcanvas-minimap-node" });
      if (r.kind) el.classList.add(`pcanvas-minimap-node-${r.kind}`);
      el.style.left = `${r.x}px`;
      el.style.top = `${r.y}px`;
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;
    }
    this.minimapFrame.style.left = `${mm.viewport.x}px`;
    this.minimapFrame.style.top = `${mm.viewport.y}px`;
    this.minimapFrame.style.width = `${mm.viewport.width}px`;
    this.minimapFrame.style.height = `${mm.viewport.height}px`;
  }

  private renderViewport(): void {
    if (!this.world || !this.stage) return;
    const size = this.stageSize();
    const scale = Math.pow(2, this.viewport.zoom);
    // Translate so that `viewport.x/y` (canvas coords) sit at the stage centre.
    const tx = size.width / 2 - this.viewport.x * scale;
    const ty = size.height / 2 - this.viewport.y * scale;
    this.world.style.setProperty("--pcanvas-world-transform", `translate(${tx}px, ${ty}px) scale(${scale})`);
    this.world.style.setProperty("transform", `translate(${tx}px, ${ty}px) scale(${scale})`);
    this.renderStageState();
    this.renderMinimap();
  }

  // --- Interaction helpers -----------------------------------------------

  private applyFilterChange(): void {
    this.recomputeVisibility();
    this.renderNodes();
    this.renderEdges();
    if (isFilterEmpty(this.filter)) {
      this.announce(PCANVAS_COPY.liveFiltersCleared);
    } else if (this.visibility.visibleNodes.size === 0 && this.filter.query.length > 0) {
      this.announce(PCANVAS_COPY.liveSearchNoMatches);
    }
  }

  private recomputeVisibility(): void {
    if (!this.document) {
      this.visibility = {
        visibleNodes: new Set<string>(),
        visibleEdges: new Set<string>(),
        queryMatches: new Set<string>(),
      };
      return;
    }
    this.visibility = computeVisibility(this.document, this.filter);
  }

  private stepZoom(delta: number): void {
    const next = clamp(this.viewport.zoom + delta, MIN_ZOOM, MAX_ZOOM);
    const target: Viewport = { x: this.viewport.x, y: this.viewport.y, zoom: next };
    if (this.camera) {
      this.camera.flyTo(target, "zoom-step");
    } else {
      this.applyViewport(target);
    }
  }

  private zoomAt(offsetX: number, offsetY: number, delta: number): void {
    const size = this.stageSize();
    const prevScale = Math.pow(2, this.viewport.zoom);
    const nextZoom = clamp(this.viewport.zoom + delta, MIN_ZOOM, MAX_ZOOM);
    const nextScale = Math.pow(2, nextZoom);
    // Keep the canvas point under the pointer stable.
    const canvasX = this.viewport.x + (offsetX - size.width / 2) / prevScale;
    const canvasY = this.viewport.y + (offsetY - size.height / 2) / prevScale;
    this.viewport = {
      x: canvasX - (offsetX - size.width / 2) / nextScale,
      y: canvasY - (offsetY - size.height / 2) / nextScale,
      zoom: nextZoom,
    };
    this.applyViewport(this.viewport);
  }

  private applyViewport(v: Viewport): void {
    if (!sameViewport(this.viewport, v)) {
      this.viewport = { ...v };
    }
    this.renderViewport();
  }

  private resetView(): void {
    const target = this.computeFitViewport();
    if (!target || !this.camera) return;
    this.focusStack = [];
    this.camera.flyTo(target, "reset");
    this.announce(PCANVAS_COPY.liveViewReset);
  }

  private stepBack(): void {
    const target = this.focusStack.pop();
    if (!target || !this.camera) return;
    this.camera.flyTo(target, "step-back");
  }

  private focusNode(node: CanvasNode): void {
    const bbox = subsetBBox(this.document?.nodes ?? [], new Set([node.id])) ?? nodeBBox(node);
    const target = fitToBBox(bbox, this.stageSize(), 96);
    if (!target || !this.camera) return;
    this.focusStack.push({ ...this.viewport });
    this.camera.flyTo(target, "focus");
  }

  private async activateNode(node: CanvasNode): Promise<void> {
    const target = nodeOpenTarget(node);
    if (target.kind === "none") return;
    if (target.kind === "canvas" || target.kind === "paper" || target.kind === "note") {
      await this.openVaultPath(target.path);
      return;
    }
    if (target.kind === "paper-url" && target.paperId) {
      const base = this.host.getBaseUrl() || DEFAULT_BASE_URL;
      window.open(libraryUrl(base, target.paperId), "_blank");
    }
    // Groups: focus them.
    if (node.type === "group") this.focusNode(node);
  }

  private async openVaultPath(syncFolderRelativePath: string): Promise<void> {
    const folder = this.resolveSyncFolder();
    const joined = folder
      ? `${folder}/${syncFolderRelativePath}`.replace(/\/+/g, "/")
      : syncFolderRelativePath;
    const normalized = normalizePath(joined);
    const file = this.app.vault.getAbstractFileByPath(normalized);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(false).openFile(file);
      return;
    }
    // Fall back to openLinkText so Obsidian can resolve an un-synced path.
    await this.app.workspace.openLinkText(syncFolderRelativePath, folder ?? "", false);
  }

  /** The folder a `.pcanvas` lives in — its sync folder, by convention. */
  private resolveSyncFolder(): string | null {
    if (!this.file) return null;
    const idx = this.file.path.lastIndexOf("/");
    if (idx <= 0) return null;
    const dir = this.file.path.slice(0, idx);
    // Overview canvases live at the sync-folder root; project/paper/term canvases
    // live one level deeper. Walk up until we find a folder whose children look
    // like a sync folder, otherwise fall back to the parent folder.
    const parts = dir.split("/");
    while (parts.length > 0) {
      const candidate = parts.join("/");
      if (candidate.length === 0) return null;
      // Heuristic: the sync folder is the deepest ancestor that is not named
      // Papers/Projects/Terms/Glossary.
      const last = parts[parts.length - 1];
      if (last === "Papers" || last === "Projects" || last === "Terms" || last === "Glossary") {
        parts.pop();
        continue;
      }
      return candidate;
    }
    return null;
  }

  private computeFitViewport(): Viewport | null {
    if (!this.document) return null;
    const bbox = documentBBox(this.document.nodes);
    if (!bbox) return null;
    return fitToBBox(bbox, this.stageSize(), 64);
  }

  private stageSize(): { width: number; height: number } {
    if (!this.stage) return { width: 1000, height: 800 };
    const rect = this.stage.getBoundingClientRect();
    return {
      width: rect.width || 1000,
      height: rect.height || 800,
    };
  }

  private announce(text: string): void {
    if (!this.liveRegion) return;
    this.liveRegion.textContent = "";
    // Rewrite in a microtask so repeated identical strings still fire SR.
    const message = text;
    void Promise.resolve().then(() => {
      if (this.liveRegion) this.liveRegion.textContent = message;
    });
  }
}

// --- Pure helpers used by the view (kept co-located) -----------------------

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function baseName(path: string): string {
  const last = path.split("/").pop() || path;
  return last.replace(/\.(pcanvas|canvas)$/, "");
}

function nodeLabel(node: CanvasNode): string {
  if (node.type === "text") {
    const first = node.text.split("\n")[0] || "";
    return first.replace(/^#+\s*/, "").trim();
  }
  if (node.type === "group") return node.label;
  const last = node.file.split("/").pop() || node.file;
  return last.replace(/\.(md|paper|pcanvas|canvas)$/, "");
}

function sidePoint(
  node: CanvasNode,
  side: "top" | "right" | "bottom" | "left",
): { x: number; y: number } {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  switch (side) {
    case "top":
      return { x: cx, y: node.y };
    case "bottom":
      return { x: cx, y: node.y + node.height };
    case "left":
      return { x: node.x, y: cy };
    case "right":
      return { x: node.x + node.width, y: cy };
  }
}

function isViewport(value: unknown): value is Viewport {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<Viewport>;
  return (
    typeof v.x === "number" &&
    typeof v.y === "number" &&
    typeof v.zoom === "number" &&
    Number.isFinite(v.x) &&
    Number.isFinite(v.y) &&
    Number.isFinite(v.zoom)
  );
}
