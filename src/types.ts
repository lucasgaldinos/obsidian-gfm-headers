/**
 * Type Definitions for GFM Heading Links Plugin.
 *
 * This file is the **contract** of the plugin. Every interface and type defined here represents a data structure that flows between modules. By centralizing type definitions in one place, we ensure that:
 *
 * 1. All modules agree on the shape of data they exchange.
 * 2. TypeScript's compiler can catch mismatches at build time.
 * 3. New developers can understand the data model by reading one file.
 *
 * ## Data flow overview
 *
 * ```ascii
 * User types [[#my-heading]]
 *        │
 *        ▼
 * resolveGfmTarget() ──► ResolutionResult { type: "success", target: HeadingAnchorTarget, file: TFile }
 *        │
 *        ▼
 * patchWorkspace ──► Injects virtual block using target.position
 *        │
 *        ▼
 * Obsidian scrolls to target.line
 * ```
 *
 * The key types in this flow:
 * - `DocumentIndex`: The lookup table (slug → AnchorTarget)
 * - `AnchorTarget`: Either a heading or an HTML anchor
 * - `ResolutionResult`: The outcome of trying to resolve a slug
 */

import type { App, TFile, TAbstractFile, Pos, CachedMetadata } from "obsidian";

/**
 * Role-based interfaces for dependency injection.
 *
 * These small interfaces describe only the capabilities each consumer needs from Obsidian's API or from plugin-owned services. They are intentionally flat (direct methods, not nested under `.vault` / `.metadataCache`) so that implementations and tests read cleanly.
 */

/** Provides lazy access to a file's GFM slug index. */
export interface IIndexProvider {
    get(file: TFile): Promise<DocumentIndex>;
}

/** Read-only view of the user-configurable plugin settings. */
export interface IGfmSettings {
    readonly prefix: string;
    readonly suffix: string;
    readonly enableWikilinkAlias: boolean;
}

/** Resolves vault-relative paths and wikilink linkpaths to concrete files. */
export interface IFileResolver {
    getAbstractFileByPath(path: string): TAbstractFile | null;
    getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null;
}

/** Reads Obsidian's cached metadata for a file. */
export interface IMetadataReader {
    getFileCache(file: TFile): CachedMetadata | null;
}

/** Reads raw file content from the vault. */
export interface IVaultReader {
    read(file: TFile): Promise<string>;
}

/**
 * Common plugin-shaped context consumed by patch modules.
 *
 * Centralizing these contexts in the contract file prevents the same dependency-bag interface from being redefined in every patch module.
 */

/** Base context shared by all patch modules. */
export interface IPatchContext {
    app: App;
    settings: IGfmSettings;
}

/** Context for link click/hover patches, which also need the IndexCache. */
export interface ILinkPatchContext extends IPatchContext {
    indexCache: IIndexProvider;
}

/** Context for editor suggest patches. */
export type IEditorSuggestContext = IPatchContext;

/** Shape of the event payload emitted by Obsidian's hover-link trigger. */
export interface HoverEventPayload {
    linktext?: string;
    sourcePath?: string;
    hoverParent?: { file?: { path?: string } };
}

/**
 * Represents a markdown heading that has been resolved from a GFM slug.
 *
 * This is the primary target type — most GFM links point to headings. When a user writes `[[Note#my-heading]]`, the plugin looks up "my-heading" in the DocumentIndex and (if found) returns a `HeadingAnchorTarget` describing exactly where that heading lives.
 *
 * ## Why `position` uses Obsidian's `Pos` type
 *
 * The `position` field stores section boundaries (start/end line, column, offset) matching Obsidian's internal `Pos` format. This is passed directly back to Obsidian's own APIs (like `cache.blocks`), so the exact shape matches what Obsidian expects.
 */
export interface HeadingAnchorTarget {
    type: "heading";

    slug: string;

    /**
     * The original heading text as it appears in the markdown source. Preserved for display/debugging purposes. Not used in slug resolution (that's what `slug` is for), but useful for logging and future UI features.
     */
    heading: string;
    level: number;
    line: number;
    endLine: number;
    position?: Pos;
}

/**
 * Represents an HTML anchor tag found in raw markdown content.
 *
 * GFM supports `<a id="some-id"></a>` and `<a name="some-name"></a>` as valid anchor targets. These are commonly used in documentation imported from other platforms (e.g., GitBook, MkDocs, custom HTML templates).
 *
 * ## Differences from HeadingAnchorTarget
 *
 * - No `level` — HTML anchors don't have heading semantics.
 * - No `heading` text — the anchor has an `id`/`name`, not display text.
 * - Simpler position — just a line number, no section range needed.
 * - Lower priority — headings take precedence when slugs collide.
 *
 * ## Why `endLine` is `line + 1`
 *
 * An HTML anchor is a single-line element. There's no "section" concept like with headings. We set `endLine` to `line + 1` to represent a one-line span, which is sufficient for the virtual block injection trick.
 */
export interface HtmlAnchorTarget {
    type: "html-anchor";
    slug: string;
    line: number;
    endLine: number;
}

/**
 * Union type for any resolvable anchor target in a document.
 *
 * Used throughout the codebase when a function needs to handle both heading targets and HTML anchor targets uniformly. TypeScript's discriminated union narrowing (checking `target.type`) allows safe access to type-specific properties.
 *
 * @example
 * ```ts
 * function handleTarget(target: AnchorTarget) {
 *   if (target.type === "heading") {
 *     console.log(`Heading level ${target.level}: ${target.heading}`);
 *   } else {
 *     console.log(`HTML anchor: ${target.slug}`);
 *   }
 * }
 * ```
 */
export type AnchorTarget = HeadingAnchorTarget | HtmlAnchorTarget;

/**
 * A lookup table mapping slug strings to their resolved anchor targets.
 *
 * This is the core data structure that powers the entire plugin. Every markdown file gets its own DocumentIndex, built by `buildDocumentIndex()` and `scanHtmlAnchors()`, cached by `IndexCache`.
 *
 * ## Why Map and not a plain object?
 *
 * - **Performance**: Map has O(1) lookup and insertion, optimized for frequent additions (which happens during index building).
 * - **Iteration order**: Map preserves insertion order (headings in document order), which is helpful for debugging.
 * - **Size tracking**: `map.size` is O(1); with objects you'd need `Object.keys().length`.
 * - **Key flexibility**: Though we only use strings now, Map supports any key type if we ever need it.
 *
 * ## Key format
 *
 * Keys are GFM slug strings, e.g.:
 * - `"introduction"` — simple heading
 * - `"my-heading-1"` — duplicate heading with collision suffix
 * - `"custom-id"` — HTML anchor id
 *
 * ## Value format
 *
 * >[!important]
 * >Values are `AnchorTarget` objects (either `HeadingAnchorTarget` or `HtmlAnchorTarget`), discriminated by their `type` field.
 */
export type DocumentIndex = Map<string, AnchorTarget>;

/**
 * The result of attempting to resolve a GFM slug to a navigation target.
 *
 * This is the return type of `resolveGfmTarget()`, the main resolution function. It uses a discriminated union pattern: the `type` field tells the caller which outcome occurred, and TypeScript narrows the available properties accordingly.
 *
 * ## Why three states instead of just success/failure?
 *
 * We need to distinguish between different failure modes to handle them appropriately:
 *
 * - **`success`**: We found the target. Navigate there (with virtual block injection or manual scrolling).
 *
 * - **`passthrough`**: This isn't a GFM link at all (e.g., it has uppercase, URL encoding, or is a block reference). We should let Obsidian's native handler deal with it. This is NOT an error — it's the expected outcome for Obsidian-style links.
 *
 * - **`file-not-found`**: The target file doesn't exist. This IS an error condition (broken link). The UI should show Obsidian's native "file not found" behavior.
 *
 * ## The `file` field on passthrough
 *
 * Even when we can't resolve the slug, we may have successfully resolved the file. For example, `[[ExistingNote#UPPERCASE-SLUG]]` — the file exists but the slug is in Obsidian format, not GFM. We return `type: "passthrough"` with the `file` set so Obsidian can at least open the right file.
 */
export interface ResolutionResult {
    /**
     * Discriminator indicating the outcome of resolution.
     *
     * - `"success"`: Slug was found in the document index. Use `target` and `file`.
     * - `"passthrough"`: Not a GFM slug — let Obsidian handle it natively.
     *                    `file` may still be set if the note path was resolved.
     * - `"file-not-found"`: The target file doesn't exist in the vault.
     *                       Neither `target` nor `file` will be set.
     */
    type: "success" | "passthrough" | "file-not-found";

    /**
     * The resolved anchor target (heading or HTML anchor).Only present when `type` is `"success"`.
     */
    target?: AnchorTarget;

    /**
     * The resolved TFile object for the target note. Present when `type` is `"success"` or `"passthrough"` (if the file was found). Undefined when `type` is `"file-not-found"`.
     */
    file?: TFile;
}

/*
* ══════════════════════════════════════════════════════════════════════════════
* UNDOCUMENTED OBSIDIAN INTERNALS — MAY BREAK ACROSS OBSIDIAN VERSIONS
* ══════════════════════════════════════════════════════════════════════════════
*
* These types describe Obsidian's internal data shapes that are NOT part of the public API. Confirmed via runtime probing (2026-07-26). If anything breaks after an Obsidian update, audit this section first.
*
* Used by: patches/editor-suggest.ts, patches/link-click.ts
*
* ─── EditorSuggest autocomplete (patches/editor-suggest.ts) ───
*/

/**
 * A single item in Obsidian's autocomplete dropdown — either a raw. SuggestionValue or wrapped as `{ item: SuggestionValue }`.
 *
 * @undocumented
 */
export type SuggestionDropdownItem = SuggestionValue | { item: SuggestionValue };

/**
 * Shape of a single suggestion value emitted by Obsidian's EditorSuggest.
 *
 * @undocumented
 */
export interface SuggestionValue {
    heading?: string;
    level?: number;
    subpath?: string;
    file?: TFile;
    item?: {
        heading?: string;
        subpath?: string;
        file?: TFile;
        alias?: string;
    };
    alias?: string;
}

/**
 * Shape of a suggestor instance in `workspace.editorSuggest.suggests`. Each suggestor has a `selectSuggestion` method we monkey-patch.
 *
 * @undocumented
 */
export interface EditorSuggestor {
    selectSuggestion?: (value: SuggestionValue, evt: KeyboardEvent | MouseEvent) => void;
}

/**
 * Internal structure of the suggestor's `chooser` (and `suggestions` fallback). Holds the dropdown items array we probe for occurrence matching.
 *
 * @undocumented
 */
export interface SuggestChooserInternal {
    values?: SuggestionDropdownItem[];
    items?: SuggestionDropdownItem[];
    suggestions?: SuggestionDropdownItem[];
}

// ─── Editor scrolling (patches/link-click.ts) ───

/**
 * Shape of `MarkdownView.currentMode` with the undocumented `applyScroll` overload that accepts `{ highlight, center }` options.
 *
 * Obsidian's public `obsidian.d.ts` only declares `applyScroll(scroll: number)`. The real implementation (confirmed via decompiled app.js) also accepts the options object. If the overload is removed in a future Obsidian version, the `typeof` guard in `revealTargetInView` silently degrades.
 *
 * @undocumented
 */
export interface ScrollableMode {
    applyScroll?: (line: number, opts: { center: boolean; highlight: boolean }) => void;
}
