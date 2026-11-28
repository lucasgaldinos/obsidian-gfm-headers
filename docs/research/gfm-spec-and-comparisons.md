---
title: "GFM Spec & Plugin Comparisons"
tags: [research, comparison, gfm-spec]
description: "Comparison of GFM heading link plugins and detailed heading transformation behavior."
---

# GFM Spec & Plugin Comparisons

This document combines the architectural comparisons of Obsidian GFM plugins and the specifications for heading transformation.

## 1. GFM Slugification Rules

To correctly map markdown headings to GFM slugs, the plugin delegates to [`github-slugger`](https://github.com/Flet/github-slugger) (the same library used by GitHub and vendored by VS Code's Markdown preview), following these rules:

1. **Lowercase**: Convert all letters to lowercase.
2. **Unicode Preservation**: Keep Unicode letters, decimal/letter numbers, and combining marks (e.g., `é`, `Θ`, `ñ`, CJK, Cyrillic).
3. **Punctuation & Symbols**: Strip Unicode punctuation, symbol, control, format, unassigned, `Other_Number`, and non-ASCII separator categories — preserving `-`, connector punctuation (`_`), and ASCII spaces (` `).
4. **Per-Space Hyphen Conversion**: Replace **each** ASCII space with `-` (`.replace(/ /g, "-")`).
5. **Formatting**: Markdown formatting marks (like `_` for italics or `*` for bold) are conceptually stripped by GitHub, but since we receive raw text from Obsidian's cache, we only apply the `github-slugger` character rules.
6. **No Collapsing or Boundary Trimming**: Consecutive hyphens are **not** collapsed and leading/trailing hyphens are **not** trimmed. Punctuation flanked by spaces therefore leaves multiple hyphens behind (matching GitHub and VS Code).
7. **Duplicates**: If a slug already exists in the document, append `-1`, `-2`, etc.

**Example Transformations:**

- `Hello World` → `hello-world`
- `Café y Niño` → `café-y-niño`
- `Red Hat-Based Distributions (CentOS, Fedora)` → `red-hat-based-distributions-centos-fedora`
- `4. Conclusions / Recommendations` → `4-conclusions--recommendations`
- `SEC-3: TLSv1.0 Allowed as Fallback - HIGH` → `sec-3-tlsv10-allowed-as-fallback---high`
- `Plans (PLAN- files)` → `plans-plan--files`

## 2. Plugin Comparisons

There are three primary plugins attempting to solve GFM heading links in Obsidian.

### A. obsidian-gfm-headers (This Plugin)

- **Strategy**: Monkeypatch `openLinkText`, `EditorSuggest.selectSuggestion`, and `trigger('hover-link')`.
- **Strengths**: Lightweight (no DOM rewriting, no CM6 ViewPlugins), works in all modes natively, preserves Obsidian's native `is-flashing` animations.
- **Implementation**: Uses a standalone Document Index to map slugs to line numbers, and leverages Virtual Block Injection (`#^virtual-id`) to force Obsidian's native routing to handle block-level scrolling and highlighting.

### B. parkisutama/obsidian-gfm-anchor

- **Strategy**: DOM rewriting for hover preview (mutating `href`), custom click/mousedown capture events.
- **Strengths**: Granular DOM control, avoids patching `openLinkText`.
- **Weaknesses**: Manual scroll implementation loses the native Obsidian `is-flashing` highlight, requires heavy CM6 plugins.

### C. MMadmer/Obsidian-GFM-Compatibility

- **Strategy**: Document index + DOM decoration + custom click handler.
- **Strengths**: Supports HTML `<a id>` anchors out of the box, no monkeypatching.
- **Weaknesses**: Modifies the DOM extensively, strips unicode characters in a way that breaks true GFM compatibility (e.g., converts `café` to `cafe`).

## 3. Detailed Comparisons

### Guard / Slug Detection Comparison

| Check | This plugin | parkisutama | GFM-Compat |
| --- | --- |---|---|
| Non-empty | `slug.length > 0` | `fragment.length === 0` | `if (!slug) return null` |
| No uppercase | `!/[A-Z]/.test(slug)` | `!/[A-Z]/u.test(fragment)` | Not checked (normalizes to lowercase) |
| No `%XX` encoding | `!/%[0-9A-Fa-f]{2}/.test(slug)` | `!/%[0-9A-Fa-f]{2}/u.test(fragment)` | `safeDecode` handles it |
| External link | N/A (handled by Obsidian) | N/A | `/^[a-z][a-z\d+\-.]*:/iu` |

### Summary

| If you want... | Choose |
| --- | --- |
| Simplest code, native behaviors, `is-flashing` | **obsidian-gfm-headers** (this plugin) |
| Full Live Preview DOM control, no monkeypatching | **parkisutama/obsidian-gfm-anchor** |
| HTML `<a id>` anchor support, custom highlight | **Obsidian-GFM-Compatibility** |

## 4. Architectural Flow

Below is the abstract ASCII diagram mapping out how the monkeypatch and document index fit together to resolve GFM clicks without mutating the DOM:

```text
                    ┌─────────────────────────────────┐
                    │         Plugin onload()         │
                    └──────────────┬──────────────────┘
                                   │
          ┌────────────────────────┼────────────────────────┐
          │                        │                        │
          ▼                        ▼                        ▼
  ┌───────────────┐     ┌──────────────────┐     ┌──────────────────┐
  │ Document      │     │  Workspace       │     │  Vault Events    │
  │ Index Cache   │     │  Patches         │     │  (invalidation)  │
  │               │     │  (existing)      │     │                  │
  │ Map<filePath, │     │                  │     │ modify/delete/   │
  │  Map<gfmSlug, │     │ openLinkText     │     │ rename → clear   │
  │   {line,      │     │ trigger(hover)   │     │ cache entry      │
  │    heading}>  │     │                  │     │                  │
  └───────┬───────┘     └────────┬─────────┘     └──────────────────┘
          │                      │
          │                      │
          ▼                      ▼
  ┌───────────────────────────────────────────────────┐
  │              Click / Hover Event                  │
  │                                                   │
  │  1. Extract GFM slug from linktext                │
  │  2. Guard: lowercase? no %XX? non-empty?          │
  │     │           │                                 │
  │    Yes          No                                │
  │     │           │                                 │
  │     ▼           ▼                                 │
  │  Lookup in    passthrough to                      │
  │  document     Obsidian default                    │
  │  index        (OFM links)                         │
  │     │                                             │
  │     ▼                                             │
  │  Found?                                           │
  │   │        │                                      │
  │  Yes       No                                     │
  │   │        │                                      │
  │   ▼        ▼                                      │
  │  Inject Virtual Block &                           │
  │  passthrough to openLinkText                      │
  │   │                                               │
  │   ▼                                               │
  │  After file opens:                                │
  │  Obsidian natively scrolls and highlights         │
  │  the injected block.                              │
  └───────────────────────────────────────────────────┘
```
