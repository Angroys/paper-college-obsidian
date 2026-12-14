import {
  findPdfHazards,
  isAllowedVaultPath,
  isJsonCanvas,
} from "./payload-guard";
import {
  emptyIndexMarkdown,
  glossaryNoteMarkdown,
  type GlossaryNoteSource,
  hasPaperSyncMarker,
  joinVaultPath,
  uniqueBasename,
} from "./vault-notes";
import { buildPaperFileDocument, isPaperFileContent, serializePaperFile } from "./paper-file";
import type { CanvasSyncHighlight } from "./canvas/types";

import type {
  ApplyPlan,
  ApplyResult,
  CanvasManifest,
  PlacedFigure,
  PlannedWrite,
  SyncGlossaryTerm,
  SyncPaper,
  SyncPayload,
} from "./types";
import { PLUGIN_COPY } from "./copy";
import {
  generateCanvases,
  isGeneratedCanvasPath,
  LEGACY_OVERVIEW_PATHS,
  OVERVIEW_PATHS,
  serializeCanvas,
  TERMS_DIR,
} from "./canvas/generate";
import { shippedPreset, DEFAULT_PRESET_ID, SHIPPED_PRESETS, clonePreset } from "./canvas/presets";
import type {
  CanvasDocument,
  CanvasPreset,
  CanvasSyncPayload,
  GeneratedCanvas,
} from "./canvas/types";

export { joinVaultPath };

export const GLOSSARY_DIR = "Glossary";
export const PAPERS_DIR = "Papers";
export const PROJECTS_DIR = "Projects";
export const LEGACY_CANVAS_FILENAME = "Mindmap.canvas";
export const EMPTY_INDEX_FILENAME = "Glossary.md";

export interface VaultWriter {
  exists(path: string): Promise<boolean>;
  isFile(path: string): Promise<boolean>;
  isFolder(path: string): Promise<boolean>;
  read(path: string): Promise<string | null>;
  writeAtomic(path: string, content: string): Promise<void>;
  createFolder(path: string): Promise<void>;
  /** Full paths of a folder's direct children, or null if it is not a folder. */
  children(path: string): Promise<string[] | null>;
  /** Removes a file or an (empty) folder. */
  remove(path: string): Promise<void>;
}

export type BuildPlanOptions = {
  /** Preset to generate canvases with. Default: shipped preset #1. */
  preset?: CanvasPreset;
  /**
   * Origin for paper.college links inside canvases and for the "open page in
   * Paper" links in a paper note's Figures section.
   */
  origin?: string;
  /**
   * Figure images present in the vault after the figure pass (see
   * `syncFigures`), embedded in each paper note's "## Figures" section.
   */
  figures?: PlacedFigure[];
};

export type ApplyOptions = {
  /** Canvases written by the previous sync (stale-cleanup candidates). */
  manifest?: CanvasManifest | null;
};

function defaultPreset(): CanvasPreset {
  return clonePreset(shippedPreset(DEFAULT_PRESET_ID) ?? SHIPPED_PRESETS[0]);
}

/**
 * Pure: the canvases a sync would write for `payload` under `preset`, with
 * sync-folder-relative paths and `file` nodes (the generator's contract). The
 * settings preview calls this on the cached payload — no vault, no network.
 */
export function previewCanvases(
  payload: CanvasSyncPayload | null,
  preset: CanvasPreset,
  opts: { folder?: string; origin?: string } = {},
): GeneratedCanvas[] {
  const source: CanvasSyncPayload = payload ?? { papers: [] };
  return generateCanvases(source, preset, {
    folder: normalizeFolderName(opts.folder ?? ""),
    origin: opts.origin,
  });
}

/**
 * True when `content` is a file this plugin wrote:
 * - `.paper`: a valid plugin-owned `.paper` remote-pointer JSON document
 * - `.pcanvas` / `.canvas`: a JSON canvas with `paperCollege.source === "paper.college"`
 * - `.md`: a note with `paper_sync: true` frontmatter
 */
export function isPluginOwnedContent(path: string, content: string): boolean {
  const lower = path.toLowerCase();
  if (lower.endsWith(".paper")) {
    return isPaperFileContent(content);
  }
  if (lower.endsWith(".canvas") || lower.endsWith(".pcanvas")) {
    try {
      const parsed = JSON.parse(content) as unknown;
      if (!parsed || typeof parsed !== "object") {
        return false;
      }
      const meta = (parsed as Record<string, unknown>).paperCollege;
      return (
        !!meta &&
        typeof meta === "object" &&
        (meta as Record<string, unknown>).source === "paper.college"
      );
    } catch {
      return false;
    }
  }
  return hasPaperSyncMarker(content);
}

export function normalizeFolderName(raw: string): string {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "");
  return trimmed.length > 0 ? trimmed : PLUGIN_COPY.folderDefault;
}

export function buildApplyPlan(
  payload: SyncPayload,
  folderRaw: string,
  options: BuildPlanOptions = {},
): ApplyPlan {
  const folder = normalizeFolderName(folderRaw);
  const hazards = findPdfHazards(payload);
  const abortReasons = hazards.map((h) => h.reason);
  const glossaryAborted = hazards.some((h) => h.part === "glossary");
  const papersAborted = hazards.some((h) => h.part === "papers");
  // Canvas text is prose: only real hazards (see `findPdfHazards`) block it.
  const canvasAborted = hazards.some((h) => h.part === "canvas");

  const writes: PlannedWrite[] = [];
  const terms = Array.isArray(payload.glossary_terms) ? payload.glossary_terms : [];
  const papers = Array.isArray(payload.papers) ? payload.papers : [];
  const emptyGlossary = terms.length === 0;
  const usedTermNames = new Set<string>();
  const usedPaperNames = new Set<string>();
  const termNotePaths = new Map<string, string>();
  const highlights = Array.isArray(payload.highlights) ? payload.highlights : [];
  const highlightsById = new Map(highlights.map((h) => [h.id, h]));
  const paperTitles = new Map(papers.map((p) => [p.id, p.title]));

  if (!glossaryAborted) {
    for (const term of terms) {
      const write = planGlossaryWrite(folder, term, usedTermNames, {
        highlight: term.highlight_id ? highlightsById.get(term.highlight_id) : null,
        paperTitle: paperTitles.get(term.paper_id) ?? null,
      });
      if (write) {
        writes.push(write);
        termNotePaths.set(term.id, write.relativePath);
      }
    }
    if (emptyGlossary) {
      const indexPath = joinVaultPath(folder, EMPTY_INDEX_FILENAME);
      if (isAllowedVaultPath(indexPath)) {
        writes.push({
          relativePath: indexPath,
          content: emptyIndexMarkdown(),
          kind: "index",
        });
      }
    }
  }

  if (!papersAborted) {
    const termsByPaper = groupTermsByPaper(terms);
    const figuresByPaper = new Map<string, PlacedFigure[]>();
    for (const placed of options.figures ?? []) {
      const list = figuresByPaper.get(placed.figure.paper_id) ?? [];
      list.push(placed);
      figuresByPaper.set(placed.figure.paper_id, list);
    }
    const highlightsForPaper = (paperId: string): CanvasSyncHighlight[] =>
      highlights.filter((h) => h.paper_id === paperId);
    for (const paper of papers) {
      const write = planPaperWrite(
        folder,
        paper,
        termsByPaper.get(paper.id) ?? [],
        termNotePaths,
        usedPaperNames,
        figuresByPaper.get(paper.id) ?? [],
        highlightsForPaper(paper.id),
        options.origin,
      );
      if (write) {
        writes.push(write);
      }
    }
  }

  const canvasPaths: string[] = [];
  if (!canvasAborted) {
    // `payload.canvases` (legacy, server-built) is ignored on purpose.
    const generated = previewCanvases(payload, options.preset ?? defaultPreset(), {
      folder,
      origin: options.origin,
    });
    for (const entry of generated) {
      const canvasPath = joinVaultPath(folder, entry.path);
      if (!isAllowedVaultPath(canvasPath) || !isJsonCanvas(entry.document)) {
        abortReasons.push(`canvas ${entry.path} is not valid`);
        continue;
      }
      canvasPaths.push(entry.path);
      writes.push({
        relativePath: canvasPath,
        content: serializeCanvas(rewriteFileNodePaths(entry.document, folder)),
        kind: "canvas",
      });
    }
  }

  return {
    writes: writes.filter((w) => isAllowedVaultPath(w.relativePath)),
    folder,
    glossaryAborted,
    canvasAborted,
    papersAborted,
    abortReasons,
    termCount: terms.length,
    paperCount: papers.length,
    emptyGlossary,
    canvasPaths,
  };
}

/** Generator paths are sync-folder relative; Obsidian resolves `file` from the vault root. */
export function rewriteFileNodePaths(document: CanvasDocument, folder: string): CanvasDocument {
  const nodes = document.nodes.map((node) => {
    const meta = node.paperCollege;
    const nextMeta =
      meta && (meta.paperPath || meta.notePath)
        ? {
            ...meta,
            ...(meta.paperPath ? { paperPath: `${folder}/${meta.paperPath}` } : {}),
            ...(meta.notePath ? { notePath: `${folder}/${meta.notePath}` } : {}),
          }
        : meta;
    if (node.type === "file") {
      return { ...node, file: `${folder}/${node.file}`, paperCollege: nextMeta };
    }
    return nextMeta !== meta ? { ...node, paperCollege: nextMeta } : node;
  });
  return { ...document, nodes };
}

function planGlossaryWrite(
  folder: string,
  term: SyncGlossaryTerm,
  used: Set<string>,
  source: GlossaryNoteSource,
): PlannedWrite | null {
  const basename = uniqueBasename(term.term, term.id, used);
  const relativePath = joinVaultPath(folder, GLOSSARY_DIR, `${basename}.md`);
  if (!isAllowedVaultPath(relativePath)) {
    return null;
  }
  return {
    relativePath,
    content: glossaryNoteMarkdown(term, source),
    kind: "glossary",
  };
}

function planPaperWrite(
  folder: string,
  paper: SyncPaper,
  paperTerms: SyncGlossaryTerm[],
  termNotePaths: Map<string, string>,
  used: Set<string>,
  figures: PlacedFigure[],
  highlights: CanvasSyncHighlight[],
  origin: string | undefined,
): PlannedWrite | null {
  const title = paper.title?.trim() || PLUGIN_COPY.pickerUntitled;
  const basename = uniqueBasename(title, paper.id, used);
  const relativePath = joinVaultPath(folder, PAPERS_DIR, `${basename}.paper`);
  if (!isAllowedVaultPath(relativePath)) {
    return null;
  }
  const doc = buildPaperFileDocument({
    paper,
    highlights,
    glossaryTerms: paperTerms,
    termNotePaths,
    figures,
    origin,
  });
  return {
    relativePath,
    content: serializePaperFile(doc),
    kind: "paper",
  };
}

function groupTermsByPaper(
  terms: SyncGlossaryTerm[],
): Map<string, SyncGlossaryTerm[]> {
  const map = new Map<string, SyncGlossaryTerm[]>();
  for (const term of terms) {
    const list = map.get(term.paper_id) ?? [];
    list.push(term);
    map.set(term.paper_id, list);
  }
  return map;
}

export async function applyPlan(
  vault: VaultWriter,
  plan: ApplyPlan,
  options: ApplyOptions = {},
): Promise<ApplyResult> {
  const result: ApplyResult = {
    written: [],
    skippedUser: [],
    failed: [],
    removed: [],
    folderError: null,
    glossaryOk: !plan.glossaryAborted,
    canvasOk: !plan.canvasAborted,
    papersOk: !plan.papersAborted,
    canvasManifest: null,
  };

  try {
    await ensureFolderTree(vault, plan.folder);
  } catch (error) {
    const message = error instanceof Error ? error.message : PLUGIN_COPY.folderError;
    result.folderError = message;
    result.glossaryOk = false;
    result.canvasOk = false;
    result.papersOk = false;
    return result;
  }

  for (const write of plan.writes) {
    if (!isAllowedVaultPath(write.relativePath)) {
      result.failed.push(write.relativePath);
      markKindFailed(result, write.kind);
      continue;
    }
    const existing = await vault.read(write.relativePath);
    if (existing !== null && !isPluginOwnedContent(write.relativePath, existing)) {
      result.skippedUser.push(write.relativePath);
      continue;
    }
    try {
      await ensureParentFolder(vault, write.relativePath);
      await vault.writeAtomic(write.relativePath, write.content);
      result.written.push(write.relativePath);
    } catch {
      result.failed.push(write.relativePath);
      markKindFailed(result, write.kind);
    }
  }

  if (!plan.papersAborted) {
    await cleanupStalePapers(vault, plan, result);
  }

  if (!plan.canvasAborted) {
    result.canvasManifest = await cleanupStaleCanvases(vault, plan, result, options.manifest ?? null);
  }

  if (plan.glossaryAborted) {
    result.glossaryOk = false;
  }
  if (plan.canvasAborted) {
    result.canvasOk = false;
  }
  if (plan.papersAborted) {
    result.papersOk = false;
  }

  return result;
}

/**
 * Removes canvases the plugin wrote before but this sync no longer generates
 * (preset switch, a paper whose primary project changed, a deleted paper),
 * then any subfolder that leaves empty. A path is removed only when it is
 *   - a previous-sync candidate: in the manifest, or — on the first sync with
 *     a manifest (upgrade from the server-built canvases) — an existing
 *     canvas under the sync folder;
 *   - a path the generator can emit (`isGeneratedCanvasPath`);
 *   - plugin-owned by content (`isPluginOwnedContent`).
 * Returns the manifest to persist: every generated canvas now on disk plus
 * stale ones that could not be removed (retried next sync).
 */
async function cleanupStaleCanvases(
  vault: VaultWriter,
  plan: ApplyPlan,
  result: ApplyResult,
  manifest: CanvasManifest | null,
): Promise<CanvasManifest> {
  const folder = plan.folder;
  const current = new Set(plan.canvasPaths);
  const written = new Set(result.written);
  const keep = new Set<string>();
  const previous = manifest && manifest.folder === folder ? manifest.paths : null;

  for (const path of plan.canvasPaths) {
    const full = joinVaultPath(folder, path);
    if (written.has(full) || (previous?.includes(path) && result.failed.includes(full))) {
      keep.add(path);
    }
  }

  const candidates = new Set<string>(previous ?? (await existingCanvasPaths(vault, folder)));
  // Always check legacy `.canvas` files on upgrade (including Mindmap.canvas),
  // even when a manifest already exists from an earlier version.
  if (previous !== null) {
    for (const p of await existingCanvasPaths(vault, folder)) {
      if (p.toLowerCase().endsWith(".canvas")) {
        candidates.add(p);
      }
    }
  }
  const emptiedParents = new Set<string>();
  for (const path of Array.from(candidates).sort(compareCodeUnits)) {
    if (current.has(path) || !isGeneratedCanvasPath(path)) {
      continue;
    }
    const full = joinVaultPath(folder, path);
    const content = await vault.read(full);
    if (content === null || !isPluginOwnedContent(full, content)) {
      continue;
    }
    try {
      await vault.remove(full);
      result.removed.push(full);
      const parent = path.split("/").slice(0, -1).join("/");
      if (parent && parent !== PAPERS_DIR && parent !== PROJECTS_DIR && parent !== GLOSSARY_DIR) {
        emptiedParents.add(parent);
      }
    } catch {
      keep.add(path);
    }
  }

  // Remove legacy Mindmap.canvas if plugin-owned; leave user-authored files untouched.
  const legacyMindmapPath = joinVaultPath(folder, LEGACY_CANVAS_FILENAME);
  const legacyMindmapContent = await vault.read(legacyMindmapPath);
  if (
    legacyMindmapContent !== null &&
    isPluginOwnedContent(legacyMindmapPath, legacyMindmapContent)
  ) {
    try {
      await vault.remove(legacyMindmapPath);
      result.removed.push(legacyMindmapPath);
    } catch {
      // harmless; retried on next sync
    }
  }

  for (const parent of Array.from(emptiedParents).sort(compareCodeUnits).reverse()) {
    const full = joinVaultPath(folder, parent);
    const children = await vault.children(full);
    if (children !== null && children.length === 0) {
      try {
        await vault.remove(full);
      } catch {
        // an empty folder left behind is harmless
      }
    }
  }

  return { folder, paths: Array.from(keep).sort(compareCodeUnits) };
}

/**
 * Removes legacy plugin-owned `Papers/*.md` stubs (replaced by `.paper`) and
 * stale plugin-owned `Papers/*.paper` files for deleted or renamed papers.
 * User-authored `.md` notes and non-plugin `.paper` files are never touched.
 */
async function cleanupStalePapers(
  vault: VaultWriter,
  plan: ApplyPlan,
  result: ApplyResult,
): Promise<void> {
  const papersDir = joinVaultPath(plan.folder, PAPERS_DIR);
  const children = await vault.children(papersDir);
  if (!children) {
    return;
  }
  const currentPaperPaths = new Set(
    plan.writes.filter((w) => w.kind === "paper").map((w) => w.relativePath),
  );
  for (const child of [...children].sort(compareCodeUnits)) {
    const name = child.split("/").pop() ?? "";
    const lower = name.toLowerCase();
    if (currentPaperPaths.has(child)) {
      continue;
    }
    if (lower.endsWith(".md")) {
      const content = await vault.read(child);
      if (content === null || !hasPaperSyncMarker(content)) {
        continue;
      }
      try {
        await vault.remove(child);
        result.removed.push(child);
      } catch {
        // harmless; retried next sync
      }
    } else if (lower.endsWith(".paper")) {
      const content = await vault.read(child);
      if (content === null || !isPaperFileContent(content)) {
        continue;
      }
      try {
        await vault.remove(child);
        result.removed.push(child);
      } catch {
        // harmless; retried next sync
      }
    }
  }
}

/** Canvases already in the sync folder at generator paths (current `.pcanvas` and legacy `.canvas`). */
async function existingCanvasPaths(vault: VaultWriter, folder: string): Promise<string[]> {
  const out = new Set<string>(Object.values(OVERVIEW_PATHS));
  for (const legacy of Object.values(LEGACY_OVERVIEW_PATHS)) out.add(legacy);
  const walk = async (relative: string, depth: number): Promise<void> => {
    const children = await vault.children(joinVaultPath(folder, relative));
    if (!children) {
      return;
    }
    for (const child of children) {
      const name = child.split("/").pop() ?? "";
      const lower = name.toLowerCase();
      const rel = `${relative}/${name}`;
      if (lower.endsWith(".canvas") || lower.endsWith(".pcanvas")) {
        out.add(rel);
      } else if (depth > 0) {
        await walk(rel, depth - 1);
      }
    }
  };
  await walk(PAPERS_DIR, 1);
  await walk(PROJECTS_DIR, 0);
  await walk(TERMS_DIR, 0);
  return Array.from(out);
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function markKindFailed(result: ApplyResult, kind: PlannedWrite["kind"]): void {
  if (kind === "glossary" || kind === "index") {
    result.glossaryOk = false;
  }
  if (kind === "canvas") {
    result.canvasOk = false;
  }
  if (kind === "paper") {
    result.papersOk = false;
  }
}

async function ensureFolderTree(vault: VaultWriter, folder: string): Promise<void> {
  if (await vault.isFile(folder)) {
    throw new Error(PLUGIN_COPY.folderError);
  }
  if (!(await vault.isFolder(folder))) {
    await vault.createFolder(folder);
  }
  for (const child of [GLOSSARY_DIR, PAPERS_DIR, PROJECTS_DIR]) {
    const path = joinVaultPath(folder, child);
    if (await vault.isFile(path)) {
      throw new Error(PLUGIN_COPY.folderError);
    }
    if (!(await vault.isFolder(path))) {
      await vault.createFolder(path);
    }
  }
}

async function ensureParentFolder(vault: VaultWriter, filePath: string): Promise<void> {
  const parts = filePath.split("/");
  parts.pop();
  let cursor = "";
  for (const part of parts) {
    cursor = cursor ? `${cursor}/${part}` : part;
    if (await vault.isFile(cursor)) {
      throw new Error(PLUGIN_COPY.folderError);
    }
    if (!(await vault.isFolder(cursor))) {
      await vault.createFolder(cursor);
    }
  }
}
