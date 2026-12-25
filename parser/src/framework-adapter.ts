/**
 * Framework adapter system.
 * The fallback adapter assumes no framework - returns empty results.
 * Nothing calls adapters yet: Phase 3 ships the interface and the fallback only.
 */

import { FrameworkAdapter, FrameworkAnalysis, ParsedFile } from "./types.js";

/**
 * Fallback adapter - used when no framework is detected.
 * Returns empty analysis, assuming no framework-specific knowledge.
 */
export const fallbackAdapter: FrameworkAdapter = {
    name: "fallback",
    matches: () => true, // Always matches as last resort
    analyze: (): FrameworkAnalysis => ({
        routes: [],
        fileRoles: [],
        metadata: {},
    }),
};

/**
 * Register framework adapters in priority order (specific first, fallback last).
 */
export const frameworkAdapters: FrameworkAdapter[] = [
    // Specific adapters would go here (Next.js, Remix, etc.)
    fallbackAdapter,
];

/**
 * Get the appropriate adapter for a file.
 */
export function getAdapterForFile(
    file: ParsedFile,
    content: string
): FrameworkAdapter {
    for (const adapter of frameworkAdapters) {
        if (adapter.matches(file.relativePath, content)) {
            return adapter;
        }
    }
    return fallbackAdapter;
}
