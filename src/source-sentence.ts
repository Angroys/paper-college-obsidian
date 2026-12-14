/**
 * The sentence a glossary term was highlighted in, rebuilt from the context
 * stored on its `highlights` row (`context_before`, `selected_text`,
 * `context_after`, about 200 characters each side, captured by the reader).
 *
 * WHY: a glossary entry read weeks later has lost the paper around it.
 * "Attention" in an ML paper and in a psychology paper are different words,
 * and the explanation was written for the sentence the user was reading. The
 * glossary shows that sentence next to the explanation so the entry still
 * makes sense out of context. No model call: this is pure text trimming over
 * what was already stored.
 *
 * A copy of `src/lib/glossary/source-sentence.ts` in the web app (the plugin
 * is a separate build target and cannot import from the app). Held honest by
 * `tests/unit/glossary/source-sentence.test.ts`, which runs both
 * implementations over the same corpus. Change both or neither.
 */

export interface SourceSentence {
  /** Text before the term, from the start of its sentence. */
  before: string;
  /** The highlighted text itself, whitespace-collapsed. */
  term: string;
  /** Text after the term, up to the end of its sentence. */
  after: string;
  /** True when `before` was cut mid-sentence (render a leading "…"). */
  clippedStart: boolean;
  /** True when `after` was cut mid-sentence (render a trailing "…"). */
  clippedEnd: boolean;
}

/**
 * Characters the reader captures on each side of a selection
 * (`DEFAULT_CONTEXT_LENGTH` in `src/lib/reader/selection.ts`). A context this
 * long was cut by the capture window, usually mid-word; a shorter one reached
 * the edge of the page text and starts or ends on a whole word.
 */
export const CONTEXT_CAPTURE_LENGTH = 200;

/** Longest stretch kept on either side of the term, in characters. */
export const SOURCE_SIDE_MAX = 160;

/**
 * Words that end in a period without ending a sentence. Lower-cased, without
 * the trailing period. Single letters (initials, "Fig. 3a.") are handled
 * separately.
 */
const ABBREVIATIONS = new Set([
  "e.g",
  "i.e",
  "al",
  "etc",
  "fig",
  "figs",
  "eq",
  "eqs",
  "sec",
  "ref",
  "refs",
  "no",
  "vs",
  "cf",
  "approx",
  "resp",
  "dr",
  "mr",
  "ms",
  "prof",
  "vol",
  "pp",
  "ch",
  "tab",
]);

function collapse(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ");
}

/** True when the `.`/`!`/`?` at `index` in `text` ends a sentence. */
function isSentenceEnd(text: string, index: number): boolean {
  const mark = text[index];
  if (mark === "!" || mark === "?") {
    return true;
  }
  if (mark !== ".") {
    return false;
  }
  // "3.5", "arXiv.org": a period glued to the next character is not an end.
  const next = text[index + 1];
  if (next !== undefined && !/[\s"'”’)\]]/.test(next)) {
    return false;
  }
  const word = (text.slice(0, index).match(/(\S+)$/)?.[1] ?? "")
    .replace(/^[("'“‘[]+/, "")
    .toLowerCase();
  if (word.length === 1 && /[a-z]/.test(word)) {
    return false; // an initial, "J. Smith"
  }
  return !ABBREVIATIONS.has(word);
}

/** Skips closing quotes/brackets that belong to the sentence just ended. */
function endOfClosers(text: string, index: number): number {
  let i = index + 1;
  while (i < text.length && /["'”’)\]]/.test(text[i])) {
    i += 1;
  }
  return i;
}

/**
 * Builds the source sentence for a highlight, or `null` when there is no
 * stored context at all (nothing to show beyond the term itself, or the
 * highlight row is gone).
 */
export function sourceSentence(
  contextBefore: string | null | undefined,
  selectedText: string | null | undefined,
  contextAfter: string | null | undefined,
  sideMax: number = SOURCE_SIDE_MAX,
): SourceSentence | null {
  const term = collapse(selectedText).trim();
  const rawBefore = collapse(contextBefore);
  const rawAfter = collapse(contextAfter);
  if (!term || (!rawBefore.trim() && !rawAfter.trim())) {
    return null;
  }

  // BEFORE: start after the last sentence end, else at the first whole word.
  let before = rawBefore;
  let clippedStart = false;
  let start = -1;
  for (let i = rawBefore.length - 1; i >= 0; i -= 1) {
    if (/[.!?]/.test(rawBefore[i]) && isSentenceEnd(rawBefore, i)) {
      start = endOfClosers(rawBefore, i);
      break;
    }
  }
  if (start >= 0) {
    before = rawBefore.slice(start);
  } else if (rawBefore.length >= CONTEXT_CAPTURE_LENGTH) {
    // Cut by the capture window: the first word is usually a fragment.
    const firstSpace = rawBefore.search(/\s/);
    before = firstSpace > 0 ? rawBefore.slice(firstSpace) : rawBefore;
    clippedStart = true;
  }
  before = before.trimStart();

  // AFTER: stop at the first sentence end, else at the last whole word.
  let after = rawAfter;
  let clippedEnd = false;
  let end = -1;
  for (let i = 0; i < rawAfter.length; i += 1) {
    if (/[.!?]/.test(rawAfter[i]) && isSentenceEnd(rawAfter, i)) {
      end = endOfClosers(rawAfter, i);
      break;
    }
  }
  if (end >= 0) {
    after = rawAfter.slice(0, end);
  } else if (rawAfter.length >= CONTEXT_CAPTURE_LENGTH) {
    const lastSpace = rawAfter.trimEnd().search(/\s\S*$/);
    after = lastSpace > 0 ? rawAfter.slice(0, lastSpace) : rawAfter;
    clippedEnd = true;
  }
  after = after.trimEnd();

  // Long sentences: keep the words nearest the term on each side.
  if (before.length > sideMax) {
    const cut = before.slice(before.length - sideMax);
    const space = cut.search(/\s/);
    before = (space >= 0 ? cut.slice(space) : cut).trimStart();
    clippedStart = true;
  }
  if (after.length > sideMax) {
    const cut = after.slice(0, sideMax);
    const space = cut.search(/\s\S*$/);
    after = (space > 0 ? cut.slice(0, space) : cut).trimEnd();
    clippedEnd = true;
  }

  // `before` keeps its trailing space and `after` its leading one, so the
  // three parts concatenate back into the original spacing.
  return { before, term, after, clippedStart, clippedEnd };
}

/** Plain one-line form: `…before term after…`. */
export function sourceSentenceText(sentence: SourceSentence): string {
  return (
    (sentence.clippedStart ? "…" : "") +
    sentence.before +
    sentence.term +
    sentence.after +
    (sentence.clippedEnd ? "…" : "")
  );
}
