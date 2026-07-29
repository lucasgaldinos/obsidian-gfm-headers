/**
 * Editor Suggest Monkey-Patch — GFM Slug Injection for Autocomplete.
 *
 * This module intercepts Obsidian's native link autocomplete system and rewrites heading suggestions to use GFM slugs instead of Obsidian's proprietary heading format.
 *
 * ## The problem this solves
 *
 * When a user types `[[#` in the editor, Obsidian shows a dropdown of all headings in the vault/file. When the user selects a heading like "My Heading", Obsidian inserts `[[#My Heading]]` — using raw heading text with spaces and original case preserved.
 *
 * But Obsidian's native link resolver expects this exact format. If the user later (or another tool) generates GFM-style links like `[[#my-heading]]`, Obsidian won't resolve them — it's looking for "my-heading" as a raw heading text, not as a slug.
 *
 * This plugin's goal is to make GFM links work. Part of that goal is making it EASY for users to CREATE GFM links. By intercepting the autocomplete system, we ensure that when a user picks a heading from the dropdown, the inserted text uses the GFM slug format, not Obsidian's format.
 *
 * ## The monkey-patching approach
 *
 * Obsidian exposes its editor suggestors via `workspace.editorSuggest.suggests`, an array of suggestor instances. Each suggestor has a `selectSuggestion` method that is called when the user picks an item from the dropdown.
 *
 * We iterate over all suggestors, find the ones that handle link suggestions (they all have `selectSuggestion`), and wrap their method with our own logic that mutates the suggestion value BEFORE passing it to the original method.
 *
 * ## Why deferred initialization?
 *
 * In `main.ts`, the editor suggest patch is wrapped in a `setTimeout(..., 1000)`.
 * This is because Obsidian's suggestors may not be fully initialized when our plugin's `onload` runs. By waiting 1 second, we give Obsidian time to finish setting up its internal suggestors before we try to patch them.
 *
 * A more robust approach would be to use a MutationObserver or event listener to detect when suggestors are ready, but the setTimeout is simpler and works reliably in practice.
 *
 * ## The occurrence matching problem
 *
 * The trickiest part of this module is resolving which specific heading occurrence the user selected when there are duplicate headings.
 *
 * Obsidian's autocomplete shows ALL headings, including duplicates (e.g., three headings all named "Introduction" at different positions). The dropdown displays them as separate items, but the `value` object only contains `{ heading: "Introduction", level: 1 }` — no line number, no way to distinguish them.
 *
 * Our solution tags the value with `_gfmOccurrence` in the `selectSuggestion` wrapper by accessing `this.chooser.values` (confirmed by runtime probe, 2026-07-26) to find the selected item's index and count preceding identical headings. `resolveGfmSlug()` then reads this tag and matches the Nth occurrence in the file's heading cache.
 *
 * This is fragile (depends on `chooser.values` being an undocumented internal), but it's the best we can do without Obsidian exposing line numbers in its suggestion values.
 */

import { gfmSlugify, allocateUniqueSlug } from "./gfm-slugify";
import { debugLog } from "./debug";
import { isWikilinksEnabled } from "./adapters";
import type { IEditorSuggestContext, SuggestionValue, EditorSuggestor, SuggestChooserInternal } from "./types";

/**
 * Pure transformation pipeline for heading autocomplete suggestions.
 *
 * Applies 4 mutations in a fixed order to convert Obsidian's native heading
 * format into a GFM-compliant link. Extracted from the `selectSuggestion`
 * monkeypatch wrapper per TASK-1010 to enable independent unit testing
 * without mocking Obsidian's suggestor infrastructure.
 *
 * ## Mutation order
 *
 * 1. **HTML stripping** — Remove inline HTML tags from heading aliases.
 * 2. **GFM slug resolution** — Convert Obsidian heading text to GFM slug.
 * 3. **Wikilink alias injection** — When wikilinks are enabled, set the
 *    pipe-alias so output is `[[file#slug|Original Heading]]`.
 * 4. **User affix application** — Apply prefix/suffix from plugin settings.
 *
 * @param suggestionValue - The suggestion object from Obsidian's EditorSuggest.
 * @param plugin - The plugin instance for settings and app access.
 * @returns The mutated suggestionValue and a flag indicating whether the
 *          subpath was modified.
 */
export function transformSuggestion(
    suggestionValue: SuggestionValue,
    plugin: IEditorSuggestContext
): { suggestionValue: SuggestionValue; didModifySubpath: boolean } {
    if (!suggestionValue || typeof suggestionValue !== 'object') {
        return { suggestionValue, didModifySubpath: false };
    }

    let didModifySubpath = false;

    // Step 1: Strip HTML from heading alias (Bug 7 fix)
    if (suggestionValue.heading && typeof suggestionValue.heading === 'string') {
        suggestionValue.heading = suggestionValue.heading.replace(/<\/?[^>]+(>|$)/g, '').trim();
    }
    if (suggestionValue.item?.heading && typeof suggestionValue.item.heading === 'string') {
        suggestionValue.item.heading = suggestionValue.item.heading.replace(/<\/?[^>]+(>|$)/g, '').trim();
    }

    // Step 2: GFM slug resolution — Case 1: Direct subpath
    if (typeof suggestionValue.subpath === 'string') {
        const exactSlug = resolveGfmSlug(suggestionValue, plugin.app);
        if (exactSlug) {
            suggestionValue.subpath = exactSlug;
        } else {
            const raw = suggestionValue.subpath.startsWith('#')
                ? suggestionValue.subpath.substring(1)
                : suggestionValue.subpath;
            suggestionValue.subpath = '#' + gfmSlugify(raw);
            debugLog("suggest:fallback-direct", {
                raw,
                result: suggestionValue.subpath,
                hasFile: !!suggestionValue.file,
                hasHeading: typeof suggestionValue.heading === 'string',
                hasLevel: typeof suggestionValue.level === 'number'
            });
        }
        didModifySubpath = true;
    }

    // Step 2: GFM slug resolution — Case 2: Nested item.subpath
    if (suggestionValue.item && typeof suggestionValue.item === 'object') {
        if (typeof suggestionValue.item.subpath === 'string') {
            const exactSlug = resolveGfmSlug(suggestionValue.item, plugin.app);
            if (exactSlug) {
                suggestionValue.item.subpath = exactSlug;
            } else {
                const raw = suggestionValue.item.subpath.startsWith('#')
                    ? suggestionValue.item.subpath.substring(1)
                    : suggestionValue.item.subpath;
                suggestionValue.item.subpath = '#' + gfmSlugify(raw);
                debugLog("suggest:fallback-nested", {
                    raw,
                    result: suggestionValue.item.subpath
                });
            }
            didModifySubpath = true;
        }
    }

    // Step 3: User-customizable link affixes (TASK-1002)
    // Apply prefix/suffix to the heading/alias (display text), NOT the slug.
    // The slug must remain clean for link resolution.
    const prefix = plugin.settings.prefix || "";
    const suffix = plugin.settings.suffix || "";
    if (prefix || suffix) {
        if (suggestionValue.heading && typeof suggestionValue.heading === 'string') {
            suggestionValue.heading = `${prefix}${suggestionValue.heading}${suffix}`;
        }
        if (suggestionValue.item?.heading && typeof suggestionValue.item.heading === 'string') {
            suggestionValue.item.heading = `${prefix}${suggestionValue.item.heading}${suffix}`;
        }
    }

    return { suggestionValue, didModifySubpath };
}

/**
 * Resolves which GFM slug corresponds to the Nth occurrence of a heading in a file's cache.
 *
 * Pure function — takes heading cache + occurrence index, returns slug or null. No Obsidian runtime dependencies. Fully unit-testable.
 *
 * @param headings - The file's heading cache (from MetadataCache), ordered by line number.
 * @param headingText - The raw heading text to match.
 * @param level - The heading level (1-6) to disambiguate same-text different-level headings.
 * @param occurrenceIndex - Which Nth occurrence (0-based) to resolve.
 * @returns The complete GFM link fragment (e.g., `"#my-heading"` or `"#my-heading-1"`) or `null`.
 */
export function resolveHeadingOccurrence(
    headings: import("obsidian").HeadingCache[],
    headingText: string,
    level: number,
    occurrenceIndex: number
): string | null {
    const usedSlugs = new Set<string>();
    let matchedOccurrences = 0;

    for (const heading of headings) {
        const baseSlug = gfmSlugify(heading.heading);
        const finalSlug = allocateUniqueSlug(baseSlug, usedSlugs);
        usedSlugs.add(finalSlug);

        if (heading.heading === headingText && heading.level === level) {
            if (matchedOccurrences === occurrenceIndex) {
                return '#' + finalSlug;
            }
            matchedOccurrences++;
        }
    }

    // If we exhaust the cache without finding a match, something went wrong (e.g., the dropdown showed a heading that's no longer in the file). Return null and let the caller fall back to simple slugification.
    return null;
}

/**
 * Resolves a heading suggestion value to its exact GFM slug.
 *
 * Thin wrapper around {@link resolveHeadingOccurrence} — reads `_gfmOccurrence` from the suggestion value (tagged by `selectSuggestion`), fetches the file's heading cache, and delegates.
 *
 * @param value - The suggestion value, expected to have `_gfmOccurrence` set by selectSuggestion.
 * @param app - The Obsidian App instance.
 * @returns The complete GFM link fragment or `null` if resolution fails.
 */
function resolveGfmSlug(
    value: SuggestionValue,
    app: import("obsidian").App
): string | null {
    if (!value || typeof value.heading !== 'string' || typeof value.level !== 'number' || !value.file) {
        return null;
    }

    const cache = app.metadataCache.getFileCache(value.file);
    if (!cache || !cache.headings) {
        return null;
    }

    const occurrenceIndex = (value as Record<string, unknown>)._gfmOccurrence as number ?? 0;
    return resolveHeadingOccurrence(cache.headings, value.heading, value.level, occurrenceIndex);
}

/**
 * Monkey-patches Obsidian's native EditorSuggest system to inject GFM slugs.
 *
 * ## Architecture
 *
 * Obsidian uses a **single unified EditorSuggest** (constructor 't') for all autocomplete. We wrap one method:
 *
 * **`selectSuggestion`** — Tags the value with `_gfmOccurrence` using `chooser.values || chooser.items || chooser.suggestions || suggestions.values || ...` (6 fallback paths, matching what the old working code probed), then delegates to `transformSuggestion` → `resolveGfmSlug` to rewrite the slug.
 *
 * ```text
 * selectSuggestion(value) → tag _gfmOccurrence via chooser.values.indexOf
 *        ↓
 * transformSuggestion(value) → resolveGfmSlug(value)
 *        ↓
 * resolveGfmSlug → reads _gfmOccurrence → matches Nth cache heading
 *        ↓
 * Fallback: gfmSlugify(rawHeading) — base slug
 * ```
 */
export function applyEditorSuggestPatches(plugin: IEditorSuggestContext): () => void {
    // Access Obsidian's internal editor suggest registry. This is an undocumented internal API not exposed in Obsidian's public types.
    const suggests = (plugin.app.workspace as {
        editorSuggest?: { suggests?: EditorSuggestor[] }
    }).editorSuggest?.suggests;

    // GUARD: If we can't find the suggests array (e.g., Obsidian changed its internal API), bail out gracefully. The plugin will still work for link clicks and hovers — only autocomplete slug rewriting will be disabled.
    if (!Array.isArray(suggests)) {
        console.warn("[GFM Heading Links] Could not find editor suggests array");
        return () => {};
    }

    const unpatchers: (() => void)[] = [];

    for (let i = 0; i < suggests.length; i++) {
        const suggest = suggests[i];

        if (typeof suggest.selectSuggestion === "function") {
            const originalSelect = suggest.selectSuggestion;

            suggest.selectSuggestion = function (suggestionValue: SuggestionValue, evt: KeyboardEvent | MouseEvent) {
                try {
                    // ─── Tag occurrence index using chooser.values: single property, holds dropdown items in display order. Identity match via indexOf. ───
                    if (suggestionValue && typeof suggestionValue.heading === 'string') {

                        // chooser.values is the primary path, but some Obsidian versions store the array at suggestor.suggestions.values. `chooser` exists but may be empty at selectSuggestion time — fall back to suggestor.suggestions when needed.
                        const self = this as Record<string, unknown>;
                        const chooser = self.chooser as SuggestChooserInternal | undefined;
                        const suggestionsObj = self.suggestions as SuggestChooserInternal | undefined;
                        const values = chooser?.values || chooser?.items || chooser?.suggestions
                            || suggestionsObj?.values || suggestionsObj?.items || suggestionsObj?.suggestions;

                        if (Array.isArray(values)) {
                            // findIndex with both identity and wrapped comparison. Obsidian wraps values as { item: value } inside chooser.values, so a bare indexOf(value) fails — must check both forms.
                            const idx = values.findIndex(
                                (s) => s === suggestionValue || ('item' in s && (s as { item: unknown }).item === suggestionValue)
                            );

                            if (idx !== -1) {
                                let occurrence = 0;
                                for (let j = 0; j < idx; j++) {
                                    const raw = values[j];
                                    // Unwrap: Obsidian wraps values as { item: value } in chooser.values
                                    const v: SuggestionValue | undefined =
                                        raw && 'item' in raw && (raw as { item: SuggestionValue }).item
                                            ? (raw as { item: SuggestionValue }).item
                                            : raw;
                                    if (v && v.heading === suggestionValue.heading &&
                                        v.level === suggestionValue.level) {
                                        occurrence++;
                                    }
                                }
                                (suggestionValue as Record<string, unknown>)._gfmOccurrence = occurrence;
                                debugLog("suggest:tagged", {
                                    heading: suggestionValue.heading,
                                    level: suggestionValue.level,
                                    occurrence,
                                    dropdownIndex: idx
                                });
                            } else {
                                debugLog("suggest:no-match", {
                                    heading: suggestionValue.heading,
                                    level: suggestionValue.level,
                                    valuesLength: values.length
                                });
                            }
                        } else {
                            debugLog("suggest:no-values", {
                                heading: suggestionValue.heading,
                                hasChooser: !!chooser,
                                hasSuggestionsObj: !!suggestionsObj,
                                chooserKeys: chooser ? Object.keys(chooser) : [],
                                suggestionsKeys: suggestionsObj ? Object.keys(suggestionsObj) : []
                            });
                        }
                    }

                    debugLog("suggest:selected", {
                        heading: suggestionValue?.heading,
                        level: suggestionValue?.level,
                        occurrence: (suggestionValue as Record<string, unknown>)?._gfmOccurrence
                    });
                    const result = transformSuggestion(suggestionValue, plugin);
                    suggestionValue = result.suggestionValue;
                    if (result.didModifySubpath) {
                        debugLog("suggest:mutated", {
                            subpath: suggestionValue?.subpath || suggestionValue?.item?.subpath
                        });
                    }
                } catch (e) {
                    console.error("[GFM Heading Links] Error in editorSuggest patch:", e);
                }

                // Let Obsidian insert the link text first
                originalSelect.call(this, suggestionValue, evt);

                // TASK-1001: For wikilinks, inject |Heading alias after insertion
                // Uses workspace.activeEditor since suggestor context has no editor.
                if (plugin.settings.enableWikilinkAlias && isWikilinksEnabled(plugin.app.vault) && suggestionValue?.heading) {
                    const editor = plugin.app.workspace.activeEditor?.editor;
                    if (editor) {
                        const cursor = editor.getCursor();
                        // Replace the closing ]] with |Heading]]
                        editor.replaceRange(
                            '|' + suggestionValue.heading + ']]',
                            { line: cursor.line, ch: Math.max(0, cursor.ch - 2) },
                            cursor
                        );
                    }
                }
            };

            // Push a cleanup function that restores this suggestor's original method. When the plugin is unloaded, we iterate these and undo all patches.
            unpatchers.push(() => { suggest.selectSuggestion = originalSelect; });
        }
    }

    return () => {
        for (const unpatch of unpatchers) unpatch();
    };
}
