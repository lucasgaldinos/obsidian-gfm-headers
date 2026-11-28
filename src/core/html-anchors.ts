/**
 * HTML Anchor Scanner — Parses raw markdown for &lt;a id&gt; / &lt;a name&gt; targets.
 *
 * Extracted from `document-index.ts` per TASK-1415 (SRP: separate heading indexing from HTML anchor scanning). Used only by `IndexCache` when building the full document index for async resolution (click navigation). The sync hover path skips HTML anchors entirely.
 */

import type { HtmlAnchorTarget } from "../types";

/**
 * Scans raw markdown file content for HTML anchor elements.
 *
 * GFM (GitHub Flavored Markdown) allows HTML anchors as an alternative way to define link targets within a document. The two supported forms are:
 *
 * ```html
 * <a id="my-custom-id"></a>
 * <a name="old-style-name"></a>
 * ```
 *
 * Both `id` and `name` attributes are recognized. The `name` attribute is technically deprecated in HTML5 but still widely used and supported by GitHub's renderer, so we support it for compatibility.
 *
 * ## How it works
 *
 * 1. The file content is split into individual lines (by `\n`).
 * 2. Each line is tested against a regex that matches `<a>` tags with either an `id` or `name` attribute.
 * 3. The regex uses the `gi` flags:
 *    - `g` (global): Find ALL matches on a line (a single line could have multiple anchors, though that's unusual).
 *    - `i` (case-insensitive): Match `<A>`, `<a>`, `ID`, `id`, `Name`, `name`, etc.
 * 4. For each match, we record the captured attribute value as the slug and the line index (0-based) as the position.
 *
 * ## Why scan raw content instead of using the metadata cache?
 *
 * Obsidian's `CachedMetadata` does not track HTML anchors — it only tracks markdown headings. To support users who use HTML anchors (common in technical documentation ported from other platforms), we must parse the raw file text ourselves.
 *
 * ## Performance note
 *
 * This function processes the entire file content as a string split, which allocates an array of all lines. For very large files (10k+ lines), this could be memory-intensive. A streaming line-by-line approach using indexOf would be more efficient, but adds complexity. Given that most markdown files are well under 10k lines, the current approach is fine.
 *
 * @param fileContent - The complete raw text content of a markdown file,
 *                      obtained via `app.vault.read(file)`.
 * @returns An array of `HtmlAnchorTarget` objects, one per discovered anchor.
 *          Empty array if no HTML anchors are found.
 *
 * @example
 * ```ts
 * const content = await app.vault.read(file);
 * const anchors = scanHtmlAnchors(content);
 * // anchors = [
 * //   { type: "html-anchor", slug: "custom-id", line: 5, endLine: 6 },
 * //   { type: "html-anchor", slug: "old-name", line: 10, endLine: 11 }
 * // ]
 * ```
 */
export function scanHtmlAnchors(fileContent: string): HtmlAnchorTarget[] {
    // Accumulator for discovered anchor targets.
    const anchors: HtmlAnchorTarget[] = [];

    // Split the file into lines so we can report 0-based line numbers.
    const lines = fileContent.split('\n');

    // Regex explanation (breaking it down):
    //
    // /<a                          — literal opening of anchor tag
    // \s+                          — at least one whitespace after "a"
    // (?:[^>]*?\s+)?               — non-capturing optional group: any attributes before id/name
    // (?:id|name)                  — non-capturing group: match either "id" or "name"
    // =                            — literal equals sign
    // ["']                         — opening quote (single or double)
    // ([^"']+)                     — CAPTURING GROUP 1: the actual value (one or more non-quote chars)
    // ["']                         — closing quote (must match opening type)
    // [^>]*                        — any remaining attributes before the closing >
    // >                            — literal closing of the tag
    // /gi                          — global + case-insensitive flags
    //
    // This regex intentionally does NOT handle:
    // - Unquoted attribute values (<a id=foo>) — invalid HTML but some parsers accept it
    // - Self-closing tags (<a id="foo" />) — would match anyway since the > handles it
    // - Multi-line anchor tags — rare edge case, not worth the regex complexity
    const anchorRegex = /<a\s+(?:[^>]*?\s+)?(?:id|name)=["']([^"']+)["'][^>]*>/gi;

    // Iterate over each line with its 0-based index.
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        let match;

        // regex.exec() is used in a loop because of the /g flag. Each call advances lastIndex and returns the next match. When no more matches exist, exec() returns null and the loop exits. We MUST use a local variable (not regex.exec directly in while condition) to avoid infinite loops from certain regex patterns.
        while ((match = anchorRegex.exec(line)) !== null) {
            // match[0] = the full matched string (e.g., '<a id="foo">')
            // match[1] = the first capturing group (e.g., 'foo')
            anchors.push({
                type: "html-anchor",
                slug: match[1],           // The captured id/name value
                line: i,                   // 0-based line index
                endLine: i + 1             // Section spans exactly one line (the anchor itself)
            });
        }
    }

    return anchors;
}
