/**
 * Pure state model for the `.pcanvas` Paper canvas `TextFileView`.
 *
 * This module imports no `obsidian` runtime: parsing, bbox math, LOD level
 * derivation, viewport fit, search/filter matching, minimap projection and
 * click-through target resolution are all unit-tested without a vault. The
 * view (`pcanvas-view.ts`) wires these pure helpers to Obsidian's DOM and
 * `WorkspaceLeaf.openFile`.
 *
 * The `.pcanvas` file format is written by `canvas/generate.ts` (T3) — this
 * module consumes `CanvasDocument` directly and does not re-implement it.
 */
import { parseGeneratedCanvas, documentNodeKind } from "../canvas/css-injector";
import type {
  BBox,
  Size,
  Viewport,
} from "../canvas-zoom-logic";
import { bboxFromRect, fitViewport } from "../canvas-zoom-logic";
import type {
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasNodeKind,
} from "../canvas/types";

export type { BBox, Size, Viewport };

// --- Parsing ----------------------------------------------------------------

export interface PcanvasParseResult {
  document: CanvasDocument | null;
  reason: "ok" | "empty" | "invalid-json" | "not-paper-canvas" | "unsupported-version";
}

/**
 * Parses a `.pcanvas` file's text. Returns `{ document, reason }` so the view
 * can tell an empty editor from a file that is not a Paper canvas and from
 * one written by a newer schema. Only schemaVersion 3 is accepted.
 */
export function parsePcanvas(text: string): PcanvasParseResult {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { document: null, reason: "empty" };
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return { document: null, reason: "invalid-json" };
  }
  const doc = parseGeneratedCanvas(JSON.stringify(raw));
  if (!doc) {
    if (raw && typeof raw === "object") {
      const meta = (raw as { paperCollege?: { source?: unknown } }).paperCollege;
      if (!meta || meta.source !== "paper.college") {
        return { document: null, reason: "not-paper-canvas" };
      }
    }
    return { document: null, reason: "not-paper-canvas" };
  }
  if (doc.paperCollege.schemaVersion !== 3) {
    return { document: null, reason: "unsupported-version" };
  }
  return { document: doc, reason: "ok" };
}

// --- BBox / viewport math ---------------------------------------------------

/** Rectangle of one node in canvas coordinates. */
export function nodeBBox(node: CanvasNode): BBox {
  return bboxFromRect({ x: node.x, y: node.y, width: node.width, height: node.height });
}

/** Bounding box covering every node in the document. `null` on an empty set. */
export function documentBBox(nodes: readonly CanvasNode[]): BBox | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
    if (!Number.isFinite(n.width) || !Number.isFinite(n.height)) continue;
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

/** Bounding box of a subset by id. `null` when no node matches. */
export function subsetBBox(
  nodes: readonly CanvasNode[],
  ids: ReadonlySet<string>,
): BBox | null {
  const picked = nodes.filter((n) => ids.has(n.id));
  return picked.length ? documentBBox(picked) : null;
}

/** Viewport that frames `bbox` inside `view` with pad clamped by the view. */
export function fitToBBox(
  bbox: BBox,
  view: Size,
  paddingPx = 48,
): Viewport | null {
  return fitViewport(bbox, view, { paddingPx });
}

// --- Level of detail --------------------------------------------------------

export type LodLevel = "simplified" | "normal" | "detailed";

/** LOD thresholds in log2 zoom (matches Obsidian canvas zoom units). */
export const LOD_THRESHOLDS = {
  /** Below this zoom cards collapse to title-only "simplified" boxes. */
  simplifiedBelow: -1.5,
  /** At or above this zoom, card bodies render with full detail. */
  detailedAbove: 0,
} as const;

export function lodLevel(zoom: number): LodLevel {
  if (!Number.isFinite(zoom)) return "normal";
  if (zoom < LOD_THRESHOLDS.simplifiedBelow) return "simplified";
  if (zoom >= LOD_THRESHOLDS.detailedAbove) return "detailed";
  return "normal";
}

// --- Search / filter --------------------------------------------------------

export type FilterType =
  | "all"
  | "papers"
  | "projects"
  | "terms"
  | "highlights";

export interface PcanvasFilter {
  /** Case-insensitive substring match against text/label/file basename. */
  query: string;
  type: FilterType;
  /** Node id of the project group to restrict to (`null` = all). */
  projectId: string | null;
  /** Keep only cite-add provenance edges and their endpoints. */
  addedFromOnly: boolean;
}

export const EMPTY_FILTER: PcanvasFilter = Object.freeze({
  query: "",
  type: "all",
  projectId: null,
  addedFromOnly: false,
});

/** True when the filter leaves every node visible. */
export function isFilterEmpty(filter: PcanvasFilter): boolean {
  return (
    filter.query.trim().length === 0 &&
    filter.type === "all" &&
    filter.projectId === null &&
    !filter.addedFromOnly
  );
}

function nodeSearchHaystack(node: CanvasNode): string {
  const parts: string[] = [];
  if (node.type === "text") parts.push(node.text);
  else if (node.type === "group") parts.push(node.label);
  else if (node.type === "file") {
    const last = node.file.split("/").pop() ?? node.file;
    parts.push(last.replace(/\.(md|paper|pcanvas|canvas)$/, ""));
    parts.push(node.file);
  }
  return parts.join("\n").toLowerCase();
}

function kindMatchesType(kind: CanvasNodeKind | null, type: FilterType): boolean {
  if (type === "all") return true;
  if (!kind) return false;
  switch (type) {
    case "papers":
      return kind === "paper";
    case "projects":
      return kind === "project" || kind === "group";
    case "terms":
      return kind === "term";
    case "highlights":
      return kind === "highlight";
  }
}

export interface VisibilityResult {
  /** Ids of nodes still visible after search + filter. */
  visibleNodes: ReadonlySet<string>;
  /** Ids of edges whose endpoints both remain visible. */
  visibleEdges: ReadonlySet<string>;
  /** Ids of nodes that matched the free-text query specifically. */
  queryMatches: ReadonlySet<string>;
}

/**
 * Applies search + filter to the document. A group node that matches the
 * query reveals its direct children; a project filter keeps the project
 * group, its direct children, and any edges between them.
 */
export function computeVisibility(
  doc: CanvasDocument,
  filter: PcanvasFilter,
): VisibilityResult {
  const nodes = doc.nodes;
  const edges = doc.edges;
  const q = filter.query.trim().toLowerCase();
  const kindOf = new Map<string, CanvasNodeKind | null>();
  for (const n of nodes) kindOf.set(n.id, documentNodeKind(n));

  // Project membership: for a group node, children are nodes geometrically
  // inside it. The document already lays them out that way, so we use a
  // simple bbox-contains check instead of building a parent map.
  let projectChildren: Set<string> | null = null;
  if (filter.projectId) {
    const group = nodes.find((n) => n.id === filter.projectId && n.type === "group");
    if (group) {
      projectChildren = new Set<string>([group.id]);
      for (const n of nodes) {
        if (n.id === group.id) continue;
        const cx = n.x + n.width / 2;
        const cy = n.y + n.height / 2;
        if (
          cx >= group.x &&
          cx <= group.x + group.width &&
          cy >= group.y &&
          cy <= group.y + group.height
        ) {
          projectChildren.add(n.id);
        }
      }
    } else {
      // Unknown project id → nothing visible.
      projectChildren = new Set<string>();
    }
  }

  // Cite-add provenance: when `addedFromOnly`, keep only cite-add edges and
  // the nodes they connect.
  let citeAddKept: Set<string> | null = null;
  if (filter.addedFromOnly) {
    citeAddKept = new Set<string>();
    for (const e of edges) {
      if (e.paperCollege && e.paperCollege.kind === "cite-add") {
        citeAddKept.add(e.fromNode);
        citeAddKept.add(e.toNode);
      }
    }
  }

  const queryMatches = new Set<string>();
  const visibleNodes = new Set<string>();
  for (const n of nodes) {
    const kind = kindOf.get(n.id) ?? null;
    if (!kindMatchesType(kind, filter.type)) continue;
    if (projectChildren && !projectChildren.has(n.id)) continue;
    if (citeAddKept && !citeAddKept.has(n.id)) continue;
    if (q.length > 0 && !nodeSearchHaystack(n).includes(q)) continue;
    visibleNodes.add(n.id);
    if (q.length > 0) queryMatches.add(n.id);
  }

  const visibleEdges = new Set<string>();
  for (const e of edges) {
    if (!visibleNodes.has(e.fromNode) || !visibleNodes.has(e.toNode)) continue;
    if (filter.addedFromOnly && (!e.paperCollege || e.paperCollege.kind !== "cite-add")) {
      continue;
    }
    visibleEdges.add(e.id);
  }

  return { visibleNodes, visibleEdges, queryMatches };
}

// --- Minimap ----------------------------------------------------------------

export interface MinimapRect {
  id: string;
  kind: CanvasNodeKind | null;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MinimapModel {
  width: number;
  height: number;
  scale: number;
  rects: MinimapRect[];
  /** Viewport frame, in minimap coordinates. */
  viewport: { x: number; y: number; width: number; height: number };
}

/**
 * Projects the full document into a `size` box, scaled so the whole graph
 * fits with a 4px breathing margin. The viewport rectangle is the slice of
 * canvas visible at the given live `view` size and `viewport`.
 */
export function buildMinimap(
  doc: CanvasDocument,
  viewport: Viewport,
  view: Size,
  size: Size,
): MinimapModel {
  const bbox = documentBBox(doc.nodes);
  const margin = 4;
  if (!bbox || size.width <= 0 || size.height <= 0) {
    return {
      width: size.width,
      height: size.height,
      scale: 1,
      rects: [],
      viewport: { x: 0, y: 0, width: 0, height: 0 },
    };
  }
  const bw = Math.max(1, bbox.maxX - bbox.minX);
  const bh = Math.max(1, bbox.maxY - bbox.minY);
  const scale = Math.min(
    (size.width - margin * 2) / bw,
    (size.height - margin * 2) / bh,
  );
  const project = (x: number, y: number): { x: number; y: number } => ({
    x: (x - bbox.minX) * scale + margin,
    y: (y - bbox.minY) * scale + margin,
  });
  const rects: MinimapRect[] = doc.nodes.map((n) => {
    const p = project(n.x, n.y);
    return {
      id: n.id,
      kind: documentNodeKind(n),
      x: p.x,
      y: p.y,
      width: Math.max(1, n.width * scale),
      height: Math.max(1, n.height * scale),
    };
  });
  // Live viewport frame: compute the visible canvas rect from the viewport.
  const liveScale = Math.pow(2, viewport.zoom);
  const halfW = view.width / (2 * liveScale);
  const halfH = view.height / (2 * liveScale);
  const topLeft = project(viewport.x - halfW, viewport.y - halfH);
  return {
    width: size.width,
    height: size.height,
    scale,
    rects,
    viewport: {
      x: topLeft.x,
      y: topLeft.y,
      width: view.width * (scale / liveScale),
      height: view.height * (scale / liveScale),
    },
  };
}

/** Inverse of `buildMinimap` projection: minimap-local → canvas coordinates. */
export function minimapToCanvas(
  minimap: MinimapModel,
  doc: CanvasDocument,
  point: { x: number; y: number },
): { x: number; y: number } | null {
  const bbox = documentBBox(doc.nodes);
  if (!bbox || minimap.scale <= 0) return null;
  const margin = 4;
  return {
    x: (point.x - margin) / minimap.scale + bbox.minX,
    y: (point.y - margin) / minimap.scale + bbox.minY,
  };
}

// --- Click-through navigation ----------------------------------------------

export type OpenTargetKind = "paper" | "note" | "canvas" | "paper-url" | "none";

export interface NodeOpenTarget {
  kind: OpenTargetKind;
  /** Sync-folder relative path (for file nodes), or entity id (for text nodes). */
  path: string;
  entityId: string | null;
  paperId: string | null;
}

/**
 * Resolves what should happen when the user activates `node` in the view.
 * File nodes open the file in place; text nodes with a `paperPath` or
 * `notePath` in their `paperCollege` metadata do the same for text-card
 * variants; otherwise we fall back to `paper-url` if the node carries a
 * paper id, so the caller can hand off to the library deep-link.
 */
export function nodeOpenTarget(node: CanvasNode): NodeOpenTarget {
  const meta = node.paperCollege;
  if (node.type === "file") {
    const kind = kindFromPath(node.file);
    return {
      kind,
      path: node.file,
      entityId: meta?.entityId ?? null,
      paperId: meta?.paperId ?? null,
    };
  }
  if (meta?.paperPath) {
    return {
      kind: "paper",
      path: meta.paperPath,
      entityId: meta.entityId ?? null,
      paperId: meta.paperId ?? meta.entityId ?? null,
    };
  }
  if (meta?.notePath) {
    return {
      kind: "note",
      path: meta.notePath,
      entityId: meta.entityId ?? null,
      paperId: meta.paperId ?? null,
    };
  }
  if (meta?.paperId) {
    return {
      kind: "paper-url",
      path: "",
      entityId: meta.entityId ?? null,
      paperId: meta.paperId,
    };
  }
  return { kind: "none", path: "", entityId: null, paperId: null };
}

function kindFromPath(path: string): OpenTargetKind {
  if (/\.paper$/.test(path)) return "paper";
  if (/\.(pcanvas|canvas)$/.test(path)) return "canvas";
  if (/\.md$/.test(path)) return "note";
  return "none";
}

// --- Edges ------------------------------------------------------------------

/** Edges categorized for rendering (dashed cite-add with arrow vs. solid). */
export function edgeStyle(edge: CanvasEdge): {
  dashed: boolean;
  arrow: boolean;
  kind: "cite-add" | "reference";
} {
  const kind: "cite-add" | "reference" =
    edge.paperCollege?.kind === "cite-add" ? "cite-add" : "reference";
  return {
    dashed: kind === "cite-add",
    arrow: kind === "cite-add" || edge.toEnd === "arrow",
    kind,
  };
}

// --- Preset identity --------------------------------------------------------

/** The preset id recorded by the file, when it is known. */
export function documentPresetId(doc: CanvasDocument): string {
  return doc.paperCollege.presetId;
}
