/**
 * Hover Preview Interceptor — GFM Slug Resolution for Page Preview.
 *
 * This module monkeypatches Obsidian's `workspace.trigger('hover-link')` to
 * intercept hover events and resolve GFM heading slugs for the native Page
 * Preview popover. It uses the synchronous resolution path (no disk I/O for
 * HTML anchors — the hover event must mutate the payload before Obsidian
 * processes it) and delegates to Obsidian's native preview renderer via
 * virtual block injection.
 *
 * ## Architecture
 *
 * This file was extracted from `patch-workspace.ts` per TASK-1007 (SRP).
 * The click navigation interceptor is now in `patches/link-click.ts`.
 * Both share the `injectVirtualBlock()` utility from `support/virtual-block.ts`.
 *
 * ## Why synchronous?
 *
 * Obsidian's `trigger('hover-link')` event expects the payload to be mutated
 * synchronously. Using `await vault.read()` would return AFTER the event has
 * already been processed by the native hover plugin. The `resolveGfmTargetSync()`
 * function handles this constraint by using only the in-memory metadata cache (no HTML anchor scanning, which requires file I/O).
 *
 * ## Data flow
 *
 * ```
 * User hovers over [[Note#my-heading]]
 *   → workspace.trigger("hover-link", { linktext: "Note.md#my-heading", ... })
 *   → isGfmSlug("my-heading") → true
 *   → resolveGfmTargetSync(plugin, "Note.md", "my-heading", sourcePath)
 *   → buildDocumentIndex(cache) → DocumentIndex
 *   → HeadingAnchorTarget found
 *   → injectVirtualBlock(cache, slug, position, "gfm-")
 *   → data.linktext = "Note.md#^gfm-my-heading"
 *   → originalTrigger("hover-link", mutatedPayload)
 *   → Obsidian native Page Preview renders the block
 *   → cleanup: delete virtual block after 1500ms
 * ```
 */

import { resolveGfmTargetSync } from "../core/resolve-target";
import { debugLog } from "../support/debug";
import { isGfmSlug } from "../core/slugify";
import { injectVirtualBlock } from "../support/virtual-block";
import { createFileResolver, createMetadataReader } from "../support/adapters";
import type { ILinkPatchContext, HoverEventPayload } from "../types";

/**
 * Applies the `trigger('hover-link')` monkeypatch for GFM heading link Page Preview hover support.
 *
 * @param context - The link patch context providing app, settings, and file resolver.
 * @returns A cleanup function that restores the original `trigger` method. Must be called during the plugin's `onunload` lifecycle.
 */
export function applyHoverPatch(context: ILinkPatchContext): () => void {
    const workspace = context.app.workspace;
    const originalTrigger = workspace.trigger.bind(workspace);
    const fileResolver = createFileResolver(context.app);
    const metadataReader = createMetadataReader(context.app);

    workspace.trigger = (name: string, ...args: unknown[]) => {
        if (name === "hover-link" && args.length > 0) {
            debugLog("patch:hover-link:intercepted", { argCount: args.length });
            try {
                const hoverEventPayload = args[0] as HoverEventPayload | undefined;
                if (hoverEventPayload && typeof hoverEventPayload.linktext === "string") {
                    const linktext: string = hoverEventPayload.linktext;
                    const hashIdx = linktext.indexOf("#");

                    debugLog("patch:hover-link:parsed", { linktext, hashIdx });

                    if (hashIdx !== -1) {
                        const notePath = linktext.substring(0, hashIdx);
                        const rawSlug = linktext.substring(hashIdx + 1);
                        debugLog("patch:hover-link:slug", { rawSlug });

                        if (!isGfmSlug(rawSlug)) {
                            return originalTrigger(name, ...args);
                        }

                        debugLog("patch:hover-link:guard", { isGfmSlug: true });

                        // Find sourcePath from event payload
                        let sourcePath = "";
                        if (hoverEventPayload.sourcePath) {
                            sourcePath = hoverEventPayload.sourcePath;
                        } else if (hoverEventPayload.hoverParent?.file?.path) {
                            sourcePath = hoverEventPayload.hoverParent.file.path;
                        } else {
                            sourcePath = context.app.workspace.getActiveFile()?.path ?? "";
                        }
                        debugLog("patch:hover-link:sourcePath", { sourcePath });

                        // Use the synchronous resolver (no disk I/O, no HTML anchors)
                        const result = resolveGfmTargetSync(
                            fileResolver,
                            metadataReader,
                            notePath,
                            rawSlug,
                            sourcePath
                        );

                        if (result.type === "success" && result.target?.type === "heading" && result.file) {
                            const cache = context.app.metadataCache.getFileCache(result.file);
                            if (cache) {
                                // Inject virtual block and rewrite the link text
                                injectVirtualBlock(cache, result.target.slug, result.target.position || {
                                    start: { line: result.target.line, col: 0, offset: 0 },
                                    end: { line: result.target.endLine, col: 0, offset: 0 }
                                }, "gfm-");

                                const virtualId = `gfm-${result.target.slug}`;
                                hoverEventPayload.linktext = `${notePath}#^${virtualId}`;
                                debugLog("reveal:preview-virtual-block", { originalSlug: rawSlug, virtualId });
                            }
                        } else {
                            debugLog("patch:hover-link:target", { found: false, type: result.type });
                        }
                    }
                }
            } catch (err) {
                console.error("[GFM Heading Links] Error in hover-link patch:", err);
            }
        }
        return originalTrigger(name, ...args);
    };

    return () => {
        workspace.trigger = originalTrigger;
    };
}
