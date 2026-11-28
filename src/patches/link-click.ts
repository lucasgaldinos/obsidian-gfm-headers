/**
 * Link Click Interceptor — GFM Slug Resolution for Navigation.
 *
 * This module monkeypatches Obsidian's `workspace.openLinkText` to intercept link clicks and resolve GFM heading slugs. It uses the async resolution pipeline (which includes HTML anchor scanning via `vault.read()`) and delegates to Obsidian's native block navigation via virtual block injection.
 *
 * ## Architecture
 *
 * This file was extracted from `patch-workspace.ts` per TASK-1007 (SRP). The hover preview interceptor is now in `patches/link-hover.ts`. Both share the `injectVirtualBlock()` utility from `support/virtual-block.ts` and the `resolveGfmTarget()` / `resolveGfmTargetSync()` functions from `core/resolve-target.ts`.
 *
 * ## Data flow
 *
 * ```
 * User clicks [[Note#my-heading]]
 *   → workspace.openLinkText("Note.md#my-heading", sourcePath)
 *   → resolveGfmTarget(plugin, "Note.md", "my-heading", sourcePath)
 *   → IndexCache.get(file) → DocumentIndex
 *   → HeadingAnchorTarget found
 *   → injectVirtualBlock(cache, slug, position, "gfm-click-")
 *   → originalOpenLinkText("Note.md#^gfm-click-my-heading", ...)
 *   → Obsidian native block navigation → scroll + highlight
 *   → cleanup: delete virtual block after 1500ms
 * ```
 */

import { MarkdownView, View, type OpenViewState, type PaneType } from "obsidian";
import type { ILinkPatchContext, AnchorTarget, ScrollableMode } from "../types";
import { resolveGfmTarget } from "../core/resolve-target";
import { injectVirtualBlock } from "../support/virtual-block";
import { createFileResolver } from "../support/adapters";

/**
 * Applies the `openLinkText` monkeypatch for GFM heading link click navigation.
 *
 * @param context - Plugin context providing app workspace/metadata access, the IndexCache, and user settings.
 * @returns A cleanup function that restores the original `openLinkText` method. Must be called during the plugin's `onunload` lifecycle.
 */
export function applyClickPatch(context: ILinkPatchContext): () => void {
    const workspace = context.app.workspace;
    const originalOpenLinkText = workspace.openLinkText.bind(workspace);
    const fileResolver = createFileResolver(context.app);

    workspace.openLinkText = async (
        linktext: string,
        sourcePath: string,
        newLeaf?: PaneType | boolean,
        openViewState?: OpenViewState
    ) => {
        try {
            if (typeof linktext !== "string") {
                return originalOpenLinkText(linktext, sourcePath, newLeaf, openViewState);
            }

            const hashIdx = linktext.indexOf("#");
            if (hashIdx === -1) {
                return originalOpenLinkText(linktext, sourcePath, newLeaf, openViewState);
            }

            const notePath = linktext.substring(0, hashIdx);
            const rawSlug = linktext.substring(hashIdx + 1);

            // Resolve the GFM slug via our custom cache
            const targetResolution = await resolveGfmTarget(
                fileResolver,
                context.indexCache,
                notePath,
                rawSlug,
                sourcePath
            );

            if (targetResolution.type === "success" && targetResolution.target && targetResolution.file) {
                if (targetResolution.target.type === "heading") {
                    const cache = context.app.metadataCache.getFileCache(targetResolution.file);
                    if (cache && targetResolution.target.position) {
                        injectVirtualBlock(cache, targetResolution.target.slug, targetResolution.target.position, "gfm-click-");

                        // Delegate back to Obsidian with the virtual block
                        const virtualId = `gfm-click-${targetResolution.target.slug}`;
                        const targetLinktext = notePath ? `${notePath}#^${virtualId}` : `#^${virtualId}`;
                        return originalOpenLinkText(targetLinktext, sourcePath, newLeaf, openViewState);
                    }
                }

                // Fallback manual reveal (HTML Anchors or if cache fails)
                await originalOpenLinkText(targetResolution.file.path, sourcePath, newLeaf, openViewState);

                // Find the view and scroll to the target line
                const view = context.app.workspace.getActiveViewOfType(MarkdownView);
                if (view && view.file?.path === targetResolution.file.path) {
                    revealTargetInView(view, targetResolution.target);
                } else {
                    // Search all leaves for background tabs
                    const leaves = context.app.workspace.getLeavesOfType("markdown");
                    for (const leaf of leaves) {
                        if (leaf.view instanceof MarkdownView && leaf.view.file?.path === targetResolution.file.path) {
                            revealTargetInView(leaf.view, targetResolution.target);
                            break;
                        }
                    }
                }
                return;
            }
        } catch (err) {
            console.error("[GFM Heading Links] Error in openLinkText patch:", err);
        }

        // Passthrough to native handler
        return originalOpenLinkText(linktext, sourcePath, newLeaf, openViewState);
    };

    return () => {
        workspace.openLinkText = originalOpenLinkText;
    };
}

/**
 * Fallback manual scroll + highlight for targets that can't use virtual block injection (HTML anchors, or when the heading cache is unavailable).
 *
 * Two steps:
 * 1. `setEphemeralState({ line })` — moves cursor without history entry.
 * 2. `applyScroll(line, { center: true, highlight: true })` — native flash  animation. Uses the undocumented `ScrollableMode` overload (public  `obsidian.d.ts` only declares `applyScroll(scroll: number)`).  Guarded with `typeof` check — silently degrades if Obsidian removes it.
 */
function revealTargetInView(view: View, target: AnchorTarget) {
    if (view instanceof MarkdownView) {
        view.setEphemeralState({ line: target.line });

        const mode = view.currentMode as ScrollableMode | null;
        if (mode && typeof mode.applyScroll === "function") {
            mode.applyScroll(target.line, { center: true, highlight: true });
        }
    }
}
