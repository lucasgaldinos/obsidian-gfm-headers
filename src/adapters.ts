/**
 * Adapters — Thin Wrappers Over Obsidian Internals.
 *
 * Pure factory functions and accessors that wrap Obsidian's large, monolithic API surface (App, Vault, MetadataCache) into the narrow role interfaces and utilities consumed by the plugin's core logic.
 *
 * Also includes typed accessors for Obsidian's internal/undocumented APIs (e.g., Vault.getConfig) to keep `as any` casts centralized.
 *
 * ## Why these exist here
 *
 * 1. **No state**: Every function is stateless —`Obsidian object` in, interface/value out. No lifecycle, no initialization order.
 * 2. **Idempotent**: Same input always produces same output.
 * 3. **Single source of truth**: Previously adapter objects were duplicated inline across patch modules and main.ts.
 * 4. **Test-friendly**: Tests don't import this module — they create their own mocks directly from the interface types.
 */

import type { App, Vault } from "obsidian";
import type { IFileResolver, IMetadataReader, IVaultReader } from "./types";

/**
 * Creates an `IFileResolver` adapter backed by Obsidian's Vault and
 * MetadataCache.
 *
 * Used by both click navigation and hover preview to resolve note paths
 * and wikilink linkpaths to concrete `TFile`/`TAbstractFile` objects.
 */
export function createFileResolver(app: App): IFileResolver {
    return {
        getAbstractFileByPath: (path) => app.vault.getAbstractFileByPath(path),
        getFirstLinkpathDest: (linkpath, src) =>
            app.metadataCache.getFirstLinkpathDest(linkpath, src),
    };
}

/**
 * Creates an `IMetadataReader` adapter backed by Obsidian's MetadataCache.
 *
 * Used by `resolveGfmTargetSync` (hover preview), `IndexCache` constructor,
 * and anywhere else that needs read-only access to Obsidian's cached
 * file metadata without depending on the full `App` object.
 */
export function createMetadataReader(app: App): IMetadataReader {
    return {
        getFileCache: (file) => app.metadataCache.getFileCache(file),
    };
}

/**
 * Creates an `IVaultReader` adapter backed by Obsidian's Vault.
 *
 * Used by `IndexCache` to read raw file contents for HTML anchor scanning.
 */
export function createVaultReader(app: App): IVaultReader {
    return {
        read: (file) => app.vault.read(file),
    };
}

// ─── Internal Vault Config Accessors (merged from vault-config.ts) ───

/**
 * Retrieves a user configuration value from Obsidian's internal vault config.
 *
 * This is an intentional escape hatch — Obsidian does not provide a public
 * API for reading vault-level settings. The `getConfig` method exists on the
 * Vault prototype but is absent from the TypeScript declarations.
 *
 * @param vault - The plugin's Vault instance (`plugin.app.vault`).
 * @param key - The configuration key (e.g., `"useMarkdownLinks"`).
 * @returns The config value, or `undefined` if the key is not found.
 */
export function getVaultConfig(vault: Vault, key: string): unknown {
    return (vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.(key);
}

/**
 * Returns whether the user has enabled wikilinks (`[[link]]`) in Obsidian
 * settings. When false, the user prefers markdown links (`[text](url)`).
 *
 * This is a convenience wrapper around `getVaultConfig` for the most
 * commonly accessed configuration key in this plugin.
 */
export function isWikilinksEnabled(vault: Vault): boolean {
    const config = getVaultConfig(vault, "useMarkdownLinks");
    // "useMarkdownLinks": true → markdown links → wikilinks disabled
    // "useMarkdownLinks": false → wikilinks enabled
    // undefined (e.g., older Obsidian) → default to markdown links
    return config === false;
}
