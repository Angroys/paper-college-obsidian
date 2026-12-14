import { figureHeading, figureOpenPageLink, PLUGIN_COPY } from "./copy";
import { sourceSentence } from "./source-sentence";
import type { CanvasSyncHighlight } from "./canvas/types";
import type {
  PlacedFigure,
  SyncAbbreviation,
  SyncGlossaryTerm,
  SyncPaper,
} from "./types";
import { DEFAULT_BASE_URL, openPdfProtocolUrl, readerPageUrl } from "./urls";

// eslint-disable-next-line no-control-regex -- Windows rejects control characters in filenames, and paper titles reach us straight from PDF metadata.
const WINDOWS_FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f]/g;

export function sanitizeFilename(raw: string): string {
  let name = raw.replace(WINDOWS_FORBIDDEN, "-").replace(/\s+/g, " ").trim();
  name = name.replace(/^\.+/, "").replace(/\.+$/, "").trim();
  if (!name) {
    name = "untitled";
  }
  if (name.length > 80) {
    name = name.slice(0, 80).trim();
  }
  return name;
}

/**
 * Folder name for a paper's figure images: the title's first three words,
 * through `sanitizeFilename`. Mirrored in `src/lib/obsidian/filenames.ts`.
 */
export function shortTitle(raw: string): string {
  const words = raw.trim().split(/\s+/).filter(Boolean).slice(0, 3);
  return sanitizeFilename(words.join(" "));
}

export function uniqueBasename(
  preferred: string,
  id: string,
  used: Set<string>,
): string {
  const base = sanitizeFilename(preferred).toLowerCase();
  if (!used.has(base)) {
    used.add(base);
    return sanitizeFilename(preferred);
  }
  const withId = sanitizeFilename(`${sanitizeFilename(preferred)}-${id.slice(0, 8)}`);
  const key = withId.toLowerCase();
  if (!used.has(key)) {
    used.add(key);
    return withId;
  }
  let n = 2;
  while (used.has(`${key}-${n}`)) {
    n += 1;
  }
  const fallback = `${withId}-${n}`;
  used.add(fallback.toLowerCase());
  return fallback;
}

export function yamlScalar(value: string): string {
  if (value === "") {
    return '""';
  }
  if (/[:#{}[\],&*?|!<>=!%@`'\n]/.test(value) || value !== value.trim()) {
    return JSON.stringify(value);
  }
  return value;
}

export function yamlStringArray(values: readonly string[]): string {
  if (values.length === 0) {
    return "[]";
  }
  return `[${values.map((v) => yamlScalar(v)).join(", ")}]`;
}

export function hasPaperSyncMarker(content: string): boolean {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return false;
  }
  return /^paper_sync:\s*true\s*$/m.test(match[1]);
}

function frontmatterBlock(fields: Record<string, string>): string {
  const lines = Object.entries(fields).map(([key, value]) => `${key}: ${value}`);
  return `---\n${lines.join("\n")}\n---\n`;
}

/**
 * Backslash-escapes the characters that would turn quoted paper text into
 * Markdown or Obsidian syntax (emphasis, links, embeds, tags, HTML).
 */
export function escapeMarkdownInline(text: string): string {
  return text.replace(/[\\`*_[\]<>#|~=$^]/g, (ch) => `\\${ch}`);
}

/**
 * What a glossary note knows about where its term came from: the term's
 * first highlight (for the source sentence) and the paper title. Either can
 * be missing; the "## Source" section shows whatever is there.
 */
export type GlossaryNoteSource = {
  highlight?: CanvasSyncHighlight | null;
  paperTitle?: string | null;
};

/**
 * "## Source": the sentence the term was highlighted in, as a quote with the
 * term in bold, then the paper it came from. Each glossary note is one
 * (term, paper) pair, so the same word saved from two papers gets two notes,
 * each with its own sentence and title. Empty string when there is nothing
 * to show, so notes for terms without stored context are unchanged.
 */
export function glossarySourceMarkdown(source: GlossaryNoteSource | undefined): string {
  const highlight = source?.highlight;
  const sentence = highlight
    ? sourceSentence(highlight.context_before, highlight.selected_text, highlight.context_after)
    : null;
  const title = source?.paperTitle?.replace(/\s+/g, " ").trim();
  if (!sentence && !title) {
    return "";
  }
  const parts: string[] = [];
  if (sentence) {
    parts.push(
      "> " +
        (sentence.clippedStart ? "…" : "") +
        escapeMarkdownInline(sentence.before) +
        `**${escapeMarkdownInline(sentence.term)}**` +
        escapeMarkdownInline(sentence.after) +
        (sentence.clippedEnd ? "…" : ""),
    );
  }
  if (title) {
    parts.push(`${PLUGIN_COPY.noteGlossaryFrom} *${escapeMarkdownInline(title)}*`);
  }
  return `## ${PLUGIN_COPY.noteGlossarySource}\n\n${parts.join("\n\n")}\n\n`;
}

export function glossaryNoteMarkdown(
  term: SyncGlossaryTerm,
  source?: GlossaryNoteSource,
): string {
  const tags = Array.isArray(term.tags) ? term.tags : [];
  const rating =
    typeof term.rating === "number" && Number.isFinite(term.rating)
      ? String(term.rating)
      : '""';
  const heading = term.term.trim() || "Untitled term";
  const explanation = term.explanation?.trim() ?? "";
  const open = PLUGIN_COPY.noteGlossaryOpenPdf;
  const protocol = openPdfProtocolUrl(term.paper_id);

  return (
    frontmatterBlock({
      paper_sync: "true",
      source: "paper.college",
      term_id: yamlScalar(term.id),
      paper_id: yamlScalar(term.paper_id),
      tags: yamlStringArray(tags),
      rating,
    }) +
    `\n# ${heading}\n\n` +
    (explanation ? `${explanation}\n\n` : "") +
    glossarySourceMarkdown(source) +
    `[${open}](${protocol})\n`
  );
}

export function paperStubMarkdown(
  paper: SyncPaper,
  linkedTerms: Array<{ term: string; path: string }>,
  figures: PlacedFigure[] = [],
  baseUrl: string = DEFAULT_BASE_URL,
): string {
  const title = paper.title.trim() || PLUGIN_COPY.pickerUntitled;
  const open = PLUGIN_COPY.notePaperOpenPdf;
  const protocol = openPdfProtocolUrl(paper.id);
  const links =
    linkedTerms.length === 0
      ? ""
      : `\n${linkedTerms
          .map((item) => `- [[${wikilinkTarget(item.path)}|${item.term}]]`)
          .join("\n")}\n`;

  return (
    frontmatterBlock({
      paper_sync: "true",
      source: "paper.college",
      paper_id: yamlScalar(paper.id),
    }) +
    `\n# ${title}\n\n` +
    `[${open}](${protocol})\n` +
    links +
    abbreviationsSectionMarkdown(paper.id, paper.abbreviations ?? [], baseUrl) +
    figuresSectionMarkdown(paper.id, figures, baseUrl)
  );
}

function tableCell(value: string): string {
  return value.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
}

/**
 * "## Abbreviations": the paper's abbreviation key as a table (abbreviation,
 * full form, first page linked to the reader), in the server's alphabetical
 * order. Empty string when the key is empty or not built yet.
 */
export function abbreviationsSectionMarkdown(
  paperId: string,
  abbreviations: readonly SyncAbbreviation[],
  baseUrl: string = DEFAULT_BASE_URL,
): string {
  if (abbreviations.length === 0) {
    return "";
  }
  const header =
    `| ${PLUGIN_COPY.noteAbbreviationColumn} | ${PLUGIN_COPY.noteAbbreviationFullColumn} | ${PLUGIN_COPY.noteAbbreviationPageColumn} |\n` +
    "| --- | --- | --- |";
  const rows = abbreviations.map(
    (a) =>
      `| ${tableCell(a.abbr)} | ${tableCell(a.full)} | [p. ${a.page}](${readerPageUrl(baseUrl, paperId, a.page)}) |`,
  );
  return `\n## ${PLUGIN_COPY.noteAbbreviationsHeading}\n\n${header}\n${rows.join("\n")}\n`;
}

function compareFigures(a: PlacedFigure, b: PlacedFigure): number {
  if (a.figure.page_number !== b.figure.page_number) {
    return a.figure.page_number - b.figure.page_number;
  }
  return a.figure.id < b.figure.id ? -1 : a.figure.id > b.figure.id ? 1 : 0;
}

/**
 * "## Figures": one block per figure, ordered by page then id so a re-sync
 * of unchanged data writes identical bytes. Empty string when the paper has
 * no figures, so the section disappears with its last figure.
 */
export function figuresSectionMarkdown(
  paperId: string,
  figures: PlacedFigure[],
  baseUrl: string = DEFAULT_BASE_URL,
): string {
  if (figures.length === 0) {
    return "";
  }
  const blocks = [...figures].sort(compareFigures).map(({ figure, path }) => {
    const page = figure.page_number;
    const label = figure.label?.trim() || null;
    const parts = [
      `### ${figureHeading(page, label)}`,
      `![[${path}]]`,
    ];
    const caption = figure.caption?.replace(/\s+/g, " ").trim();
    if (caption) {
      parts.push(`**${PLUGIN_COPY.noteFigureCaption}:** ${caption}`);
    }
    const note = figure.note?.trim();
    if (note) {
      parts.push(`**${PLUGIN_COPY.noteFigureNote}:** ${note}`);
    }
    parts.push(
      `[${figureOpenPageLink(page)}](${readerPageUrl(baseUrl, paperId, page)})`,
    );
    return parts.join("\n\n");
  });
  return `\n## ${PLUGIN_COPY.noteFiguresHeading}\n\n${blocks.join("\n\n")}\n`;
}

export function emptyIndexMarkdown(): string {
  return (
    frontmatterBlock({
      paper_sync: "true",
      source: "paper.college",
    }) + `\n# Glossary\n\n${PLUGIN_COPY.noteFolderEmpty}\n`
  );
}

function wikilinkTarget(relativePath: string): string {
  return relativePath.replace(/\.md$/i, "");
}

export function joinVaultPath(...parts: string[]): string {
  return parts
    .map((part) => part.replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
}
