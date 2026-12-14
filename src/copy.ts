/**
 * English plugin / vault-note strings from `design/obsidian-copy-spec.md`
 * §5–6, §8.4–8.9, §9 (`obsidian.plugin.*` / `obsidian.note.*`).
 *
 * Buttons stay ≤24 characters. No Save / Download / Add-to-vault copy.
 */

export const PLUGIN_COPY = {
  commandConnect: "Connect",
  commandSync: "Sync library",
  commandOpenPaper: "Open paper…",
  // Legacy alias for commandOpenPaper; kept until main.ts migrates in T5/T6.
  commandOpenPdf: "Open paper…",
  commandOpenCanvas: "Open Paper canvas",
  commandOpenCanvasPicker: "Open Paper canvas…",
  commandRebuildCanvas: "Rebuild Paper canvas",
  commandRebuildAllCanvases: "Rebuild Paper canvases",
  commandOpenFolder: "Open Paper folder",
  commandDisconnect: "Disconnect",
  ribbonOpenCanvas: "Open Paper canvas",

  connect: "Connect",
  syncNow: "Sync now",
  disconnect: "Disconnect",
  cancel: "Cancel",
  retry: "Retry",
  close: "Close",
  dismiss: "Dismiss",
  openSettings: "Open settings",
  copied: "Copied.",
  offline: "No connection. Check your network and try again.",

  noticeFirstRun:
    "Paper can put your glossary and Paper canvases in this vault. PDFs stay on Paper.",
  noticeFirstRunDismiss: "Not now",
  noticeSyncError:
    "Couldn't sync. Your existing notes were left as they are.",
  canvasResyncNeedsSync:
    "Connect and sync once so Paper can build your Paper canvases.",
  noticeSyncEmpty:
    "Synced. No glossary terms on Paper yet. The folder is ready.",

  connectionTitle: "Connection",
  connectionDisconnected:
    "This vault is not connected to Paper. Create a pairing code in Paper Settings, then paste it here.",
  connectionManualUrl: "If the browser did not open, copy this link:",
  connectionCodeLabel: "Pairing code",
  connectionCodeHelp: "Paste the numbers from Paper Settings.",
  connectionReplace: "Replace connection",
  connectionReplaceTitle: "Replace this connection?",
  connectionReplaceBody:
    "This vault will use a new pairing. Notes already in the folder stay.",
  connectionReplaceConfirm: "Replace",

  folderTitle: "Vault folder",
  folderHelp:
    "Glossary notes, paper notes, and Paper canvases go in this folder. PDFs stay on Paper.",
  folderError:
    "Choose a folder name. If that path is already a file, pick a different name.",
  folderDefault: "Paper",

  syncTitle: "Sync",
  syncStartup: "Sync on startup",
  syncDisabledHelp: "Connect this vault before you sync.",
  overwriteDisclosure:
    "On sync, Paper replaces files it created in this folder. Your other notes are left alone.",

  canvasZoomAnimate: "Animate canvas zoom",
  canvasZoomAnimateHelp:
    "Animate zoom when focusing cards on a Paper canvas. Press Esc to step back. Turn this off to jump instead.",

  pdfTitle: "PDF",
  pdfPolicy:
    "Papers open through Paper. PDFs stay on Paper and are not copied to this vault or your computer.",

  siteUrlTitle: "Paper URL",
  siteUrlHelp:
    "Default https://paper.college. Use http://localhost:3000 when developing.",

  statusNever: "Not synced yet",
  statusSyncing: "Syncing…",
  statusLastSyncFallback: "Synced",
  statusError: "Sync failed",

  pickerTitle: "Open paper",
  pickerEmpty: "No papers from the last sync. Sync to list them here.",
  pickerUntitled: "Untitled paper",
  pickerSearch: "Search papers",

  pdfLoading: "Loading paper…",
  pdfOpenInPaper: "Open in Paper",
  pdfOffline:
    "This paper needs a network connection to open. Your vault notes still work.",
  pdfPartialPages: "Some pages could not load. Try again.",
  pdfErrorAuth: "Connection expired. Reconnect to open this paper.",
  pdfErrorMissing: "This paper is no longer on Paper.",
  pdfErrorRetry: "Couldn't open this paper. Try again.",
  pdfErrorEmpty: "No paper selected. Close this view.",
  pdfErrorRefresh: "Couldn't refresh this paper. Try again.",
  pdfZoomIn: "Zoom in",
  pdfZoomOut: "Zoom out",

  connectInvalidCode:
    "That code did not work. Create a new code in Paper Settings.",
  connectExpiredCode:
    "That code expired. Create a new one in Paper Settings.",
  connectRateLimited:
    "Too many tries. Wait 15 minutes, then create a new code in Paper Settings.",
  connectOfferSync:
    "Connected. Sync your glossary and Paper canvases when you are ready.",
  connectExchanging: "Connecting…",

  disconnectTitle: "Disconnect this vault?",
  disconnectBody:
    "This vault will stop getting updates. Glossary notes, paper notes, and Paper canvases stay in this vault.",
  disconnectConfirm: "Disconnect",
  disconnectFailed:
    "Couldn't reach Paper, so this vault is still connected. Try again, or disconnect it in Paper Settings.",
  disconnectDone: "Disconnected. This vault's access to Paper is revoked.",

  noteFolderEmpty:
    "No glossary terms yet. Highlight terms in your papers on Paper, then sync.",
  notePaperOpenPdf: "Open PDF",
  noteGlossaryOpenPdf: "Open paper PDF",
  noteGlossarySource: "Source",
  noteGlossaryFrom: "From",

  failedPartGlossary: "glossary notes",
  failedPartCanvases: "Paper canvases",
  // Legacy alias for failedPartCanvases; kept until main.ts migrates in T5/T6.
  failedPartMindmap: "Paper canvases",
  failedPartFigures: "figure images",

  noteFiguresHeading: "Figures",
  noteAbbreviationsHeading: "Abbreviations",
  noteAbbreviationColumn: "Abbreviation",
  noteAbbreviationFullColumn: "Full form",
  noteAbbreviationPageColumn: "First page",
  noteFigureCaption: "Caption",
  noteFigureNote: "Note",

  canvasFallbackTitle: "Paper canvas",
} as const;

export function connectedAs(accountLabel: string): string {
  return `Connected as ${accountLabel}.`;
}

export function statusBarText(slot: string): string {
  return `Paper · ${slot}`;
}

export function formatRelativeTime(iso: string, nowMs = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) {
    return PLUGIN_COPY.statusLastSyncFallback;
  }
  const deltaSec = Math.max(0, Math.round((nowMs - then) / 1000));
  if (deltaSec < 60) {
    return `${deltaSec} sec ago`;
  }
  const deltaMin = Math.round(deltaSec / 60);
  if (deltaMin < 60) {
    return `${deltaMin} min ago`;
  }
  const deltaHours = Math.round(deltaMin / 60);
  if (deltaHours < 48) {
    return `${deltaHours} hour${deltaHours === 1 ? "" : "s"} ago`;
  }
  const deltaDays = Math.round(deltaHours / 24);
  return `${deltaDays} day${deltaDays === 1 ? "" : "s"} ago`;
}

export function termCountPhrase(termCount: number): string {
  return termCount === 1 ? "1 term" : `${termCount} terms`;
}

export function paperCountPhrase(paperCount: number): string {
  return paperCount === 1 ? "1 paper" : `${paperCount} papers`;
}

export function failedPartTerms(termCount: number): string {
  return termCountPhrase(termCount);
}

export function syncSuccessNotice(
  termCount: number,
  paperCount: number,
  first: boolean,
): string {
  const base = `Synced ${termCountPhrase(termCount)}, ${paperCountPhrase(paperCount)}, and your Paper canvases.`;
  if (first) {
    return `${base} PDFs stay on Paper and were not copied here.`;
  }
  return base;
}

export function syncPartialNotice(failedPart: string): string {
  return `Sync finished in part. ${failedPart} did not update. Earlier files were kept.`;
}

export function pdfPageLabel(current: number | null, total: number | null): string {
  if (current == null || total == null) {
    return "Page – of –";
  }
  return `Page ${current} of ${total}`;
}

export function figureHeading(page: number, label: string | null): string {
  return label ? `Page ${page} · ${label}` : `Page ${page}`;
}

export function figureOpenPageLink(page: number): string {
  return `Open page ${page} in Paper`;
}

export function pdfTabTitle(paperTitle: string | null | undefined): string {
  const title = paperTitle?.trim();
  return title ? title : PLUGIN_COPY.pickerUntitled;
}

// --- Generated canvases (src/canvas/) ---------------------------------------

/** Text the canvas engine writes into generated `.canvas` files. */
export const CANVAS_COPY = {
  libraryHub: "Library",
  projectsHub: "Projects",
  papersHub: "Papers",
  termsHub: "Terms",
  unassignedProject: "Unassigned",
  unassignedHint: "Papers that are not in a project yet.",
  projectUntitled: "Untitled project",
  paperUntitled: "Untitled paper",
  openInPaper: "Open in Paper",
  groupTerms: "Terms",
  groupHighlights: "Highlights",
  groupMerged: "From this paper",
  groupProjectTerms: "Shared terms",
  highlightNoPage: "Highlight",
  emptyLibrary: "Add papers in Paper, then sync to build this canvas.",
  emptyProject: "No papers in this project yet. Add papers in Paper, then sync again.",
  emptyPaper: "Nothing captured yet. Highlight or explain text in Paper, then sync again.",
  emptyTerms: "No terms yet. Explain a highlight in Paper to add one.",
  fullList: "Full list",
} as const;

function plural(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

export function canvasCountProjects(n: number): string {
  return plural(n, "project", "projects");
}

export function canvasCountPapers(n: number): string {
  return plural(n, "paper", "papers");
}

export function canvasCountTerms(n: number): string {
  return plural(n, "term", "terms");
}

export function canvasCountHighlights(n: number): string {
  return plural(n, "highlight", "highlights");
}

export function canvasTermInPapers(n: number): string {
  return `In ${plural(n, "paper", "papers")}`;
}

export function canvasHighlightPage(page: number): string {
  return `Page ${page}`;
}

export function canvasRatedLine(n: number): string {
  return `Rated ${n} of 5`;
}

export function canvasMoreLine(n: number): string {
  return `+${n} more`;
}

/** Shipped canvas preset names and one-line descriptions, by preset id. */
export const CANVAS_PRESET_COPY = {
  "library-tree": {
    name: "Library tree",
    description: "Library, projects and papers as a top-down tree; click through three levels.",
  },
  "library-radial": {
    name: "Library radial",
    description: "Library at the centre with projects and papers on rings; three levels.",
  },
  "library-columns": {
    name: "Library columns",
    description: "One overview with a column per project and its papers listed below.",
  },
  "project-tree": {
    name: "Project tree",
    description: "Each project canvas shows its papers and what you captured in them.",
  },
  "project-radial": {
    name: "Project radial",
    description: "Projects as radial maps you click through, three levels deep.",
  },
  "paper-columns": {
    name: "Paper columns",
    description: "A column per paper with its terms, highlights and notes stacked below.",
  },
  "paper-radial": {
    name: "Paper radial",
    description: "Papers around a centre, each ringed by what you captured.",
  },
  "term-tree": {
    name: "Term tree",
    description: "Every term with the papers it appears in, left to right.",
  },
  "term-radial": {
    name: "Term radial",
    description: "Terms around a centre with the papers they appear in on the outer ring.",
  },
  "library-flat": {
    name: "Library flat overview",
    description: "One flat overview tree; unassigned papers hang off the library itself.",
  },
  "reading-desk": {
    name: "Reading desk",
    description: "Papers side by side with highlights first, sized to their text.",
  },
  "glossary-atlas": {
    name: "Glossary atlas",
    description: "A grid of terms, each opening its own canvas of papers and highlights.",
  },
  "highlight-reel": {
    name: "Highlight reel",
    description: "Only highlights, page by page, flowing left to right.",
  },
  "citation-web": {
    name: "Citation web",
    description: "Radial library with shared terms and citations linked across papers.",
  },
  "minimal-outline": {
    name: "Minimal outline",
    description: "Plain titles, no colours, no arrows; a quiet outline.",
  },
  "study-board": {
    name: "Study board",
    description: "Project boards with large cards that hold full definitions.",
  },
  "project-kanban": {
    name: "Project kanban",
    description: "A column per project, papers stacked like cards.",
  },
  "concept-spine": {
    name: "Concept spine",
    description: "Most shared terms first, linked in a spine, with their papers below.",
  },
  "wide-timeline": {
    name: "Wide timeline",
    description: "Papers in date order along a wide row, linked in sequence.",
  },
  "dense-index": {
    name: "Dense index",
    description: "Small cards in tight grids; the most on one screen.",
  },
} as const;

// --- Settings: canvas layout (settings-tab.ts, canvas/preview.ts) -----------

export const CANVAS_SETTINGS_COPY = {
  title: "Canvas layout",
  intro:
    "Choose how Paper lays out your Paper canvases. Edits apply as you go; rebuild to update your vault.",
  preset: "Preset",
  reset: "Reset preset",
  resetDesc: "Discard your edits to this preset and restore the shipped version.",
  resetDone: "Preset restored.",
  resync: "Re-sync with this preset",
  resyncDesc:
    "Rewrite the Paper canvases in your vault with this preset. Previous preset canvases are removed.",
  resyncBusy: "Syncing…",
  edit: "Edit preset",
  edited: "Edited",

  details: "Name and description",
  name: "Name",
  description: "Description",

  structure: "Structure",
  root: "Root",
  rootDesc: "What the overview canvas is built around.",
  depth: "Depth",
  depthDesc: "Two levels keep children inline on one canvas; three levels add canvases to click through.",
  emitTitle: "Canvas files to write",
  emitOverview: "Overview canvas",
  emitProject: "Project canvases",
  emitPaper: "Paper canvases",
  emitTerm: "Term canvases",
  unassigned: "Papers in no project",

  grouping: "Grouping",
  groupTerms: "Terms inside a paper",
  groupHighlights: "Highlights inside a paper",
  projectTerms: "Project-level terms",
  sort: "Sort by",
  maxTerms: "Max terms per canvas",
  maxHighlights: "Max highlights per canvas",
  capDesc: "Extra items collapse into a \"+N more\" note. Use 0 for no limit.",

  layout: "Layout",
  algorithm: "Algorithm",
  siblingGap: "Gap between siblings",
  levelGap: "Gap between levels",
  groupPadding: "Padding inside groups",
  groupColumns: "Columns inside a group",
  gridColumns: "Grid columns",
  gridColumnsDesc: "Used by the grid layout. Use 0 to pick automatically.",
  sizing: "Node sizing",
  maxLines: "Max lines per card",
  maxLinesDesc: "Longer text is shortened. Use 0 for no limit.",
  sizesTitle: "Card sizes",
  sizesDesc: "Minimum and maximum width and height, in canvas pixels.",
  minWidth: "Min width",
  maxWidth: "Max width",
  minHeight: "Min height",
  maxHeight: "Max height",

  connections: "Connections",
  siblings: "Link siblings",
  siblingsDesc: "Chain cards that share a parent.",
  backlinks: "Cross links",
  backlinksDesc: "Link shared terms and citations across papers.",
  arrow: "Arrow at the end of links",
  sides: "Link sides",
  noLabels: "Links never carry labels.",

  look: "Look",
  colorMode: "Colour cards by",
  kindColorsTitle: "Colour per kind",
  levelColorsTitle: "Colour per level",
  colorCustom: "Custom colour",
  colorPickerLabel: "Pick a colour",
  hubText: "Hub text",
  termText: "Term text",
  highlightText: "Highlight text",

  files: "File links",
  paperNode: "Paper cards",
  termNode: "Term cards",
  backlinkToParent: "Link back to the parent canvas",
  paperFolders: "Paper canvas folders",

  css: "Custom CSS",
  cssDesc:
    "Applied only while a canvas Paper generated is open. Rules are scoped under .paper-canvas-scope so they never reach other canvases.",
  cssPlaceholder: ".canvas-node { }",

  previewTitle: "Preview",
  previewDesc: "Built from your last sync. Nothing is written until you re-sync.",
  previewEmpty: "Sync once to preview your Paper canvases.",
  previewFile: "Canvas file",
  previewModeDrawing: "Drawing",
  previewModeOutline: "Outline",
  previewMode: "View",
  previewRawJson: "Show raw JSON",
  previewDrawingLabel: "Scaled drawing of the selected canvas",
  previewNoNodes: "This canvas has no cards.",
} as const;

export const CANVAS_KIND_LABELS = {
  hub: "Hub",
  project: "Project",
  paper: "Paper",
  term: "Term",
  highlight: "Highlight",
  note: "Note",
  more: "More",
  up: "Back link",
  empty: "Empty state",
  group: "Group",
} as const;

export const CANVAS_COLOR_PRESET_LABELS = {
  "1": "Red",
  "2": "Orange",
  "3": "Yellow",
  "4": "Green",
  "5": "Cyan",
  "6": "Purple",
} as const;

export function canvasLevelColorLabel(level: number): string {
  return level === 0 ? "Level 0 (hub)" : level === 3 ? "Level 3 and deeper" : `Level ${level}`;
}

export function canvasPreviewSummary(nodes: number, edges: number, groups: number): string {
  const n = nodes === 1 ? "1 card" : `${nodes} cards`;
  const e = edges === 1 ? "1 link" : `${edges} links`;
  const g = groups === 1 ? "1 group" : `${groups} groups`;
  return `${n}, ${g}, ${e}`;
}

/** Option labels for every enum in `CanvasPreset`, keyed by value. */
export const CANVAS_OPTION_LABELS = {
  root: { library: "Library", project: "Projects", paper: "Papers", term: "Terms" },
  depth: { "2": "Two levels (one overview)", "3": "Three levels (click through)" },
  unassigned: { bucket: "An \"Unassigned\" bucket", root: "Attach to the root", hidden: "Hide them" },
  cluster: { separate: "Own box each", merged: "One shared box", hidden: "Hidden" },
  projectTerms: { all: "All terms", shared: "Only terms shared by 2+ papers", none: "None" },
  sort: { alpha: "Alphabetical", date: "Date", rating: "Rating", shared: "Papers sharing it" },
  algorithm: {
    "tree-TB": "Tree, top to bottom",
    "tree-LR": "Tree, left to right",
    radial: "Radial",
    columns: "Columns",
    grid: "Grid",
  },
  sizing: { fixed: "Fixed width", fit: "Fit to text" },
  arrow: { none: "None", end: "Arrow" },
  sides: { flow: "Follow the layout direction", nearest: "Nearest sides" },
  colorMode: { level: "Level", kind: "Kind", plain: "No colour" },
  hubText: {
    title: "Title only",
    counts: "Title and counts",
    "counts-link": "Title, counts and paper.college link",
  },
  termText: { definition: "Term and definition", term: "Term only" },
  highlightText: { page: "Highlight and page", text: "Text only" },
  entityNode: { text: "Text card", file: "Live note embed" },
  paperFolders: { project: "By project", flat: "Flat" },
} as const;

// --- Shared internal helpers ------------------------------------------------

function truncateLabel(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) {
    return clean;
  }
  return `${clean.slice(0, Math.max(1, maxChars - 1)).replace(/\s+$/, "")}…`;
}

function formatZoomPercent(percent: number): string {
  return `${Math.round(percent)}%`;
}

// --- Custom Paper canvas view (src/pcanvas/) --------------------------------

export const PCANVAS_COPY = {
  // View, tab & picker chrome
  viewDisplayName: "Paper canvas",
  pickerTitle: "Open Paper canvas",
  pickerSearchPlaceholder: "Search Paper canvases",
  pickerEmpty: "No Paper canvases yet. Sync to build them.",

  // Top toolbar & overflow menu
  toolbarSearch: "Search",
  toolbarSearchTooltip: "Search cards",
  toolbarFilter: "Filter",
  toolbarFilterTooltip: "Filter cards by type or project",
  toolbarPresetFallback: "Layout",
  toolbarPresetTooltip: "Switch layout preset",
  toolbarMore: "More actions",
  menuRebuild: "Rebuild Paper canvas",
  menuSyncNow: PLUGIN_COPY.syncNow,
  menuOpenInPaper: CANVAS_COPY.openInPaper,
  menuLayoutSettings: "Canvas layout settings",
  menuShortcuts: "Keyboard shortcuts",

  // Search & filter UI
  searchPlaceholder: "Search cards…",
  searchInputAriaLabel: "Search cards in this Paper canvas",
  searchClearAriaLabel: "Clear search",
  searchNoMatches: "No matches",
  searchPrevTooltip: "Previous match",
  searchNextTooltip: "Next match",
  searchCloseAriaLabel: "Close search",
  filterHeading: "Filter cards",
  filterTypeLabel: "Card type",
  filterTypeAll: "All",
  filterTypePapers: "Papers",
  filterTypeProjects: "Projects",
  filterTypeTerms: "Terms",
  filterTypeHighlights: "Highlights",
  filterProjectLabel: "Project",
  filterProjectAll: "All projects",
  filterProjectUnassigned: CANVAS_COPY.unassignedProject,
  filterProvenanceLabel: "Links",
  filterProvenanceAddedFrom: "Added from links",
  filterClear: "Clear filters",

  // Layout preset switcher
  presetHeading: "Layout presets",
  presetSearchPlaceholder: "Filter presets…",
  presetNoMatches: "No matching presets",
  presetGroupLibrary: "Library",
  presetGroupProjects: "Projects",
  presetGroupPapers: "Papers",
  presetGroupTerms: "Terms",
  presetActiveBadge: "Active",
  presetEditedBadge: CANVAS_SETTINGS_COPY.edited,
  presetRebuildHint: "Pick a preset to rebuild your Paper canvases.",
  presetEditInSettings: "Edit presets in settings",
  presetRebuildingStatus: "Rebuilding Paper canvas…",

  // Zoom/fit HUD & focus breadcrumb
  hudZoomOut: PLUGIN_COPY.pdfZoomOut,
  hudZoomIn: PLUGIN_COPY.pdfZoomIn,
  hudZoomPercentTooltip: "Reset zoom to 100%",
  hudResetView: "Reset view",
  hudResetViewTooltip: "Fit all cards in view",
  hudFitSelection: "Fit selection",
  hudFitSelectionTooltip: "Center selected card in view",
  hudShowMinimap: "Show minimap",
  hudHideMinimap: "Hide minimap",
  focusBreadcrumbRoot: "All cards",
  focusBreadcrumbAria: "Focus path",
  focusExit: "Exit focus",
  focusExitTooltip: "Step back · Esc",
  focusFirstHint: "Double-click a card to focus. Press Esc to step back.",

  // Node status, selection inspector & context menu
  nodeFileMissing: "Not in vault",
  inspectorOpenPaper: "Open paper",
  inspectorOpenPaperTooltip: "Open this paper in Paper reader",
  inspectorOpenCanvas: "Open canvas",
  inspectorOpenCanvasTooltip: "Open child Paper canvas",
  inspectorFocus: "Focus",
  inspectorFocusTooltip: "Focus card",
  inspectorOpenInPaper: CANVAS_COPY.openInPaper,
  inspectorOpenInPaperTooltip: "Open this paper on paper.college",
  inspectorOpenNote: "Open note",
  inspectorOpenNoteTooltip: "Open glossary note in vault",
  inspectorCopy: "Copy",
  inspectorCopyTooltip: "Copy highlight text",
  inspectorOpenParent: "Open parent",
  inspectorOpenParentTooltip: "Open parent Paper canvas",
  inspectorGoToSource: "Go to source",
  inspectorGoToSourceTooltip: "Jump to the source paper card",
  inspectorGoToPaper: "Go to paper",
  inspectorGoToPaperTooltip: "Jump to the linked paper card",
  inspectorFocusPair: "Focus pair",
  inspectorFocusPairTooltip: "Fit both connected cards",
  inspectorCardRegionAria: "Selected card actions",
  inspectorEdgeRegionAria: "Selected link actions",
  contextFilterProject: "Filter to project",
  contextFilterUnassigned: "Filter to Unassigned",
  contextOpenFullList: "Open full list",
  contextAdjustCap: "Adjust cap in settings",
  contextOpenNewTab: "Open in new tab",
  contextOpenToRight: "Open to the right",

  // Edge labels
  edgeAddedFrom: "added from",
  edgeAppearsIn: "appears in",

  // States: loading, empty, error, missing file, non-owned & large graph
  stateLoading: "Loading Paper canvas…",
  emptyLibraryTitle: "No papers synced yet",
  emptyLibraryBody: "Add papers in Paper, then sync to build this canvas.",
  emptyProjectTitle: "No papers in this project",
  emptyProjectBody: "Add papers to this project in Paper, then sync again.",
  emptyPaperTitle: "Nothing captured on this paper",
  emptyPaperBody: "Highlight or explain text in Paper, then sync again.",
  emptyTermTitle: "No glossary terms yet",
  emptyTermBody: "Explain a highlight in Paper to add a glossary term.",
  emptyFilterTitle: "No matching cards",
  emptyFilterBody: "Change your search or clear active filters to see all cards.",
  errorMalformedTitle: "Couldn't open this Paper canvas",
  errorMalformedBody:
    "This file is not a valid Paper canvas. Rebuild it from your last sync, or open it as text.",
  errorUnsupportedVersionBody:
    "This Paper canvas uses a newer format. Update Paper College, or rebuild from your last sync.",
  errorOpenAsText: "Open as text",
  stateNonOwnedTitle: "Not synced by Paper",
  stateNonOwnedBody: "This file is not managed by Paper. Rebuild is disabled.",
  errorMissingPaperTitle: "Paper file not found",
  errorMissingPaperBody:
    "This paper file is not in your vault. Sync now to restore it. PDFs stay on Paper.",
  errorMissingPaperNotice:
    "Paper file not found in this vault. Sync now to restore it.",
  errorMissingNoteTitle: "Glossary note not found",
  errorMissingNoteBody:
    "This glossary note is not in your vault. Sync now to restore it.",
  errorMissingNoteNotice:
    "Glossary note not found in this vault. Sync now to restore it.",
  errorMissingCanvasNotice:
    "That Paper canvas is not in this vault. Rebuild Paper canvases to restore it.",
  errorRebuildFailed:
    "Couldn't rebuild this Paper canvas. Sync once, then try again.",
  hintSimplifiedView: "Zoom in to read card details.",
  hintLargeGraphTitle: "Large Paper canvas",
  hintLargeGraphBody:
    "This canvas has over 1,500 cards. Try Dense index or lower card caps in Canvas layout.",
  dismiss: PLUGIN_COPY.dismiss,

  // Keyboard shortcuts popover
  shortcutsHeading: "Keyboard shortcuts",
  shortcutOpenCard: "Open card",
  shortcutOpenNewTab: "Open in new tab",
  shortcutOpenChildCanvas: "Open child canvas",
  shortcutFocus: "Focus",
  shortcutInspectLinks: "Inspect links",
  shortcutSearch: "Search",
  shortcutResetView: "Reset view",
  shortcutToggleMinimap: "Toggle minimap",
  shortcutStepBack: "Step back",
  shortcutPan: "Pan",
  shortcutZoom: "Zoom",
  shortcutMoveCards: "Move between cards",

  // Accessibility landmarks & static aria-live messages
  a11yToolbar: "Paper canvas toolbar",
  a11yHud: "Zoom and view controls",
  a11yMinimap: "Canvas overview",
  liveFocusExited: "Exited focus. Showing all cards.",
  liveSearchNoMatches: "No matching cards.",
  liveFiltersCleared: "Filters cleared. Showing all cards.",
  liveViewReset: "View reset. All cards in view.",
  liveCopied: "Highlight text copied.",
} as const;

export function pcanvasTabTitle(name: string | null | undefined): string {
  const clean = name?.trim();
  return clean ? clean : PCANVAS_COPY.viewDisplayName;
}

export function pcanvasTabTooltip(name: string | null | undefined): string {
  const title = truncateLabel(pcanvasTabTitle(name), 31);
  return `${title} · ${PCANVAS_COPY.viewDisplayName}`;
}

export function pcanvasSearchMatchCount(current: number, total: number): string {
  return `${current} of ${total}`;
}

export function pcanvasSearchHiddenByFilter(n: number): string {
  return `${n} hidden by filter`;
}

export function pcanvasFilterActiveBadge(n: number): string {
  return `${n}`;
}

export function pcanvasFilterActiveAria(n: number): string {
  return n === 1 ? "1 active filter" : `${n} active filters`;
}

export function pcanvasPresetSwitchRedirectNotice(
  presetName: string,
  overview: string,
): string {
  return `Switched to ${presetName}. Opened ${overview}.`;
}

export function pcanvasPresetNeverSyncedNotice(presetName: string): string {
  return `Sync once to build Paper canvases with ${presetName}.`;
}

export function pcanvasZoomPercent(percent: number): string {
  return formatZoomPercent(percent);
}

export function pcanvasBackToParent(parent: string): string {
  return `Back to ${truncateLabel(parent, 23)}`;
}

export function pcanvasEdgeAddedFromTooltip(title: string): string {
  return `Added from ${truncateLabel(title, 36)}`;
}

export function pcanvasEdgeAppearsInTooltip(title: string): string {
  return `Appears in ${truncateLabel(title, 36)}`;
}

export function pcanvasEdgeTermInPaperTooltip(
  term: string,
  title: string,
): string {
  const shortTerm = truncateLabel(term, 20);
  const shortTitle = truncateLabel(title, 44 - shortTerm.length);
  return `${shortTerm} in ${shortTitle}`;
}

export function pcanvasEdgeInProjectTooltip(project: string): string {
  return `In ${truncateLabel(project, 44)}`;
}

export function pcanvasViewportAria(name: string | null | undefined): string {
  const clean = name?.trim();
  if (!clean) {
    return PCANVAS_COPY.viewDisplayName;
  }
  return `${truncateLabel(clean, 33)}, ${PCANVAS_COPY.viewDisplayName}`;
}

export function pcanvasCardAria(title: string, kind: string): string {
  return `${truncateLabel(title, 35)}, ${kind}`;
}

export function pcanvasGroupAria(label: string, cardCount: number): string {
  const cards = cardCount === 1 ? "1 card" : `${cardCount} cards`;
  const shortLabel = truncateLabel(label, Math.max(8, 39 - cards.length));
  return `${shortLabel}, group, ${cards}`;
}

export function pcanvasLiveCardSelected(title: string, kind: string): string {
  return `Selected ${truncateLabel(title, 80)}, ${kind}.`;
}

export function pcanvasLiveEdgeSelected(label: string, target: string): string {
  return `Selected link, ${label} ${truncateLabel(target, 80)}.`;
}

export function pcanvasLiveFocusEntered(title: string): string {
  return `Focused on ${truncateLabel(title, 80)}. Press Esc to step back.`;
}

export function pcanvasLiveSearchResults(
  current: number,
  total: number,
): string {
  return `Match ${current} of ${total}.`;
}

export function pcanvasLiveSearchExitedFocus(
  current: number,
  total: number,
): string {
  return `Exited focus to show match ${current} of ${total}.`;
}

export function pcanvasLiveFilterApplied(
  visible: number,
  total: number,
): string {
  return `Showing ${visible} of ${total} cards.`;
}

export function pcanvasLiveZoomChanged(percent: number): string {
  return `Zoom ${formatZoomPercent(percent)}.`;
}

export function pcanvasLiveRebuildFinished(presetName: string): string {
  return `Rebuilt Paper canvas with ${presetName}.`;
}

// --- Custom Paper reader view (src/paper-reader/) ---------------------------

export const PAPER_READER_COPY = {
  // View chrome, tab identity & commands
  viewDisplayName: "Paper reader",
  toolbarAria: "Paper reader controls",
  documentAria: "Paper pages",
  commandToggleSidebar: "Toggle reader sidebar",
  commandOpenInPaper: "Open active paper in Paper",

  // Toolbar controls
  closeTooltip: "Close Paper reader",
  pageInputLabel: "Jump to page",
  zoomLevelAria: "Zoom level",
  zoomResetTooltip: "Reset zoom to 100%",
  sidebarShow: "Show sidebar",
  sidebarHide: "Hide sidebar",
  openInPaperTooltip: "Open this paper on paper.college",
  openInPaperOfflineTooltip: "Needs a network connection to open in Paper.",

  // Floating selection action bar
  selectionBarAria: "Selection actions",
  actionExplain: "Explain",
  actionExplainTooltip: "Explain selected text",
  actionExplainOfflineTooltip: "Needs a network connection to explain.",
  actionExplainAuthTooltip: "Connect Paper in settings to explain.",
  actionHighlight: "Highlight",
  actionHighlightTooltip: "Highlight text without explaining",
  actionHighlightOfflineTooltip: "Needs a network connection to highlight.",
  actionHighlightAuthTooltip: "Connect Paper in settings to highlight.",
  actionSelectionTooLongTooltip: "Select 500 characters or fewer.",
  actionSelectionPunctuationTooltip: "Select text with letters or numbers.",
  actionCopy: "Copy",
  actionCopyTooltip: "Copy selected text",
  actionCopyFailed: "Copy failed",
  copyAriaSuccess: "Selection copied to clipboard.",
  copyAriaFailed: "Couldn't copy the selection.",
  selectionDismissHint: "Press Esc to dismiss",

  // Right-hand Highlights & explanations sidebar chrome
  sidebarTitle: "Highlights & explanations",
  sidebarRegionAria: "Highlights and explanations",
  filterGroupAria: "Filter sidebar entries",
  filterAll: "All",
  filterHighlights: "Highlights",
  filterExplanations: "Explanations",
  sidebarCollapse: "Hide sidebar",
  sidebarResizeAria: "Resize sidebar",
  sidebarResizeTooltip: "Drag to resize. Double-click to reset.",

  // Card badges, glossary links, clamping & announcements
  badgeHighlight: "Highlight",
  badgeExplanation: "Explanation",
  badgeInGlossary: "In glossary",
  dedupedNote: "Already in your glossary.",
  openGlossaryNote: "Open glossary note",
  openGlossaryNoteTooltip: "Open this term in your vault",
  glossaryNoteNotSynced: "Sync to create this glossary note.",
  closeExplanation: "Close explanation",
  quoteShowMore: "Show more",
  quoteShowLess: "Show less",
  ariaHighlightDeleted: "Highlight deleted.",
  ariaExplanationDeleted: "Explanation deleted.",

  // Pending, delete & card-level error states
  generatingExplanation: "Generating explanation…",
  reexplaining: "Re-explaining for this paper…",
  cancelExplanation: "Cancel explanation",
  deleteAction: "Delete",
  deleteHighlightAria: "Delete highlight",
  deleteExplanationAria: "Delete explanation",
  deleteHighlightConfirm: "Delete this highlight?",
  deleteExplanationConfirm: "Delete this explanation?",
  deleteConfirm: "Confirm",
  deleting: "Deleting…",
  cardExplainError: "Couldn't generate an explanation. Try again.",
  cardExplainRateLimit: "Too many requests. Wait a moment and try again.",
  dismiss: PLUGIN_COPY.dismiss,
  dismissErrorAria: "Dismiss error",

  // Loading, empty, offline, auth, PDF failure & malformed `.paper` states
  loadingDetail: "Streaming pages from Paper.",
  loadingProgressAria: "Loading paper",
  emptySidebarTitle: "No highlights or explanations",
  emptySidebarBody: "Select text in this paper to highlight or explain it.",
  emptyHighlightsTitle: "No highlights yet",
  emptyHighlightsBody: "Select text in this paper to add a highlight.",
  emptyExplanationsTitle: "No explanations yet",
  emptyExplanationsBody: "Select a term in this paper to explain it.",
  emptyFilterReset: "Show all",
  offlineTitle: "No network connection",
  offlineBanner:
    "Offline. You can keep reading. Highlights and explanations need a connection.",
  unpairedTitle: "Paper is not connected",
  unpairedBody: "Connect this vault in settings to open papers.",
  openSettings: PLUGIN_COPY.openSettings,
  authExpiredTitle: "Connection expired",
  errorNotFoundTitle: "Paper not found",
  errorForbiddenTitle: "Access denied",
  errorForbiddenBody:
    "This account cannot open this paper. Check your connection in settings.",
  errorTimeoutTitle: "Request timed out",
  errorTimeoutBody:
    "Paper took too long to respond. Try again or open it on paper.college.",
  errorLoadTitle: "Couldn't open this paper",
  malformedJsonTitle: "Invalid paper file",
  malformedJsonBody: "This .paper file is damaged. Sync again to rebuild it.",
  missingPaperIdTitle: "Missing paper reference",
  missingPaperIdBody:
    "This .paper file has no paper ID. Sync again to repair it.",

  // API write failure & status notices
  noticeHighlightAdded: "Highlight added.",
  noticeHighlightSyncFailed: "Couldn't sync this highlight. Try again.",
  noticeHighlightOffline: "Needs a network connection to highlight.",
  noticeDeleteHighlightFailed: "Couldn't delete this highlight. Try again.",
  noticeDeleteExplanationFailed: "Couldn't delete this explanation. Try again.",
  noticeRateLimited: "Too many requests. Wait a moment and try again.",
  noticeServerError: "Server error on Paper. Try again.",
  noticeAuthExpiredWrite: "Connection expired. Reconnect in settings.",
} as const;

export function paperReaderTabTooltip(
  paperTitle: string | null | undefined,
): string {
  const title = truncateLabel(pdfTabTitle(paperTitle), 32);
  return `${title} · ${PAPER_READER_COPY.viewDisplayName}`;
}

export function paperReaderPageInputRange(total: number): string {
  return `Enter a page from 1 to ${total}`;
}

export function paperReaderZoomPercent(percent: number): string {
  return formatZoomPercent(percent);
}

export function paperReaderEntryCount(n: number): string {
  return n === 1 ? "1 entry" : `${n} entries`;
}

export function paperReaderExplanationCount(n: number): string {
  return n === 1 ? "1 explanation" : `${n} explanations`;
}

export function paperReaderSidebarToggleAria(
  open: boolean,
  count: number,
): string {
  const base = open
    ? PAPER_READER_COPY.sidebarHide
    : PAPER_READER_COPY.sidebarShow;
  if (count <= 0) {
    return base;
  }
  return `${base} (${paperReaderEntryCount(count)})`;
}

export function paperReaderCopyShortcutTooltip(
  mod: "⌘" | "Cmd" | "Ctrl",
): string {
  return `Copy selected text (${mod}+C)`;
}

export function paperReaderJumpToPage(page: number): string {
  return `Jump to page ${page}`;
}

export function paperReaderJumpToHighlight(page: number): string {
  return `Jump to highlight on page ${page}`;
}

export function paperReaderBackToPage(page: number): string {
  return `Back to page ${page}`;
}

export function paperReaderHighlightAria(page: number | null): string {
  return page == null
    ? PAPER_READER_COPY.badgeHighlight
    : `Highlight on page ${page}`;
}

export function paperReaderExplanationAria(term: string): string {
  return `Explanation of ${truncateLabel(term, 32)}`;
}

export function paperReaderTagsAria(term: string): string {
  return `Tags for ${truncateLabel(term, 38)}`;
}

export function paperReaderExplainingAria(term: string): string {
  return `Explaining ${truncateLabel(term, 36)}`;
}

export function paperReaderReexplainingAria(term: string): string {
  return `Re-explaining ${truncateLabel(term, 33)}`;
}

export function paperReaderProgressAria(term: string): string {
  return `Generating explanation of ${truncateLabel(term, 21)}`;
}

export function paperReaderExplainErrorAria(term: string): string {
  return `Couldn't explain ${truncateLabel(term, 30)}`;
}

export function paperReaderExplainReadyAria(term: string): string {
  return `Explanation ready for ${truncateLabel(term, 24)}.`;
}

export function paperReaderSidebarResizedAria(width: number): string {
  return `Sidebar resized to ${Math.round(width)} pixels.`;
}

export function paperReaderJumpedToPageAria(page: number): string {
  return `Jumped to page ${page}.`;
}

export function paperReaderPageLoadError(page: number): string {
  return `Page ${page} could not load.`;
}
