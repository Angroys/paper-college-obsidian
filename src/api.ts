import type {
  CanvasSyncHighlight,
  HighlightPosition,
  HighlightRect,
} from "./canvas/types";
import type {
  SignedUrlResponse,
  SyncAbbreviation,
  SyncFigureHighlight,
  SyncGlossaryTerm,
  SyncPaper,
  SyncPayload,
} from "./types";
import {
  bearerHeaders,
  deviceApiUrl,
  explainApiUrl,
  figureImageApiUrl,
  highlightDeleteApiUrl,
  highlightsApiUrl,
  signedFileApiUrl,
  syncApiUrl,
} from "./urls";

export type SyncFetchResult =
  | { ok: true; payload: SyncPayload }
  | { ok: false; status: number; kind: "auth" | "offline" | "server" | "unknown" };

export type SignedUrlFetchResult =
  | { ok: true; value: SignedUrlResponse; expiresAt: number }
  | { ok: false; status: number; kind: "auth" | "missing" | "offline" | "server" | "unknown" };

export type FigureImageResult =
  | { ok: true; data: ArrayBuffer }
  | { ok: false; status: number; kind: "auth" | "missing" | "offline" | "server" | "unknown" };

export type RevokeResult =
  | { ok: true }
  | { ok: false; status: number; kind: "offline" | "server" | "unknown" };

export type CreateHighlightInput = {
  paperId: string;
  selectedText: string;
  contextBefore?: string;
  contextAfter?: string;
  pageNumber?: number;
  position?: HighlightPosition;
};

export type CreateHighlightResult =
  | { ok: true; highlight: CanvasSyncHighlight }
  | {
      ok: false;
      status: number;
      kind: "auth" | "validation" | "missing" | "offline" | "server" | "unknown";
      error?: string;
    };

export type DeleteHighlightResult =
  | { ok: true; id: string }
  | {
      ok: false;
      status: number;
      kind: "auth" | "missing" | "offline" | "server" | "unknown";
      error?: string;
    };

export type ExplainSelectionInput = {
  paperId: string;
  selectedText: string;
  contextBefore?: string;
  contextAfter?: string;
  pageNumber?: number;
  position?: HighlightPosition;
  highlightId?: string;
};

export type ExplainSelectionSource = "generated" | "cache" | "own";

export type ExplainSelectionResult =
  | {
      ok: true;
      glossaryTerm: SyncGlossaryTerm;
      highlight: CanvasSyncHighlight;
      deduped: boolean;
      source: ExplainSelectionSource;
      model: string | null;
    }
  | {
      ok: false;
      status: number;
      kind:
        | "auth"
        | "validation"
        | "missing"
        | "rate_limited"
        | "offline"
        | "server"
        | "unknown";
      error?: string;
    };

/**
 * Revokes this vault's device token on the server (plugin Disconnect).
 * 200 means revoked now. 401 and 404 mean the server already refuses the
 * token (revoked in web Settings, expired, or unknown), so the vault is
 * disconnected either way. Anything else leaves the token live, and the
 * caller must not pretend otherwise.
 */
export async function revokeThisDevice(
  fetchFn: typeof fetch,
  baseUrl: string,
  token: string,
  deviceId: string,
): Promise<RevokeResult> {
  if (!token || !deviceId) {
    return { ok: true };
  }
  let response: Response;
  try {
    response = await fetchFn(deviceApiUrl(baseUrl, deviceId), {
      method: "DELETE",
      headers: bearerHeaders(token),
    });
  } catch {
    return { ok: false, status: 0, kind: "offline" };
  }
  if (response.ok || response.status === 401 || response.status === 404) {
    return { ok: true };
  }
  if (response.status >= 500) {
    return { ok: false, status: response.status, kind: "server" };
  }
  return { ok: false, status: response.status, kind: "unknown" };
}

export async function fetchSyncPayload(
  fetchFn: typeof fetch,
  baseUrl: string,
  token: string,
): Promise<SyncFetchResult> {
  let response: Response;
  try {
    response = await fetchFn(syncApiUrl(baseUrl), {
      method: "GET",
      headers: bearerHeaders(token),
    });
  } catch {
    return { ok: false, status: 0, kind: "offline" };
  }

  if (response.status === 401) {
    return { ok: false, status: 401, kind: "auth" };
  }
  if (response.status >= 500) {
    return { ok: false, status: response.status, kind: "server" };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, kind: "unknown" };
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return { ok: false, status: response.status, kind: "unknown" };
  }

  const payload = normalizeSyncPayload(json);
  return { ok: true, payload };
}

// Ids arrive from JSON as unknown, so anything that isn't already a primitive
// would stringify to "[object Object]" and pass the non-empty id filters below.
function idOf(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return typeof value === "number" ? String(value) : "";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Sanitizes an untrusted highlight `position` payload, dropping malformed or
 * non-finite rects. Returns `null` when missing or when no valid rect survives.
 */
export function normalizeHighlightPosition(raw: unknown): HighlightPosition | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  const pageNumber = candidate.pageNumber;
  if (!isFiniteNumber(pageNumber) || !Number.isInteger(pageNumber) || pageNumber < 1) {
    return null;
  }
  if (!Array.isArray(candidate.rects)) {
    return null;
  }
  const rects: HighlightRect[] = [];
  for (const item of candidate.rects) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const r = item as Record<string, unknown>;
    if (
      !isFiniteNumber(r.x) ||
      !isFiniteNumber(r.y) ||
      !isFiniteNumber(r.width) ||
      !isFiniteNumber(r.height) ||
      r.width <= 0 ||
      r.height <= 0
    ) {
      continue;
    }
    rects.push({ x: r.x, y: r.y, width: r.width, height: r.height });
  }
  if (rects.length === 0) {
    return null;
  }
  const scale = candidate.textLayerScale;
  return isFiniteNumber(scale) && scale > 0
    ? { pageNumber, rects, textLayerScale: scale }
    : { pageNumber, rects };
}

function normalizeHighlight(raw: unknown): CanvasSyncHighlight | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const h = raw as Record<string, unknown>;
  const id = idOf(h.id);
  const paper_id = idOf(h.paper_id);
  if (!id || !paper_id) {
    return null;
  }
  return {
    id,
    paper_id,
    selected_text: typeof h.selected_text === "string" ? h.selected_text : "",
    page_number: isFiniteNumber(h.page_number) ? h.page_number : null,
    created_at: typeof h.created_at === "string" ? h.created_at : null,
    context_before: typeof h.context_before === "string" ? h.context_before : null,
    context_after: typeof h.context_after === "string" ? h.context_after : null,
    position: normalizeHighlightPosition(h.position),
  };
}

function normalizeGlossaryTerm(raw: unknown): SyncGlossaryTerm | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const t = raw as Record<string, unknown>;
  const id = idOf(t.id);
  if (!id) {
    return null;
  }
  return {
    id,
    term: typeof t.term === "string" ? t.term : "",
    explanation: typeof t.explanation === "string" ? t.explanation : "",
    tags: Array.isArray(t.tags) ? t.tags.map((tag) => String(tag)) : [],
    rating: isFiniteNumber(t.rating) ? t.rating : null,
    paper_id: idOf(t.paper_id),
    created_at: typeof t.created_at === "string" ? t.created_at : "",
    normalized_term: typeof t.normalized_term === "string" ? t.normalized_term : "",
    highlight_id: typeof t.highlight_id === "string" ? t.highlight_id : null,
  };
}

export function normalizeSyncPayload(json: unknown): SyncPayload {
  const record = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const papers = Array.isArray(record.papers)
    ? record.papers
        .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === "object")
        .map((p) => {
          const paper: SyncPaper = {
            id: idOf(p.id),
            title: typeof p.title === "string" ? p.title : "",
            added_from_paper_id: idOf(p.added_from_paper_id) || null,
          };
          if (Array.isArray(p.abbreviations)) {
            paper.abbreviations = normalizeAbbreviations(p.abbreviations);
          }
          return paper;
        })
        .filter((p) => p.id.length > 0)
    : [];
  const glossary_terms = Array.isArray(record.glossary_terms)
    ? record.glossary_terms
        .map((t) => normalizeGlossaryTerm(t))
        .filter((t): t is SyncGlossaryTerm => t !== null)
    : [];
  const projects = records(record.projects)
    .map((p) => ({
      id: idOf(p.id),
      name: typeof p.name === "string" ? p.name : null,
      created_at: typeof p.created_at === "string" ? p.created_at : null,
    }))
    .filter((p) => p.id.length > 0);
  const project_papers = records(record.project_papers)
    .map((pp) => ({
      project_id: idOf(pp.project_id),
      paper_id: idOf(pp.paper_id),
      added_at: typeof pp.added_at === "string" ? pp.added_at : null,
    }))
    .filter((pp) => pp.project_id.length > 0 && pp.paper_id.length > 0);
  const highlights = records(record.highlights)
    .map((h) => normalizeHighlight(h))
    .filter((h): h is CanvasSyncHighlight => h !== null);

  // `canvases` is legacy: the plugin builds canvases locally from the arrays
  // above with the active preset, so whatever the server sends is dropped.
  const normalized: SyncPayload = { papers, glossary_terms, projects, project_papers, highlights };
  // Only an explicit array means "this is the full figure list"; an absent
  // field (older server) must not read as "every figure was deleted".
  if (Array.isArray(record.figure_highlights)) {
    normalized.figure_highlights = normalizeFigures(record.figure_highlights);
  }
  return normalized;
}

function normalizeAbbreviations(raw: unknown[]): SyncAbbreviation[] {
  return raw
    .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === "object")
    .filter(
      (a) =>
        typeof a.abbr === "string" &&
        a.abbr.trim().length > 0 &&
        typeof a.full === "string" &&
        a.full.trim().length > 0 &&
        typeof a.page === "number" &&
        Number.isInteger(a.page) &&
        a.page >= 1,
    )
    .map((a) => ({ abbr: a.abbr as string, full: a.full as string, page: a.page as number }));
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function normalizeFigures(raw: unknown[]): SyncFigureHighlight[] {
  return raw
    .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object")
    .map((f) => ({
      id: idOf(f.id),
      paper_id: idOf(f.paper_id),
      page_number: typeof f.page_number === "number" ? f.page_number : NaN,
      label: nullableString(f.label),
      caption: nullableString(f.caption),
      note: nullableString(f.note),
      created_at: typeof f.created_at === "string" ? f.created_at : "",
      updated_at: typeof f.updated_at === "string" ? f.updated_at : "",
    }))
    .filter(
      (f) =>
        f.id.length > 0 &&
        f.paper_id.length > 0 &&
        Number.isInteger(f.page_number) &&
        f.page_number >= 1,
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isPng(data: ArrayBuffer): boolean {
  const bytes = new Uint8Array(data);
  return (
    bytes.length >= PNG_SIGNATURE.length &&
    PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)
  );
}

/**
 * PNG bytes of one figure highlight (`GET /api/obsidian/figures/:id`), same
 * Bearer auth and status mapping as the sync call. Anything that is not a
 * PNG is refused, so a proxy error page can never land in the vault as an
 * image.
 */
export async function fetchFigureImage(
  fetchFn: typeof fetch,
  baseUrl: string,
  token: string,
  figureId: string,
): Promise<FigureImageResult> {
  let response: Response;
  try {
    response = await fetchFn(figureImageApiUrl(baseUrl, figureId), {
      method: "GET",
      headers: { ...bearerHeaders(token), Accept: "image/png" },
    });
  } catch {
    return { ok: false, status: 0, kind: "offline" };
  }

  if (response.status === 401) {
    return { ok: false, status: 401, kind: "auth" };
  }
  if (response.status === 404) {
    return { ok: false, status: 404, kind: "missing" };
  }
  if (response.status >= 500) {
    return { ok: false, status: response.status, kind: "server" };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, kind: "unknown" };
  }

  let data: ArrayBuffer;
  try {
    data = await response.arrayBuffer();
  } catch {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  if (!isPng(data)) {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  return { ok: true, data };
}

function records(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === "object")
    : [];
}

export async function fetchSignedUrl(
  fetchFn: typeof fetch,
  baseUrl: string,
  token: string,
  paperId: string,
  nowMs = Date.now(),
): Promise<SignedUrlFetchResult> {
  let response: Response;
  try {
    response = await fetchFn(signedFileApiUrl(baseUrl, paperId), {
      method: "GET",
      headers: bearerHeaders(token),
    });
  } catch {
    return { ok: false, status: 0, kind: "offline" };
  }

  if (response.status === 401) {
    return { ok: false, status: 401, kind: "auth" };
  }
  if (response.status === 404) {
    return { ok: false, status: 404, kind: "missing" };
  }
  if (response.status >= 500) {
    return { ok: false, status: response.status, kind: "server" };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, kind: "unknown" };
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  if (!json || typeof json !== "object") {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  const record = json as Record<string, unknown>;
  if (typeof record.url !== "string" || record.url.length === 0) {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  const expiresIn =
    typeof record.expiresIn === "number" && record.expiresIn > 0
      ? record.expiresIn
      : 3600;
  return {
    ok: true,
    value: { url: record.url, expiresIn },
    expiresAt: nowMs + expiresIn * 1000,
  };
}

export function signedUrlExpired(expiresAt: number, nowMs = Date.now(), skewMs = 30_000): boolean {
  return nowMs + skewMs >= expiresAt;
}

async function readJsonSafely(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function errorMessageOf(json: unknown): string | undefined {
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return undefined;
  }
  const msg = (json as Record<string, unknown>).error;
  return typeof msg === "string" && msg.length > 0 ? msg : undefined;
}

/**
 * Mark-only highlight persistence (`POST /api/obsidian/highlights`).
 */
export async function createHighlight(
  fetchFn: typeof fetch,
  baseUrl: string,
  token: string,
  input: CreateHighlightInput,
): Promise<CreateHighlightResult> {
  let response: Response;
  try {
    response = await fetchFn(highlightsApiUrl(baseUrl), {
      method: "POST",
      headers: {
        ...bearerHeaders(token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
  } catch {
    return { ok: false, status: 0, kind: "offline" };
  }

  const json = await readJsonSafely(response);
  const error = errorMessageOf(json);
  const withError = error ? { error } : {};

  if (response.status === 401) {
    return { ok: false, status: 401, kind: "auth", ...withError };
  }
  if (response.status === 400) {
    return { ok: false, status: 400, kind: "validation", ...withError };
  }
  if (response.status === 404) {
    return { ok: false, status: 404, kind: "missing", ...withError };
  }
  if (response.status >= 500) {
    return { ok: false, status: response.status, kind: "server", ...withError };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, kind: "unknown", ...withError };
  }

  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  const highlight = normalizeHighlight((json as Record<string, unknown>).highlight);
  if (!highlight) {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  return { ok: true, highlight };
}

/**
 * Removes a highlight owned by the paired user (`DELETE /api/obsidian/highlights/:id`).
 */
export async function deleteHighlight(
  fetchFn: typeof fetch,
  baseUrl: string,
  token: string,
  highlightId: string,
): Promise<DeleteHighlightResult> {
  let response: Response;
  try {
    response = await fetchFn(highlightDeleteApiUrl(baseUrl, highlightId), {
      method: "DELETE",
      headers: bearerHeaders(token),
    });
  } catch {
    return { ok: false, status: 0, kind: "offline" };
  }

  const json = await readJsonSafely(response);
  const error = errorMessageOf(json);
  const withError = error ? { error } : {};

  if (response.status === 401) {
    return { ok: false, status: 401, kind: "auth", ...withError };
  }
  if (response.status === 404) {
    return { ok: false, status: 404, kind: "missing", ...withError };
  }
  if (response.status >= 500) {
    return { ok: false, status: response.status, kind: "server", ...withError };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, kind: "unknown", ...withError };
  }

  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  const record = json as Record<string, unknown>;
  const id = idOf(record.id);
  if (record.deleted !== true || !id) {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  return { ok: true, id };
}

/**
 * Highlight -> explain -> auto-save (`POST /api/obsidian/explain`).
 *
 * Distinguishes a rejected device token (`401 { error: "Unauthorized." }` ->
 * `kind: "auth"`) from an upstream LLM auth failure (`401` with any other
 * error message -> `kind: "server"`) so callers never mis-classify a transient
 * provider error as a revoked vault token.
 */
export async function explainSelection(
  fetchFn: typeof fetch,
  baseUrl: string,
  token: string,
  input: ExplainSelectionInput,
): Promise<ExplainSelectionResult> {
  let response: Response;
  try {
    response = await fetchFn(explainApiUrl(baseUrl), {
      method: "POST",
      headers: {
        ...bearerHeaders(token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
  } catch {
    return { ok: false, status: 0, kind: "offline" };
  }

  const json = await readJsonSafely(response);
  const error = errorMessageOf(json);
  const withError = error ? { error } : {};

  if (response.status === 401) {
    const kind = error === "Unauthorized." ? "auth" : "server";
    return { ok: false, status: 401, kind, ...withError };
  }
  if (response.status === 400) {
    return { ok: false, status: 400, kind: "validation", ...withError };
  }
  if (response.status === 404) {
    return { ok: false, status: 404, kind: "missing", ...withError };
  }
  if (response.status === 429) {
    return { ok: false, status: 429, kind: "rate_limited", ...withError };
  }
  if (response.status >= 500) {
    return { ok: false, status: response.status, kind: "server", ...withError };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, kind: "unknown", ...withError };
  }

  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  const record = json as Record<string, unknown>;
  const glossaryTerm = normalizeGlossaryTerm(record.glossaryTerm);
  const highlight = normalizeHighlight(record.highlight);
  if (!glossaryTerm || !highlight) {
    return { ok: false, status: response.status, kind: "unknown" };
  }
  const deduped = record.deduped === true;
  const rawSource = record.source;
  const source: ExplainSelectionSource =
    rawSource === "generated" || rawSource === "cache" || rawSource === "own"
      ? rawSource
      : deduped
        ? "own"
        : "generated";
  const model = typeof record.model === "string" ? record.model : null;
  return {
    ok: true,
    glossaryTerm,
    highlight,
    deduped,
    source,
    model,
  };
}
