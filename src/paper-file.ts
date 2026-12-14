/**
 * Pure `.paper` remote-pointer file format: schema, deterministic builder,
 * serializer, parser/validator, and immutable live-update helpers.
 *
 * This module must stay free of any `obsidian` import so vitest can load it
 * cleanly and so both sync (`sync-apply.ts`) and the `.paper` reader view
 * share one source of truth.
 *
 * PDF bytes and signed storage URLs must NEVER appear in a `.paper` file;
 * validation delegates to `isPaperFileDocument` in `payload-guard.ts`.
 */

import { normalizeHighlightPosition } from "./api";
import type { CanvasSyncHighlight, HighlightPosition } from "./canvas/types";
import { PLUGIN_COPY } from "./copy";
import { isPaperFileDocument } from "./payload-guard";
import type {
  PlacedFigure,
  SyncAbbreviation,
  SyncGlossaryTerm,
  SyncPaper,
} from "./types";
import { DEFAULT_BASE_URL, libraryUrl } from "./urls";

export const PAPER_FILE_SCHEMA_VERSION = 1 as const;
export const PAPER_FILE_SOURCE = "paper.college" as const;

export interface PaperFileHighlight {
  id: string;
  selectedText: string;
  pageNumber: number | null;
  contextBefore: string | null;
  contextAfter: string | null;
  position: HighlightPosition | null;
  createdAt: string | null;
}

export interface PaperFileGlossaryTerm {
  id: string;
  term: string;
  explanation: string;
  tags: string[];
  rating: number | null;
  normalizedTerm: string;
  highlightId: string | null;
  createdAt: string;
  /** Vault-relative path to `Glossary/<x>.md` if synced. */
  notePath?: string | null;
}

export interface PaperFileFigure {
  id: string;
  pageNumber: number;
  label: string | null;
  caption: string | null;
  note: string | null;
  /** Vault-relative path to the synced PNG. */
  imagePath: string;
}

export interface PaperFileDocument {
  schemaVersion: 1;
  source: "paper.college";
  paperId: string;
  title: string;
  addedFromPaperId: string | null;
  libraryUrl: string;
  abbreviations: SyncAbbreviation[];
  highlights: PaperFileHighlight[];
  glossaryTerms: PaperFileGlossaryTerm[];
  figures: PaperFileFigure[];
}

export interface BuildPaperFileInput {
  paper: SyncPaper;
  highlights?: readonly CanvasSyncHighlight[];
  glossaryTerms?: readonly SyncGlossaryTerm[];
  /** Glossary term id -> vault-relative path to `Glossary/<x>.md`. */
  termNotePaths?: ReadonlyMap<string, string> | Record<string, string>;
  figures?: readonly PlacedFigure[];
  origin?: string;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function lookupNotePath(
  termNotePaths: BuildPaperFileInput["termNotePaths"],
  termId: string,
): string | null {
  if (!termNotePaths) {
    return null;
  }
  if (termNotePaths instanceof Map) {
    const value = (termNotePaths as ReadonlyMap<string, string>).get(termId);
    return typeof value === "string" && value.length > 0 ? value : null;
  }
  const value = (termNotePaths as Record<string, string | undefined>)[termId];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function sortAbbreviations(list: SyncAbbreviation[]): SyncAbbreviation[] {
  return list.slice().sort(
    (a, b) =>
      compareCodeUnits(a.abbr.toLowerCase(), b.abbr.toLowerCase()) ||
      compareCodeUnits(a.abbr, b.abbr) ||
      a.page - b.page ||
      compareCodeUnits(a.full, b.full),
  );
}

function sortHighlights(list: PaperFileHighlight[]): PaperFileHighlight[] {
  return list.slice().sort(
    (a, b) =>
      (a.pageNumber ?? Number.MAX_SAFE_INTEGER) -
        (b.pageNumber ?? Number.MAX_SAFE_INTEGER) ||
      compareCodeUnits(a.createdAt ?? "", b.createdAt ?? "") ||
      compareCodeUnits(a.id, b.id),
  );
}

function sortGlossaryTerms(list: PaperFileGlossaryTerm[]): PaperFileGlossaryTerm[] {
  return list.slice().sort(
    (a, b) =>
      compareCodeUnits(a.normalizedTerm, b.normalizedTerm) ||
      compareCodeUnits(a.term.toLowerCase(), b.term.toLowerCase()) ||
      compareCodeUnits(a.id, b.id),
  );
}

function sortFigures(list: PaperFileFigure[]): PaperFileFigure[] {
  return list.slice().sort(
    (a, b) => a.pageNumber - b.pageNumber || compareCodeUnits(a.id, b.id),
  );
}

function toPaperFileHighlight(
  input: PaperFileHighlight | CanvasSyncHighlight,
): PaperFileHighlight {
  if ("selected_text" in input) {
    return {
      id: input.id,
      selectedText: input.selected_text,
      pageNumber:
        isFiniteNumber(input.page_number) && Number.isInteger(input.page_number) && input.page_number >= 1
          ? input.page_number
          : null,
      contextBefore: nullableString(input.context_before),
      contextAfter: nullableString(input.context_after),
      position: normalizeHighlightPosition(input.position),
      createdAt: nullableString(input.created_at),
    };
  }
  return {
    id: input.id,
    selectedText: input.selectedText,
    pageNumber:
      isFiniteNumber(input.pageNumber) && Number.isInteger(input.pageNumber) && input.pageNumber >= 1
        ? input.pageNumber
        : null,
    contextBefore: nullableString(input.contextBefore),
    contextAfter: nullableString(input.contextAfter),
    position: normalizeHighlightPosition(input.position),
    createdAt: nullableString(input.createdAt),
  };
}

function toPaperFileGlossaryTerm(
  input: PaperFileGlossaryTerm | SyncGlossaryTerm,
  notePath: string | null | undefined,
): PaperFileGlossaryTerm {
  if ("normalized_term" in input) {
    return {
      id: input.id,
      term: input.term,
      explanation: input.explanation,
      tags: Array.isArray(input.tags) ? input.tags.map((tag) => String(tag)) : [],
      rating: isFiniteNumber(input.rating) ? input.rating : null,
      normalizedTerm: input.normalized_term,
      highlightId: nullableString(input.highlight_id),
      createdAt: input.created_at ?? "",
      notePath: notePath ?? null,
    };
  }
  return {
    id: input.id,
    term: input.term,
    explanation: input.explanation,
    tags: Array.isArray(input.tags) ? input.tags.map((tag) => String(tag)) : [],
    rating: isFiniteNumber(input.rating) ? input.rating : null,
    normalizedTerm: input.normalizedTerm,
    highlightId: nullableString(input.highlightId),
    createdAt: input.createdAt ?? "",
    notePath: notePath !== undefined ? notePath : (input.notePath ?? null),
  };
}

/**
 * Builds a deterministic `.paper` remote-pointer document for one paper.
 * Contains no PDF bytes and no signed storage URLs.
 */
export function buildPaperFileDocument(input: BuildPaperFileInput): PaperFileDocument {
  const { paper } = input;
  const title = paper.title?.trim() || PLUGIN_COPY.pickerUntitled;
  const addedFromPaperId = nullableTrimmedString(paper.added_from_paper_id);
  const origin = input.origin ?? DEFAULT_BASE_URL;

  const abbreviations: SyncAbbreviation[] = [];
  for (const abbr of paper.abbreviations ?? []) {
    if (
      typeof abbr.abbr === "string" &&
      abbr.abbr.trim().length > 0 &&
      typeof abbr.full === "string" &&
      abbr.full.trim().length > 0 &&
      isFiniteNumber(abbr.page) &&
      Number.isInteger(abbr.page) &&
      abbr.page >= 1
    ) {
      abbreviations.push({ abbr: abbr.abbr, full: abbr.full, page: abbr.page });
    }
  }

  const seenHighlights = new Set<string>();
  const highlights: PaperFileHighlight[] = [];
  for (const h of input.highlights ?? []) {
    if (!h || !h.id || h.paper_id !== paper.id || seenHighlights.has(h.id)) {
      continue;
    }
    seenHighlights.add(h.id);
    highlights.push(toPaperFileHighlight(h));
  }

  const seenTerms = new Set<string>();
  const glossaryTerms: PaperFileGlossaryTerm[] = [];
  for (const t of input.glossaryTerms ?? []) {
    if (!t || !t.id || t.paper_id !== paper.id || seenTerms.has(t.id)) {
      continue;
    }
    seenTerms.add(t.id);
    glossaryTerms.push(
      toPaperFileGlossaryTerm(t, lookupNotePath(input.termNotePaths, t.id)),
    );
  }

  const seenFigures = new Set<string>();
  const figures: PaperFileFigure[] = [];
  for (const placed of input.figures ?? []) {
    if (
      !placed ||
      !placed.figure ||
      !placed.figure.id ||
      placed.figure.paper_id !== paper.id ||
      !placed.path ||
      seenFigures.has(placed.figure.id)
    ) {
      continue;
    }
    if (
      !isFiniteNumber(placed.figure.page_number) ||
      !Number.isInteger(placed.figure.page_number) ||
      placed.figure.page_number < 1
    ) {
      continue;
    }
    seenFigures.add(placed.figure.id);
    figures.push({
      id: placed.figure.id,
      pageNumber: placed.figure.page_number,
      label: nullableTrimmedString(placed.figure.label),
      caption: nullableTrimmedString(placed.figure.caption),
      note: nullableTrimmedString(placed.figure.note),
      imagePath: placed.path,
    });
  }

  return {
    schemaVersion: PAPER_FILE_SCHEMA_VERSION,
    source: PAPER_FILE_SOURCE,
    paperId: paper.id,
    title,
    addedFromPaperId,
    libraryUrl: libraryUrl(origin, paper.id),
    abbreviations: sortAbbreviations(abbreviations),
    highlights: sortHighlights(highlights),
    glossaryTerms: sortGlossaryTerms(glossaryTerms),
    figures: sortFigures(figures),
  };
}

/** Stable pretty JSON + trailing newline (deterministic across syncs). */
export function serializePaperFile(doc: PaperFileDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/**
 * Parses and validates raw `.paper` file content using `isPaperFileDocument`.
 * Returns a sanitized `PaperFileDocument`, or `null` if invalid/corrupt/hazardous.
 */
export function parsePaperFile(raw: string): PaperFileDocument | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPaperFileDocument(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const paperId = (record.paperId as string).trim();
  const title = nullableTrimmedString(record.title) ?? PLUGIN_COPY.pickerUntitled;
  const addedFromPaperId = nullableTrimmedString(record.addedFromPaperId);
  const resolvedLibraryUrl =
    nullableTrimmedString(record.libraryUrl) ?? libraryUrl(DEFAULT_BASE_URL, paperId);

  const abbreviations: SyncAbbreviation[] = [];
  if (Array.isArray(record.abbreviations)) {
    for (const item of record.abbreviations) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const a = item as Record<string, unknown>;
      if (
        typeof a.abbr === "string" &&
        a.abbr.trim().length > 0 &&
        typeof a.full === "string" &&
        a.full.trim().length > 0 &&
        isFiniteNumber(a.page) &&
        Number.isInteger(a.page) &&
        a.page >= 1
      ) {
        abbreviations.push({ abbr: a.abbr, full: a.full, page: a.page });
      }
    }
  }

  const highlights: PaperFileHighlight[] = [];
  if (Array.isArray(record.highlights)) {
    const seen = new Set<string>();
    for (const item of record.highlights) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const h = item as Record<string, unknown>;
      if (typeof h.id !== "string" || h.id.length === 0 || seen.has(h.id)) continue;
      seen.add(h.id);
      highlights.push({
        id: h.id,
        selectedText: typeof h.selectedText === "string" ? h.selectedText : "",
        pageNumber:
          isFiniteNumber(h.pageNumber) && Number.isInteger(h.pageNumber) && h.pageNumber >= 1
            ? h.pageNumber
            : null,
        contextBefore: nullableString(h.contextBefore),
        contextAfter: nullableString(h.contextAfter),
        position: normalizeHighlightPosition(h.position),
        createdAt: nullableString(h.createdAt),
      });
    }
  }

  const glossaryTerms: PaperFileGlossaryTerm[] = [];
  if (Array.isArray(record.glossaryTerms)) {
    const seen = new Set<string>();
    for (const item of record.glossaryTerms) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const t = item as Record<string, unknown>;
      if (typeof t.id !== "string" || t.id.length === 0 || seen.has(t.id)) continue;
      seen.add(t.id);
      glossaryTerms.push({
        id: t.id,
        term: typeof t.term === "string" ? t.term : "",
        explanation: typeof t.explanation === "string" ? t.explanation : "",
        tags: Array.isArray(t.tags) ? t.tags.map((tag) => String(tag)) : [],
        rating: isFiniteNumber(t.rating) ? t.rating : null,
        normalizedTerm: typeof t.normalizedTerm === "string" ? t.normalizedTerm : "",
        highlightId: nullableString(t.highlightId),
        createdAt: typeof t.createdAt === "string" ? t.createdAt : "",
        notePath: nullableString(t.notePath),
      });
    }
  }

  const figures: PaperFileFigure[] = [];
  if (Array.isArray(record.figures)) {
    const seen = new Set<string>();
    for (const item of record.figures) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const f = item as Record<string, unknown>;
      if (
        typeof f.id !== "string" ||
        f.id.length === 0 ||
        seen.has(f.id) ||
        !isFiniteNumber(f.pageNumber) ||
        !Number.isInteger(f.pageNumber) ||
        f.pageNumber < 1 ||
        typeof f.imagePath !== "string" ||
        f.imagePath.trim().length === 0
      ) {
        continue;
      }
      seen.add(f.id);
      figures.push({
        id: f.id,
        pageNumber: f.pageNumber,
        label: nullableTrimmedString(f.label),
        caption: nullableTrimmedString(f.caption),
        note: nullableTrimmedString(f.note),
        imagePath: f.imagePath,
      });
    }
  }

  return {
    schemaVersion: PAPER_FILE_SCHEMA_VERSION,
    source: PAPER_FILE_SOURCE,
    paperId,
    title,
    addedFromPaperId,
    libraryUrl: resolvedLibraryUrl,
    abbreviations,
    highlights,
    glossaryTerms,
    figures,
  };
}

/** True only for valid, plugin-owned `.paper` files. */
export function isPaperFileContent(raw: string): boolean {
  return parsePaperFile(raw) !== null;
}

/**
 * Pure update: adds (or replaces by id) a highlight in `doc.highlights`,
 * preserving deterministic ordering without mutating `doc`.
 */
export function addHighlightToPaperFile(
  doc: PaperFileDocument,
  highlight: PaperFileHighlight | CanvasSyncHighlight,
): PaperFileDocument {
  const next = toPaperFileHighlight(highlight);
  const filtered = doc.highlights.filter((h) => h.id !== next.id);
  return {
    ...doc,
    highlights: sortHighlights([...filtered, next]),
  };
}

/**
 * Pure update: removes a highlight by id from `doc.highlights` and detaches
 * any glossary term that referenced it (`highlightId: null`), mirroring the
 * server's `ON DELETE SET NULL` foreign key.
 */
export function removeHighlightFromPaperFile(
  doc: PaperFileDocument,
  highlightId: string,
): PaperFileDocument {
  return {
    ...doc,
    highlights: doc.highlights.filter((h) => h.id !== highlightId),
    glossaryTerms: doc.glossaryTerms.map((t) =>
      t.highlightId === highlightId ? { ...t, highlightId: null } : t,
    ),
  };
}

/**
 * Pure update: upserts both the highlight and the glossary term produced by
 * `POST /api/obsidian/explain`, preserving deterministic ordering and any
 * existing `notePath` when `notePath` is not provided.
 */
export function upsertExplanationInPaperFile(
  doc: PaperFileDocument,
  highlight: PaperFileHighlight | CanvasSyncHighlight,
  term: PaperFileGlossaryTerm | SyncGlossaryTerm,
  notePath?: string | null,
): PaperFileDocument {
  const withHighlight = addHighlightToPaperFile(doc, highlight);
  const incomingNormalized =
    "normalized_term" in term ? term.normalized_term : term.normalizedTerm;
  const existing = withHighlight.glossaryTerms.find(
    (t) =>
      t.id === term.id ||
      (incomingNormalized.length > 0 && t.normalizedTerm === incomingNormalized),
  );
  const resolvedNotePath =
    notePath !== undefined ? notePath : (existing?.notePath ?? null);
  const nextTerm = toPaperFileGlossaryTerm(term, resolvedNotePath);
  const remaining = withHighlight.glossaryTerms.filter(
    (t) =>
      t.id !== nextTerm.id &&
      !(nextTerm.normalizedTerm.length > 0 && t.normalizedTerm === nextTerm.normalizedTerm),
  );
  return {
    ...withHighlight,
    glossaryTerms: sortGlossaryTerms([...remaining, nextTerm]),
  };
}
