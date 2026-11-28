/**
 * Unit Tests for `resolveHeadingOccurrence()` — Pure Heading → GFM Slug Resolution.
 *
 * `resolveHeadingOccurrence` is the testable core extracted from `resolveGfmSlug`. It takes a heading cache array, heading text, level, and occurrence index — no Obsidian runtime dependencies. This makes it fully unit-testable.
 *
 * ## Test categories
 *
 * 1. **Unique headings** — Single occurrence resolves to base slug.
 * 2. **Duplicate headings** — Nth occurrence resolves to collision-suffixed slug.
 * 3. **Cross-baseSlug collisions** — Literal heading "Commands-1" doesn't collide with the collision suffix of duplicate "Commands" headings.
 * 4. **Level disambiguation** — Same text, different levels resolve independently.
 * 5. **Edge cases** — Empty array, not-found, occurrence beyond matches.
 */

import { describe, it, expect } from "vitest";
import { resolveHeadingOccurrence } from "../patches/editor-suggest";
import type { HeadingCache } from "obsidian";

/** Minimal mock heading: only heading + level, cast to satisfy HeadingCache. */
function h(heading: string, level: number): HeadingCache {
    return { heading, level } as unknown as HeadingCache;
}

describe("resolveHeadingOccurrence", () => {
    describe("unique headings", () => {
        it("resolves a single unique heading to its base slug", () => {
            const headings = [h("Introduction", 1)];
            expect(resolveHeadingOccurrence(headings, "Introduction", 1, 0))
                .toBe("#introduction");
        });

        it("resolves unique heading among others to its base slug", () => {
            const headings = [
                h("Intro", 1),
                h("Body", 2),
                h("Conclusion", 1),
            ];
            expect(resolveHeadingOccurrence(headings, "Body", 2, 0))
                .toBe("#body");
        });
    });

    describe("duplicate headings", () => {
        it("first of three duplicates gets base slug (no suffix)", () => {
            const headings = [
                h("Intro", 1),
                h("Intro", 1),
                h("Intro", 1),
            ];
            expect(resolveHeadingOccurrence(headings, "Intro", 1, 0))
                .toBe("#intro");
        });

        it("second of three duplicates gets -1 suffix", () => {
            const headings = [
                h("Intro", 1),
                h("Intro", 1),
                h("Intro", 1),
            ];
            expect(resolveHeadingOccurrence(headings, "Intro", 1, 1))
                .toBe("#intro-1");
        });

        it("third of three duplicates gets -2 suffix", () => {
            const headings = [
                h("Intro", 1),
                h("Intro", 1),
                h("Intro", 1),
            ];
            expect(resolveHeadingOccurrence(headings, "Intro", 1, 2))
                .toBe("#intro-2");
        });

        it("second duplicate among non-duplicates resolves correctly", () => {
            const headings = [
                h("A", 1),
                h("B", 2),
                h("B", 2),   // ← 1st B duplicate
                h("B", 2),   // ← 2nd B duplicate (the one we want)
                h("C", 1),
            ];
            expect(resolveHeadingOccurrence(headings, "B", 2, 1))
                .toBe("#b-1");
        });
    });

    describe("cross-baseSlug collisions (Commands / Commands-1)", () => {
        it("literal Commands-1 before duplicate Commands does not collide", () => {
            // Bug 3 / TASK-0804: literal "Commands-1" heading appears BEFORE
            // duplicate "Commands" headings. The collision suffix for the
            // 2nd "Commands" must NOT overwrite the literal "Commands-1" slug.
            const headings = [
                h("Commands-1", 2),   // literal heading, slug = commands-1
                h("Commands", 2),     // 1st duplicate, slug = commands
                h("Commands", 2),     // 2nd duplicate, should get commands-2 (NOT commands-1!)
            ];
            expect(resolveHeadingOccurrence(headings, "Commands", 2, 0))
                .toBe("#commands");
            expect(resolveHeadingOccurrence(headings, "Commands", 2, 1))
                .toBe("#commands-2");
            expect(resolveHeadingOccurrence(headings, "Commands-1", 2, 0))
                .toBe("#commands-1");
        });

        it("literal Commands-1 after duplicate Commands does not collide", () => {
            const headings = [
                h("Commands", 2),     // 1st duplicate, slug = commands
                h("Commands", 2),     // 2nd duplicate, slug = commands-1
                h("Commands-1", 2),   // literal heading, commands-1 already taken → commands-1-1
            ];
            expect(resolveHeadingOccurrence(headings, "Commands", 2, 0))
                .toBe("#commands");
            expect(resolveHeadingOccurrence(headings, "Commands", 2, 1))
                .toBe("#commands-1");
            expect(resolveHeadingOccurrence(headings, "Commands-1", 2, 0))
                .toBe("#commands-1-1");
        });
    });

    describe("level disambiguation", () => {
        it("same text at different levels resolve independently", () => {
            const headings = [
                h("Intro", 1),   // # Intro
                h("Intro", 2),   // ## Intro
                h("Intro", 3),   // ### Intro
            ];
            // Each is unique at its level, so all get base slug.
            // allocateUniqueSlug runs across ALL headings though, so:
            // Intro(1) → intro, Intro(2) → intro-1, Intro(3) → intro-2
            expect(resolveHeadingOccurrence(headings, "Intro", 1, 0))
                .toBe("#intro");
            expect(resolveHeadingOccurrence(headings, "Intro", 2, 0))
                .toBe("#intro-1");
            expect(resolveHeadingOccurrence(headings, "Intro", 3, 0))
                .toBe("#intro-2");
        });
    });

    describe("edge cases", () => {
        it("returns null for empty headings array", () => {
            expect(resolveHeadingOccurrence([], "Intro", 1, 0)).toBeNull();
        });

        it("returns null when heading text not found", () => {
            const headings = [h("Intro", 1), h("Body", 2)];
            expect(resolveHeadingOccurrence(headings, "NotFound", 1, 0)).toBeNull();
        });

        it("returns null when occurrence exceeds matches", () => {
            const headings = [h("Intro", 1), h("Intro", 1)];
            // Only 2 "Intro" headings (indices 0 and 1)
            expect(resolveHeadingOccurrence(headings, "Intro", 1, 2)).toBeNull();
        });

        it("handles heading text with unicode", () => {
            const headings = [h("Café y Niño", 2)];
            expect(resolveHeadingOccurrence(headings, "Café y Niño", 2, 0))
                .toBe("#café-y-niño");
        });

        it("first of duplicates with unicode gets correct suffix", () => {
            const headings = [
                h("Café", 1),
                h("Café", 1),
            ];
            expect(resolveHeadingOccurrence(headings, "Café", 1, 0)).toBe("#café");
            expect(resolveHeadingOccurrence(headings, "Café", 1, 1)).toBe("#café-1");
        });

        it("preserves consecutive hyphens in autocomplete slugs (issue #2)", () => {
            const headings = [
                h("4. Conclusions / Recommendations", 2),
                h("4. Conclusions / Recommendations", 2),
                h("SEC-3: TLSv1.0 Allowed as Fallback - HIGH", 2),
                h("Plans (PLAN- files)", 2),
            ];
            expect(resolveHeadingOccurrence(headings, "4. Conclusions / Recommendations", 2, 0))
                .toBe("#4-conclusions--recommendations");
            expect(resolveHeadingOccurrence(headings, "4. Conclusions / Recommendations", 2, 1))
                .toBe("#4-conclusions--recommendations-1");
            expect(resolveHeadingOccurrence(headings, "SEC-3: TLSv1.0 Allowed as Fallback - HIGH", 2, 0))
                .toBe("#sec-3-tlsv10-allowed-as-fallback---high");
            expect(resolveHeadingOccurrence(headings, "Plans (PLAN- files)", 2, 0))
                .toBe("#plans-plan--files");
        });
    });
});
