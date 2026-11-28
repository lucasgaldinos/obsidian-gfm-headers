/**
 * GFM (GitHub Flavored Markdown) Slugification, Link Parsing & Normalization.
 *
 * This module is the single source of truth for all slug-related operations: generation (gfmSlugify), collision resolution (allocateUniqueSlug), and detection (isGfmSlug).
 */

import { slug as githubSlug } from "github-slugger";

/**
 * Converts a human-readable heading string into a GFM-compliant URL slug.
 *
 * Delegates to `github-slugger` — the same library used by GitHub and vendored by VS Code's Markdown preview — so index keys and autocomplete output match GitHub/VS Code anchors exactly.
 *
 * ## Transformation semantics (`github-slugger`)
 *
 * 1. **Lowercase** — Normalizes case via `.toLowerCase()`.
 * 2. **Strip non-anchor Unicode categories** — Removes punctuation (except `-` and connector punctuation like `_`), symbols, control/format/unassigned chars, `Other_Number`, and non-ASCII separators while preserving Unicode letters, decimal/letter numbers, and combining marks.
 * 3. **Replace each ASCII space with `-`** — `.replace(/ /g, "-")`. Consecutive spaces/hyphens are **not** collapsed and leading/trailing hyphens are **not** trimmed, so punctuation flanked by spaces leaves doubled/tripled hyphens intact (e.g., `"4. Conclusions / Recommendations"` → `"4-conclusions--recommendations"`).
 *
 * @param text - The raw heading text as it appears in the markdown source,
 *               e.g., `"My Heading"`, `"4. Conclusions / Recommendations"`, `"Café & Crème"`.
 *               Note: the `#` marks and surrounding heading whitespace are already
 *               stripped by Obsidian's parser before this is called.
 * @returns The GFM-compliant slug string. May be empty string `""` if the
 *          input consisted entirely of stripped punctuation/symbols.
 *
 * @example
 * ```ts
 * gfmSlugify("Hello World")                              // → "hello-world"
 * gfmSlugify("4. Conclusions / Recommendations")         // → "4-conclusions--recommendations"
 * gfmSlugify("SEC-3: TLSv1.0 Allowed as Fallback - HIGH") // → "sec-3-tlsv10-allowed-as-fallback---high"
 * gfmSlugify("Plans (PLAN- files)")                      // → "plans-plan--files"
 * gfmSlugify("Café & Crème")                             // → "café--crème"
 * gfmSlugify("keep_underscores")                         // → "keep_underscores"
 * gfmSlugify("你好，世界！")                               // → "你好世界"
 * ```
 */
export function gfmSlugify(text: string): string {
  return githubSlug(text);
}

/**
 * Allocates a unique slug by appending GFM collision suffixes (-1, -2, ...)
 * until a slug not present in `usedSlugs` is found.
 *
 * This is the single source of truth for collision resolution, used by both
 * `buildDocumentIndex` (click navigation) and `resolveGfmSlug` (autocomplete).
 * Keeping it in one place ensures both systems produce identical slugs and
 * prevents the cross-baseSlug collision bug from recurring.
 *
 * ## Cross-baseSlug collision handling
 *
 * Unlike a per-baseSlug counter (which is blind to slugs claimed by different
 * heading texts), this function checks the actual set of used slugs. This means:
 *
 * - Literal `## Commands-1` claims `commands-1`.
 * - Duplicate `## Commands` checks `commands-1` → already used → skips to `commands-2`.
 *
 * @param baseSlug - The base GFM slug (from `gfmSlugify()`), e.g., `"commands"`.
 * @param usedSlugs - Any object with a `has()` method for membership checks
 *                    (e.g., `Set<string>`, `Map<string, unknown>`, or a plain
 *                    `{ has(key: string): boolean }` adapter). The function
 *                    only reads — it never mutates the collection.
 * @returns The first available slug: `baseSlug` if unused, or `baseSlug-N`
 *          where N is the smallest positive integer that avoids collision.
 *
 * @example
 * ```ts
 * const used = new Set<string>();
 * allocateUniqueSlug("intro", used);        // → "intro"
 * allocateUniqueSlug("intro", used);        // → "intro-1"
 * allocateUniqueSlug("intro", used);        // → "intro-2"
 * allocateUniqueSlug("intro-1", used);      // → "intro-1-1" (cross-baseSlug!)
 * ```
 */
export function allocateUniqueSlug(
  baseSlug: string,
  usedSlugs: { has(key: string): boolean },
): string {
  let finalSlug = baseSlug;
  let suffix = 0;
  while (usedSlugs.has(finalSlug)) {
    suffix++;
    finalSlug = `${baseSlug}-${suffix}`;
  }
  return finalSlug;
}

/**
 * Determines whether a link slug fragment matches GFM heading slug conventions.
 *
 * GFM slugs are always lowercase, never URL-encoded, and never start with
 * block-reference (`^`) or footnote (`[^`) prefixes. This predicate is the
 * single source of truth for the GFM-vs-OFM detection heuristic, used by both
 * `resolveGfmTarget()` (click navigation) and the hover-link interceptor.
 *
 * ## Why this is a shared function
 *
 * Previously this logic was duplicated verbatim in `core/resolve-target.ts` and
 * `patches/link-hover.ts`. Extracting it into a single predicate ensures both
 * consumers stay in sync and satisfies the Open/Closed Principle — new guard
 * conditions only need to be added in one place.
 *
 * @param slug - The raw slug fragment from a link (everything after `#`).
 * @returns `true` if the slug matches GFM conventions (lowercase, no URL
 *          encoding, not a block ref or footnote). `false` if it looks like
 *          Obsidian's native format (uppercase, spaces, URL-encoded) or is
 *          a block/footnote reference that Obsidian should handle natively.
 *
 * @example
 * ```ts
 * isGfmSlug("my-heading")      // → true  (lowercase, hyphenated)
 * isGfmSlug("My Heading")      // → false (uppercase = Obsidian format)
 * isGfmSlug("my%20heading")    // → false (URL-encoded = Obsidian format)
 * isGfmSlug("^block-id")       // → false (block reference)
 * isGfmSlug("[^footnote]")     // → false (footnote reference)
 * isGfmSlug("")                // → false (empty slug)
 * ```
 */
export function isGfmSlug(slug: string): boolean {
  return (
    slug.length > 0 &&
    !/[A-Z]/.test(slug) &&
    !/%[0-9A-Fa-f]{2}/.test(slug) &&
    !slug.startsWith("^") &&
    !slug.startsWith("[^")
  );
}
