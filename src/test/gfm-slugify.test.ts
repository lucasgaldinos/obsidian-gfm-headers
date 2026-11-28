/**
 * Unit Tests for `gfmSlugify()` — the GFM Slugification Function.
 *
 * These tests verify that our GFM slug implementation matches GitHub's  behavior across all supported input types. The test cases are organized  by the transformation rule being tested.
 *
 * ## Test categories
 *
 * 1. **Case normalization** — Verifies that all input is lowercased.
 * 2. **Underscore preservation** — GFM keeps underscores, unlike some sluggers.
 * 3. **Per-space hyphen conversion** — Each ASCII space becomes `-` (no collapsing).
 * 4. **Punctuation stripping** — Commas, periods, slashes, ampersands, etc. are removed without collapsing adjacent spaces.
 * 5. **Unicode preservation** — Non-Latin scripts (CJK, Cyrillic, accented Latin) are kept.
 * 6. **Hyphen preservation (`github-slugger` parity)** — Consecutive and boundary hyphens are preserved verbatim (Issue #2).
 * 7. **Edge cases** — Degenerate, numeric, mixed underscore/hyphen, and symbol-only inputs.
 *
 * ## Running these tests
 *
 * ```bash
 * npx vitest run src/test/gfm-slugify.test.ts
 * ```
 *
 * ## Why these specific test cases?
 *
 * Each test case targets a specific edge behavior that could break if the regex chain is modified incorrectly. For example, the "preserves unicode" test would fail if someone accidentally used `[a-zA-Z0-9]` instead of `\p{L}\p{N}` — a common mistake when porting slug functions from English-only contexts.
 */

import { describe, it, expect } from "vitest";
import { gfmSlugify, isGfmSlug } from "../core/slugify";

/**
 * Test suite for the `gfmSlugify` function.
 *
 * Each `it` block tests one specific transformation rule or edge case. The test descriptions follow the pattern: "it [does X] with [input Y]" so failures are immediately understandable.
 *
 * >[!warning]
 * >This test could have and solve harder slugs than the ones currently proposed.
 */
describe("gfmSlugify", () => {
    /**
     * CASE NORMALIZATION
     *
     * GFM slugs are always lowercase. This test verifies that mixed-case input is normalized correctly, including:
     * - Title Case ("Hello World")
     * - Random casing ("MixED CaSE")
     * - All uppercase (covered by the above)
     *
     * Uses JavaScript's toLowerCase() which handles most Unicode scripts. Known limitation: Turkish dotless i (İ → i) may not match GitHub's behavior exactly, but this is an extreme edge case for markdown headings.
     */
    it("lowercases everything", () => {
        // Standard title case → lowercase with hyphens
        expect(gfmSlugify("Hello World")).toBe("hello-world");

        // Random mixed case — verifies that EVERY character is lowercased,
        // not just the first letter of each word
        expect(gfmSlugify("MixED CaSE")).toBe("mixed-case");
    });

    /**
     * UNDERSCORE PRESERVATION AND WHITESPACE HANDLING
     *
     * GFM is unique among slugifiers in that it PRESERVES underscores.
     * Most slug functions (e.g., GitHub's older algorithm, Jekyll, Hugo)
     * treat underscores as word separators and convert them to hyphens.
     * GFM treats them as literal characters.
     *
     * This distinction matters for:
     * - Code-oriented documentation (snake_case identifiers)
     * - Imported content from systems that use underscores in headings
     *
     * Also tests:
     * - Multiple spaces → single hyphen (collapse behavior)
     * - Leading/trailing spaces → trimmed
     */
    it("preserves underscores and replaces each space with a hyphen", () => {
        // Underscores survive the transformation intact.
        // "Hello_World" → "hello_world" (not "hello-world"!)
        expect(gfmSlugify("Hello_World")).toBe("hello_world");

        // Each space becomes its own hyphen (github-slugger does not collapse spaces).
        expect(gfmSlugify("Hello   World")).toBe("hello---world");

        // Leading and trailing spaces become leading/trailing hyphens when present in raw input.
        expect(gfmSlugify("  Spaces at ends  ")).toBe("--spaces-at-ends--");
    });

    /**
     * PUNCTUATION STRIPPING
     *
     * GFM removes ALL punctuation except hyphens and underscores.  This includes:
     * - ASCII punctuation: , . ! ? ' " ( ) [ ] { } etc.
     * - Symbols: & * + = / \ @ # $ % ^ etc.
     * - Emoji and other Unicode symbols
     *
     * Punctuation is removed without collapsing surrounding spaces, so
     * punctuation with a space on both sides leaves two hyphens behind.
     */
    it("strips punctuation without collapsing surrounding spaces", () => {
        // Comma and exclamation mark removed
        expect(gfmSlugify("Hello, World!")).toBe("hello-world");

        // Question mark and period removed
        expect(gfmSlugify("What? Yes.")).toBe("what-yes");

        // Apostrophe removed ("it's" → "its")
        expect(gfmSlugify("It's a test")).toBe("its-a-test");

        // Ampersand flanked by spaces → two hyphens (github-slugger parity)
        expect(gfmSlugify("Test & Trial")).toBe("test--trial");
    });

    /**
     * UNICODE PRESERVATION
     *
     * This is the most important test for international users. GFM preserves Unicode letters and numbers from all scripts:
     * - Latin with diacritics: é, ø, ü, ç, etc.
     * - CJK: 你好 (Chinese), 日本語 (Japanese), 한국어 (Korean)
     * - Cyrillic: привет (Russian)
     * - Arabic, Hebrew, Thai, Devanagari, etc.
     */
    it("preserves unicode characters", () => {
        // Accented Latin characters are preserved (not stripped or ASCII-folded)
        expect(gfmSlugify("Héllo Wørld")).toBe("héllo-wørld");

        // Chinese characters: letters preserved, punctuation removed
        expect(gfmSlugify("你好，世界！")).toBe("你好世界");

        // Cyrillic characters: preserved and lowercased
        expect(gfmSlugify("Привет мир")).toBe("привет-мир");
    });

    /**
     * GITHUB-SLUGGER PARITY — PRESERVING HYPHEN RUNS & BOUNDARY HYPHENS (Issue #2)
     *
     * github-slugger does NOT collapse consecutive hyphens and does NOT trim
     * leading or trailing hyphens. Punctuation surrounded by spaces leaves
     * multiple hyphens in the resulting anchor.
     */
    it("preserves consecutive and boundary hyphens (github-slugger parity, issue #2)", () => {
        // Exact repro cases from GitHub issue #2
        expect(gfmSlugify("4. Conclusions / Recommendations")).toBe("4-conclusions--recommendations");
        expect(gfmSlugify("SEC-3: TLSv1.0 Allowed as Fallback - HIGH")).toBe("sec-3-tlsv10-allowed-as-fallback---high");
        expect(gfmSlugify("Plans (PLAN- files)")).toBe("plans-plan--files");
        expect(gfmSlugify("Café & Crème")).toBe("café--crème");

        // Spaced hyphens preserve every space and hyphen
        expect(gfmSlugify("a - b")).toBe("a---b");
        expect(gfmSlugify("a --- b")).toBe("a-----b");

        // Leading/trailing hyphens are preserved, not stripped
        expect(gfmSlugify("-hello-")).toBe("-hello-");
        expect(gfmSlugify("---hello-world---")).toBe("---hello-world---");
        expect(gfmSlugify("---")).toBe("---");
    });

    /**
     * EDGE CASES — DEGENERATE AND UNUSUAL INPUTS
     *
     * Added per TASK-0905, updated for github-slugger parity (Issue #2).
     */
    it("handles degenerate inputs", () => {
        // Empty string: no content to slugify
        expect(gfmSlugify("")).toBe("");

        // Pure punctuation: everything stripped, empty result
        expect(gfmSlugify("!!!???")).toBe("");

        // Only spaces: each space maps to a hyphen in github-slugger
        expect(gfmSlugify("   ")).toBe("---");
    });

    /**
     * NUMERIC AND ALPHANUMERIC EDGE CASES
     *
     * GFM preserves numbers alongside letters. Headings that start or end
     * with numbers should slugify naturally — numbers are not punctuation
     * and should survive the transformation.
     */
    it("handles numeric and alphanumeric headings", () => {
        // Numeric-only: numbers preserved, spaces become hyphens
        expect(gfmSlugify("123 456")).toBe("123-456");

        // Leading number with punctuation
        expect(gfmSlugify("1. Introduction")).toBe("1-introduction");

        // Trailing number
        expect(gfmSlugify("Step 1")).toBe("step-1");

        // Mixed numbers and letters with punctuation
        expect(gfmSlugify("Version 2.0 Release")).toBe("version-20-release");
    });

    /**
     * UNDERSCORE AND HYPHEN INTERACTION EDGE CASES
     *
     * Both underscores and hyphens are preserved by GFM. This test
     * verifies they don't interfere with each other or with the
     * whitespace→hyphen transformation.
     */
    it("handles mixed underscores and hyphens", () => {
        // Consecutive underscores (Python __init__ style)
        expect(gfmSlugify("__init__")).toBe("__init__");

        // Mixed underscores and hyphens in one heading
        expect(gfmSlugify("my_custom-heading")).toBe("my_custom-heading");

        // Underscore-separated words with spaces
        expect(gfmSlugify("hello_world test")).toBe("hello_world-test");

        // Leading/trailing underscores preserved
        expect(gfmSlugify("_private")).toBe("_private");
    });

    /**
     * EDGE CASES — HEADINGS WITH ONLY SPECIAL CHARACTERS
     *
     * Headings consisting entirely of punctuation, emoji, or other
     * non-letter/number characters produce empty slugs. This is
     * technically valid per the GFM spec — the heading has no
     * ASCII-meaningful content for a slug.
     */
    it("handles headings with only punctuation or emoji", () => {
        // Only punctuation → empty string
        expect(gfmSlugify("!!!")).toBe("");

        // Only emoji → empty string (no ASCII letters/numbers)
        expect(gfmSlugify("😀😀😀")).toBe("");

        // Only symbols
        expect(gfmSlugify("@#$%")).toBe("");
    });
});

/**
 * Test suite for `isGfmSlug` — the GFM slug detection predicate.
 *
 * Verifies the guard heuristic correctly distinguishes GFM slugs from
 * Obsidian's native format, block references, and footnotes.
 * Added per TASK-1004.
 */
describe("isGfmSlug", () => {
    it("detects valid GFM slugs", () => {
        expect(isGfmSlug("my-heading")).toBe(true);
        expect(isGfmSlug("hello-world")).toBe(true);
        expect(isGfmSlug("café-crème")).toBe(true);
        expect(isGfmSlug("keep_underscores")).toBe(true);
        expect(isGfmSlug("my-heading-1")).toBe(true);
        expect(isGfmSlug("a")).toBe(true);
    });

    it("rejects uppercase (Obsidian format)", () => {
        expect(isGfmSlug("My-Heading")).toBe(false);
        expect(isGfmSlug("My Heading")).toBe(false);
        expect(isGfmSlug("HELLO")).toBe(false);
        expect(isGfmSlug("mixedCase")).toBe(false);
    });

    it("rejects URL-encoded slugs", () => {
        expect(isGfmSlug("my%20heading")).toBe(false);
        expect(isGfmSlug("hello%20world")).toBe(false);
    });

    it("rejects block references", () => {
        expect(isGfmSlug("^block-id")).toBe(false);
        expect(isGfmSlug("^abc123")).toBe(false);
    });

    it("rejects footnote references", () => {
        expect(isGfmSlug("[^footnote]")).toBe(false);
        expect(isGfmSlug("[^1]")).toBe(false);
    });

    it("rejects empty slugs", () => {
        expect(isGfmSlug("")).toBe(false);
    });

    // ─── v1.3 Edge Cases ───

    it("accepts slugs with affix characters (prefix/suffix)", () => {
        // § and ¶ are not uppercase letters, so they pass the guard.
        // They will NOT resolve via DocumentIndex because gfmSlugify strips them — affix chars belong in the alias slot, not the URL fragment.
        expect(isGfmSlug("§my-heading")).toBe(true);
        expect(isGfmSlug("my-heading¶")).toBe(true);
        expect(isGfmSlug("§my-heading¶")).toBe(true);
    });

    it("accepts slugs starting with numbers", () => {
        expect(isGfmSlug("1-introduction")).toBe(true);
        expect(isGfmSlug("123-test")).toBe(true);
    });

    it("accepts slugs with consecutive or boundary hyphens (issue #2)", () => {
        expect(isGfmSlug("4-conclusions--recommendations")).toBe(true);
        expect(isGfmSlug("sec-3-tlsv10-allowed-as-fallback---high")).toBe(true);
        expect(isGfmSlug("plans-plan--files")).toBe(true);
        expect(isGfmSlug("-hello-")).toBe(true);
    });

    it("rejects slugs with uppercase among affix chars", () => {
        // § is fine, but H is uppercase → reject
        expect(isGfmSlug("My-Heading")).toBe(false);
    });
});
